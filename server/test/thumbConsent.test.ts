import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { config } from '../src/config';
import { query } from '../src/db';
import { THUMB_NOTICE_VERSION } from '../../shared/thumbConsent';

/*
 * The staff member's own agreement to having their fingerprint stored.
 *
 * Our terms tell every shop they must get explicit consent before enrolling fingerprints, and for a long time
 * the software let them enrol without recording a word of it. What these tests hold in place is that the gate
 * is on the server rather than on the screen -- it cannot be walked around by calling a different endpoint --
 * and that withdrawing really deletes the fingerprint rather than hiding it.
 */
let owner: Awaited<ReturnType<typeof login>>;
let staffId: string;

beforeAll(async () => {
  await freshDb();
  // A fingerprint is never stored in the clear, so these tests need a sealing key like the real server has.
  if (!config.biometricKey.trim()) config.biometricKey = crypto.randomBytes(32).toString('hex');
  owner = await login('owner@shop.com', 'owner123');
  const people = (await owner.get('/api/shop/attendance/consents')).body.rows as Array<{ userId: string; name: string; agreed: boolean }>;
  // Somebody with no agreement on record, so the gate can be tested from a clean start.
  staffId = (people.find((p) => !p.agreed) ?? people[0]).userId;
});

const thumbsOf = async (userId: string) =>
  (await query('SELECT template, removed_at FROM attendance_thumbs WHERE user_id = $1', [userId]));

describe('before a fingerprint may be stored', () => {
  it('lists everyone who can punch in, with where their agreement stands', async () => {
    const r = await owner.get('/api/shop/attendance/consents');
    expect(r.status).toBe(200);
    expect(r.body.noticeVersion).toBe(THUMB_NOTICE_VERSION);
    // The wording shown to the person travels with the list, so the screen cannot show its own version of it.
    expect(r.body.notice.length).toBeGreaterThan(3);
    expect(r.body.statement).toMatch(/I agree to my fingerprint being stored/);
    expect(Array.isArray(r.body.rows)).toBe(true);
  });

  it('refuses to register a fingerprint for somebody who has not agreed', async () => {
    const r = await owner.post('/api/shop/attendance/thumbs/scan').send({
      userId: staffId, finger: 'Right index', templates: ['A'.repeat(60)],
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/not yet agreed/i);
    expect(await thumbsOf(staffId)).toHaveLength(0);
  });

  it('refuses the scanner-ID link too, not just the scan', async () => {
    const r = await owner.post('/api/shop/attendance/thumbs').send({ userId: staffId, scannerId: 'SC1234', finger: 'Right index' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/not yet agreed/i);
  });

  it('refuses to issue a kiosk enrolment code, so the gate cannot be walked around', async () => {
    // The code is what lets a kiosk write a fingerprint. Were this open, the consent check would be decorative.
    const r = await owner.post('/api/shop/attendance/thumbs/enrol-code').send({ userId: staffId, finger: 'Right index' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/not yet agreed/i);
  });
});

describe('once the person has agreed', () => {
  it('records who agreed, when, which wording and who witnessed it', async () => {
    const r = await owner.post('/api/shop/attendance/consents').send({ userId: staffId });
    expect(r.status).toBe(200);
    expect(r.body.name).toBeTruthy();

    const [row] = await query('SELECT * FROM attendance_consents WHERE user_id = $1 AND withdrawn_at IS NULL', [staffId]);
    expect(row.notice_version).toBe(THUMB_NOTICE_VERSION);
    expect(row.witnessed_by_name).toBeTruthy();
    expect(row.agreed_at).toBeTruthy();
  });

  it('lets the fingerprint be registered', async () => {
    const r = await owner.post('/api/shop/attendance/thumbs/scan').send({
      userId: staffId, finger: 'Right index', templates: ['A'.repeat(60), 'B'.repeat(60)],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.samples).toBe(2);
    const stored = await thumbsOf(staffId);
    expect(stored.length).toBe(2);
    // Stored sealed, never in the clear -- checked here because this is the moment it is written.
    expect(stored.every((t) => t.template !== null)).toBe(true);
    expect(stored.every((t) => !String(t.template).includes('AAAA'))).toBe(true);
  });

  it('does not record a second live agreement for the same person', async () => {
    const again = await owner.post('/api/shop/attendance/consents').send({ userId: staffId });
    expect(again.status).toBe(200);
    expect(again.body.alreadyAgreed).toBe(true);
    const rows = await query('SELECT 1 FROM attendance_consents WHERE user_id = $1 AND withdrawn_at IS NULL', [staffId]);
    expect(rows).toHaveLength(1);
  });
});

describe('taking the agreement back', () => {
  it('deletes the stored fingerprints, rather than hiding them', async () => {
    const before = await thumbsOf(staffId);
    expect(before.filter((t) => !t.removed_at).length).toBeGreaterThan(0);

    const r = await owner.post('/api/shop/attendance/consents/' + staffId + '/withdraw').send({ note: 'Asked to be taken off.' });
    expect(r.status).toBe(200);
    expect(r.body.fingerprintsDeleted).toBeGreaterThan(0);

    // The numbers are gone from every row. A withdrawal that leaves them on the server is not a withdrawal.
    const after = await thumbsOf(staffId);
    expect(after.every((t) => t.template === null)).toBe(true);
    expect(after.every((t) => t.removed_at !== null)).toBe(true);
  });

  it('keeps the record that consent was given and then withdrawn', async () => {
    const rows = await query('SELECT withdrawn_at, withdrawn_note FROM attendance_consents WHERE user_id = $1 ORDER BY created_at DESC', [staffId]);
    // The shop has to be able to show both halves: that it asked, and that it honoured the withdrawal.
    expect(rows[0].withdrawn_at).toBeTruthy();
    expect(rows[0].withdrawn_note).toMatch(/taken off/i);
    expect(await query('SELECT 1 FROM attendance_consents WHERE user_id = $1 AND withdrawn_at IS NULL', [staffId])).toHaveLength(0);
  });

  it('blocks registering again until the person agrees afresh', async () => {
    const r = await owner.post('/api/shop/attendance/thumbs/scan').send({
      userId: staffId, finger: 'Right index', templates: ['C'.repeat(60)],
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/not yet agreed/i);
  });

  it('refuses to withdraw an agreement that is not there', async () => {
    const r = await owner.post('/api/shop/attendance/consents/' + staffId + '/withdraw').send({ note: '' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/no agreement on record/i);
  });

  it('is not something a salesperson can do to someone else', async () => {
    const sales = await login('sales@shop.com', 'sales123');
    expect((await sales.get('/api/shop/attendance/consents')).status).toBe(404);
    expect((await sales.post('/api/shop/attendance/consents').send({ userId: staffId })).status).toBe(404);
    expect((await sales.post('/api/shop/attendance/consents/' + staffId + '/withdraw').send({})).status).toBe(404);
  });
});

describe('people who leave', () => {
  it('has their stored fingerprints deleted, as the notice promises', async () => {
    await owner.post('/api/shop/attendance/consents').send({ userId: staffId });
    await owner.post('/api/shop/attendance/thumbs/scan').send({ userId: staffId, finger: 'Right index', templates: ['D'.repeat(60)] });
    expect((await thumbsOf(staffId)).some((t) => t.template !== null)).toBe(true);

    // They leave. Attendance history is theirs and the shop's to keep; the fingerprint is not.
    await query('UPDATE users SET active = false WHERE id = $1', [staffId]);
    const r = await owner.get('/api/shop/attendance/consents');
    expect(r.status).toBe(200);
    expect((await thumbsOf(staffId)).every((t) => t.template === null)).toBe(true);
    await query('UPDATE users SET active = true WHERE id = $1', [staffId]);
  });
});

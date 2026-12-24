import crypto from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { agreeFingerprints, app, freshDb, login } from './helpers';
import { query } from '../src/db';
import { punchTime, lateNote, PUNCH_PAST_MS } from '../src/services/punchTime';

/**
 * Punches a device held because there was no internet. What matters for pay: a held punch counts for the day it was
 * made on, the same punch sent twice is saved once, and nobody can book time that did not happen.
 */
let shopId = '';
const kiosk = (key: string) => ({
  post: (u: string, b: object) => request(app).post(`/api/kiosk${u}`).set('X-Kiosk-Key', key).set('X-Requested-With', 'ledgerly').send(b),
});
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/**
 * An attendance day is an IST day, and IST midnight falls at 18:30 UTC. A test that says "five hours ago" and
 * "one hour ago" therefore straddles two attendance days whenever the suite happens to run between 18:30 and
 * 23:30 UTC -- which made these tests pass all morning and fail every evening, including on CI. Pinning the
 * clock to the middle of an IST day takes the time of the run out of it; what the tests check is unchanged.
 */
const MIDDAY_IST = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), 12, 0, 0));
};
const holdClock = () => { beforeAll(() => { vi.setSystemTime(MIDDAY_IST()); }); afterAll(() => { vi.useRealTimers(); }); };

beforeAll(async () => {
  await freshDb();
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  await query("UPDATE shops SET attendance_method = 'manual' WHERE id = $1", [shopId]);
  // See thumbConsent.test.ts: a fingerprint cannot be stored without the person's recorded agreement. These
  // tests are about held punches and sealing, so the agreements are recorded up front.
  await agreeFingerprints(await login('owner@shop.com', 'owner123'));
});
afterEach(() => vi.unstubAllGlobals());

describe('working out when a held punch happened', () => {
  it('a punch with no time on it is happening now', () => {
    const p = punchTime(undefined);
    expect(p.late).toBe(false);
    expect(p.delayMin).toBe(0);
    expect(Math.abs(p.at.getTime() - Date.now())).toBeLessThan(2000);
    expect(lateNote(p)).toBe('');
  });

  it('a punch made minutes ago keeps its own time and is flagged late', () => {
    const made = ago(90 * 60_000);
    const p = punchTime(made);
    expect(p.late).toBe(true);
    expect(p.at.toISOString()).toBe(made);
    expect(p.delayMin).toBe(90);
    expect(lateNote(p)).toContain('1 hour(s) later');
  });

  it('a few seconds of delay is still a live punch, not a late one', () => {
    const p = punchTime(ago(20_000));
    expect(p.late).toBe(false);
    // A live punch is stamped on arrival, so a slightly slow device cannot shave seconds off a shift.
    expect(Math.abs(p.at.getTime() - Date.now())).toBeLessThan(2000);
  });

  it('refuses a time in the future, so nobody can book tomorrow’s shift', () => {
    expect(() => punchTime(new Date(Date.now() + 60 * 60_000).toISOString())).toThrow(/clock is ahead/i);
  });

  it('allows a little clock drift on a device that runs fast', () => {
    expect(punchTime(new Date(Date.now() + 30_000).toISOString()).late).toBe(false);
  });

  it('refuses a punch older than a week, so a closed payroll month cannot be reopened', () => {
    expect(() => punchTime(ago(PUNCH_PAST_MS + 60_000))).toThrow(/more than a week old/i);
    expect(punchTime(ago(PUNCH_PAST_MS - 60 * 60_000)).late).toBe(true);
  });

  it('refuses a time that is not a time', () => {
    expect(() => punchTime('yesterday morning')).toThrow(/usable time/i);
  });
});

describe('a staff member’s phone sends the punches it was holding', () => {
  holdClock();
  it('counts the punch for the day it was made on, flags it, and never saves it twice', async () => {
    const sales = await login('sales@shop.com', 'sales123');
    const madeAt = ago(3 * 60 * 60_000);
    const ref = `pn-${Date.now().toString(36)}-offline1`;
    const body = { kind: 'in', lat: 13.08, lng: 80.27, accuracy: 10, clientRef: ref, madeAt };

    const first = await sales.post('/api/shop/attendance/mark').send(body);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(new Date(first.body.at).toISOString()).toBe(madeAt);
    expect(first.body.late).toBe(true);
    expect(first.body.note).toMatch(/no internet at the time/i);

    // The reply was lost and the device sent it again: the same mark comes back, and there is still only one.
    const again = await sales.post('/api/shop/attendance/mark').send(body);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    const rows = await query('SELECT id, late_sync, sent_at FROM attendance_marks WHERE shop_id = $1 AND client_ref = $2', [shopId, ref]);
    expect(rows).toHaveLength(1);
    expect(rows[0].late_sync).toBe(true);
    expect(rows[0].sent_at).not.toBeNull();
  });

  it('a check-out held with the check-in closes the same day, in the order they were made', async () => {
    const acct = await login('accounts@shop.com', 'accounts123');
    const inAt = ago(5 * 60 * 60_000);
    const outAt = ago(60 * 60_000);
    const a = await acct.post('/api/shop/attendance/mark').send({ kind: 'in', lat: 13.08, lng: 80.27, clientRef: 'pn-held-in-aaa', madeAt: inAt });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const b = await acct.post('/api/shop/attendance/mark').send({ kind: 'out', lat: 13.08, lng: 80.27, clientRef: 'pn-held-out-aaa', madeAt: outAt });
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(a.body.day).toBe(b.body.day);
    expect(new Date(b.body.at).getTime()).toBeGreaterThan(new Date(a.body.at).getTime());
    // The register reads it as a day worked, not as two check-ins.
    const owner = await login('owner@shop.com', 'owner123');
    const reg = await owner.get(`/api/shop/attendance/day?date=${a.body.day}`);
    expect(reg.status, JSON.stringify(reg.body)).toBe(200);
    const me = (reg.body.people as Array<{ name: string; marks: Array<{ kind: string }>; minutes: number; open: boolean }>)
      .find((p) => p.marks.some((m2: any) => m2.id === a.body.id));
    expect(me, 'the held punches show on the register').toBeTruthy();
    expect(me!.marks.map((m) => m.kind)).toEqual(['in', 'out']);
    expect(me!.open).toBe(false);
    // Four hours between the two, counted from the times they were made at, not the time they arrived.
    expect(me!.minutes).toBeGreaterThan(200);
    expect(me!.minutes).toBeLessThan(280);
  });

  it('refuses a punch the device dated in the future', async () => {
    const wh = await login('warehouse@shop.com', 'warehouse123');
    const r = await wh.post('/api/shop/attendance/mark').send({ kind: 'in', lat: 13.08, lng: 80.27, clientRef: 'pn-future-aaa', madeAt: new Date(Date.now() + 3 * 60 * 60_000).toISOString() });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/clock is ahead/i);
    expect(await query('SELECT 1 FROM attendance_marks WHERE shop_id = $1 AND client_ref = $2', [shopId, 'pn-future-aaa'])).toHaveLength(0);
  });

  it('an ordinary live punch is unchanged: no ref, no flag', async () => {
    const mgr = await login('manager@shop.com', 'manager123');
    const r = await mgr.post('/api/shop/attendance/mark').send({ kind: 'in', lat: 13.08, lng: 80.27 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.late).toBe(false);
    expect(Math.abs(new Date(r.body.at).getTime() - Date.now())).toBeLessThan(5000);
  });
});

describe('the shop tablet sends the punches it was holding', () => {
  holdClock();
  let key = '';
  let salesId = '';
  beforeAll(async () => {
    const owner = await login('owner@shop.com', 'owner123');
    key = (await owner.post('/api/shop/attendance/kiosks').send({ label: 'Counter tablet' })).body.key;
    salesId = (await query("SELECT id FROM users WHERE email = 'warehouse@shop.com'"))[0].id;
    await owner.post('/api/shop/attendance/thumbs').send({ userId: salesId, scannerId: '42', finger: 'Right thumb' });
    await query("UPDATE shops SET attendance_sms = false WHERE id = $1", [shopId]).catch(() => undefined);
  });

  it('keeps the time the finger was read at and punches once however often it is sent', async () => {
    const madeAt = ago(4 * 60 * 60_000);
    const ref = 'pn-kiosk-held-aaa';
    const first = await kiosk(key).post('/punch', { scannerId: '42', clientRef: ref, madeAt });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(new Date(first.body.at).toISOString()).toBe(madeAt);
    expect(first.body.late).toBe(true);

    const again = await kiosk(key).post('/punch', { scannerId: '42', clientRef: ref, madeAt });
    expect(again.status).toBe(200);
    expect(again.body.name).toBe(first.body.name);
    expect(again.body.kind).toBe(first.body.kind);
    const rows = await query('SELECT id FROM attendance_marks WHERE shop_id = $1 AND client_ref = $2', [shopId, ref]);
    expect(rows).toHaveLength(1);
  });

  it('the next held punch flips the person out, because it follows the one before it', async () => {
    const r = await kiosk(key).post('/punch', { scannerId: '42', clientRef: 'pn-kiosk-held-bbb', madeAt: ago(60 * 60_000) });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.kind).toBe('out');
    expect(r.body.workedMin).toBeGreaterThan(150);
  });

  it('refuses a punch the tablet dated in the future', async () => {
    const r = await kiosk(key).post('/punch', { scannerId: '42', clientRef: 'pn-kiosk-future', madeAt: new Date(Date.now() + 3 * 60 * 60_000).toISOString() });
    expect(r.status).toBe(400);
  });
});

describe('registering a finger from the owner’s own screen', () => {
  let saved = '';
  beforeAll(async () => {
    const { config } = await import('../src/config');
    saved = config.biometricKey;
    config.biometricKey = crypto.randomBytes(32).toString('hex');
  });

  it('says what is wrong when the server has no fingerprint key, instead of "something went wrong"', async () => {
    const { config } = await import('../src/config');
    const had = config.biometricKey;
    config.biometricKey = '';
    const owner = await login('owner@shop.com', 'owner123');
    const id = (await query("SELECT id FROM users WHERE email = 'manager@shop.com'"))[0].id;
    const r = await owner.post('/api/shop/attendance/thumbs/scan').send({ userId: id, template: Buffer.from('a-fake-iso-template-long-enough').toString('base64') });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/fingerprint key/i);
    config.biometricKey = had;
  });

  it('seals the template, needs no code, and refuses someone else’s finger to a plain role', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const mgrId = (await query("SELECT id FROM users WHERE email = 'manager@shop.com'"))[0].id;
    const tpl = Buffer.from('a-fake-iso-template-long-enough-to-be-real').toString('base64');

    const r = await owner.post('/api/shop/attendance/thumbs/scan').send({ userId: mgrId, finger: 'Right thumb', template: tpl, quality: 66 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const row = (await query('SELECT template, template_v, scanner_id FROM attendance_thumbs WHERE id = $1', [r.body.id]))[0];
    // Sealed, not the bytes we sent, and no scanner ID needed.
    expect(String(row.scanner_id)).toMatch(/^T\d{6}$/);
    expect(row.template_v).toBe(1);
    expect(Buffer.from(row.template).includes(Buffer.from('a-fake-iso-template'))).toBe(false);

    const sales = await login('sales@shop.com', 'sales123');
    const theirs = await sales.post('/api/shop/attendance/thumbs/scan').send({ userId: mgrId, template: tpl });
    expect(theirs.status).toBe(403);
    // Their own is fine without any permission.
    const mine = (await query("SELECT id FROM users WHERE email = 'sales@shop.com'"))[0].id;
    expect((await sales.post('/api/shop/attendance/thumbs/scan').send({ userId: mine, template: tpl })).status).toBe(200);
  });

  it('puts the key back for the rest of the suite', async () => {
    const { config } = await import('../src/config');
    config.biometricKey = saved || config.biometricKey;
    expect(true).toBe(true);
  });

  it('refuses a template that is not one', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const id = (await query("SELECT id FROM users WHERE email = 'accounts@shop.com'"))[0].id;
    expect((await owner.post('/api/shop/attendance/thumbs/scan').send({ userId: id, template: 'short' })).status).toBe(400);
  });
});

describe('the thumb-scanner-only check-in method', () => {
  it('asks for no selfie and no location, but will not take a punch without a finger', async () => {
    await query("UPDATE shops SET attendance_method = 'thumb' WHERE id = $1", [shopId]);
    const sales = await login('sales@shop.com', 'sales123');
    const me = await sales.get('/api/shop/attendance/me');
    expect(me.body.needs.selfie).toBe(false);
    expect(me.body.needs.biometric).toBe(false);
    expect(me.body.needs.fingerprint).toBe(true);
    // The whole point of choosing the scanner: a tap with no reading behind it is refused by the server,
    // whatever the page sends.
    // No kind: the server works out in/out itself, so this asserts the fingerprint gate whatever the
    // earlier tests left on this day.
    const r = await sales.post('/api/shop/attendance/mark').send({});
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    expect(r.body.code).toBe('fingerprint_required');
    await query("UPDATE shops SET attendance_method = 'manual' WHERE id = $1", [shopId]);
  });
});

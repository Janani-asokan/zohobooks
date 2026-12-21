/*
 * Pairing a scanner computer, and what a paired computer is allowed to prove.
 *
 * The rule under test is the one the whole fingerprint feature rests on: the server must never take a page's word
 * for a fingerprint. attendance.test.ts covers the punch itself being refused without a signature; this file
 * covers the pairing that makes a signature possible — the six-digit code being single-use and short-lived, the
 * secret going to the connector and not to the browser, and the owner being able to take a computer away again.
 */
import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, freshDb, login } from './helpers';
import { query } from '../src/db';
import { config } from '../src/config';
import { checkSignature, sign, SIGNATURE_WINDOW_MS } from '../src/services/connector';

let shopId = '';
const pair = (code: string) => request(app).post('/api/kiosk/pair').set('X-Requested-With', 'ledgerly').send({ code });

beforeAll(async () => {
  if (!config.biometricKey.trim()) config.biometricKey = crypto.randomBytes(32).toString('hex');
  await freshDb();
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
});

describe('pairing a scanner computer', () => {
  it('hands the secret to the connector, once, and only for a fresh code', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const made = await owner.post('/api/shop/attendance/connectors/code').send({ label: 'Front desk PC' });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(made.body.code).toMatch(/^[0-9]{6}$/);

    const got = await pair(made.body.code);
    expect(got.status, JSON.stringify(got.body)).toBe(200);
    expect(got.body.connectorId).toMatch(/^[0-9a-f-]{36}$/);
    expect(got.body.secret).toMatch(/^[0-9a-f]{64}$/);

    // One use only: a code read over somebody's shoulder is worthless a second time.
    expect((await pair(made.body.code)).status).toBe(404);

    // The key is never stored where a database dump would give it away.
    const [row] = await query('SELECT secret, secret_v FROM attendance_connectors WHERE id = $1', [got.body.connectorId]);
    expect(Number(row.secret_v)).toBe(1);
    expect((row.secret as Buffer).includes(Buffer.from(got.body.secret, 'hex'))).toBe(false);

    // And it signs what the server expects it to sign.
    const hash = 'a'.repeat(64);
    const ts = Date.now();
    const secret = Buffer.from(got.body.secret, 'hex');
    const ok = await checkSignature(shopId, { serial: '11317173', hash, ts, connectorId: got.body.connectorId, sig: sign(secret, { connectorId: got.body.connectorId, serial: '11317173', hash, ts }) });
    expect(ok).toMatchObject({ verified: true, connectorId: got.body.connectorId });
  });

  it('refuses a code that has run out of time, and a code nobody made', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const made = await owner.post('/api/shop/attendance/connectors/code').send({ label: 'Stale PC' });
    await query("UPDATE attendance_pair_codes SET expires_at = now() - interval '1 minute' WHERE code = $1", [made.body.code]);
    const late = await pair(made.body.code);
    expect(late.status).toBe(404);
    expect(late.body.error).toMatch(/15 minutes|already used|wrong/i);
    expect((await pair('000000')).status).toBe(404);
    expect((await pair('12345')).status).toBe(400);
  });

  it('is the owner’s to make and to take away, and nobody else’s', async () => {
    const sales = await login('sales@shop.com', 'sales123');
    expect((await sales.post('/api/shop/attendance/connectors/code').send({ label: 'Sneaky PC' })).status).toBe(403);
    expect((await sales.get('/api/shop/attendance/connectors')).status).toBe(403);

    const owner = await login('owner@shop.com', 'owner123');
    const made = await owner.post('/api/shop/attendance/connectors/code').send({ label: 'Back office PC' });
    const got = await pair(made.body.code);
    const list = await owner.get('/api/shop/attendance/connectors');
    expect(list.status).toBe(200);
    expect(list.body.map((c: { label: string }) => c.label)).toContain('Back office PC');

    expect((await owner.del(`/api/shop/attendance/connectors/${got.body.connectorId}`)).status).toBe(200);
    const after = await owner.get('/api/shop/attendance/connectors');
    expect(after.body.map((c: { id: string }) => c.id)).not.toContain(got.body.connectorId);
    // Removed means removed: its signature stops being proof immediately.
    const hash = 'b'.repeat(64); const ts = Date.now();
    const secret = Buffer.from(got.body.secret, 'hex');
    const gone = await checkSignature(shopId, { serial: 'x', hash, ts, connectorId: got.body.connectorId, sig: sign(secret, { connectorId: got.body.connectorId, serial: 'x', hash, ts }) });
    expect(gone.verified).toBe(false);
  });

  it('keeps the window short enough that a captured signature is no use later', () => {
    // Two minutes: long enough for a slow page on a shop's broadband, far too short to collect and reuse.
    expect(SIGNATURE_WINDOW_MS).toBeLessThanOrEqual(5 * 60_000);
  });
});

/*
 * The scan desk: one computer, a queue of staff, nobody signed in as themselves. What matters here is that the
 * desk can only name somebody by their finger — the endpoint punches *other people*, so an unsigned reading
 * would turn it into "tell me a name and I will mark them in".
 */
describe('the scan desk', () => {
  let shop = '';
  let conn: { id: string; secret: Buffer };
  let thumbId = '';
  let salesId = '';

  beforeAll(async () => {
    shop = shopId;
    const owner = await login('owner@shop.com', 'owner123');
    const made = await owner.post('/api/shop/attendance/connectors/code').send({ label: 'Desk PC' });
    const got = await pair(made.body.code);
    conn = { id: got.body.connectorId, secret: Buffer.from(got.body.secret, 'hex') };
    salesId = (await query("SELECT id FROM users WHERE email = 'sales@shop.com'"))[0].id;
    const [t] = await query(`INSERT INTO attendance_thumbs (shop_id, user_id, scanner_id, finger, template, template_v, enrol_group)
        VALUES ($1,$2,'desk-1','Right thumb',$3,0,gen_random_uuid()) RETURNING id`, [shop, salesId, Buffer.from('iso-template-bytes')]);
    thumbId = t.id;
    await query('UPDATE shops SET punch_debounce_seconds = 0 WHERE id = $1', [shop]);
    await query('DELETE FROM attendance_marks WHERE shop_id = $1', [shop]);
  });

  const read = (hash: string) => {
    const ts = Date.now();
    return { serial: '11317173', model: 'MFS100', quality: 70, hash, connectorId: conn.id, ts, sig: sign(conn.secret, { connectorId: conn.id, serial: '11317173', hash, ts }) };
  };

  it('hands the desk the shop’s enrolled fingers, and only to a role that may run it', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const d = await owner.get('/api/shop/attendance/desk');
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.templates.map((t: { thumbId: string }) => t.thumbId)).toContain(thumbId);
    expect(d.body.templates[0]).toHaveProperty('name');
    expect(d.body.people).toBeGreaterThan(0);

    const sales = await login('sales@shop.com', 'sales123');
    expect((await sales.get('/api/shop/attendance/desk')).status).toBe(403);
  });

  it('punches whoever’s finger it is, in then out, without anyone signing in as them', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const first = await owner.post('/api/shop/attendance/desk/punch').send({ thumbId, rd: read('1'.repeat(64)) });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ name: 'Vignesh R', kind: 'in', punches: 1 });

    const second = await owner.post('/api/shop/attendance/desk/punch').send({ thumbId, rd: read('2'.repeat(64)) });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    // The same finger again is a check-out, not a second check-in: nobody picks in or out.
    expect(second.body).toMatchObject({ kind: 'out', punches: 2 });

    const third = await owner.post('/api/shop/attendance/desk/punch').send({ thumbId, rd: read('3'.repeat(64)) });
    expect(third.body).toMatchObject({ kind: 'in', punches: 3 });

    // Every one of them is recorded as a proved fingerprint punch for that person, not for the owner.
    const marks = await query('SELECT user_id, method, rd_verified, connector_id FROM attendance_marks WHERE shop_id = $1 ORDER BY at', [shop]);
    expect(marks).toHaveLength(3);
    for (const m of marks) {
      expect(m.user_id).toBe(salesId);
      expect(m.method).toBe('thumb');
      expect(m.rd_verified).toBe(true);
      expect(m.connector_id).toBe(conn.id);
    }
  });

  it('refuses an unsigned or reused reading, and an unknown finger', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const plain = await owner.post('/api/shop/attendance/desk/punch').send({ thumbId, rd: { serial: 'x', model: 'MFS100', quality: 70, hash: '4'.repeat(64) } });
    expect(plain.status).toBe(400);
    expect(plain.body.code).toBe('reading_unverified');

    const again = await owner.post('/api/shop/attendance/desk/punch').send({ thumbId, rd: read('1'.repeat(64)) });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already been used/i);

    const nobody = await owner.post('/api/shop/attendance/desk/punch').send({ thumbId: '00000000-0000-4000-8000-000000000000', rd: read('5'.repeat(64)) });
    expect(nobody.status).toBe(404);
    expect(nobody.body.code).toBe('thumb_unknown');
  });

  it('treats a second touch inside the shop’s window as the same touch', async () => {
    await query('UPDATE shops SET punch_debounce_seconds = 60 WHERE id = $1', [shop]);
    const owner = await login('owner@shop.com', 'owner123');
    const r = await owner.post('/api/shop/attendance/desk/punch').send({ thumbId, rd: read('6'.repeat(64)) });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/already punched/i);
    await query('UPDATE shops SET punch_debounce_seconds = 0 WHERE id = $1', [shop]);
  });
});

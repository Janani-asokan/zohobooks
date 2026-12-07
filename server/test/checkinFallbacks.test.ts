import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';

/**
 * The ways a check-in must still go through when the device can't do everything: a phone with its location switched
 * off, and a shop PC whose fingerprint comes from a registered scanner (Mantra MFS110 and the like) rather than from
 * the computer's own fingerprint reader. Also that the walkthroughs a person has seen stay with their login.
 */
const SELFIE = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(3000)]).toString('base64');
const SHOP = { lat: 13.0827, lng: 80.2707 };
const scan = (serial = 'MFS110-9001') => ({ serial, model: 'MFS110', quality: 72, hash: crypto.randomBytes(32).toString('hex') });

let shopId = '';
const setLevel = async (level: string) => {
  const r = await query("UPDATE shop_features SET level = $2 WHERE shop_id = $1 AND feature_key = 'attendance' AND status = 'active' RETURNING id", [shopId, level]);
  if (!r.length) {
    await query(`INSERT INTO shop_features (shop_id, feature_key, level, status, source, starts_on, monthly_price, decided_by)
      VALUES ($1, 'attendance', $2, 'active', 'paid', current_date, 0, 'test')`, [shopId, level]);
  }
};

beforeAll(async () => {
  await freshDb();
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  await query("DELETE FROM shop_features WHERE shop_id = $1 AND feature_key = 'attendance'", [shopId]);
  await setLevel('biometric');
});

describe('check-in when the device can’t do everything', () => {
  let sales: Awaited<ReturnType<typeof login>>;
  beforeAll(async () => { sales = await login('sales@shop.com', 'sales123'); });

  it('refuses a check-in with no location and no reason, and records the reason when there is one', async () => {
    const no = await sales.post('/api/shop/attendance/mark').send({ kind: 'in', selfie: SELFIE, rd: scan() });
    expect(no.status, JSON.stringify(no.body)).toBe(400);
    expect(no.body.error).toMatch(/location/i);

    const r = await sales.post('/api/shop/attendance/mark').send({ kind: 'in', selfie: SELFIE, rd: scan(), noLocation: 'Location is switched off' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ lat: null, lng: null, distanceM: null, outside: false });
    expect(r.body.note).toMatch(/No location: Location is switched off/);
    await sales.post('/api/shop/attendance/mark').send({ kind: 'out', ...SHOP, selfie: SELFIE, rd: scan() });
  });

  it('takes a registered-scanner reading in place of the device’s own fingerprint, and never the same reading twice', async () => {
    // Without the scanner and without a device key, the top level still asks for a fingerprint.
    expect((await sales.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP, selfie: SELFIE })).body.error).toMatch(/fingerprint/i);

    const one = scan();
    const r = await sales.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP, accuracy: 9, selfie: SELFIE, rd: one });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ kind: 'in', method: 'rd', hasSelfie: true });
    expect(r.body.note).toMatch(/Scanner MFS110 \(MFS110-9001\)/);
    expect((await query('SELECT rd_serial, rd_hash FROM attendance_marks WHERE id = $1', [r.body.id]))[0])
      .toMatchObject({ rd_serial: 'MFS110-9001', rd_hash: one.hash });

    // The same reading sent again (copied off the network, or a replayed capture) is refused.
    const again = await sales.post('/api/shop/attendance/mark').send({ kind: 'out', ...SHOP, selfie: SELFIE, rd: one });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already been used/i);
    expect((await sales.post('/api/shop/attendance/mark').send({ kind: 'out', ...SHOP, selfie: SELFIE, rd: scan() })).status).toBe(200);
  });

  it('rejects a reading that isn’t a real fingerprint of a capture', async () => {
    const bad = await sales.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP, selfie: SELFIE, rd: { ...scan(), hash: 'not-a-hash' } });
    expect(bad.status).toBe(400);
  });
});

describe('walkthroughs stay seen', () => {
  it('keeps the list with the login, not the browser, and “show help tips again” clears it', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    expect((await owner.get('/api/auth/me')).body.user.seenGuides).toEqual([]);

    await owner.post('/api/auth/guides/seen').send({ id: 'start' });
    const twice = await owner.post('/api/auth/guides/seen').send({ id: 'start' });
    expect(twice.body.seenGuides).toEqual(['start']); // asking twice doesn't list it twice
    await owner.post('/api/auth/guides/seen').send({ id: 'invoices' });

    // A second sign-in, as on another computer, already knows both.
    const other = await login('owner@shop.com', 'owner123');
    expect((await other.get('/api/auth/me')).body.user.seenGuides.sort()).toEqual(['invoices', 'start']);

    expect((await owner.post('/api/auth/guides/seen').send({ reset: true })).body.seenGuides).toEqual([]);
    expect((await other.get('/api/auth/me')).body.user.seenGuides).toEqual([]);
  });
});

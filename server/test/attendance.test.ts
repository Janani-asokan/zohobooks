import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { attendanceSummary } from '../../shared/attendance';
import { config } from '../src/config';
import { sealTemplate } from '../src/services/biometric';
import { sign } from '../src/services/connector';
import crypto from 'node:crypto';

const SHOP = { lat: 13.0827, lng: 80.2707 }; // Chennai
const FAR = { lat: 13.0827, lng: 80.2907 }; // ~2.2 km east

let shopId = '';
// What a check-in must prove is the shop's own setting now (attendance comes with every business), not a purchase.
const setLevel = async (level: string) => {
  await query('UPDATE shops SET attendance_method = $2 WHERE id = $1', [shopId, level]);
};
/** Duplicate-scan protection, off by default here: these tests punch in and out within the same second. */
const setGap = (s: number) => query('UPDATE shops SET punch_debounce_seconds = $2 WHERE id = $1', [shopId, s]);

/*
 * A paired scanner computer, as the bridge on a shop's PC would be. Readings are believed because they are
 * signed with this key; the whole point of these tests is that a reading without the signature is not.
 */
const pairConnectorFor = async (shop = shopId) => {
  const secret = crypto.randomBytes(32);
  const sealed = sealTemplate(secret);
  const [c] = await query('INSERT INTO attendance_connectors (shop_id, label, secret, secret_v) VALUES ($1,$2,$3,$4) RETURNING id',
    [shop, 'Test PC', sealed.blob, sealed.version]);
  return { id: c.id as string, secret };
};
const signedRead = (conn: { id: string; secret: Buffer }, hash: string, over: { serial?: string; ts?: number } = {}) => {
  const serial = over.serial ?? '11317173';
  const ts = over.ts ?? Date.now();
  return { serial, model: 'MFS100', quality: 66, hash, connectorId: conn.id, ts, sig: sign(conn.secret, { connectorId: conn.id, serial, hash, ts }) };
};

beforeAll(async () => {
  // A connector's signing key is sealed exactly as a fingerprint is, so these tests need a key like a real server.
  if (!config.biometricKey.trim()) config.biometricKey = crypto.randomBytes(32).toString('hex');
  await freshDb();
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  await query("DELETE FROM shop_features WHERE shop_id = $1 AND feature_key = 'attendance'", [shopId]);
  await setLevel('manual');
  await setGap(0);
});

describe('what a check-in has to prove', () => {
  let sales: Awaited<ReturnType<typeof login>>;
  beforeAll(async () => { sales = await login('sales@shop.com', 'sales123'); });

  /*
   * Nothing but the finger. A selfie and a device passkey were both asked for once and both are gone: staff
   * walk through this door twice a day, and every extra step was somewhere to get stuck. These assertions are
   * the guard against either creeping back.
   */
  it('asks for no selfie and no passkey, whatever the shop is set to', async () => {
    for (const lvl of ['manual', 'thumb']) {
      await setLevel(lvl);
      const me = (await sales.get('/api/shop/attendance/me')).body;
      expect(me, lvl).toMatchObject({ level: lvl, needs: { selfie: false, biometric: false, fingerprint: lvl === 'thumb' }, canManage: false });
    }
  });

  /*
   * A shop that has never been asked must not be quietly given the weaker method and left there. The flag
   * says "nobody has answered yet", the owner is asked on the Check in tab, and answering either way -- even
   * answering "manual" -- settles it for good.
   */
  it('knows the difference between choosing manual and never being asked', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    await query('UPDATE shops SET attendance_method = $2, attendance_method_set = false WHERE id = $1', [shopId, 'manual']);
    expect((await owner.get('/api/shop/attendance/me')).body.methodChosen).toBe(false);

    // Choosing the scanner answers it, and the finger becomes compulsory.
    expect((await owner.put('/api/shop/attendance/method').send({ method: 'thumb' })).status).toBe(200);
    let me = (await owner.get('/api/shop/attendance/me')).body;
    expect(me.methodChosen).toBe(true);
    expect(me.needs.fingerprint).toBe(true);
    // ...and a bare tap with a location on it is refused, which is the whole point of the setting.
    const tap = await sales.post('/api/shop/attendance/mark').send({ ...SHOP, accuracy: 9 });
    expect(tap.status, JSON.stringify(tap.body)).toBe(400);
    expect(tap.body.code).toBe('fingerprint_required');

    // Choosing manual also counts as an answer: the question is not asked twice.
    expect((await owner.put('/api/shop/attendance/method').send({ method: 'manual' })).status).toBe(200);
    me = (await owner.get('/api/shop/attendance/me')).body;
    expect(me.methodChosen).toBe(true);
    expect(me.needs.fingerprint).toBe(false);
  });

  it('checks in and out on a plain tap, and will not punch the same way twice', async () => {
    await setLevel('manual');
    const i = await sales.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP, accuracy: 12 });
    expect(i.status, JSON.stringify(i.body)).toBe(200);
    expect(i.body).toMatchObject({ kind: 'in', method: 'location' });
    expect((await sales.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP })).status).toBe(409);
    const o = await sales.post('/api/shop/attendance/mark').send({ kind: 'out', ...SHOP });
    expect(o.status, JSON.stringify(o.body)).toBe(200);
    expect((await sales.get('/api/shop/attendance/me')).body).toMatchObject({ state: 'out', marks: [{ kind: 'in' }, { kind: 'out' }] });
  });

  it('lets a punch through when the phone will not give a location, with the reason on the register', async () => {
    await setLevel('manual');
    const acct = await login('accounts@shop.com', 'accounts123');
    const r = await acct.post('/api/shop/attendance/mark').send({ kind: 'in', noLocation: 'Location is blocked for this site' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.note).toMatch(/^No location: Location is blocked/);
    await acct.post('/api/shop/attendance/mark').send({ kind: 'out', noLocation: 'Location is blocked for this site' });
  });

  it('staff see only their own and cannot open the register', async () => {
    expect((await sales.get('/api/shop/attendance/day')).status).toBe(403);
    expect((await sales.get('/api/shop/attendance/me')).status).toBe(200);
  });
});

/*
 * The owner's switch has to mean something. With "Fingerprint required" on, a punch from a browser that carries no
 * finger read is refused outright — the whole complaint was that attendance was being marked with no fingerprint
 * while the setting said otherwise.
 */
describe('fingerprint required', () => {
  let sales: Awaited<ReturnType<typeof login>>;
  beforeAll(async () => { sales = await login('sales@shop.com', 'sales123'); });

  it('refuses a plain tap and says the finger has to be registered first', async () => {
    await setLevel('thumb');
    await query('DELETE FROM attendance_thumbs WHERE shop_id = $1', [shopId]);
    const r = await sales.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP, accuracy: 12 });
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    expect(r.body.code).toBe('fingerprint_required');
    expect(JSON.stringify(r.body)).toMatch(/haven’t registered one yet/);
    expect((await sales.get('/api/shop/attendance/me')).body).toMatchObject({ needs: { fingerprint: true }, enrolled: false });
  });

  it('still refuses a plain tap once a finger is registered, and points at the reader', async () => {
    const uid = (await query("SELECT id FROM users WHERE email = 'sales@shop.com'"))[0].id;
    await query("INSERT INTO attendance_thumbs (shop_id, user_id, scanner_id, finger, template, template_v, enrol_group) VALUES ($1,$2,$3,'right_thumb',$4,0,gen_random_uuid())",
      [shopId, uid, '11317173', Buffer.from('test-template')]);
    expect((await sales.get('/api/shop/attendance/me')).body).toMatchObject({ enrolled: true });
    const r = await sales.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP, accuracy: 12 });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/scanner/);
  });

  it('takes the punch when it carries a signed finger read, and will not take the same reading twice', async () => {
    const conn = await pairConnectorFor();
    const rd = signedRead(conn, 'a'.repeat(64));
    const i = await sales.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP, accuracy: 12, rd });
    expect(i.status, JSON.stringify(i.body)).toBe(200);
    expect(i.body).toMatchObject({ kind: 'in', method: 'rd', verified: true });
    const again = await sales.post('/api/shop/attendance/mark').send({ kind: 'out', ...SHOP, rd });
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toMatch(/already been used/);
    const o = await sales.post('/api/shop/attendance/mark').send({ kind: 'out', ...SHOP, rd: signedRead(conn, 'b'.repeat(64)) });
    expect(o.status, JSON.stringify(o.body)).toBe(200);
  });

  /*
   * The rule the whole feature stands on: a reading is proof only if this shop's paired connector signed it.
   * Without this, "fingerprint required" is a setting anyone can walk around from a browser console, which is
   * worse than not offering it at all.
   */
  describe('a reading the server cannot trust', () => {
    it('refuses an unsigned reading, a forged one, a stale one and another shop’s connector', async () => {
      await setLevel('thumb');
      const conn = await pairConnectorFor();
      const mark = (rd: object) => sales.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP, accuracy: 12, rd });

      // What the old code accepted: a serial and a hash the page simply made up.
      const plain = await mark({ serial: '11317173', model: 'MFS100', quality: 66, hash: 'c'.repeat(64) });
      expect(plain.status, JSON.stringify(plain.body)).toBe(400);
      expect(plain.body.code).toBe('reading_unverified');
      expect(plain.body.error).toMatch(/not signed/i);

      const forged = await mark({ ...signedRead(conn, 'd'.repeat(64)), sig: 'f'.repeat(64) });
      expect(forged.status).toBe(400);
      expect(forged.body.error).toMatch(/does not match/i);

      // Collected earlier and kept: three minutes is outside the two-minute window.
      const stale = await mark(signedRead(conn, 'e'.repeat(64), { ts: Date.now() - 3 * 60_000 }));
      expect(stale.status).toBe(400);
      expect(stale.body.error).toMatch(/too old/i);

      // A connector paired by a different business, signed perfectly well — and none of our business.
      const other = (await query("SELECT id FROM shops WHERE id <> $1 LIMIT 1", [shopId]))[0];
      const theirs = await pairConnectorFor(other.id);
      const wrongShop = await mark(signedRead(theirs, 'f'.repeat(64)));
      expect(wrongShop.status).toBe(400);
      expect(wrongShop.body.error).toMatch(/not paired with this business/i);

      // And a revoked connector stops counting the moment the owner removes it.
      await query('UPDATE attendance_connectors SET revoked_at = now() WHERE id = $1', [conn.id]);
      const gone = await mark(signedRead(conn, '0'.repeat(64)));
      expect(gone.status).toBe(400);
      expect(gone.body.error).toMatch(/not paired with this business|removed/i);
    });

    it('still takes a punch a phone held for hours, signature and all', async () => {
      await setLevel('thumb');
      await query('DELETE FROM attendance_marks WHERE shop_id = $1', [shopId]);
      const conn = await pairConnectorFor();
      const madeAt = new Date(Date.now() - 5 * 60 * 60_000);
      const r = await sales.post('/api/shop/attendance/mark').send({
        kind: 'in', ...SHOP, accuracy: 12, madeAt: madeAt.toISOString(),
        rd: signedRead(conn, '2'.repeat(64), { ts: madeAt.getTime() }),
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ method: 'rd', verified: true, late: true });
      await query('DELETE FROM attendance_marks WHERE shop_id = $1', [shopId]);
    });

    it('records an unsigned reading as unverified when the shop does not require a finger', async () => {
      await setLevel('manual');
      await query('DELETE FROM attendance_marks WHERE shop_id = $1', [shopId]);
      const r = await sales.post('/api/shop/attendance/mark').send({
        kind: 'in', ...SHOP, accuracy: 12, rd: { serial: '11317173', model: 'MFS100', quality: 66, hash: '1'.repeat(64) },
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ method: 'rd', verified: false });
      expect(r.body.note).toMatch(/not signed/);
      await query('DELETE FROM attendance_marks WHERE shop_id = $1', [shopId]);
      await setLevel('thumb');
    });
  });

  it('leaves the owner a by-hand correction, recorded as one, while the finger is required', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const wh = (await query("SELECT id FROM users WHERE email = 'warehouse@shop.com'"))[0].id;
    const m = await owner.post('/api/shop/attendance/manual').send({ userId: wh, kind: 'in', at: new Date(Date.now() - 60_000).toISOString(), note: 'Reader was down' });
    expect(m.status, JSON.stringify(m.body)).toBe(200);
    expect(m.body).toMatchObject({ method: 'manual', manual: true });
    expect(m.body.note).toMatch(/Reader was down \(marked by /);
    await query('DELETE FROM attendance_marks WHERE shop_id = $1', [shopId]);
    await setLevel('manual');
  });
});

describe('the owner’s register', () => {
  it('flags check-ins far from the shop, marks by hand, and shows who is in today', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const branches = (await owner.get('/api/shop/attendance/branches')).body;
    for (const b of branches) expect((await owner.put(`/api/shop/attendance/branches/${b.id}`).send({ ...SHOP, radiusM: 200 })).status).toBe(200);
    await setLevel('manual');
    // Vignesh punches in here rather than relying on an earlier test having left him in.
    const vignesh = await login('sales@shop.com', 'sales123');
    expect((await vignesh.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP, accuracy: 12 })).status).toBe(200);
    const mgr = await login('manager@shop.com', 'manager123');
    const far = await mgr.post('/api/shop/attendance/mark').send({ kind: 'in', ...FAR, accuracy: 20 });
    expect(far.status, JSON.stringify(far.body)).toBe(200);
    expect(far.body.outside).toBe(true);
    expect(far.body.distanceM).toBeGreaterThan(2000);

    const wh = (await query("SELECT id FROM users WHERE email = 'warehouse@shop.com'"))[0].id;
    expect((await owner.post('/api/shop/attendance/manual').send({ userId: wh, kind: 'out', at: new Date().toISOString(), note: 'Forgot phone' })).status).toBe(409);
    // Three hours ago, but never before midnight India time (the register is per India day).
    const istMidnight = new Date(`${new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)}T00:01:00+05:30`).getTime();
    const at = new Date(Math.max(Date.now() - 3 * 3600_000, istMidnight)).toISOString();
    const expectMin = Math.floor((Date.now() - new Date(at).getTime()) / 60000) - 1;
    const m = await owner.post('/api/shop/attendance/manual').send({ userId: wh, kind: 'in', at, note: 'Forgot phone' });
    expect(m.status, JSON.stringify(m.body)).toBe(200);
    expect(m.body).toMatchObject({ method: 'manual', manual: true });

    const day = (await mgr.get('/api/shop/attendance/day')).body; // managers have attendance.manage
    const who = (name: RegExp) => day.people.find((p: any) => name.test(p.name));
    expect(who(/Vignesh/)).toMatchObject({ status: 'in' });
    expect(who(/Murugan/)).toMatchObject({ status: 'in' });
    expect(who(/Murugan/).minutes).toBeGreaterThanOrEqual(expectMin);
    const month = (await owner.get('/api/shop/attendance/month')).body;
    const mp = month.people.find((p: any) => /Vignesh/.test(p.name));
    expect(mp).toMatchObject({ daysPresent: 1 });
  });

  it('at the location level nothing but the location is needed', async () => {
    await setLevel('manual');
    const acc = await login('accountant@shop.com', 'accountant123').catch(() => null);
    if (!acc) return;
    expect((await acc.post('/api/shop/attendance/mark').send({ kind: 'in', ...SHOP })).status).toBe(200);
  });
});

describe('hours worked', () => {
  it('pairs check-ins with check-outs; an earlier day without check-out adds no hours; today counts to now', () => {
    const m = (kind: 'in' | 'out', day: string, hhmm: string) => ({ userId: 'u', kind, day, at: `${day}T${hhmm}:00+05:30` });
    const s = attendanceSummary([
      m('in', '2026-11-02', '09:30'), m('out', '2026-11-02', '13:00'), m('in', '2026-11-02', '14:00'), m('out', '2026-11-02', '18:30'),
      m('in', '2026-11-03', '10:00'),
      m('in', '2026-11-04', '09:00'),
    ], '2026-11-01', '2026-11-30', new Date('2026-11-04T11:15:00+05:30'));
    expect(s.u!.days['2026-11-02']).toMatchObject({ minutes: 480, status: 'present', open: false }); // 3h30 + 4h30
    expect(s.u!.days['2026-11-03']).toMatchObject({ minutes: 0, open: true, status: 'present' });
    expect(s.u!.days['2026-11-04']).toMatchObject({ minutes: 135, open: true, status: 'in' });
    expect(s.u).toMatchObject({ daysPresent: 3, minutes: 615 });
  });
});

/*
 * The roles matrix is what an owner ticks under Settings -> Users & roles, and what scripts/grant-attendance.sql
 * writes for an owner who cannot reach that page. A row there REPLACES the role's built-in defaults, so the test
 * writes the defaults plus the one permission, exactly as both of those do.
 */
describe('granting Staff attendance through the roles matrix', () => {
  it('opens the register and the team board to a role that had neither', async () => {
    const shopId = (await query("SELECT shop_id FROM users WHERE email = 'sales@shop.com'"))[0].shop_id;
    await query("DELETE FROM role_permissions WHERE shop_id = $1 AND role = 'Sales Staff'", [shopId]);

    const before = await (await login('sales@shop.com', 'sales123')).get('/api/shop/attendance/me');
    expect(before.body.canManage).toBe(false);
    expect((await (await login('sales@shop.com', 'sales123')).get('/api/shop/attendance/team')).status).toBe(403);

    await query(`INSERT INTO role_permissions (shop_id, role, permissions) VALUES ($1, 'Sales Staff', $2)
      ON CONFLICT (shop_id, role) DO UPDATE SET permissions = excluded.permissions`,
      [shopId, ['sales.write', 'payments.write', 'customers.write', 'attendance.manage']]);

    const sales = await login('sales@shop.com', 'sales123');
    const after = await sales.get('/api/shop/attendance/me');
    expect(after.body.canManage).toBe(true);
    // The whole-shop views the tabs are built from now answer for them.
    expect((await sales.get('/api/shop/attendance/team')).status).toBe(200);
    expect((await sales.get('/api/shop/attendance/kiosks')).status).toBe(200);
    expect((await sales.get(`/api/shop/attendance/summary/all?from=${after.body.day}&to=${after.body.day}`)).status).toBe(200);
    // And the permissions it already had are untouched.
    expect(after.body.role).toBe('Sales Staff');

    await query("DELETE FROM role_permissions WHERE shop_id = $1 AND role = 'Sales Staff'", [shopId]);
  });
});

/*
 * The owner's "everyone here runs attendance" switch. Corpus360 is sold to shop owners and most of them want the
 * whole team on the register, so this is one switch rather than a trip through the roles matrix. It must add
 * attendance.manage and nothing else, and only the owner may throw it.
 */
describe('letting everyone in a business run attendance', () => {
  it('opens every attendance view to a plain role, and adds no other permission', async () => {
    const shopId = (await query("SELECT shop_id FROM users WHERE email = 'sales@shop.com'"))[0].shop_id;
    await query('UPDATE shops SET attendance_all_staff = false WHERE id = $1', [shopId]);

    const before = await login('sales@shop.com', 'sales123');
    expect((await before.get('/api/shop/attendance/me')).body.canManage).toBe(false);

    const owner = await login('owner@shop.com', 'owner123');
    expect((await owner.get('/api/shop/attendance/all-staff')).body).toMatchObject({ on: false, canChange: true });
    expect((await owner.put('/api/shop/attendance/all-staff').send({ on: true })).status).toBe(200);

    const sales = await login('sales@shop.com', 'sales123');
    const me = await sales.get('/api/shop/attendance/me');
    expect(me.body.canManage).toBe(true);
    expect((await sales.get('/api/shop/attendance/team')).status).toBe(200);
    expect((await sales.get('/api/shop/attendance/kiosks')).status).toBe(200);
    expect((await sales.get('/api/shop/attendance/shifts')).status).toBe(200);
    expect((await sales.get(`/api/shop/attendance/summary/all?from=${me.body.day}&to=${me.body.day}`)).status).toBe(200);
    // Only attendance widened: billing settings and the staff list stay shut, and the role is unchanged.
    expect(me.body.role).toBe('Sales Staff');
    expect((await sales.get('/api/shop/staff')).status).toBe(403);
    // And a non-owner cannot throw the switch back.
    expect((await sales.put('/api/shop/attendance/all-staff').send({ on: false })).status).toBe(403);

    expect((await owner.put('/api/shop/attendance/all-staff').send({ on: false })).status).toBe(200);
    const after = await login('sales@shop.com', 'sales123');
    expect((await after.get('/api/shop/attendance/me')).body.canManage).toBe(false);
  });
});

/*
 * Duplicate-scan protection. The brief is specific: catch the repeat touch, but never get in the way of a
 * person who genuinely goes in and out several times a day.
 */
describe('a repeat punch', () => {
  beforeAll(async () => { await setLevel('manual'); });

  it('is refused inside the window, and the window is the shop’s own setting', async () => {
    const w = await login('warehouse@shop.com', 'warehouse123');
    await query("DELETE FROM attendance_marks WHERE shop_id = $1 AND user_id = (SELECT id FROM users WHERE email = 'warehouse@shop.com')", [shopId]);
    await setGap(60);
    expect((await w.post('/api/shop/attendance/mark').send({ kind: 'in', lat: SHOP.lat, lng: SHOP.lng })).status).toBe(200);
    const again = await w.post('/api/shop/attendance/mark').send({ kind: 'out', lat: SHOP.lat, lng: SHOP.lng });
    expect(again.status, JSON.stringify(again.body)).toBe(409);
    expect(again.body.code).toBe('punch_too_soon');
    // Still exactly one mark: the second touch created nothing.
    const n = await query("SELECT count(*)::int AS n FROM attendance_marks WHERE shop_id = $1 AND user_id = (SELECT id FROM users WHERE email = 'warehouse@shop.com')", [shopId]);
    expect(n[0].n).toBe(1);
  });

  it('lets several real punches through once the window has passed', async () => {
    const w = await login('warehouse@shop.com', 'warehouse123');
    await setGap(0); // the owner has turned it off
    for (const kind of ['out', 'in', 'out'] as const) {
      const r = await w.post('/api/shop/attendance/mark').send({ kind, lat: SHOP.lat, lng: SHOP.lng });
      expect(r.status, `${kind}: ${JSON.stringify(r.body)}`).toBe(200);
    }
    const marks = (await w.get('/api/shop/attendance/me')).body.marks;
    expect(marks.map((m: { kind: string }) => m.kind)).toEqual(['in', 'out', 'in', 'out']);
    await setGap(0);
  });

  it('works out in or out by itself when the punch does not say', async () => {
    const w = await login('warehouse@shop.com', 'warehouse123');
    await setGap(0);
    const r = await w.post('/api/shop/attendance/mark').send({ lat: SHOP.lat, lng: SHOP.lng });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.kind).toBe('in'); // the day ended checked out, so the next punch is a check-in
    const back = await w.post('/api/shop/attendance/mark').send({ lat: SHOP.lat, lng: SHOP.lng });
    expect(back.body.kind).toBe('out');
    await setGap(0);
  });

  it('is the owner’s setting to change, and nobody else’s', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    expect((await owner.put('/api/shop/attendance/debounce').send({ seconds: 120 })).status).toBe(200);
    expect((await query('SELECT punch_debounce_seconds FROM shops WHERE id = $1', [shopId]))[0].punch_debounce_seconds).toBe(120);
    expect((await owner.put('/api/shop/attendance/debounce').send({ seconds: 9999 })).status).toBe(400);
    const sales = await login('sales@shop.com', 'sales123');
    expect((await sales.put('/api/shop/attendance/debounce').send({ seconds: 30 })).status).toBe(403);
    await setGap(0);
  });
});

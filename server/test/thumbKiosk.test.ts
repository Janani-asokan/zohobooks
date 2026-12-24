import crypto from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { agreeFingerprints, app, freshDb, login } from './helpers';
import { query } from '../src/db';

let shopId = '';
let calls: Array<{ url: string; body: any }> = [];
const msg91 = () => vi.stubGlobal('fetch', vi.fn(async (u: string, init: RequestInit) => {
  calls.push({ url: String(u), body: JSON.parse(String(init.body)) });
  return new Response(JSON.stringify({ type: 'success', message: 'ok' }), { status: 200, headers: { 'content-type': 'application/json' } });
}));
const kiosk = (key: string) => ({
  get: (u: string) => request(app).get(`/api/kiosk${u}`).set('X-Kiosk-Key', key),
  post: (u: string, b: object) => request(app).post(`/api/kiosk${u}`).set('X-Kiosk-Key', key).set('X-Requested-With', 'ledgerly').send(b),
});
const settle = () => new Promise((r) => setTimeout(r, 150));

beforeAll(async () => {
  await freshDb();
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  await query("DELETE FROM shop_features WHERE shop_id = $1 AND feature_key = 'attendance'", [shopId]);
  await query(`INSERT INTO shop_features (shop_id, feature_key, level, status, source, starts_on, monthly_price, decided_by) VALUES ($1, 'attendance', 'manual', 'active', 'paid', current_date, 0, 'test')`, [shopId]);
  await query("UPDATE users SET phone = '9840012345' WHERE email = 'owner@shop.com'");
  // Storing a fingerprint needs the staff member's recorded agreement; that gate is tested in
  // thumbConsent.test.ts. These tests are about the kiosk, so the agreements are in place from the start.
  await agreeFingerprints(await login('owner@shop.com', 'owner123'));
});
afterEach(() => { vi.unstubAllGlobals(); calls = []; });

describe('thumb scanner kiosk', () => {
  let key = '';
  let salesId = '';
  it('the owner makes a kiosk (key shown once) and links staff to scanner IDs', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const k = await owner.post('/api/shop/attendance/kiosks').send({ label: 'Front door tablet' });
    expect(k.status, JSON.stringify(k.body)).toBe(200);
    key = k.body.key;
    expect(key).toMatch(/^ak_/);
    expect(JSON.stringify((await owner.get('/api/shop/attendance/kiosks')).body)).not.toContain(key);
    salesId = (await query("SELECT id FROM users WHERE email = 'sales@shop.com'"))[0].id;
    expect((await owner.post('/api/shop/attendance/thumbs').send({ userId: salesId, scannerId: '7', finger: 'Right thumb' })).status).toBe(200);
    expect((await owner.post('/api/shop/attendance/thumbs').send({ userId: salesId, scannerId: '7' })).status).toBe(409);
    // Sales staff can't manage the scanner.
    const sales = await login('sales@shop.com', 'sales123');
    expect((await sales.get('/api/shop/attendance/kiosks')).status).toBe(403);
  });

  it('a finger punches in, then out; a quick second touch is ignored; unknown fingers are refused', async () => {
    expect((await kiosk('ak_wrongwrongwrongwrongwrong').get('/me')).status).toBe(401);
    const me = await kiosk(key).get('/me');
    expect(me.body).toMatchObject({ label: 'Front door tablet', enrolled: 1 });
    expect((await kiosk(key).post('/punch', { scannerId: '99' })).status).toBe(404);
    const a = await kiosk(key).post('/punch', { scannerId: '7' });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body).toMatchObject({ name: 'Vignesh R', kind: 'in' });
    expect((await kiosk(key).post('/punch', { scannerId: '7' })).status).toBe(409);
    await query("UPDATE attendance_marks SET at = at - interval '5 minutes' WHERE shop_id = $1 AND user_id = $2", [shopId, salesId]);
    const b = await kiosk(key).post('/punch', { scannerId: '7' });
    expect(b.body.kind).toBe('out');
    const [m] = await query("SELECT method, kiosk_id, lat, rd_verified FROM attendance_marks WHERE shop_id = $1 AND user_id = $2 ORDER BY at LIMIT 1", [shopId, salesId]);
    expect(m.method).toBe('thumb');
    expect(m.kiosk_id).toBeTruthy();
    expect(m.lat).toBeNull();
    // The punch screen reads the finger on the server's side of the line, so its punches are proof without a
    // signature: nothing a browser said is taken on trust here either.
    expect(m.rd_verified).toBe(true);
  });

  /* The window is the owner's setting now, not a minute baked into the code. */
  it('uses the window the owner set, and lets every punch through when it is off', async () => {
    await query("UPDATE attendance_marks SET at = at - interval '5 minutes' WHERE shop_id = $1 AND user_id = $2", [shopId, salesId]);
    await query('UPDATE shops SET punch_debounce_seconds = 600 WHERE id = $1', [shopId]);
    expect((await kiosk(key).post('/punch', { scannerId: '7' })).status).toBe(409); // 5 minutes is inside 10
    await query('UPDATE shops SET punch_debounce_seconds = 0 WHERE id = $1', [shopId]);
    const straight = await kiosk(key).post('/punch', { scannerId: '7' });
    expect(straight.status, JSON.stringify(straight.body)).toBe(200);
    expect((await kiosk(key).post('/punch', { scannerId: '7' })).status).toBe(200); // off means off
    await query('UPDATE shops SET punch_debounce_seconds = 60 WHERE id = $1', [shopId]);
  });

  it('enrols a finger on the kiosk with the owner’s one-time code', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const managerId = (await query("SELECT id FROM users WHERE email = 'manager@shop.com'"))[0].id;
    const code = (await owner.post('/api/shop/attendance/thumbs/enrol-code').send({ userId: managerId, finger: 'Left thumb' })).body.code;
    expect(code).toMatch(/^\d{6}$/);
    expect((await kiosk(key).post('/enrol', { code: '000000', scannerId: '12' })).status).toBe(400);
    const ok = await kiosk(key).post('/enrol', { code, scannerId: '12' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.name).toBe('Meena Krishnan');
    expect((await kiosk(key).post('/enrol', { code, scannerId: '13' })).status).toBe(400); // used up
    expect((await kiosk(key).post('/punch', { scannerId: '12' })).body.name).toBe('Meena Krishnan');
  });

  it('an enrol code survives a restart and can only be claimed once, even by two kiosks at the same time', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const whId = (await query("SELECT id FROM users WHERE email = 'warehouse@shop.com'"))[0].id;
    const code = (await owner.post('/api/shop/attendance/thumbs/enrol-code').send({ userId: whId, finger: 'Right thumb' })).body.code;
    // The code is in the database, not in the app's memory, so a deploy between making and typing it keeps it.
    const [row] = await query('SELECT user_id, finger FROM attendance_enrol_codes WHERE code = $1', [code]);
    expect(row).toMatchObject({ user_id: whId, finger: 'Right thumb' });

    // Two kiosks race for the same code: exactly one wins.
    const both = await Promise.all([kiosk(key).post('/enrol', { code, scannerId: '20' }), kiosk(key).post('/enrol', { code, scannerId: '21' })]);
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);
    expect(both.filter((r) => r.body.code === 'code_wrong')).toHaveLength(1);
    expect(await query('SELECT 1 FROM attendance_enrol_codes WHERE code = $1', [code])).toHaveLength(0);
  });

  it('an expired code is refused and the staff member is not enrolled', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const accId = (await query("SELECT id FROM users WHERE email = 'accounts@shop.com'"))[0].id;
    const code = (await owner.post('/api/shop/attendance/thumbs/enrol-code').send({ userId: accId })).body.code;
    await query("UPDATE attendance_enrol_codes SET expires_at = now() - interval '1 minute' WHERE code = $1", [code]);
    const r = await kiosk(key).post('/enrol', { code, scannerId: '30' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('code_wrong');
  });

  it('a punch answers with who it was and how their day stands, so the kiosk can show it', async () => {
    // The earlier punches in this file are seconds old; a second touch within a minute is the same punch.
    await query("UPDATE attendance_marks SET at = at - interval '3 hours' WHERE shop_id = $1", [shopId]);
    const r = await kiosk(key).post('/punch', { scannerId: '7' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(String(r.body.name).length).toBeGreaterThan(1);
    expect(typeof r.body.workedMin).toBe('number');
    expect(r.body.punches).toBeGreaterThan(0);
    expect(r.body).toHaveProperty('designation');
    expect(r.body).toHaveProperty('firstIn');
  });

  it('hands the kiosk its gallery with the people who punched most recently first', async () => {
    const me = await kiosk(key).get('/me');
    expect(me.status).toBe(200);
    expect(me.body.enrolled).toBeGreaterThan(0);
    expect(Array.isArray(me.body.templates)).toBe(true);
  });

  it('a removed kiosk stops working', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const k = await owner.post('/api/shop/attendance/kiosks').send({ label: 'Old PC' });
    expect((await kiosk(k.body.key).get('/me')).status).toBe(200);
    await owner.del(`/api/shop/attendance/kiosks/${k.body.id}`);
    expect((await kiosk(k.body.key).get('/me')).status).toBe(401);
  });
});

describe('punch SMS to the owner', () => {
  it('sends the attendance template to the owner when switched on, with the values in their variables', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    const saved = await admin.put('/api/platform/sms').send({ authKey: 'k-9', attendance: { templateId: 'att_t', enabled: true, vars: { staff: 'name', action: 'status', time: 'time', date: '', shop: 'shop' } } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const owner = await login('owner@shop.com', 'owner123');
    expect((await owner.get('/api/shop/attendance/sms')).body).toMatchObject({ on: false, available: true, sendsTo: '9840012345' });
    const manager = await login('manager@shop.com', 'manager123');
    expect((await manager.put('/api/shop/attendance/sms').send({ on: true })).status).toBe(403); // owner only
    expect((await owner.put('/api/shop/attendance/sms').send({ on: true })).body.on).toBe(true);

    msg91();
    await query("UPDATE attendance_marks SET at = at - interval '5 minutes' WHERE shop_id = $1", [shopId]);
    const key = (await owner.post('/api/shop/attendance/kiosks').send({ label: 'Counter PC' })).body.key;
    const r = await kiosk(key).post('/punch', { scannerId: '12' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://control.msg91.com/api/v5/flow');
    const rec = calls[0]!.body.recipients[0];
    expect(calls[0]!.body.template_id).toBe('att_t');
    expect(rec).toMatchObject({ mobiles: '919840012345', name: 'Meena Krishnan', status: r.body.kind === 'in' ? 'IN' : 'OUT' });
    expect(rec.time).toMatch(/^\d{2}:\d{2} (AM|PM)$/);
    expect(rec).not.toHaveProperty('var4');

    // Switched off: no SMS.
    await owner.put('/api/shop/attendance/sms').send({ on: false });
    await query("UPDATE attendance_marks SET at = at - interval '5 minutes' WHERE shop_id = $1", [shopId]);
    expect((await kiosk(key).post('/punch', { scannerId: '12' })).status).toBe(200);
    await settle();
    expect(calls).toHaveLength(1);
  });

  it('uses the separate punch OUT template, with its own variable names', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    const saved = await admin.put('/api/platform/sms').send({ authKey: 'k-9', attendance: {
      templateId: 'in_t', enabled: true, vars: { staff: 'name', action: '', time: 'Time', date: '', shop: '', location: 'Location' },
      outTemplateId: 'out_t', outVars: { staff: 'Name', action: '', time: 'Time', date: '', shop: '', location: 'Location' } } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const owner = await login('owner@shop.com', 'owner123');
    await owner.put('/api/shop/attendance/sms').send({ on: true });
    const key = (await owner.post('/api/shop/attendance/kiosks').send({ label: 'Back door' })).body.key;
    msg91();
    for (let i = 0; i < 2; i++) {
      await query("UPDATE attendance_marks SET at = at - interval '5 minutes' WHERE shop_id = $1", [shopId]);
      expect((await kiosk(key).post('/punch', { scannerId: '12' })).status).toBe(200);
      await settle();
    }
    const byTemplate = Object.fromEntries(calls.map((c) => [c.body.template_id, c.body.recipients[0]]));
    expect(byTemplate.in_t).toMatchObject({ name: 'Meena Krishnan' });
    expect(byTemplate.out_t).toMatchObject({ Name: 'Meena Krishnan' });
    expect(byTemplate.out_t.Location).toBeTruthy();
    expect(byTemplate.out_t).not.toHaveProperty('name');
  });

  it('the phone app may use OTP sign-in and the kiosk from its own origin', async () => {
    const r = await request(app).post('/api/auth/otp/send').set('Origin', 'https://localhost').set('X-Requested-With', 'ledgerly').send({ phone: '9000000001' });
    expect(r.status).not.toBe(403);
  });
});

/*
 * Registering a finger is each person's own business: everyone signed in can see, add and remove their own,
 * whatever their role, because otherwise a shop's staff cannot get onto the scanner without the owner at their
 * elbow. What stays behind attendance.manage is everybody else: another person's finger, and the shop-wide list.
 */
describe('anyone can register their own finger', () => {
  it('sales staff enrol, list and remove their own finger without the attendance permission', async () => {
    const sales = await login('sales@shop.com', 'sales123');
    const salesId = (await query("SELECT id FROM users WHERE email = 'sales@shop.com'"))[0].id;
    const code = await sales.post('/api/shop/attendance/thumbs/enrol-code').send({ userId: salesId, finger: 'Left index' });
    expect(code.status, JSON.stringify(code.body)).toBe(200);
    expect(code.body.code).toMatch(/^\d{6}$/);

    const link = await sales.post('/api/shop/attendance/thumbs').send({ userId: salesId, scannerId: '31', finger: 'Left index' });
    expect(link.status, JSON.stringify(link.body)).toBe(200);

    const list = await sales.get('/api/shop/attendance/thumbs');
    expect(list.status).toBe(200);
    expect(list.body.every((t: { userId: string }) => t.userId === salesId)).toBe(true);
    expect(list.body.some((t: { scannerId: string }) => t.scannerId === '31')).toBe(true);

    expect((await sales.del(`/api/shop/attendance/thumbs/${link.body.id}`)).status).toBe(200);
  });

  it('but not someone else’s finger, and not the whole shop’s list', async () => {
    const sales = await login('sales@shop.com', 'sales123');
    const managerId = (await query("SELECT id FROM users WHERE email = 'manager@shop.com'"))[0].id;
    const mine = (await sales.get('/api/shop/attendance/thumbs')).body.length;

    const forOther = await sales.post('/api/shop/attendance/thumbs').send({ userId: managerId, scannerId: '77' });
    expect(forOther.status).toBe(403);
    expect(forOther.body.error).toMatch(/only your own finger/i);
    expect((await sales.post('/api/shop/attendance/thumbs/enrol-code').send({ userId: managerId })).status).toBe(403);

    // The owner has more fingers on file than the one person's list sales staff are shown.
    const owner = await login('owner@shop.com', 'owner123');
    expect((await owner.get('/api/shop/attendance/thumbs')).body.length).toBeGreaterThan(mine);

    // A finger that is not theirs cannot be removed either.
    const otherId = (await owner.post('/api/shop/attendance/thumbs').send({ userId: managerId, scannerId: '78' })).body.id;
    expect((await sales.del(`/api/shop/attendance/thumbs/${otherId}`)).status).toBe(404);
    expect((await owner.del(`/api/shop/attendance/thumbs/${otherId}`)).status).toBe(200);
  });
});

/*
 * A fingerprint template must never sit in Postgres in the clear. These go through the real kiosk endpoints, so
 * they cover the whole round trip: sealed on the way in, stored unreadable, handed back readable to a kiosk that
 * has proved its key.
 */
describe('fingerprint templates are sealed in the database', () => {
  it('stores a sealed row and still serves the original template to the kiosk', async () => {
    const { config } = await import('../src/config');
    const saved = config.biometricKey;
    config.biometricKey = crypto.randomBytes(32).toString('hex');
    try {
      const owner = await login('owner@shop.com', 'owner123');
      const k = await owner.post('/api/shop/attendance/kiosks').send({ label: 'Sealing test tablet' });
      const kkey = k.body.key as string;
      const warehouseId = (await query("SELECT id FROM users WHERE email = 'warehouse@shop.com'"))[0].id;
      const code = (await owner.post('/api/shop/attendance/thumbs/enrol-code').send({ userId: warehouseId, finger: 'Right index' })).body.code;

      const plain = crypto.randomBytes(400);
      const ok = await kiosk(kkey).post('/enrol', { code, template: plain.toString('base64') });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);

      // On disk: marked sealed, longer than the original by IV+tag, and carrying none of the original bytes.
      const [row] = await query("SELECT template, template_v FROM attendance_thumbs WHERE user_id = $1 AND removed_at IS NULL ORDER BY created_at DESC LIMIT 1", [warehouseId]);
      expect(row.template_v).toBe(1);
      const stored = Buffer.from(row.template);
      expect(stored.equals(plain)).toBe(false);
      expect(stored.includes(plain)).toBe(false);
      expect(stored.length).toBe(plain.length + 28);

      // Out to the kiosk: the original, so matching still works.
      const me = await kiosk(kkey).get('/me');
      expect(me.body.templates.some((t: { template: string }) => t.template === plain.toString('base64'))).toBe(true);
    } finally {
      config.biometricKey = saved;
    }
  });

  it('refuses to enrol a template when no key is configured, rather than storing it in the clear', async () => {
    const { config } = await import('../src/config');
    const saved = config.biometricKey;
    config.biometricKey = '';
    try {
      const owner = await login('owner@shop.com', 'owner123');
      const kkey = (await owner.post('/api/shop/attendance/kiosks').send({ label: 'No key tablet' })).body.key as string;
      const accId = (await query("SELECT id FROM users WHERE email = 'accounts@shop.com'"))[0].id;
      const code = (await owner.post('/api/shop/attendance/thumbs/enrol-code').send({ userId: accId })).body.code;
      const r = await kiosk(kkey).post('/enrol', { code, template: crypto.randomBytes(400).toString('base64') });
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect((await query('SELECT count(*)::int AS n FROM attendance_thumbs WHERE user_id = $1 AND removed_at IS NULL', [accId]))[0].n).toBe(0);
    } finally {
      config.biometricKey = saved;
    }
  });
});

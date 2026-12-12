import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, freshDb, login } from './helpers';
import { query } from '../src/db';
import { runAccountDeletions } from '../src/services/accountDeletion';
import { confirmsShopName, recordsUntil } from '../../shared/accountDeletion';

beforeAll(async () => { await freshDb(); });

const signin = (email: string, password: string) => request(app).post('/api/auth/login').set('X-Requested-With', 'ledgerly').send({ email, password });

describe('account deletion rules', () => {
  it('keeps GST records 72 months from the annual return due date', () => {
    expect(recordsUntil('2026-11-19')).toBe('2033-12-31'); // FY 2026-27 → GSTR-9 due 31 Dec 2027
    expect(recordsUntil('2027-02-10')).toBe('2033-12-31');
    expect(recordsUntil('2027-04-01')).toBe('2034-12-31');
    expect(confirmsShopName('  sri murugan ', 'Sri Murugan')).toBe(true);
    expect(confirmsShopName('', '')).toBe(false);
  });
});

describe('staff delete their own login', () => {
  it('needs the right password, then wipes the login and ends every session', async () => {
    const v = await login('accounts@shop.com', 'accounts123');
    const other = await login('accounts@shop.com', 'accounts123');
    expect((await v.post('/api/auth/delete-account').send({ scope: 'me', password: 'nope' })).status).toBe(400);
    const r = await v.post('/api/auth/delete-account').send({ scope: 'me', password: 'accounts123', reason: 'Left the job' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Signed out on every phone, cannot sign in again, and the email is free for a new account.
    expect((await other.get('/api/auth/me')).status).toBe(401);
    expect((await signin('accounts@shop.com', 'accounts123')).status).toBe(401);
    const [u] = await query("SELECT name, email, active, deleted_at FROM users WHERE email LIKE 'deleted-%'");
    expect(u).toMatchObject({ name: 'Deleted user', active: false });
    expect(u.email).toMatch(/@deleted\.invalid$/);
  });

  it('an owner closes the shop instead of deleting only their login; staff cannot close the shop', async () => {
    const o = await login('owner@shop.com', 'owner123');
    expect((await o.post('/api/auth/delete-account').send({ scope: 'me', password: 'owner123' })).body.code).toBe('owner_must_close');
    const s = await login('sales@shop.com', 'sales123');
    expect((await s.post('/api/auth/delete-account').send({ scope: 'shop', password: 'sales123', confirm: 'x' })).status).toBe(403);
  });
});

describe('owner closes the shop', () => {
  it('signs everyone out, frees the mobile numbers at once, and keeps the rest for the restore window', async () => {
    const agent = request.agent(app);
    const su = await agent.post('/api/auth/signup').set('X-Requested-With', 'ledgerly').send({
      shopName: 'Closing Stores', ownerName: 'Kumar', email: 'kumar@example.com', phone: '98400 99999', city: 'Madurai', businessType: 'kirana', password: 'Sunrise#2026' });
    expect(su.status, JSON.stringify(su.body)).toBe(201);
    const post = (b: object) => agent.post('/api/auth/delete-account').set('X-Requested-With', 'ledgerly').send(b);
    expect((await post({ scope: 'shop', password: 'Sunrise#2026', confirm: 'Wrong name' })).status).toBe(400);
    const r = await post({ scope: 'shop', password: 'Sunrise#2026', confirm: 'closing stores', reason: 'Shop shut' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.restoreDays).toBe(30);
    expect((await signin('kumar@example.com', 'Sunrise#2026')).body.code).toBe('workspace_inactive');

    // The number is free at once; the name, email and password stay so the shop can still be restored.
    const [u] = await query("SELECT name, email, phone, active FROM users WHERE shop_id = (SELECT id FROM shops WHERE name = 'Closing Stores')");
    expect(u).toMatchObject({ name: 'Kumar', email: 'kumar@example.com', phone: '', active: true });
    const [sh] = await query("SELECT owner_name, phone, personal_data_erased_at FROM shops WHERE name = 'Closing Stores'");
    expect(sh).toMatchObject({ owner_name: 'Kumar', phone: '' });
    expect(sh.personal_data_erased_at).toBeNull();

    // Nothing is wiped inside the restore window…
    expect(await runAccountDeletions()).toBe(0);
    // …but once it has passed, the logins and owner details go; the shop row (and its books) stay.
    await query("UPDATE shops SET deletion_requested_at = now() - interval '31 days' WHERE name = 'Closing Stores'");
    expect(await runAccountDeletions()).toBe(1);
    const [s] = await query("SELECT owner_name, email, phone, personal_data_erased_at, records_until FROM shops WHERE name = 'Closing Stores'");
    expect(s).toMatchObject({ owner_name: 'Deleted', email: '', phone: '' });
    expect(s.personal_data_erased_at).not.toBeNull();
    expect(s.records_until).not.toBeNull();
    expect(await query("SELECT 1 FROM users WHERE email = 'kumar@example.com'")).toHaveLength(0);
    expect(await runAccountDeletions()).toBe(0);
  });

  it('with SMS OTP on, refuses a live login\u2019s number but not a closed shop\u2019s', async () => {
    // A throwaway shop, closed again, whose number should be free straight away — before the 30-day sweep.
    const temp = request.agent(app);
    const made = await temp.post('/api/auth/signup').set('X-Requested-With', 'ledgerly').send({
      shopName: 'Temp Stores', ownerName: 'Temp', email: 'temp@example.com', phone: '98400 99888', city: 'Salem', businessType: 'kirana', password: 'Sunrise#2026' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await temp.post('/api/auth/delete-account').set('X-Requested-With', 'ledgerly')
      .send({ scope: 'shop', password: 'Sunrise#2026', confirm: 'Temp Stores' })).status).toBe(200);

    // The phone check only runs when sign-in by OTP is set up, so switch it on for the two assertions.
    await query(`UPDATE platform_config SET sms = coalesce(sms, '{}'::jsonb)
        || '{"authKey":"test-key","otpTemplateId":"t1","otpEnabled":true}'::jsonb WHERE id = 1`);
    try {
      const signup = (phone: string, email: string, shopName: string) => request(app).post('/api/auth/signup')
        .set('X-Requested-With', 'ledgerly')
        .send({ shopName, ownerName: 'Someone', email, phone, city: 'Chennai', businessType: 'kirana', password: 'Sunrise#2026' });

      const [live] = await query("SELECT phone FROM users WHERE email = 'owner@shop.com' AND phone <> ''");
      const taken = await signup(live.phone, 'copycat@example.com', 'Copycat Stores');
      expect(taken.status, JSON.stringify(taken.body)).toBe(409);
      expect(taken.body.code).toBe('phone_taken');

      // Temp Stores is closed, so its number gets past the check and on to the OTP step.
      const reuse = await signup('98400 99888', 'newowner@example.com', 'Third Time Stores');
      expect(reuse.body.code).not.toBe('phone_taken');
    } finally {
      await query("UPDATE platform_config SET sms = sms - 'authKey' - 'otpTemplateId' - 'otpEnabled' WHERE id = 1");
    }
  });
});

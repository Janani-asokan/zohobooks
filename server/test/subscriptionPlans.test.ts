import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { config } from '../src/config';

/**
 * Moving between Trial, Standard and Premium.
 *
 * The rules worth pinning down, because getting any of them wrong costs a customer money or locks them out:
 *  - a renewal adds to the time left, so paying early never loses days;
 *  - a renewal after expiry starts from today, so nobody pays for days the shop was shut out;
 *  - a downgrade never deletes anything the shop already has;
 *  - one payment can never be counted twice.
 */
const KEYS = { appId: 'TEST_APP_ID', secretKey: 'test_secret_key', mode: 'sandbox' };
const withKeys = () => { (config as any).cashfree = { ...KEYS }; };

let owner: Awaited<ReturnType<typeof login>>;
let sales: Awaited<ReturnType<typeof login>>;
let shopId: string;

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  sales = await login('sales@shop.com', 'sales123');
  shopId = String((await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id);
  withKeys();
});
afterAll(() => { (config as any).cashfree = null; });
afterEach(() => { vi.unstubAllGlobals(); });

const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
const stub = (reply: () => Response) => {
  const calls: Array<{ body: any }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_u: any, init: any) => { calls.push({ body: init?.body ? JSON.parse(String(init.body)) : null }); return reply(); }));
  return calls;
};

const shop = async () => (await query('SELECT plan_id, license_end FROM shops WHERE id = $1', [shopId]))[0];
const setShop = (planId: string, endsInDays: number) =>
  query('UPDATE shops SET plan_id = $2, license_end = current_date + $3::int WHERE id = $1', [shopId, planId, endsInDays]);
const daysLeft = async () => {
  const s = await shop();
  // "Today" has to be read the way the server reads it -- the business timezone, not UTC -- or every assertion
  // here is a day out for the hours when the two disagree.
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return Math.round((new Date(s.license_end).getTime() - new Date(today).getTime()) / 86400000);
};

/** Buys `planId` the way a shop really does: order, then Cashfree says PAID, then we ask Cashfree ourselves. */
async function buy(planId: string, years = 1) {
  const calls = stub(() => json({ order_id: 'x', payment_session_id: 's' }));
  const made = await owner.post('/api/billing/cashfree/order').send({ planId, years });
  expect(made.status).toBe(200);
  const orderId = String(calls[0].body.order_id);
  stub(() => json({ order_status: 'PAID', order_amount: 1, cf_order_id: `cf-${orderId}` }));
  const v = await owner.post('/api/billing/cashfree/verify').send({ orderId });
  return { orderId, verify: v };
}

describe('what the subscription screen offers', () => {
  it('lists every plan, and marks the trial as the one thing it cannot sell', async () => {
    const r = await owner.get('/api/billing');
    expect(r.status).toBe(200);
    const ids = r.body.plans.map((p: any) => p.id);
    expect(ids).toContain('trial');
    expect(ids).toContain('standard');
    expect(ids).toContain('premium');
    expect(r.body.plans.find((p: any) => p.id === 'trial').buyable).toBe(false);
    expect(r.body.plans.find((p: any) => p.id === 'premium').buyable).toBe(true);
  });

  it('refuses to sell the trial even if the browser asks for it directly', async () => {
    const r = await owner.post('/api/billing/cashfree/order').send({ planId: 'trial', years: 1 });
    expect(r.status).toBe(400);
  });

  it('is the owner’s to change: a salesperson cannot buy a plan or read the billing page', async () => {
    expect((await sales.get('/api/billing')).status).toBe(403);
    expect((await sales.post('/api/billing/cashfree/order').send({ planId: 'standard', years: 1 })).status).toBe(403);
  });
});

describe('moving between plans', () => {
  it('trial → standard puts the shop on standard for a year', async () => {
    await setShop('trial', 5);
    await buy('standard');
    expect((await shop()).plan_id).toBe('standard');
    expect(await daysLeft()).toBe(5 + 365); // the days left on the trial are not thrown away
  });

  it('standard → premium takes effect at once and keeps the days already paid for', async () => {
    await setShop('standard', 100);
    await buy('premium');
    const s = await shop();
    expect(s.plan_id).toBe('premium');
    expect(await daysLeft()).toBe(100 + 365);
  });

  it('premium → standard also takes effect at once, and deletes nothing the shop has', async () => {
    await setShop('premium', 50);
    const usersBefore = (await query('SELECT count(*)::int AS n FROM users WHERE shop_id = $1 AND active', [shopId]))[0].n;
    const branchesBefore = (await query('SELECT count(*)::int AS n FROM branches WHERE shop_id = $1', [shopId]))[0].n;
    await buy('standard');
    expect((await shop()).plan_id).toBe('standard');
    // Nobody is deactivated and no branch is removed: a smaller plan stops you adding more, it does not take away.
    expect((await query('SELECT count(*)::int AS n FROM users WHERE shop_id = $1 AND active', [shopId]))[0].n).toBe(usersBefore);
    expect((await query('SELECT count(*)::int AS n FROM branches WHERE shop_id = $1', [shopId]))[0].n).toBe(branchesBefore);
  });

  it('but the smaller plan does hold from then on: one more staff login is refused with a plain reason', async () => {
    await setShop('standard', 50);
    const max = (await query("SELECT max_users FROM plans WHERE id = 'standard'"))[0].max_users;
    const active = (await query('SELECT count(*)::int AS n FROM users WHERE shop_id = $1 AND active', [shopId]))[0].n;
    expect(active).toBeGreaterThanOrEqual(max); // the seeded shop is already over a standard plan
    const r = await owner.post('/api/shop/staff').send({ name: 'One Too Many', email: `extra${Date.now()}@shop.com`, role: 'Sales Staff', branchId: null, password: 'Str0ng!pass9', phone: '' });
    expect(r.status).toBe(402);
    expect(r.body.error).toMatch(/allows \d+ users/i);
  });
});

describe('renewals and expiry', () => {
  it('renewing early adds to the time left rather than replacing it', async () => {
    await setShop('standard', 200);
    await buy('standard');
    expect(await daysLeft()).toBe(200 + 365);
  });

  it('renewing after expiry starts from today — nobody pays for the days they were shut out', async () => {
    await setShop('standard', -60);
    await buy('standard');
    expect(await daysLeft()).toBe(365);
  });

  it('three years is three years', async () => {
    await setShop('standard', 0);
    await buy('premium', 3);
    expect(await daysLeft()).toBe(365 * 3);
    expect((await shop()).plan_id).toBe('premium');
  });

  it('an expired shop can still reach billing to renew', async () => {
    await setShop('standard', -10);
    expect((await owner.get('/api/billing')).status).toBe(200);
  });
});

describe('never charging twice for the same thing', () => {
  it('asking again about a settled order changes nothing', async () => {
    await setShop('standard', 10);
    const { orderId } = await buy('standard');
    const after = await daysLeft();
    stub(() => json({ order_status: 'PAID', order_amount: 1, cf_order_id: 'cf-again' }));
    const again = await owner.post('/api/billing/cashfree/verify').send({ orderId });
    expect(again.body.ok).toBe(true);
    expect(await daysLeft()).toBe(after); // not another year
    expect((await query('SELECT count(*)::int AS n FROM subscription_payments WHERE gateway_order_id = $1', [orderId]))[0].n).toBe(1);
  });

  it('an abandoned payment leaves the plan exactly as it was', async () => {
    await setShop('standard', 30);
    const before = await shop();
    const calls = stub(() => json({ order_id: 'x', payment_session_id: 's' }));
    await owner.post('/api/billing/cashfree/order').send({ planId: 'premium', years: 1 });
    const orderId = String(calls[0].body.order_id);
    stub(() => json({ order_status: 'ACTIVE', order_amount: 1 }));
    const v = await owner.post('/api/billing/cashfree/verify').send({ orderId });
    expect(v.body.ok).toBe(false);
    const after = await shop();
    expect(after.plan_id).toBe(before.plan_id);
    expect(String(after.license_end)).toBe(String(before.license_end));
    // Left pending rather than failed: a UPI payment can still land a minute later.
    expect((await query('SELECT status FROM subscription_payments WHERE gateway_order_id = $1', [orderId]))[0].status).toBe('created');
  });

  it('every attempt is written down before the customer reaches the payment page', async () => {
    await setShop('standard', 30);
    const calls = stub(() => json({ order_id: 'x', payment_session_id: 's' }));
    await owner.post('/api/billing/cashfree/order').send({ planId: 'premium', years: 2 });
    const row = (await query('SELECT * FROM subscription_payments WHERE gateway_order_id = $1', [String(calls[0].body.order_id)]))[0];
    expect(row.kind).toBe('license');
    expect(row.plan_id).toBe('premium');
    expect(row.years).toBe(2);
    expect(Number(row.amount)).toBeGreaterThan(0);
  });
});

/**
 * An expired licence locks the shop out of its workspace -- but not out of the shop window. It still has to be
 * able to see the add-ons it owns, see what else is on offer, and pay. Shutting that door is how a renewal is
 * lost, so these are pinned down rather than left to the page to get right.
 */
describe('what an expired shop can still do', () => {
  it('can still read the add-on marketplace', async () => {
    await setShop('standard', -14);
    const r = await owner.get('/api/shop/features');
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.features)).toBe(true);
    expect(r.body.features.length).toBeGreaterThan(0);
  });

  it('can still start an add-on purchase, and the order is written down against the shop', async () => {
    await setShop('standard', -14);
    const calls = stub(() => json({ order_id: 'x', payment_session_id: 's' }));
    const made = await owner.post('/api/shop/features/lending/order').send({ level: 'standard', years: 1 });
    expect(made.status).toBe(200);
    const row = (await query('SELECT * FROM subscription_payments WHERE gateway_order_id = $1', [String(calls[0].body.order_id)]))[0];
    expect(row.kind).toBe('addon');
    expect(row.feature_key).toBe('lending');
  });

  it('still refuses the working parts of the app, so expiry is not a way round the licence', async () => {
    await setShop('standard', -14);
    const r = await owner.get('/api/shop/ai/usage');
    expect(r.status).toBe(402);
  });

  it('keeps every add-on the shop already bought -- expiry deletes nothing', async () => {
    await setShop('standard', 30);
    const before = (await query("SELECT count(*)::int AS n FROM shop_features WHERE shop_id = $1", [shopId]))[0].n;
    await setShop('standard', -14);
    const after = (await query("SELECT count(*)::int AS n FROM shop_features WHERE shop_id = $1", [shopId]))[0].n;
    expect(after).toBe(before);
  });
});

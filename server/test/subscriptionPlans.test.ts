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

/**
 * Paying by the month, on calendar months.
 *
 * The shop asked for this in plain terms: pay on the 20th and be billed to the 31st, then the 1st of every
 * month after that. The arithmetic is tested on its own in shared/billing.test.ts; what is pinned here is that
 * the licence, the payment row and the invoice all agree with it, and that nothing renews by itself.
 */
describe('paying by the month', () => {
  const lastOfThisMonth = () => {
    const now = new Date();
    const t = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  };
  const today = () => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };

  it('quotes the real calendar month, never a 31st that does not exist', async () => {
    await setShop('trial', -1); // lapsed, so the month starts today
    const r = await owner.get('/api/billing/cycle-quote?planId=standard&cycle=monthly');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.cycle).toBe('monthly');
    expect(r.body.period.start).toBe(today());
    expect(r.body.period.end).toBe(lastOfThisMonth());
    expect(Number(r.body.tax.total)).toBeGreaterThan(0);
  });

  it('charges only the days left in the month under the prorated policy, and says so', async () => {
    await query("UPDATE platform_config SET billing = '{\"firstPeriod\":\"prorated\",\"graceDays\":5}' WHERE id = 1");
    await setShop('trial', -1);
    const [plan] = await query("SELECT price_per_month FROM plans WHERE id = 'standard'");
    const r = await owner.get('/api/billing/cycle-quote?planId=standard&cycle=monthly');
    const d = new Date(`${r.body.period.end}T00:00:00Z`).getUTCDate();
    const left = d - new Date(`${r.body.period.start}T00:00:00Z`).getUTCDate() + 1;
    if (left < d) {
      expect(r.body.base).toBeCloseTo(Number(plan.price_per_month) * left / d, 1);
      expect(r.body.note).toMatch(/Only the \d+ days left of this month are charged/);
    } else {
      expect(r.body.base).toBeCloseTo(Number(plan.price_per_month), 2);
    }
  });

  it('charges a whole month under the full-month policy, and says that instead', async () => {
    await query("UPDATE platform_config SET billing = '{\"firstPeriod\":\"full\",\"graceDays\":5}' WHERE id = 1");
    await setShop('trial', -1);
    const [plan] = await query("SELECT price_per_month FROM plans WHERE id = 'standard'");
    const r = await owner.get('/api/billing/cycle-quote?planId=standard&cycle=monthly');
    expect(r.body.base).toBeCloseTo(Number(plan.price_per_month), 2);
    await query("UPDATE platform_config SET billing = '{\"firstPeriod\":\"prorated\",\"graceDays\":5}' WHERE id = 1");
  });

  it('puts the shop on the plan to the end of the month, and records the period it paid for', async () => {
    await setShop('trial', -1);
    const calls = stub(() => json({ order_id: 'x', payment_session_id: 's' }));
    const made = await owner.post('/api/billing/cashfree/order').send({ planId: 'standard', years: 1, cycle: 'monthly' });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const orderId = String(calls[0].body.order_id);
    stub(() => json({ order_status: 'PAID', order_amount: 1, cf_order_id: `cf-${orderId}` }));
    expect((await owner.post('/api/billing/cashfree/verify').send({ orderId })).body.ok).toBe(true);

    const s = (await query('SELECT plan_id, billing_cycle, to_char(license_end, \'YYYY-MM-DD\') AS license_end FROM shops WHERE id = $1', [shopId]))[0];
    expect(s.plan_id).toBe('standard');
    expect(s.billing_cycle).toBe('monthly');
    expect(s.license_end).toBe(lastOfThisMonth());
    const [row] = await query('SELECT cycle, to_char(period_end, \'YYYY-MM-DD\') AS period_end FROM subscription_payments WHERE gateway_order_id = $1', [orderId]);
    expect(row.cycle).toBe('monthly');
    expect(row.period_end).toBe(lastOfThisMonth());
  });

  it('the next month starts on the 1st and runs to that month’s real last day', async () => {
    // The shop is paid up to the end of this month from the test above, so the next quote is the whole of next.
    const r = await owner.get('/api/billing/cycle-quote?planId=standard&cycle=monthly');
    const end = lastOfThisMonth();
    const first = new Date(Date.parse(`${end}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    expect(r.body.period.start).toBe(first);
    expect(r.body.period.whole).toBe(true);
    const [y, m] = first.split('-').map(Number);
    expect(r.body.period.end).toBe(new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10));
  });

  it('settling the same monthly order twice does not buy a second month', async () => {
    const before = (await query('SELECT license_end FROM shops WHERE id = $1', [shopId]))[0].license_end;
    const [row] = await query("SELECT gateway_order_id FROM subscription_payments WHERE shop_id = $1 AND cycle = 'monthly' ORDER BY created_at DESC LIMIT 1", [shopId]);
    stub(() => json({ order_status: 'PAID', order_amount: 1, cf_order_id: 'cf-again' }));
    await owner.post('/api/billing/cashfree/verify').send({ orderId: row.gateway_order_id });
    expect((await query('SELECT license_end FROM shops WHERE id = $1', [shopId]))[0].license_end).toEqual(before);
  });

  it('will not sell a month for a plan that has no monthly price', async () => {
    await query("UPDATE plans SET price_per_month = 0 WHERE id = 'premium'");
    const r = await owner.get('/api/billing/cycle-quote?planId=premium&cycle=monthly');
    expect(r.status).toBe(400);
    expect((await owner.get('/api/billing')).body.plans.find((p: any) => p.id === 'premium').monthly).toBe(false);
    await query("UPDATE plans SET price_per_month = 2499 WHERE id = 'premium'");
  });

  it('shows both prices side by side, so neither way of paying is hidden', async () => {
    const r = await owner.get('/api/billing');
    const std = r.body.plans.find((p: any) => p.id === 'standard');
    expect(std.pricePerMonth).toBeGreaterThan(0);
    expect(std.compare.annualEffectiveMonthly).toBeCloseTo(std.pricePerYear / 12, 2);
    expect(std.compare.monthlyTwelve).toBeCloseTo(std.pricePerMonth * 12, 2);
    expect(std.compare.annualSaving).toBeCloseTo(std.pricePerMonth * 12 - std.pricePerYear, 2);
    // Monthly has to be the dearer way, or the whole offer makes no sense.
    expect(std.pricePerMonth).toBeGreaterThan(std.compare.annualEffectiveMonthly);
  });

  it('renewal is a notice, not a charge: nothing extends a licence without a settled payment', async () => {
    await query("UPDATE shops SET billing_cycle = 'monthly', plan_id = 'standard', license_end = current_date, last_expiry_reminder = NULL WHERE id = $1", [shopId]);
    const before = (await query('SELECT license_end FROM shops WHERE id = $1', [shopId]))[0].license_end;
    const { runMonthlyRenewalNotices } = await import('../src/jobs');
    expect(await runMonthlyRenewalNotices()).toBeGreaterThan(0);
    // The notice went out and the licence is exactly where it was.
    expect((await query('SELECT license_end FROM shops WHERE id = $1', [shopId]))[0].license_end).toEqual(before);
    // And it is sent once a day, not on every pass of the job.
    expect(await runMonthlyRenewalNotices()).toBe(0);
  });

  it('leaves yearly shops to the yearly reminders, so nobody is told twice', async () => {
    await query("UPDATE shops SET billing_cycle = 'yearly', license_end = current_date + 7, last_expiry_reminder = NULL WHERE id = $1", [shopId]);
    const { runMonthlyRenewalNotices, runLicenseReminders } = await import('../src/jobs');
    expect(await runMonthlyRenewalNotices()).toBe(0);
    expect(await runLicenseReminders()).toBeGreaterThan(0);
  });

  /*
   * "Don't renew this." The brief's cancellation rule: no further renewal is started after the paid-through
   * date, nothing is switched off early, and no customer data goes anywhere.
   */
  describe('stopping the renewal', () => {
    it('keeps the licence to the day it was paid to and stops the notices', async () => {
      await query("UPDATE shops SET billing_cycle = 'monthly', plan_id = 'standard', license_end = current_date, last_expiry_reminder = NULL, renews = true WHERE id = $1", [shopId]);
      const before = (await query('SELECT license_end, plan_id FROM shops WHERE id = $1', [shopId]))[0];

      const off = await owner.put('/api/billing/renewal').send({ renews: false });
      expect(off.status, JSON.stringify(off.body)).toBe(200);
      expect(off.body.renews).toBe(false);
      expect(off.body.renewalStoppedAt).toBeTruthy();

      // Nothing was cut short and nothing was deleted: same end date, same plan.
      const after = (await query('SELECT license_end, plan_id FROM shops WHERE id = $1', [shopId]))[0];
      expect(after.license_end).toEqual(before.license_end);
      expect(after.plan_id).toEqual(before.plan_id);

      // And we stop asking.
      const { runMonthlyRenewalNotices } = await import('../src/jobs');
      expect(await runMonthlyRenewalNotices()).toBe(0);
    });

    it('says so on the billing screen, and can be turned back on', async () => {
      expect((await owner.get('/api/billing')).body.renews).toBe(false);
      expect((await owner.put('/api/billing/renewal').send({ renews: true })).body.renews).toBe(true);
      const r = await owner.get('/api/billing');
      expect(r.body.renews).toBe(true);
      expect(r.body.renewalStoppedAt).toBeNull();
    });

    it('is put back by paying for another period, which is the plainest way of saying carry on', async () => {
      await query("UPDATE shops SET renews = false, renewal_stopped_at = now() WHERE id = $1", [shopId]);
      const { applyPaidPeriod } = await import('../src/services/subscriptionCycle');
      const { withTenant } = await import('../src/db');
      await withTenant(shopId, (db) => applyPaidPeriod(db, shopId, 'standard', { cycle: 'yearly', periodEnd: null, years: 1 }));
      const r = (await query('SELECT renews, renewal_stopped_at FROM shops WHERE id = $1', [shopId]))[0];
      expect(r.renews).toBe(true);
      expect(r.renewal_stopped_at).toBeNull();
    });

    it('leaves a yearly shop that has stopped out of the yearly reminders too', async () => {
      await query("UPDATE shops SET billing_cycle = 'yearly', license_end = current_date + 7, last_expiry_reminder = NULL, renews = false WHERE id = $1", [shopId]);
      const { runLicenseReminders } = await import('../src/jobs');
      expect(await runLicenseReminders()).toBe(0);
      await query('UPDATE shops SET renews = true WHERE id = $1', [shopId]);
    });
  });
});

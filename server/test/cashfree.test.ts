import request from 'supertest';
import crypto from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { app, freshDb, login } from './helpers';
import { query } from '../src/db';
import { config } from '../src/config';

/**
 * Paying for a Corpus360 licence through Cashfree.
 *
 * Cashfree is never really called: each test stubs fetch, reads back the order that would have gone out, and
 * answers the way Cashfree does. What these tests are really protecting is one rule — a licence is extended only
 * when Cashfree's own API says the order is PAID, never because the browser or a webhook body said so.
 */
const KEYS = { appId: 'TEST_APP_ID', secretKey: 'test_secret_key', mode: 'sandbox' };

let owner: Awaited<ReturnType<typeof login>>;
let sales: Awaited<ReturnType<typeof login>>;

const withKeys = () => { (config as any).cashfree = { ...KEYS }; };
const noKeys = () => { (config as any).cashfree = null; };

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  sales = await login('sales@shop.com', 'sales123');
});
afterAll(() => { noKeys(); });
afterEach(() => { vi.unstubAllGlobals(); });

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

/** Records every Cashfree call and answers each by URL. */
function stubCashfree(reply: (url: string, body: any, method: string) => Response) {
  const calls: Array<{ url: string; body: any; headers: Record<string, string> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url: u, body, headers: (init?.headers ?? {}) as Record<string, string> });
    return reply(u, body, String(init?.method ?? 'GET'));
  }));
  return calls;
}

const licenseEnd = async () => String((await query("SELECT license_end FROM shops WHERE id = (SELECT shop_id FROM users WHERE email = 'owner@shop.com')"))[0].license_end);
const rowFor = async (orderId: string) => (await query('SELECT * FROM subscription_payments WHERE gateway_order_id = $1', [orderId]))[0];

/** Starts a real order and hands back its id, with Cashfree's order call stubbed. */
async function startOrder(years = 1) {
  const calls = stubCashfree(() => json({ order_id: 'ignored-by-us', payment_session_id: 'session_abc123' }));
  const r = await owner.post('/api/billing/cashfree/order').send({ planId: 'standard', years });
  expect(r.status).toBe(200);
  return { orderId: String(calls[0].body.order_id), res: r, calls };
}

describe('Cashfree: before any keys are set', () => {
  it('the billing page says online payment is off, and paying is refused with a clear message', async () => {
    noKeys();
    const info = await owner.get('/api/billing');
    expect(info.status).toBe(200);
    expect(info.body.onlinePayments).toBe(false);
    const r = await owner.post('/api/billing/cashfree/order').send({ planId: 'standard', years: 1 });
    expect(r.status).toBe(501);
    expect(r.body.error).toMatch(/not set up/i);
  });
});

describe('Cashfree: starting a payment', () => {
  it('writes our own row before the customer ever reaches the payment page', async () => {
    withKeys();
    const { orderId, res, calls } = await startOrder(2);

    // The browser is handed a session id and the mode, and never a key.
    expect(res.body.paymentSessionId).toBe('session_abc123');
    expect(res.body.mode).toBe('sandbox');
    expect(JSON.stringify(res.body)).not.toContain(KEYS.secretKey);
    expect(JSON.stringify(res.body)).not.toContain(KEYS.appId);

    // The order id is ours, so a payment can always be traced back to what it was for.
    expect(res.body.orderId).toBe(orderId);
    const row = await rowFor(orderId);
    expect(row).toMatchObject({ method: 'cashfree', status: 'created', plan_id: 'standard', years: 2 });
    expect(Number(row.amount)).toBeGreaterThan(0);
    expect(row.paid_at).toBeNull();

    // The keys travel in the headers to Cashfree, and the amount is theirs to collect, not the browser's to choose.
    expect(calls[0].url).toContain('sandbox.cashfree.com/pg/orders');
    expect(calls[0].headers['x-client-secret']).toBe(KEYS.secretKey);
    expect(calls[0].headers['x-api-version']).toBe('2023-08-01');
    // Our prices exclude GST, so Cashfree is asked to collect the price plus the tax, not the bare price.
    expect(calls[0].body.order_amount).toBe(Number(row.amount) + Number(row.tax_amount));
    expect(calls[0].body.order_currency).toBe('INR');
  });

  it('charges the plan price plus the GST our prices exclude, and records the split', async () => {
    withKeys();
    await query("UPDATE organizations SET state = 'Kerala' WHERE shop_id = (SELECT shop_id FROM users WHERE email = 'owner@shop.com')");
    const { orderId, calls } = await startOrder(1);
    const row = await rowFor(orderId);
    const price = Number((await query("SELECT price_per_year FROM plans WHERE id = 'standard'"))[0].price_per_year);

    // The price is stored untaxed and the tax beside it, so the tax invoice can show both.
    expect(Number(row.amount)).toBe(price);
    expect(Number(row.tax_amount)).toBeCloseTo(price * 0.18, 2);
    expect(row.place_of_supply).toBe('32');

    // Cashfree collects the two together.
    expect(calls[0].body.order_amount).toBeCloseTo(price * 1.18, 2);
  });

  it('charges the same total to a shop in another state, as IGST', async () => {
    withKeys();
    await query("UPDATE organizations SET state = 'Tamil Nadu' WHERE shop_id = (SELECT shop_id FROM users WHERE email = 'owner@shop.com')");
    const { orderId, calls, res } = await startOrder(1);
    const row = await rowFor(orderId);
    const price = Number((await query("SELECT price_per_year FROM plans WHERE id = 'standard'"))[0].price_per_year);
    expect(row.place_of_supply).toBe('33');
    expect(calls[0].body.order_amount).toBeCloseTo(price * 1.18, 2);
    // The browser is told how it breaks up so the screen can show it before anyone pays.
    expect(res.body.tax).toMatchObject({ interState: true, cgst: 0, sgst: 0 });
    expect(res.body.tax.igst).toBeCloseTo(price * 0.18, 2);
    await query("UPDATE organizations SET state = 'Kerala' WHERE shop_id = (SELECT shop_id FROM users WHERE email = 'owner@shop.com')");
  });

  it('refuses the trial as something to pay for', async () => {
    withKeys();
    stubCashfree(() => json({ payment_session_id: 'x' }));
    const r = await owner.post('/api/billing/cashfree/order').send({ planId: 'trial', years: 1 });
    expect(r.status).toBe(400);
  });

  it('is only for the owner: a salesperson cannot start a payment', async () => {
    withKeys();
    const r = await sales.post('/api/billing/cashfree/order').send({ planId: 'standard', years: 1 });
    expect(r.status).toBe(403);
  });

  it('a shop with no phone number can still pay', async () => {
    withKeys();
    await query("UPDATE shops SET phone = '' WHERE id = (SELECT shop_id FROM users WHERE email = 'owner@shop.com')");
    const { calls } = await startOrder();
    expect(calls[0].body.customer_details.customer_phone).toMatch(/^[6-9]\d{9}$/);
  });
});

describe('Cashfree: deciding whether the licence is extended', () => {
  it('an order Cashfree does not call PAID leaves the licence and the row alone', async () => {
    withKeys();
    const { orderId } = await startOrder();
    const before = await licenseEnd();

    stubCashfree(() => json({ order_status: 'ACTIVE', order_amount: 1 }));
    const r = await owner.post('/api/billing/cashfree/verify').send({ orderId });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: false, status: 'ACTIVE' });
    expect(await licenseEnd()).toBe(before);
    // Not marked failed: a UPI payment can still land a minute later.
    expect((await rowFor(orderId)).status).toBe('created');
  });

  it('extends the licence once Cashfree says PAID, and not twice however often it is asked', async () => {
    withKeys();
    const { orderId } = await startOrder();
    const before = await licenseEnd();

    stubCashfree(() => json({ order_status: 'PAID', order_amount: 1, cf_order_id: 778899 }));
    const first = await owner.post('/api/billing/cashfree/verify').send({ orderId });
    expect(first.body.ok).toBe(true);
    const after = await licenseEnd();
    expect(new Date(after).getTime()).toBeGreaterThan(new Date(before).getTime());
    const row = await rowFor(orderId);
    expect(row).toMatchObject({ status: 'paid', reference: '778899' });
    expect(row.paid_at).not.toBeNull();

    const again = await owner.post('/api/billing/cashfree/verify').send({ orderId });
    expect(again.body.ok).toBe(true);
    expect(await licenseEnd()).toBe(after);
  });

  it('one shop cannot settle another shop’s order', async () => {
    withKeys();
    const { orderId } = await startOrder();
    await query('UPDATE subscription_payments SET shop_id = (SELECT id FROM shops WHERE id <> shop_id LIMIT 1) WHERE gateway_order_id = $1', [orderId]);
    stubCashfree(() => json({ order_status: 'PAID' }));
    const r = await owner.post('/api/billing/cashfree/verify').send({ orderId });
    expect(r.status).toBe(404);
  });

  it('an order id that was never ours is not found', async () => {
    withKeys();
    stubCashfree(() => json({ order_status: 'PAID' }));
    const r = await owner.post('/api/billing/cashfree/verify').send({ orderId: 'lic_nothing_0' });
    expect(r.status).toBe(404);
  });
});

describe('Cashfree: the webhook', () => {
  const sign = (body: string, ts: string) => crypto.createHmac('sha256', KEYS.secretKey).update(ts + body).digest('base64');
  const post = (body: string, headers: Record<string, string>) =>
    request(app).post('/api/webhooks/cashfree').set({ 'content-type': 'application/json', ...headers }).send(body);

  const payload = (orderId: string) => JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: orderId }, payment: { payment_status: 'SUCCESS' } } });

  it('turns away anything that is not signed with our secret', async () => {
    withKeys();
    const { orderId } = await startOrder();
    const body = payload(orderId);
    const ts = '1700000000';
    expect((await post(body, {})).status).toBe(401);
    expect((await post(body, { 'x-webhook-timestamp': ts, 'x-webhook-signature': 'not-a-signature' })).status).toBe(401);
    // Right signature, but made over a different body.
    expect((await post(body, { 'x-webhook-timestamp': ts, 'x-webhook-signature': sign(payload('lic_other_1'), ts) })).status).toBe(401);
    expect((await rowFor(orderId)).status).toBe('created');
  });

  it('extends the licence for a shop that paid and closed the tab', async () => {
    withKeys();
    const { orderId } = await startOrder();
    const before = await licenseEnd();
    const body = payload(orderId);
    const ts = '1700000001';

    stubCashfree(() => json({ order_status: 'PAID', order_amount: 1, cf_order_id: 'cf-9' }));
    const r = await post(body, { 'x-webhook-timestamp': ts, 'x-webhook-signature': sign(body, ts) });
    expect(r.status).toBe(200);
    expect((await rowFor(orderId)).status).toBe('paid');
    expect(new Date(await licenseEnd()).getTime()).toBeGreaterThan(new Date(before).getTime());

    // Cashfree delivers some webhooks more than once; the second delivery must change nothing.
    const after = await licenseEnd();
    expect((await post(body, { 'x-webhook-timestamp': ts, 'x-webhook-signature': sign(body, ts) })).status).toBe(200);
    expect(await licenseEnd()).toBe(after);
  });

  const failedPayload = (orderId: string, reason = 'Your bank declined the payment.', code = 'card_declined') =>
    JSON.stringify({
      type: 'PAYMENT_FAILED_WEBHOOK',
      data: { order: { order_id: orderId }, payment: { payment_status: 'FAILED' },
        error_details: { error_description: reason, error_code: code } },
    });

  it('records a refused payment, with the bank’s own reason', async () => {
    withKeys();
    const { orderId } = await startOrder();
    const before = await licenseEnd();
    const body = failedPayload(orderId);
    const ts = '1700000010';
    expect((await post(body, { 'x-webhook-timestamp': ts, 'x-webhook-signature': sign(body, ts) })).status).toBe(200);

    const row = await rowFor(orderId);
    expect(row.status).toBe('failed');
    // Kept verbatim: a shop can only act on a failure by quoting it to their bank or to us.
    expect(row.failure_reason).toBe('Your bank declined the payment.');
    expect(row.failure_code).toBe('card_declined');
    expect(row.failed_at).toBeTruthy();
    // A failure must never touch the licence.
    expect(await licenseEnd()).toBe(before);
  });

  it('shows the shop its failed payment, apart from its successful ones', async () => {
    const info = (await owner.get('/api/billing')).body;
    const failed = info.payments.filter((p: { status: string }) => p.status === 'failed');
    expect(failed.length).toBeGreaterThan(0);
    expect(failed[0].failureReason).toBeTruthy();
    expect(failed[0].kind).toBe('plan');
    // And the successful ones are still there and still invoiced.
    expect(info.payments.some((p: { status: string }) => p.status === 'paid')).toBe(true);
  });

  it('never un-pays a settled order, however late the failure notice arrives', async () => {
    withKeys();
    const { orderId } = await startOrder();
    const paid = payload(orderId);
    stubCashfree(() => json({ order_status: 'PAID', order_amount: 1, cf_order_id: 'cf-late' }));
    await post(paid, { 'x-webhook-timestamp': '1700000011', 'x-webhook-signature': sign(paid, '1700000011') });
    expect((await rowFor(orderId)).status).toBe('paid');
    const after = await licenseEnd();

    // Cashfree sometimes delivers a failure for one attempt after a later attempt on the same order succeeded.
    const bad = failedPayload(orderId);
    expect((await post(bad, { 'x-webhook-timestamp': '1700000012', 'x-webhook-signature': sign(bad, '1700000012') })).status).toBe(200);
    expect((await rowFor(orderId)).status).toBe('paid');
    expect(await licenseEnd()).toBe(after);
  });

  it('writes the stretch of subscription that a settled payment bought', async () => {
    const info = (await owner.get('/api/billing')).body;
    expect(Array.isArray(info.periods)).toBe(true);
    const current = info.periods.find((p: { current: boolean }) => p.current);
    expect(current, 'the shop should have a period covering today').toBeTruthy();
    // A renewal bought early covers a stretch that has not started yet, so the licence runs to the end of the
    // furthest period rather than to the end of the one covering today.
    const furthest = info.periods.map((p: { endsOn: string }) => p.endsOn).sort().at(-1);
    expect(furthest).toBe(await licenseEnd());
    // Each stretch bought online is recorded once, against the payment that bought it.
    const paidPeriods = info.periods.filter((p: { source: string }) => p.source === 'paid');
    const ids = paidPeriods.map((p: { paymentId: string }) => p.paymentId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('believes Cashfree’s API, not the webhook body: a “success” for an unpaid order changes nothing', async () => {
    withKeys();
    const { orderId } = await startOrder();
    const before = await licenseEnd();
    const body = payload(orderId);
    const ts = '1700000002';

    stubCashfree(() => json({ order_status: 'ACTIVE' }));
    expect((await post(body, { 'x-webhook-timestamp': ts, 'x-webhook-signature': sign(body, ts) })).status).toBe(200);
    expect((await rowFor(orderId)).status).toBe('created');
    expect(await licenseEnd()).toBe(before);
  });

  it('shrugs off an order that is not ours and events that are not payments', async () => {
    withKeys();
    const ts = '1700000003';
    const stray = payload('lic_someone_else_9');
    stubCashfree(() => json({ order_status: 'PAID' }));
    expect((await post(stray, { 'x-webhook-timestamp': ts, 'x-webhook-signature': sign(stray, ts) })).status).toBe(200);

    const { orderId } = await startOrder();
    const dropped = JSON.stringify({ type: 'PAYMENT_FAILED_WEBHOOK', data: { order: { order_id: orderId }, payment: { payment_status: 'FAILED' } } });
    expect((await post(dropped, { 'x-webhook-timestamp': ts, 'x-webhook-signature': sign(dropped, ts) })).status).toBe(200);
    // A failure with no reason attached is still recorded as a failure, with wording the shop can read, rather
    // than being left to look like a checkout somebody closed.
    const row = await rowFor(orderId);
    expect(row.status).toBe('failed');
    expect(row.failure_reason).toMatch(/did not go through/i);
  });

  it('is shut while no keys are set, so nobody can forge a payment before setup', async () => {
    noKeys();
    const body = payload('lic_whatever_0');
    expect((await post(body, { 'x-webhook-timestamp': '1', 'x-webhook-signature': 'anything' })).status).toBe(401);
  });
});

describe('Cashfree: the page is allowed to reach it', () => {
  it('lets the checkout window load, talk to Cashfree and post its form', async () => {
    // Cashfree's checkout opens as an empty frame that its script fills by POSTing a form to Cashfree. Miss any
    // one of these and the shop sees a blank white window with no way to pay, which is exactly what happened once.
    // Asked of /api/health, not /, because the headers are set for the whole app and the page itself only exists
    // once the front end has been built: without a build, Express's own 404 answers with its own bare policy and
    // the check would be measuring that instead.
    const csp = String((await request(app).get('/api/health')).headers['content-security-policy'] ?? '');
    expect(csp).not.toBe('');
    const directive = (name: string) => (csp.split(';').find((d) => d.trim().startsWith(name + ' ')) ?? '').trim();
    expect(directive('script-src')).toContain('https://sdk.cashfree.com');
    expect(directive('frame-src')).toContain('https://payments.cashfree.com');
    expect(directive('connect-src')).toContain('https://api.cashfree.com');
    expect(directive('form-action')).toContain('https://api.cashfree.com');
    // Razorpay is gone, so nothing should still be reaching for it.
    expect(csp).not.toContain('razorpay');
  });
});

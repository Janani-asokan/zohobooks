import crypto from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { app, freshDb, login } from './helpers';
import request from 'supertest';
import { query } from '../src/db';
import { config } from '../src/config';

/**
 * Buying one add-on online, without anyone having to call us.
 *
 * The rule these tests exist to protect is the same one the licence tests protect: an add-on is switched on only
 * when Cashfree's own API says the order is PAID — never because the browser said so, never because a webhook
 * body said so, and never twice for the same payment.
 */
const KEYS = { appId: 'TEST_APP_ID', secretKey: 'test_secret_key', mode: 'sandbox' };
const withKeys = () => { (config as any).cashfree = { ...KEYS }; };
const noKeys = () => { (config as any).cashfree = null; };

let owner: Awaited<ReturnType<typeof login>>;
let sales: Awaited<ReturnType<typeof login>>;
let shopId: string;

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  sales = await login('sales@shop.com', 'sales123');
  shopId = String((await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id);
  // Start from a shop that does not have this add-on, so buying it is a real change.
  await query("UPDATE shop_features SET status = 'ended', ends_on = current_date - 1 WHERE shop_id = $1 AND feature_key = 'tally'", [shopId]);
});
afterAll(() => { noKeys(); });
afterEach(() => { vi.unstubAllGlobals(); });

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

function stubCashfree(reply: (url: string, body: any, method: string) => Response) {
  const calls: Array<{ url: string; body: any }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url: String(url), body });
    return reply(String(url), body, String(init?.method ?? 'GET'));
  }));
  return calls;
}

const rowFor = async (orderId: string) => (await query('SELECT * FROM subscription_payments WHERE gateway_order_id = $1', [orderId]))[0];
const liveLevel = async (key: string) => (await query(
  `SELECT level, ends_on FROM shop_features WHERE shop_id = $1 AND feature_key = $2 AND status = 'active'
     AND starts_on <= current_date AND (ends_on IS NULL OR ends_on >= current_date)`, [shopId, key]))[0];

async function startOrder(key = 'tally', level = 'standard', years = 1) {
  const calls = stubCashfree(() => json({ order_id: 'ignored', payment_session_id: 'session_add_1' }));
  const r = await owner.post(`/api/shop/features/${key}/order`).send({ level, years });
  expect(r.status).toBe(200);
  return { orderId: String(calls[0].body.order_id), res: r, calls };
}

describe('what the add-ons screen is told', () => {
  it('says whether it can sell at all, so it never shows a Buy button that goes nowhere', async () => {
    noKeys();
    expect((await owner.get('/api/shop/features')).body.onlinePayments).toBe(false);
    withKeys();
    expect((await owner.get('/api/shop/features')).body.onlinePayments).toBe(true);
  });

  it('refuses to start an order before any keys are set, and says why', async () => {
    noKeys();
    const r = await owner.post('/api/shop/features/tally/order').send({ level: 'standard', years: 1 });
    expect(r.status).toBe(501);
    expect(r.body.error).toMatch(/not set up/i);
    withKeys();
  });
});

describe('starting an add-on payment', () => {
  it('writes our own row, with our own price, before the customer reaches the payment page', async () => {
    withKeys();
    const { orderId, res, calls } = await startOrder('tally', 'standard', 1);

    expect(res.body.paymentSessionId).toBe('session_add_1');
    expect(JSON.stringify(res.body)).not.toContain(KEYS.secretKey);

    const row = await rowFor(orderId);
    expect(row.kind).toBe('addon');
    expect(row.feature_key).toBe('tally');
    expect(row.feature_level).toBe('standard');
    expect(row.status).toBe('created');

    // What Cashfree is asked for is the price plus GST, worked out here and not sent up by the browser.
    const charged = Number(calls[0].body.order_amount);
    expect(charged).toBeCloseTo(Number(row.amount) + Number(row.tax_amount), 2);
    expect(Number(row.tax_amount)).toBeGreaterThan(0);

    // Nothing is on yet. Money has not moved.
    expect(await liveLevel('tally')).toBeUndefined();
  });

  it('will not take a price from the browser', async () => {
    withKeys();
    const calls = stubCashfree(() => json({ order_id: 'x', payment_session_id: 's' }));
    await owner.post('/api/shop/features/tally/order').send({ level: 'standard', years: 1, amount: 1, yearly: 1 });
    expect(Number(calls[0].body.order_amount)).toBeGreaterThan(100);
  });

  it('refuses an unknown add-on, an unknown level, and a term nobody sells', async () => {
    withKeys();
    expect((await owner.post('/api/shop/features/not_a_feature/order').send({ level: 'standard' })).status).toBe(404);
    expect((await owner.post('/api/shop/features/tally/order').send({ level: 'gold' })).status).toBe(400);
    expect((await owner.post('/api/shop/features/tally/order').send({ level: 'standard', years: 9 })).status).toBe(400);
  });

  it('is the owner’s to do: a salesperson cannot buy add-ons for the business', async () => {
    withKeys();
    expect((await sales.post('/api/shop/features/tally/order').send({ level: 'standard', years: 1 })).status).toBe(403);
  });
});

describe('settling the payment', () => {
  it('turns nothing on while Cashfree says the order is not paid', async () => {
    withKeys();
    const { orderId } = await startOrder();
    stubCashfree(() => json({ order_status: 'ACTIVE', order_amount: 1 }));
    const r = await owner.post('/api/shop/features/checkout/verify').send({ orderId });
    expect(r.body.ok).toBe(false);
    expect(await liveLevel('tally')).toBeUndefined();
    // The row is left pending rather than failed: a UPI payment can still land a minute later.
    expect((await rowFor(orderId)).status).toBe('created');
  });

  it('turns the add-on on for a year once Cashfree says it is paid, and raises one invoice', async () => {
    withKeys();
    const { orderId } = await startOrder('tally', 'standard', 1);
    stubCashfree(() => json({ order_status: 'PAID', order_amount: 1, cf_order_id: 'cf-add-1' }));
    const r = await owner.post('/api/shop/features/checkout/verify').send({ orderId });
    expect(r.body.ok).toBe(true);

    const live = await liveLevel('tally');
    expect(live?.level).toBe('standard');
    const days = Math.round((new Date(live!.ends_on).getTime() - Date.now()) / 86400000);
    expect(days).toBeGreaterThan(350);
    expect(days).toBeLessThan(370);

    const row = await rowFor(orderId);
    expect(row.status).toBe('paid');
    expect(row.reference).toBe('cf-add-1');

    // Asking a second time changes nothing — the same answer, and still one paid row.
    const again = await owner.post('/api/shop/features/checkout/verify').send({ orderId });
    expect(again.body.ok).toBe(true);
    expect((await query("SELECT count(*)::int AS n FROM subscription_payments WHERE shop_id = $1 AND kind = 'addon' AND status = 'paid'", [shopId]))[0].n).toBe(1);
  });

  it('one shop can never settle another shop’s add-on order', async () => {
    withKeys();
    const { orderId } = await startOrder('field');
    await query('UPDATE subscription_payments SET shop_id = (SELECT id FROM shops WHERE id <> $1 LIMIT 1) WHERE gateway_order_id = $2', [shopId, orderId]);
    stubCashfree(() => json({ order_status: 'PAID', order_amount: 1 }));
    expect((await owner.post('/api/shop/features/checkout/verify').send({ orderId })).status).toBe(404);
  });

  it('a second year bought early is added to the time already left, not instead of it', async () => {
    withKeys();
    const before = await liveLevel('tally');
    expect(before).toBeTruthy();
    const { orderId } = await startOrder('tally', 'standard', 1);
    stubCashfree(() => json({ order_status: 'PAID', order_amount: 1, cf_order_id: 'cf-add-2' }));
    expect((await owner.post('/api/shop/features/checkout/verify').send({ orderId })).body.ok).toBe(true);
    const after = await liveLevel('tally');
    const added = Math.round((new Date(after!.ends_on).getTime() - new Date(before!.ends_on).getTime()) / 86400000);
    expect(added).toBeGreaterThan(350);
  });
});

describe('the webhook, for the shop that closed the tab', () => {
  const sign = (raw: string, ts: string) =>
    crypto.createHmac('sha256', KEYS.secretKey).update(ts + raw).digest('base64');
  const payload = (orderId: string) => JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: orderId }, payment: { payment_status: 'SUCCESS' } } });

  it('turns the add-on on by itself, and a second delivery does nothing more', async () => {
    withKeys();
    const { orderId } = await startOrder('offers_loyalty');
    stubCashfree(() => json({ order_status: 'PAID', order_amount: 1, cf_order_id: 'cf-hook-1' }));
    const raw = payload(orderId);
    const ts = String(Date.now());
    const send = () => request(app).post('/api/webhooks/cashfree')
      .set('content-type', 'application/json')
      .set('x-webhook-timestamp', ts)
      .set('x-webhook-signature', sign(raw, ts))
      .send(raw);

    expect((await send()).status).toBe(200);
    const live = await liveLevel('offers_loyalty');
    expect(live).toBeTruthy();
    const endsOn = live!.ends_on;

    expect((await send()).status).toBe(200);
    expect((await liveLevel('offers_loyalty'))!.ends_on).toEqual(endsOn); // not a second year
  });

  it('an unsigned delivery turns nothing on', async () => {
    withKeys();
    await query("UPDATE shop_features SET status = 'ended', ends_on = current_date - 1 WHERE shop_id = $1 AND feature_key = 'recurring'", [shopId]);
    const { orderId } = await startOrder('recurring');
    const raw = payload(orderId);
    const r = await request(app).post('/api/webhooks/cashfree')
      .set('content-type', 'application/json')
      .set('x-webhook-timestamp', String(Date.now()))
      .set('x-webhook-signature', 'not-a-signature')
      .send(raw);
    expect(r.status).toBe(401);
    expect(await liveLevel('recurring')).toBeUndefined();
  });
});

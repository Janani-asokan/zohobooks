import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { app, freshDb, login } from './helpers';
import { config } from '../src/config';
import { query } from '../src/db';

/**
 * The two WhatsApp templates a customer or a user receives: the payment confirmation and the sign-in code.
 * Meta is never really called; every test stubs fetch and reads back the body that would have gone to Graph.
 */
const saved = config.whatsapp;
beforeAll(async () => {
  await freshDb();
  config.whatsapp = { token: 'test-token', phoneId: '123456', appSecret: 's', verifyToken: 'v', template: 'support_followup', templateLang: 'en', version: 'v21.0' };
});
afterAll(async () => {
  config.whatsapp = saved;
  await query('UPDATE platform_config SET wa = NULL WHERE id = 1');
});
afterEach(() => { vi.unstubAllGlobals(); });

/** Records every Graph call and answers each one the way Meta does. */
function captureGraph() {
  const calls: Array<{ url: string; body: any }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.TEST' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  return calls;
}

const admin = () => login('admin@ledgerly.in', 'admin123');

describe('super admin sets the templates up', () => {
  it('refuses a template name Meta would never accept, and one switched on without a name', async () => {
    const a = await admin();
    const bad = await a.put('/api/platform/whatsapp').send({ pay: { name: 'Payment Received!', lang: 'en', enabled: false, vars: ['amount'] }, otp: { name: '', lang: 'en_US', enabled: false, codeInButton: false } });
    expect(bad.status).toBe(400);
    const noName = await a.put('/api/platform/whatsapp').send({ pay: { name: '', lang: 'en', enabled: true, vars: ['amount'] }, otp: { name: '', lang: 'en_US', enabled: false, codeInButton: false } });
    expect(noName.status).toBe(400);
    const noVars = await a.put('/api/platform/whatsapp').send({ pay: { name: 'payment_received', lang: 'en', enabled: true, vars: [] }, otp: { name: '', lang: 'en_US', enabled: false, codeInButton: false } });
    expect(noVars.status).toBe(400);
  });

  it('saves the names and the variable order, and never hands the token to the browser', async () => {
    const a = await admin();
    const r = await a.put('/api/platform/whatsapp').send({
      pay: { name: 'payment_received', lang: 'en', enabled: true, vars: ['customer', 'invoice', 'amount', 'balance'] },
      otp: { name: 'login_code', lang: 'en_US', enabled: true, codeInButton: true },
    });
    expect(r.status).toBe(200);
    expect(r.body.pay).toMatchObject({ name: 'payment_received', enabled: true, vars: ['customer', 'invoice', 'amount', 'balance'] });
    expect(r.body.otp).toMatchObject({ name: 'login_code', lang: 'en_US', enabled: true, codeInButton: true });
    expect(JSON.stringify(r.body)).not.toContain('test-token');
  });

  it('is closed to a shop login', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    expect([401, 403]).toContain((await owner.get('/api/platform/whatsapp')).status);
    expect([401, 403]).toContain((await owner.put('/api/platform/whatsapp').send({})).status);
  });
});

describe('payment confirmation', () => {
  it('sends the template, in the configured order, when a payment is recorded', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const customers = (await owner.get('/api/shop/customers')).body;
    const withPhone = customers.find((c: any) => c.phone);
    expect(withPhone, 'the seed needs a customer with a phone').toBeTruthy();

    const item = (await owner.get('/api/shop/items')).body[0];
    const day = new Date().toISOString().slice(0, 10);
    const issued = await owner.post('/api/shop/invoices').send({ customerId: withPhone.id, date: day, dueDate: day, withGst: true, lines: [{ itemId: item.id, qty: 1 }] });
    expect(issued.status).toBe(200);

    const calls = captureGraph();
    const pay = await owner.post(`/api/shop/invoices/${issued.body.id}/payments`)
      .send({ date: day, amount: issued.body.total, tdsAmount: 0, mode: 'UPI', reference: '', notes: '' });
    expect(pay.status).toBe(200);
    // The send is fired after the transaction commits, so give the event loop a turn.
    await new Promise((r) => setTimeout(r, 120));

    const sent = calls.find((c) => c.body?.type === 'template' && c.body?.template?.name === 'payment_received');
    expect(sent, 'a payment confirmation should have gone out').toBeTruthy();
    const params = sent!.body.template.components[0].parameters.map((p: any) => p.text);
    expect(params).toHaveLength(4);
    expect(params[1]).toBe(issued.body.number);            // {{2}} is the invoice number
    expect(params[2]).toContain('₹');                       // {{3}} is the amount paid
    expect(params[3]).toBe('₹0.00');                        // {{4}} is the balance, now cleared
    expect(sent!.body.to).toMatch(/^91\d{10}$/);
  });

  it('records the payment even when Meta refuses the message', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const customers = (await owner.get('/api/shop/customers')).body;
    const withPhone = customers.find((c: any) => c.phone);
    const item = (await owner.get('/api/shop/items')).body[0];
    const day = new Date().toISOString().slice(0, 10);
    const issued = await owner.post('/api/shop/invoices').send({ customerId: withPhone.id, date: day, dueDate: day, withGst: true, lines: [{ itemId: item.id, qty: 1 }] });
    expect(issued.status).toBe(200);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Template not found' } }), { status: 400, headers: { 'content-type': 'application/json' } })));
    const pay = await owner.post(`/api/shop/invoices/${issued.body.id}/payments`)
      .send({ date: day, amount: issued.body.total, tdsAmount: 0, mode: 'Cash', reference: '', notes: '' });
    expect(pay.status).toBe(200);
    expect(pay.body.amountPaid).toBeCloseTo(issued.body.total, 2);
  });
});

describe('sign-in code on WhatsApp', () => {
  it('offers the WhatsApp channel once the template is on', async () => {
    const r = await request(app).get('/api/auth/otp');
    expect(r.body.whatsapp).toBe(true);
    expect(r.body.on).toBe(true);
  });

  it('sends a six-digit code and signs the user in with it', async () => {
    const [user] = await query<{ phone: string }>("SELECT phone FROM users WHERE phone <> '' AND active LIMIT 1");
    expect(user, 'the seed needs a login with a mobile number').toBeTruthy();
    const calls = captureGraph();
    const sent = await request(app).post('/api/auth/otp/send').set('X-Requested-With', 'ledgerly').send({ phone: user.phone, channel: 'whatsapp' });
    expect(sent.status).toBe(200);
    expect(sent.body.channel).toBe('whatsapp');

    const msg = calls.find((c) => c.body?.template?.name === 'login_code');
    expect(msg, 'the login template should have been sent').toBeTruthy();
    const code = msg!.body.template.components[0].parameters[0].text;
    expect(code).toMatch(/^\d{6}$/);
    // The one-tap copy button carries the same code.
    expect(msg!.body.template.components[1]).toMatchObject({ type: 'button', sub_type: 'url', parameters: [{ text: code }] });

    // Only the hash is kept, never the code itself.
    const [row] = await query<{ code_hash: string; channel: string }>('SELECT code_hash, channel FROM login_otps WHERE mobile = $1', [user.phone]);
    expect(row.channel).toBe('whatsapp');
    expect(row.code_hash).toHaveLength(64);
    expect(row.code_hash).not.toContain(code);

    const wrong = await request(app).post('/api/auth/otp/verify').set('X-Requested-With', 'ledgerly').send({ phone: user.phone, otp: code === '000000' ? '111111' : '000000' });
    expect(wrong.status).toBe(401);

    const ok = await request(app).post('/api/auth/otp/verify').set('X-Requested-With', 'ledgerly').send({ phone: user.phone, otp: code });
    expect(ok.status).toBe(200);
    expect(ok.body.user?.email ?? ok.body.email).toBeTruthy();
    // A used code is gone, so it can't be replayed.
    expect(await query('SELECT 1 FROM login_otps WHERE mobile = $1', [user.phone])).toHaveLength(0);
  });
});

import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { app, freshDb, login } from './helpers';
import { query } from '../src/db';

/**
 * WhatsApp through MSG91: the payment confirmation and the sign-in code. MSG91 is never really called; each test
 * stubs fetch, reads back the request that would have gone out, and answers the way MSG91 does.
 *
 * The behaviour that matters most here is that MSG91 reports failures as HTTP 200 with an error payload. A wrong
 * OTP, an expired token and an unapproved template all answer 200, so anything that trusted the status code would
 * sign the wrong person in. Several tests below assert that a 200 error is treated as a failure.
 */
beforeAll(async () => {
  await freshDb();
  // WhatsApp and the widget use the authkey saved for SMS.
  await query(`UPDATE platform_config SET sms = jsonb_build_object('authKey', 'k-test', 'templateId', 't-1', 'enabled', false) WHERE id = 1`);
  await query("UPDATE users SET phone = '9840012345' WHERE email = 'owner@shop.com'");
  await query('DELETE FROM login_otps');
});
afterAll(async () => { await query('UPDATE platform_config SET wa = NULL WHERE id = 1'); });
afterEach(() => { vi.unstubAllGlobals(); });

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

/** Records every MSG91 call and answers each by URL. */
function stubMsg91(reply: (url: string, body: any) => Response) {
  const calls: Array<{ url: string; body: any }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url: u, body });
    return reply(u, body);
  }));
  return calls;
}

const admin = () => login('admin@ledgerly.in', 'admin123');
const agent = () => request.agent(app);
const post = (a: ReturnType<typeof agent>, url: string, body: object) => a.post(url).set('X-Requested-With', 'ledgerly').send(body);

const TEMPLATES = {
  data: [
    { template_name: 'payment_received', language: 'en', status: 'approved', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}}, we received {{2}} for invoice {{3}}.' }] },
    { template_name: 'not_approved_yet', language: 'en', status: 'pending', components: [{ type: 'BODY', text: 'Hello {{1}}' }] },
  ],
};

describe('reading the account from MSG91', () => {
  it('lists the WhatsApp numbers and the approved templates, with their variable count', async () => {
    const a = await admin();
    stubMsg91((u) => {
      if (u.includes('whatsapp-activation')) return json({ type: 'success', data: [{ whatsapp_number: '919000011111' }, { number: '919000022222' }] });
      if (u.includes('get-template-client')) return json(TEMPLATES);
      return json({ type: 'error', message: 'unexpected ' + u });
    });
    const nums = await a.get('/api/platform/whatsapp/numbers');
    expect(nums.body.ok).toBe(true);
    expect(nums.body.numbers).toEqual(expect.arrayContaining(['919000011111', '919000022222']));

    const tpl = await a.get('/api/platform/whatsapp/templates?number=919000011111');
    expect(tpl.body.ok).toBe(true);
    const t = tpl.body.templates.find((x: any) => x.name === 'payment_received');
    expect(t).toMatchObject({ language: 'en', status: 'approved', variables: 3 });
    expect(t.body).toContain('{{1}}');
  });

  it('reports MSG91’s own wording when the key is wrong, instead of pretending it worked', async () => {
    const a = await admin();
    // MSG91 answers 200 with an error payload; res.ok would be true here.
    stubMsg91(() => json({ type: 'error', message: 'Authentication Failure - Invalid Auth Value' }));
    const nums = await a.get('/api/platform/whatsapp/numbers');
    expect(nums.body.ok).toBe(false);
    expect(nums.body.error).toContain('Authentication Failure');
    expect(nums.body.numbers).toEqual([]);
  });
});

describe('super admin settings', () => {
  it('will not switch the payment message on without a number, a template and its variables', async () => {
    const a = await admin();
    const base = { integratedNumber: '', pay: { name: '', lang: '', enabled: true, vars: [] }, otp: { widgetId: '', enabled: false } };
    expect((await a.put('/api/platform/whatsapp').send(base)).status).toBe(400);
    expect((await a.put('/api/platform/whatsapp').send({ ...base, integratedNumber: '919000011111' })).status).toBe(400);
    expect((await a.put('/api/platform/whatsapp').send({ ...base, integratedNumber: '919000011111', pay: { name: 'payment_received', lang: 'en', enabled: true, vars: [] } })).status).toBe(400);
    // A widget ID is required before sign-in codes can be switched on.
    expect((await a.put('/api/platform/whatsapp').send({ ...base, pay: { name: '', lang: '', enabled: false, vars: [] }, otp: { widgetId: '', enabled: true } })).status).toBe(400);
  });

  it('saves the number, template and variable order, and never returns the authkey', async () => {
    const a = await admin();
    const r = await a.put('/api/platform/whatsapp').send({
      integratedNumber: '919000011111',
      pay: { name: 'payment_received', lang: 'en', enabled: true, vars: ['customer', 'amount', 'invoice'] },
      otp: { widgetId: '366c67724656383631313031', enabled: true },
    });
    expect(r.status).toBe(200);
    expect(r.body.pay).toMatchObject({ name: 'payment_received', enabled: true, vars: ['customer', 'amount', 'invoice'] });
    expect(r.body.otp).toMatchObject({ widgetId: '366c67724656383631313031', enabled: true });
    expect(JSON.stringify(r.body)).not.toContain('k-test');
  });

  it('is closed to a shop login', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    expect([401, 403]).toContain((await owner.get('/api/platform/whatsapp')).status);
    expect([401, 403]).toContain((await owner.get('/api/platform/whatsapp/numbers')).status);
    expect([401, 403]).toContain((await owner.put('/api/platform/whatsapp').send({})).status);
  });
});

describe('MSG91 answering with a redirect', () => {
  it('follows a 308 that carries no Location, which is how the gateway asks for the trailing slash', async () => {
    const a = await admin();
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: any) => {
      const u = String(url);
      seen.push(u);
      if (u.includes('whatsapp-activation') && !u.includes('activation/')) return new Response('', { status: 308 });
      return json({ data: [{ number: '919000011111' }] });
    }));
    const r = await a.get('/api/platform/whatsapp/numbers');
    expect(r.status).toBe(200);
    expect(r.body.ok, JSON.stringify(r.body)).toBe(true);
    expect(seen[1]).toContain('whatsapp-activation/');
    expect(r.body.numbers).toContain('919000011111');
  });

  it('reports what MSG91 actually said when a call fails, not just the status', async () => {
    const a = await admin();
    vi.stubGlobal('fetch', vi.fn(async () => json({ status: 'fail', hasError: true, errors: 'Unauthorized' }, 401)));
    const r = await a.get('/api/platform/whatsapp/numbers');
    expect(r.body.ok).toBe(false);
    expect(r.body.error).toContain('Unauthorized');
  });
});

describe('what a test really proves', () => {
  it('reports the category, so an authentication template can be spotted before it is chosen', async () => {
    const a = await admin();
    stubMsg91(() => json({ data: [{ template_name: 'corpus_360_authentication_otp', language: 'en', status: 'approved', category: 'AUTHENTICATION', components: [{ type: 'BODY', text: 'Your code is {{1}}' }] }] }));
    const r = await a.get('/api/platform/whatsapp/templates?number=919000011111');
    expect(r.body.templates[0].category).toBe('AUTHENTICATION');
  });

  it('passes back what MSG91 answered, because accepting a message is not delivering it', async () => {
    const a = await admin();
    stubMsg91(() => json({ type: 'success', message: 'queued for delivery' }));
    const r = await a.post('/api/platform/whatsapp/test').send({ phone: '6383495030', name: 'payment_received', lang: 'en', vars: ['customer'], number: '919000011111' });
    expect(r.body.ok).toBe(true);
    expect(r.body.said).toBe('queued for delivery');
  });
});

describe('sign-in codes sent on a template instead of the widget', () => {
  const useTemplate = () => query(`UPDATE platform_config SET wa = jsonb_set(wa, '{otp}', '{"widgetId":"366c67724656383631313031","enabled":true,"mode":"template","template":{"name":"login_code","lang":"en"}}') WHERE id = 1`);
  const useWidget = () => query(`UPDATE platform_config SET wa = jsonb_set(wa, '{otp}', '{"widgetId":"366c67724656383631313031","enabled":true,"mode":"widget","retryChannel":""}') WHERE id = 1`);

  it('sends the code on the template and signs in with it, without the widget', async () => {
    await useTemplate();
    await query('DELETE FROM login_otps');
    const calls = stubMsg91(() => json({ type: 'success', message: 'queued' }));
    const a = agent();
    const sent = await post(a, '/api/auth/otp/send', { phone: '9840012345', channel: 'whatsapp' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.channel).toBe('whatsapp');

    // The widget was not called at all; the template carries the code as its only variable.
    expect(calls.some((c) => c.url.includes('/widget/'))).toBe(false);
    const out = calls.find((c) => c.url.includes('whatsapp-outbound-message/bulk'))!;
    const group = out.body.payload.template.to_and_components[0];
    expect(out.body.payload.template.name).toBe('login_code');
    expect(group.to[0]).toBe('919840012345');
    const code = group.components.body_1.value;
    expect(code).toMatch(/^\d{6}$/);

    // The code itself is never stored, only a salted hash of it.
    const [row] = await query('SELECT code_hash, req_id FROM login_otps WHERE mobile = $1', ['9840012345']);
    expect(row.req_id).toBe('');
    expect(row.code_hash).not.toContain(code);

    const ok = await post(a, '/api/auth/otp/verify', { phone: '9840012345', otp: code });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    await useWidget();
  });

  it('refuses a wrong code, and refuses the right code sent to another number', async () => {
    await useTemplate();
    await query('DELETE FROM login_otps');
    const calls = stubMsg91(() => json({ type: 'success', message: 'queued' }));
    await post(agent(), '/api/auth/otp/send', { phone: '9840012345', channel: 'whatsapp' });
    const code = calls.find((c) => c.url.includes('bulk'))!.body.payload.template.to_and_components[0].components.body_1.value;

    const wrong = await post(agent(), '/api/auth/otp/verify', { phone: '9840012345', otp: code === '000000' ? '111111' : '000000' });
    expect(wrong.status).toBe(401);
    // The hash is bound to the mobile, so the same code cannot sign another number in.
    const other = await post(agent(), '/api/auth/otp/verify', { phone: '9000000000', otp: code });
    expect(other.status).toBe(401);
    await useWidget();
    await query('DELETE FROM login_otps');
  });
});

describe('a widget whose WhatsApp is a retry channel', () => {
  it('asks for the retry after sending, so the code goes out on WhatsApp too', async () => {
    const a = await admin();
    const calls = stubMsg91(() => json({ type: 'success', message: 'OTP sent successfully', reqId: 'req-retry-1' }));
    const r = await a.post('/api/platform/whatsapp/otp-test').send({ phone: '6383495030', widgetId: 'w1', retryChannel: 'whatsapp' });
    expect(r.body.ok, JSON.stringify(r.body)).toBe(true);
    const retry = calls.find((c) => c.url.endsWith('/retryOtp'));
    expect(retry, 'the retry should have been asked for').toBeTruthy();
    expect(retry!.body).toMatchObject({ widgetId: 'w1', reqId: 'req-retry-1', retryChannel: 'whatsapp' });
    expect(r.body.said).toContain('accepted');
  });

  it('says so when MSG91 refuses the retry, instead of swallowing it', async () => {
    const a = await admin();
    stubMsg91((u) => u.endsWith('/retryOtp')
      ? json({ type: 'error', message: 'Retry channel not configured' })
      : json({ type: 'success', message: 'OTP sent successfully', reqId: 'req-retry-2' }));
    const r = await a.post('/api/platform/whatsapp/otp-test').send({ phone: '6383495030', widgetId: 'w1', retryChannel: 'nosuch' });
    expect(r.body.ok).toBe(true);
    expect(r.body.said).toContain('Retry channel not configured');
  });

  it('still signs in when the retry is refused, because the code is already out on the first channel', async () => {
    await query(`UPDATE platform_config SET wa = jsonb_set(wa, '{otp,retryChannel}', '"nosuch"') WHERE id = 1`);
    stubMsg91((u) => {
      if (u.endsWith('/retryOtp')) return json({ type: 'error', message: 'Retry channel not configured' });
      if (u.endsWith('/sendOtp')) return json({ type: 'success', message: 'OTP sent successfully', reqId: 'req-retry-3' });
      return json({ type: 'error', message: 'unexpected ' + u });
    });
    const sent = await post(agent(), '/api/auth/otp/send', { phone: '9840012345', channel: 'whatsapp' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    await query(`UPDATE platform_config SET wa = jsonb_set(wa, '{otp,retryChannel}', '""') WHERE id = 1`);
    // This send counts against the one-every-30-seconds rule, so the sign-in tests below start from a clean slate.
    await query('DELETE FROM login_otps');
  });
});

describe('testing before saving', () => {
  it('tests the widget ID typed into the form, not the saved one', async () => {
    const a = await admin();
    await query("UPDATE platform_config SET wa = jsonb_set(wa, '{otp,widgetId}', '\"\"') WHERE id = 1");
    const calls = stubMsg91(() => json({ type: 'success', message: 'OTP sent successfully', reqId: 'req-form-1' }));
    const r = await a.post('/api/platform/whatsapp/otp-test').send({ phone: '6383495030', widgetId: 'typed123widget' });
    expect(r.body.ok, JSON.stringify(r.body)).toBe(true);
    // The reqId and MSG91's own wording come back, because a code that never arrives is traced from them.
    expect(r.body.reqId).toBe('req-form-1');
    expect(r.body.said).toBe('OTP sent successfully');
    expect(calls.find((c) => c.url.endsWith('/sendOtp'))!.body.widgetId).toBe('typed123widget');
    await query(`UPDATE platform_config SET wa = jsonb_set(wa, '{otp,widgetId}', '"366c67724656383631313031"') WHERE id = 1`);
  });

  it('tests the sender number typed into the form, not the saved one', async () => {
    const a = await admin();
    const calls = stubMsg91(() => json({ type: 'success', message: 'queued' }));
    const r = await a.post('/api/platform/whatsapp/test').send({ phone: '6383495030', name: 'payment_received', lang: 'en', vars: ['customer'], number: '918888877777' });
    expect(r.body.ok, JSON.stringify(r.body)).toBe(true);
    expect(calls.find((c) => c.url.includes('bulk'))!.body.integrated_number).toBe('918888877777');
  });
});

describe('payment confirmation', () => {
  const issueInvoice = async (owner: any) => {
    const customers = (await owner.get('/api/shop/customers')).body;
    const withPhone = customers.find((c: any) => c.phone);
    expect(withPhone, 'the seed needs a customer with a phone').toBeTruthy();
    const item = (await owner.get('/api/shop/items')).body[0];
    const day = new Date().toISOString().slice(0, 10);
    const inv = await owner.post('/api/shop/invoices').send({ customerId: withPhone.id, date: day, dueDate: day, withGst: true, lines: [{ itemId: item.id, qty: 1 }] });
    expect(inv.status).toBe(200);
    return { inv: inv.body, day };
  };

  it('sends the chosen template, in the saved order, to the customer’s number', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const { inv, day } = await issueInvoice(owner);
    const calls = stubMsg91(() => json({ type: 'success', message: 'queued' }));
    const pay = await owner.post(`/api/shop/invoices/${inv.id}/payments`).send({ date: day, amount: inv.total, tdsAmount: 0, mode: 'UPI', reference: '', notes: '' });
    expect(pay.status).toBe(200);
    await new Promise((r) => setTimeout(r, 150));

    const sent = calls.find((c) => c.url.includes('whatsapp-outbound-message/bulk'));
    expect(sent, 'a payment confirmation should have gone out').toBeTruthy();
    expect(sent!.body.integrated_number).toBe('919000011111');
    const t = sent!.body.payload.template;
    expect(t.name).toBe('payment_received');
    expect(t.language.code).toBe('en');
    const group = t.to_and_components[0];
    expect(group.to[0]).toMatch(/^91\d{10}$/);
    // vars were saved as customer, amount, invoice.
    expect(group.components.body_2.value).toContain('₹');
    expect(group.components.body_3.value).toBe(inv.number);
  });

  it('sends one for a counter sale at the POS, which is paid in full as it is rung up', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const customers = (await owner.get('/api/shop/customers')).body;
    const withPhone = customers.find((c: any) => c.phone);
    const item = (await owner.get('/api/shop/items')).body[0];
    const calls = stubMsg91(() => json({ type: 'success', message: 'queued' }));
    const sale = await owner.post('/api/shop/pos/sale').send({ customerId: withPhone.id, lines: [{ itemId: item.id, qty: 1 }], withGst: true, mode: 'Cash', tendered: 100000, reference: '' });
    expect(sale.status, JSON.stringify(sale.body)).toBe(200);
    await new Promise((r) => setTimeout(r, 150));

    const sent = calls.find((c) => c.url.includes('whatsapp-outbound-message/bulk'));
    expect(sent, 'a counter sale should confirm too').toBeTruthy();
    const group = sent!.body.payload.template.to_and_components[0];
    expect(group.components.body_3.value).toBe(sale.body.invoice.number);
  });

  it('sends nothing for a walk-in counter sale, because there is no customer to send to', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const item = (await owner.get('/api/shop/items')).body[0];
    const calls = stubMsg91(() => json({ type: 'success', message: 'queued' }));
    const sale = await owner.post('/api/shop/pos/sale').send({ customerId: null, lines: [{ itemId: item.id, qty: 1 }], withGst: true, mode: 'Cash', tendered: 100000, reference: '' });
    expect(sale.status, JSON.stringify(sale.body)).toBe(200);
    await new Promise((r) => setTimeout(r, 150));
    expect(calls.find((c) => c.url.includes('whatsapp-outbound-message/bulk'))).toBeFalsy();
  });

  it('keeps the payment when MSG91 refuses the message, including a 200 that carries an error', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const { inv, day } = await issueInvoice(owner);
    stubMsg91(() => json({ type: 'error', message: 'Template not approved for this number' }));
    const pay = await owner.post(`/api/shop/invoices/${inv.id}/payments`).send({ date: day, amount: inv.total, tdsAmount: 0, mode: 'Cash', reference: '', notes: '' });
    expect(pay.status).toBe(200);
    expect(pay.body.amountPaid).toBeCloseTo(inv.total, 2);
  });
});

describe('sign-in codes through the OTP widget', () => {
  it('offers the WhatsApp channel once the widget is on', async () => {
    const r = await request(app).get('/api/auth/otp');
    expect(r.body.whatsapp).toBe(true);
    expect(r.body.on).toBe(true);
  });

  it('sends a code, keeps the reqId, and signs the owner in on the number MSG91 confirms', async () => {
    const calls = stubMsg91((u) => {
      if (u.endsWith('/sendOtp')) return json({ type: 'success', message: 'OTP sent successfully', reqId: 'req-abc-1' });
      if (u.endsWith('/verifyOtp')) return json({ type: 'success', message: 'jwt-token-xyz' });
      if (u.endsWith('/verifyAccessToken')) return json({ type: 'success', message: '919840012345' });
      return json({ type: 'error', message: 'unexpected ' + u });
    });
    const a = agent();
    const sent = await post(a, '/api/auth/otp/send', { phone: '9840012345', channel: 'whatsapp' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.channel).toBe('whatsapp');

    const send = calls.find((c) => c.url.endsWith('/sendOtp'))!;
    expect(send.body).toMatchObject({ widgetId: '366c67724656383631313031', identifier: '919840012345' });

    const [row] = await query<{ req_id: string; channel: string }>('SELECT req_id, channel FROM login_otps WHERE mobile = $1', ['9840012345']);
    expect(row).toMatchObject({ req_id: 'req-abc-1', channel: 'whatsapp' });

    const ok = await post(agent(), '/api/auth/otp/verify', { phone: '9840012345', otp: '123456' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const verify = calls.find((c) => c.url.endsWith('/verifyOtp'))!;
    expect(verify.body).toMatchObject({ reqId: 'req-abc-1', otp: '123456' });
    // The access token is exchanged for the identifier; we never trust the number the browser sent.
    expect(calls.some((c) => c.url.endsWith('/verifyAccessToken') && c.body['access-token'] === 'jwt-token-xyz')).toBe(true);
    expect(await query('SELECT 1 FROM login_otps WHERE mobile = $1', ['9840012345'])).toHaveLength(0);
  });

  it('refuses a wrong code even though MSG91 reports it with HTTP 200', async () => {
    stubMsg91((u) => {
      if (u.endsWith('/sendOtp')) return json({ type: 'success', reqId: 'req-abc-2' });
      if (u.endsWith('/verifyOtp')) return json({ type: 'error', message: 'OTP not verified' });
      return json({ type: 'error', message: 'unexpected' });
    });
    expect((await post(agent(), '/api/auth/otp/send', { phone: '9840012345', channel: 'whatsapp' })).status).toBe(200);
    const bad = await post(agent(), '/api/auth/otp/verify', { phone: '9840012345', otp: '000000' });
    expect(bad.status).toBe(401);
  });

  it('refuses when MSG91 verifies a different number than the one being signed in', async () => {
    await query('DELETE FROM login_otps');
    stubMsg91((u) => {
      if (u.endsWith('/sendOtp')) return json({ type: 'success', reqId: 'req-abc-3' });
      if (u.endsWith('/verifyOtp')) return json({ type: 'success', message: 'jwt-token-other' });
      // A different mobile comes back: the sign-in must not be allowed.
      if (u.endsWith('/verifyAccessToken')) return json({ type: 'success', message: '919111122222' });
      return json({ type: 'error', message: 'unexpected' });
    });
    expect((await post(agent(), '/api/auth/otp/send', { phone: '9840012345', channel: 'whatsapp' })).status).toBe(200);
    const r = await post(agent(), '/api/auth/otp/verify', { phone: '9840012345', otp: '123456' });
    expect(r.status).toBe(401);
  });
});

/**
 * When the widget's first channel is SMS, nothing goes out on WhatsApp until the retry names that channel.
 * The retry's failure was swallowed and the screen still read "Sent on WhatsApp" — so someone who asked for
 * WhatsApp could be sent an SMS, or nothing at all, and be told neither. That is the likeliest reason a code
 * "never arrives on WhatsApp", and it is the thing a shopkeeper cannot diagnose for themselves.
 */
describe('a WhatsApp code that may not have gone by WhatsApp', () => {
  const widgetRetryingToWhatsapp = () => query(
    `UPDATE platform_config SET wa = jsonb_set(wa, '{otp}', '{"widgetId":"366c67724656383631313031","enabled":true,"mode":"widget","retryChannel":"whatsapp"}') WHERE id = 1`,
  );
  const plainWidget = () => query(
    `UPDATE platform_config SET wa = jsonb_set(wa, '{otp}', '{"widgetId":"366c67724656383631313031","enabled":true,"mode":"widget","retryChannel":""}') WHERE id = 1`,
  );

  it('says so when the push to WhatsApp was refused, instead of claiming it was sent', async () => {
    await widgetRetryingToWhatsapp();
    await query('DELETE FROM login_otps');
    const calls = stubMsg91((u) => (u.includes('retryOtp')
      ? json({ type: 'error', message: 'channel not enabled on this widget' }, 400)
      : json({ type: 'success', message: 'sent', reqId: 'RQ-1' })));

    const sent = await post(agent(), '/api/auth/otp/send', { phone: '9840012345', channel: 'whatsapp' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(calls.some((c) => c.url.includes('retryOtp')), 'the retry to WhatsApp was never attempted').toBe(true);
    // The code is out on the widget's first channel, so sign-in must still work — it is not an error.
    expect(sent.body.sent).toBe(true);
    expect(sent.body.unsure, 'a refused WhatsApp push was reported as a successful WhatsApp send').toBe(true);
    expect(String(sent.body.message), 'the person was not told to check their SMS').toMatch(/SMS/i);
    await plainWidget();
    await query('DELETE FROM login_otps');
  });

  it('claims nothing it cannot stand behind when the push succeeds', async () => {
    await widgetRetryingToWhatsapp();
    await query('DELETE FROM login_otps');
    stubMsg91(() => json({ type: 'success', message: 'sent', reqId: 'RQ-2' }));
    const sent = await post(agent(), '/api/auth/otp/send', { phone: '9840012345', channel: 'whatsapp' });
    expect(sent.status).toBe(200);
    expect(sent.body.unsure, 'a WhatsApp send that worked was hedged anyway').toBeUndefined();
    expect(String(sent.body.message)).not.toMatch(/check your SMS/i);
    await plainWidget();
    await query('DELETE FROM login_otps');
  });
});

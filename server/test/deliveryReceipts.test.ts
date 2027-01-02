/**
 * Delivery receipts: whether a text we sent actually arrived.
 *
 * The thing being guarded is a specific kind of lie. MSG91 answering "success" means it accepted the message, and
 * for a long time that was recorded as the end of the story -- so a code that was never delivered was
 * indistinguishable from one that was. These tests exist to make sure the new machinery never does the same thing
 * in a new way: an unrecognised status must not be read as a delivery, a report we cannot parse must not vanish,
 * and "accepted" arriving twice must not count as confirmation.
 *
 * The payload shape is the hard part. MSG91 publishes its send APIs and its pull-style log APIs, and documents no
 * push callback at all, so the reader has to cope with several plausible field names and keep whatever it cannot
 * understand. Each of those cases is pinned here.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { app, freshDb, login } from './helpers';
import { query } from '../src/db';
import { applyReceipt, normaliseMobile, readStatus, recordSend, receiptSummary } from '../src/services/deliveryReceipts';

beforeAll(async () => { await freshDb(); });

const clear = () => query("DELETE FROM message_sends WHERE mobile LIKE '9198400%' OR feature = 'unmatched_report'");

describe('reading a provider status nobody has documented', () => {
  it('maps the words a provider actually uses', () => {
    expect(readStatus('DELIVERED')).toBe('delivered');
    expect(readStatus('delivrd')).toBe('accepted'); // the provider repeating itself, not a delivery
    expect(readStatus('read')).toBe('read');
    expect(readStatus('FAILED')).toBe('failed');
    expect(readStatus('dnd')).toBe('failed');
    expect(readStatus('expired')).toBe('failed');
    expect(readStatus('undelivered')).toBe('failed');
    expect(readStatus('not_delivered')).toBe('failed');
  });

  it('never reads an unrecognised status as a delivery', () => {
    // This is the whole point. A status we do not understand is the one case where guessing "delivered" would
    // recreate the original fault -- a message reported as fine that nobody ever received.
    for (const odd of ['', 'banana', 'whatever', 'status_7734', 'OK-ish']) {
      expect(readStatus(odd), `"${odd}" was taken for something it is not`).not.toBe('delivered');
      expect(readStatus(odd)).not.toBe('read');
    }
    expect(readStatus('banana')).toBe('unknown');
  });

  it('treats a number with or without its country code as the same phone', () => {
    expect(normaliseMobile('9840012345')).toBe('919840012345');
    expect(normaliseMobile('919840012345')).toBe('919840012345');
    expect(normaliseMobile('+91 98400-12345')).toBe('919840012345');
    expect(normaliseMobile('')).toBe('');
  });
});

describe('matching a report to the message it is about', () => {
  beforeEach(clear);

  it('finds the send by the provider reference, whatever the field is called', async () => {
    for (const [i, body] of [
      { requestId: 'REF-A', status: 'delivered', mobile: '919840012345' },
      { request_id: 'REF-B', state: 'DELIVERED' },
      { data: { reqId: 'REF-C', report: { delivery_status: 'delivered' } } },   // wrapped two deep
      { msgId: 'REF-D', description: 'Message delivered to handset' },
    ].entries()) {
      const ref = `REF-${'ABCD'[i]}`;
      await recordSend({ channel: 'sms', feature: 'otp_send', providerRef: ref, mobile: '9840012345' });
      const out = await applyReceipt(body);
      expect(out.matched, `a report shaped like ${JSON.stringify(body)} matched nothing`).toBe(1);
      const [row] = await query("SELECT status, reported_at FROM message_sends WHERE provider_ref = $1", [ref]);
      expect(row.status, `${ref} was not marked delivered`).toBe('delivered');
      expect(row.reported_at).not.toBeNull();
    }
  });

  it('falls back to the latest unconfirmed message to that number', async () => {
    await recordSend({ channel: 'whatsapp', feature: 'otp_widget_send', providerRef: '', mobile: '9840012345' });
    const out = await applyReceipt({ mobile: '919840012345', status: 'failed' });
    expect(out.matched).toBe(1);
    const [row] = await query("SELECT status FROM message_sends WHERE mobile = '919840012345' ORDER BY sent_at DESC LIMIT 1");
    expect(row.status).toBe('failed');
  });

  it('keeps a report it cannot read at all, rather than dropping it', async () => {
    const before = await query("SELECT count(*)::int AS n FROM message_sends WHERE feature = 'unmatched_report'");
    const out = await applyReceipt({ something: 'entirely unexpected', nested: { deep: true } });
    expect(out.matched).toBe(0);
    const after = await query("SELECT count(*)::int AS n FROM message_sends WHERE feature = 'unmatched_report'");
    expect(after[0].n, 'an unreadable report was thrown away instead of kept for inspection').toBe(before[0].n + 1);
    const [kept] = await query("SELECT report FROM message_sends WHERE feature = 'unmatched_report' ORDER BY sent_at DESC LIMIT 1");
    expect(kept.report).toMatchObject({ something: 'entirely unexpected' });
  });

  it('does not let a repeated "accepted" count as confirmation', async () => {
    await recordSend({ channel: 'sms', feature: 'otp_send', providerRef: 'REF-E', mobile: '9840012345' });
    await applyReceipt({ requestId: 'REF-E', status: 'queued' });
    const [row] = await query("SELECT status, reported_at FROM message_sends WHERE provider_ref = 'REF-E'");
    expect(row.status).toBe('accepted');
    expect(row.reported_at, 'a message was marked confirmed on the strength of no news at all').toBeNull();
  });

  it('does not let a late "accepted" overwrite a delivery already recorded', async () => {
    await recordSend({ channel: 'sms', feature: 'otp_send', providerRef: 'REF-F', mobile: '9840012345' });
    await applyReceipt({ requestId: 'REF-F', status: 'delivered' });
    await applyReceipt({ requestId: 'REF-F', status: 'sent' });   // the provider catching up with itself
    const [row] = await query("SELECT status FROM message_sends WHERE provider_ref = 'REF-F'");
    expect(row.status, 'a confirmed delivery was undone by a stale acceptance').toBe('delivered');
  });
});

describe('what the summary tells a super admin', () => {
  beforeEach(clear);

  it('counts a message the provider took and never mentioned again', async () => {
    await recordSend({ channel: 'sms', feature: 'otp_send', providerRef: 'REF-G', mobile: '9840012345' });
    await recordSend({ channel: 'sms', feature: 'otp_send', providerRef: 'REF-H', mobile: '9840012346' });
    await applyReceipt({ requestId: 'REF-H', status: 'delivered' });
    const s = await receiptSummary(7);
    expect(s.delivered).toBeGreaterThanOrEqual(1);
    expect(s.unconfirmed, 'an accepted-but-unconfirmed message did not show up as unconfirmed').toBeGreaterThanOrEqual(1);
    expect(s.oldestUnconfirmed).toBeTruthy();
  });
});

describe('the callback itself', () => {
  const post = (path: string, body: unknown, type = 'application/json') =>
    request(app).post(path).set('content-type', type).send(body as never);

  beforeEach(clear);

  it('refuses a wrong token and accepts the right one', async () => {
    // The URL is the only thing proving a report came from MSG91, because MSG91 signs nothing.
    const token = 'test-token-for-receipts';
    process.env.MSG91_WEBHOOK_TOKEN = token;
    const { config } = await import('../src/config');
    (config as { msg91WebhookToken: string }).msg91WebhookToken = token;

    await recordSend({ channel: 'sms', feature: 'otp_send', providerRef: 'REF-W', mobile: '9840012345' });

    const wrong = await post('/api/webhooks/msg91/not-the-token', { requestId: 'REF-W', status: 'delivered' });
    expect(wrong.status, 'a report with the wrong token was accepted').toBe(401);
    const [untouched] = await query("SELECT status FROM message_sends WHERE provider_ref = 'REF-W'");
    expect(untouched.status).toBe('accepted');

    const right = await post(`/api/webhooks/msg91/${token}`, { requestId: 'REF-W', status: 'delivered' });
    expect(right.status, JSON.stringify(right.body)).toBe(200);
    expect(right.body.matched).toBe(1);
    const [row] = await query("SELECT status FROM message_sends WHERE provider_ref = 'REF-W'");
    expect(row.status).toBe('delivered');
  });

  it('reads a form post and a batch of reports in one request', async () => {
    const token = 'test-token-for-receipts';
    const { config } = await import('../src/config');
    (config as { msg91WebhookToken: string }).msg91WebhookToken = token;

    await recordSend({ channel: 'sms', feature: 'otp_send', providerRef: 'REF-X', mobile: '9840012345' });
    const form = await request(app).post(`/api/webhooks/msg91/${token}`)
      .set('content-type', 'application/x-www-form-urlencoded').send('requestId=REF-X&status=delivered');
    expect(form.status, JSON.stringify(form.body)).toBe(200);
    expect(form.body.matched, 'a form-encoded report was not read').toBe(1);

    await recordSend({ channel: 'sms', feature: 'otp_send', providerRef: 'REF-Y', mobile: '9840012345' });
    await recordSend({ channel: 'sms', feature: 'otp_send', providerRef: 'REF-Z', mobile: '9840012345' });
    const batch = await post(`/api/webhooks/msg91/${token}`, [
      { requestId: 'REF-Y', status: 'delivered' },
      { requestId: 'REF-Z', status: 'failed' },
    ]);
    expect(batch.status).toBe(200);
    expect(batch.body.matched, 'a batch of reports was not applied one by one').toBe(2);
    const rows = await query("SELECT provider_ref, status FROM message_sends WHERE provider_ref IN ('REF-Y','REF-Z') ORDER BY provider_ref");
    expect(rows.map((r) => r.status)).toEqual(['delivered', 'failed']);
  });

  it('answers 404 while no token is configured, so the route does not advertise itself', async () => {
    const { config } = await import('../src/config');
    const saved = config.msg91WebhookToken;
    (config as { msg91WebhookToken: string }).msg91WebhookToken = '';
    const r = await post('/api/webhooks/msg91/anything', { status: 'delivered' });
    expect(r.status).toBe(404);
    (config as { msg91WebhookToken: string }).msg91WebhookToken = saved;
  });
});

/**
 * The service working in isolation proves nothing if no send ever reaches it. This goes through the real sign-in
 * path -- the one the original complaint was about -- and checks a row appears, because a receipt log wired to
 * nothing would be the most convincing kind of useless.
 */
describe('a real send reaches the log', () => {
  it('records a WhatsApp sign-in code, with the reference a report will quote', async () => {
    await query('DELETE FROM login_otps');
    await query("DELETE FROM message_sends WHERE provider_ref = 'RQ-WIRED'");
    await query(
      `UPDATE platform_config SET wa = jsonb_set(COALESCE(wa, '{}'::jsonb), '{otp}',
         '{"widgetId":"366c67724656383631313031","enabled":true,"mode":"widget","retryChannel":""}') WHERE id = 1`,
    );
    await query(`UPDATE platform_config SET sms = jsonb_build_object('authKey', 'k-test', 'templateId', 't-1', 'enabled', false) WHERE id = 1`);
    await query("UPDATE users SET phone = '9840012345' WHERE email = 'owner@shop.com'");

    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ type: 'success', message: 'sent', reqId: 'RQ-WIRED' }),
        { status: 200, headers: { 'content-type': 'application/json' } });
    }));

    const sent = await request.agent(app).post('/api/auth/otp/send')
      .set('X-Requested-With', 'ledgerly').send({ phone: '9840012345', channel: 'whatsapp' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(calls.some((u) => u.includes('sendOtp')), 'the widget was never called').toBe(true);

    const [row] = await query("SELECT channel, feature, mobile, status FROM message_sends WHERE provider_ref = 'RQ-WIRED'");
    expect(row, 'a sign-in code went out and was never recorded, so no report could ever match it').toBeTruthy();
    expect(row.channel).toBe('whatsapp');
    expect(row.mobile).toBe('919840012345');
    expect(row.status).toBe('accepted');

    vi.unstubAllGlobals();
    await query('DELETE FROM login_otps');
  });
});

/**
 * The table sits outside row-level security, because a sign-in code is sent before anyone is signed in and there
 * is no shop to scope the row to. That is only safe while nothing but the super-admin console can read it, so
 * that is asserted here rather than left to the arrangement of the routers.
 */
describe('who can read the log', () => {
  it('is closed to a shop owner, however senior', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const r = await owner.get('/api/platform/logs/messages');
    expect([401, 403], `a shop owner reached every shop's phone numbers (HTTP ${r.status})`).toContain(r.status);
  });

  it('is open to a super admin', async () => {
    const su = await login('admin@ledgerly.in', 'admin123');
    const r = await su.get('/api/platform/logs/messages');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toHaveProperty('summary.unconfirmed');
    expect(r.body).toHaveProperty('reportsConfigured');
  });
});

/**
 * The callback address carries the token, which is the whole of its security. It is handed out only to a super
 * admin, and only when asked for — never in the page's ordinary data, so it cannot be picked up from a cached
 * response or a screenshot of the browser's network tab.
 */
describe('handing out the callback address', () => {
  it('gives it to a super admin, and not to a shop owner', async () => {
    const { config } = await import('../src/config');
    const saved = config.msg91WebhookToken;
    (config as { msg91WebhookToken: string }).msg91WebhookToken = 'a-token-for-the-url-test';

    const owner = await login('owner@shop.com', 'owner123');
    const denied = await owner.get('/api/platform/logs/messages/callback-url');
    expect([401, 403], `a shop owner was handed the callback token (HTTP ${denied.status})`).toContain(denied.status);

    const su = await login('admin@ledgerly.in', 'admin123');
    const ok = await su.get('/api/platform/logs/messages/callback-url');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.url).toContain('/api/webhooks/msg91/a-token-for-the-url-test');

    (config as { msg91WebhookToken: string }).msg91WebhookToken = saved;
  });

  it('does not put the token in the log page itself', async () => {
    const { config } = await import('../src/config');
    const saved = config.msg91WebhookToken;
    (config as { msg91WebhookToken: string }).msg91WebhookToken = 'a-token-that-must-not-leak';

    const su = await login('admin@ledgerly.in', 'admin123');
    const page = await su.get('/api/platform/logs/messages');
    expect(page.status).toBe(200);
    expect(JSON.stringify(page.body), 'the token rode along in the ordinary page data').not.toContain('a-token-that-must-not-leak');
    expect(page.body.reportsConfigured, 'the page should still say that reports are switched on').toBe(true);

    (config as { msg91WebhookToken: string }).msg91WebhookToken = saved;
  });

  it('answers 404 rather than an empty address when reports are off', async () => {
    const { config } = await import('../src/config');
    const saved = config.msg91WebhookToken;
    (config as { msg91WebhookToken: string }).msg91WebhookToken = '';
    const su = await login('admin@ledgerly.in', 'admin123');
    const r = await su.get('/api/platform/logs/messages/callback-url');
    expect(r.status).toBe(404);
    (config as { msg91WebhookToken: string }).msg91WebhookToken = saved;
  });
});

/**
 * WhatsApp and sign-in codes through MSG91, which is the provider for both.
 *
 * Two separate MSG91 products, one authkey — the same key already configured for SMS in Super admin, so nothing
 * extra has to be stored:
 *
 *   WhatsApp (control.msg91.com/api/v5/whatsapp/…)
 *     whatsapp-activation              the numbers on the account; one of them is the sender ("integrated number")
 *     get-template-client/{number}     the templates approved for that number
 *     whatsapp-outbound-message/bulk   sends one of those templates
 *
 *   OTP Widget (api.msg91.com/api/v5/widget/…)
 *     sendOtp    → reqId        the widget decides the channel (WhatsApp, SMS …) from its own configuration
 *     retryOtp                  resends, optionally on a different channel
 *     verifyOtp  → access token
 *     verifyAccessToken         → the identifier MSG91 actually verified
 *
 * The one thing to know about this API: a failure comes back as HTTP 200 with an error payload, not a 4xx. A wrong
 * OTP, an expired token and a missing widget all answer 200. Checking res.ok would treat a wrong code as a correct
 * one, so every call here goes through msg91Json, which reads the body and decides from `type`.
 */
import { query } from '../db';
import { HttpError } from '../http';
import { recordSend } from './deliveryReceipts';
import { trackedFetch } from './outbound';

const WA_BASE = 'https://control.msg91.com/api/v5/whatsapp';
const WIDGET_BASE = 'https://api.msg91.com/api/v5/widget';

/* ---------- Settings ---------- */

/** Which value goes into each variable of the payment template, in the template's own order. */
export const PAY_VALUES = ['customer', 'shop', 'invoice', 'amount', 'balance', 'date'] as const;
export type PayValue = typeof PAY_VALUES[number];

export interface WaSettings {
  /** The sender, as MSG91 reports it in whatsapp-activation (digits, country code included). */
  integratedNumber?: string;
  /** The approved template that confirms a payment, and what goes into its variables. */
  pay?: { name: string; lang: string; enabled: boolean; vars: PayValue[] };
  /**
   * How a sign-in code reaches WhatsApp. Two ways, because the widget depends on configuration inside MSG91 that
   * cannot be seen or fixed from here:
   *
   *   'widget'    MSG91's OTP widget makes, sends and checks the code. Nothing but a reqId is kept here. Which
   *               channel carries it is set in the widget's own Channels Configuration.
   *   'template'  the code is made here, sent on the approved WhatsApp template named below, and checked here
   *               against a salted hash. This is the same send that payment confirmations use, so it works
   *               wherever they do — which is the point of having it.
   *
   * `retryChannel` applies to the widget only: where WhatsApp is a retry channel rather than the first one,
   * MSG91 sends nothing on it until retryOtp names that channel. Empty means no retry.
   */
  otp?: { widgetId: string; enabled: boolean; retryChannel?: string; mode?: 'widget' | 'template'; template?: { name: string; lang: string } };
}

export async function waSettings(): Promise<WaSettings> {
  const [r] = await query<{ wa: WaSettings | null }>('SELECT wa FROM platform_config WHERE id = 1');
  return r?.wa ?? {};
}

/** The MSG91 authkey, shared with SMS. Everything here is off until Super admin → SMS has one. */
async function authkey(): Promise<string> {
  const [r] = await query<{ sms: { authKey?: string } | null }>('SELECT sms FROM platform_config WHERE id = 1');
  return r?.sms?.authKey ?? '';
}

export async function msg91Ready() {
  return !!(await authkey());
}

/** True when a payment confirmation can really be sent. */
export async function payWaOn() {
  const [key, s] = await Promise.all([authkey(), waSettings()]);
  return !!key && !!s.integratedNumber && !!s.pay?.enabled && !!s.pay.name;
}

/** True when the sign-in page should offer a code on WhatsApp, whichever way it is sent. */
export async function otpWidgetOn() {
  const [key, s] = await Promise.all([authkey(), waSettings()]);
  if (!key || !s.otp?.enabled) return false;
  return s.otp.mode === 'template' ? !!s.otp.template?.name && !!s.integratedNumber : !!s.otp.widgetId;
}

/** Which way a WhatsApp sign-in code goes out. */
export async function otpMode(): Promise<'widget' | 'template'> {
  return (await waSettings()).otp?.mode === 'template' ? 'template' : 'widget';
}

/**
 * Sends a sign-in code on the approved WhatsApp template, for an account whose OTP widget will not deliver.
 * The code is made and checked by us in this mode, so the template needs exactly one variable: the code.
 */
export async function sendOtpOnTemplate(to: string, code: string) {
  const s = await waSettings();
  const t = s.otp?.template;
  if (!t?.name) throw new HttpError(501, 'No WhatsApp template is chosen for sign-in codes.', 'not_configured');
  await sendWaTemplate(to, t.name, t.lang, [code], 'login_otp');
}

/* ---------- Calling MSG91 ---------- */

/**
 * Sends a request and decides whether it worked from the body, not the status code. MSG91 answers 200 with
 * `{"type":"error","message":"Invalid OTP"}` for most failures, so `res.ok` means nothing here.
 *
 * It also answers some paths with a redirect once the key has been accepted — a missing trailing slash, served by
 * the gateway in front of the API. fetch follows a redirect only when it carries a Location header, and this one
 * does not always, so the redirect is followed here instead of being reported as a failure.
 */
async function msg91Json(feature: string, url: string, init: RequestInit, key: string) {
  const send = (u: string) =>
    trackedFetch('msg91', feature, u, {
      ...init,
      headers: { authkey: key, accept: 'application/json', 'content-type': 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(20_000),
    });

  let res = await send(url);
  if (res.status >= 300 && res.status < 400) {
    const [path, qs] = url.split('?');
    const where = res.headers.get('location') || (path!.endsWith('/') ? '' : `${path}/${qs ? `?${qs}` : ''}`);
    if (where) res = await send(new URL(where, url).toString());
  }

  const text = await res.text().catch(() => '');
  let body: Record<string, any> | null = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }

  // MSG91 names the reason differently per product: `message` on the widget, `errors` on WhatsApp. When it sends
  // neither — an HTML error page from the gateway, say — the status and the first of the reply go in instead, so
  // the super admin sees what actually came back rather than a number on its own.
  const said = [body?.message, body?.errors, body?.error]
    .map((v) => (typeof v === 'string' ? v : v ? JSON.stringify(v) : ''))
    .find(Boolean);
  const failed = !res.ok || body?.type === 'error' || body?.hasError === true;
  if (failed) {
    const detail = said || (text ? text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) : '');
    throw new HttpError(502, `MSG91 refused the request (HTTP ${res.status}).${detail ? ` It said: ${detail}` : ''}`, 'msg91_error');
  }
  return body ?? {};
}

const need = async () => {
  const key = await authkey();
  if (!key) throw new HttpError(501, 'The MSG91 auth key is not set up. Add it in Super admin → Configuration → SMS.', 'not_configured');
  return key;
};

/* ---------- WhatsApp ---------- */

/** The WhatsApp numbers live on the account, so the super admin picks the sender instead of typing it. */
export async function fetchWaNumbers(): Promise<string[]> {
  const key = await need();
  const body = (await msg91Json('wa_numbers', `${WA_BASE}/whatsapp-activation`, { method: 'GET' }, key)) as Record<string, unknown>;
  return collectNumbers(body);
}

/** MSG91 has changed the shape of this reply before, so pull anything that looks like a number out of it. */
function collectNumbers(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') { const d = v.replace(/\D/g, ''); if (d.length >= 10 && d.length <= 15) out.push(d); return out; }
  if (Array.isArray(v)) { for (const x of v) collectNumbers(x, out); return out; }
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (/number|phone|whatsapp/i.test(k) || typeof x === 'object') collectNumbers(x, out);
    }
  }
  return [...new Set(out)];
}

export interface WaTemplate { name: string; language: string; status: string; body: string; variables: number; category: string }

/** The templates approved for a number, so the super admin picks one rather than typing its name. */
export async function fetchWaTemplates(number: string): Promise<WaTemplate[]> {
  const key = await need();
  const digits = number.replace(/\D/g, '');
  if (!digits) throw new HttpError(400, 'Choose the WhatsApp number first.', 'bad_request');
  const body = (await msg91Json('wa_templates', `${WA_BASE}/get-template-client/${digits}?template_status=approved`, { method: 'GET' }, key)) as Record<string, unknown>;
  return collectTemplates(body);
}

/** Walks the reply for objects that carry a template name and a language, whatever they are nested in. */
function collectTemplates(v: unknown, out: WaTemplate[] = []): WaTemplate[] {
  if (Array.isArray(v)) { for (const x of v) collectTemplates(x, out); return out; }
  if (v && typeof v === 'object') {
    const o = v as Record<string, any>;
    const name = typeof o.template_name === 'string' ? o.template_name : typeof o.name === 'string' ? o.name : '';
    const language = typeof o.language === 'string' ? o.language : typeof o.template_language === 'string' ? o.template_language : o.language?.code ?? '';
    if (name && language) {
      const text = templateBody(o);
      // WhatsApp's own category. An AUTHENTICATION template may only carry a sign-in code and needs a copy-code
      // button, so it can never serve as a payment confirmation; the card warns rather than letting it be chosen.
      const category = String(o.category ?? o.template_category ?? o.type ?? '').toUpperCase();
      out.push({ name, language, status: String(o.status ?? o.template_status ?? '').toLowerCase(), body: text, variables: countVars(text), category });
    } else {
      for (const x of Object.values(o)) collectTemplates(x, out);
    }
  }
  return out;
}

/** The BODY component's text, which is where the {{1}}, {{2}} … variables live. */
function templateBody(o: Record<string, any>): string {
  const comps = o.components ?? o.template_components ?? o.content;
  const walk = (v: any): string => {
    if (Array.isArray(v)) return v.map(walk).find(Boolean) ?? '';
    if (v && typeof v === 'object') {
      if (String(v.type ?? '').toUpperCase() === 'BODY' && typeof v.text === 'string') return v.text;
      return Object.values(v).map(walk).find(Boolean) ?? '';
    }
    return '';
  };
  return walk(comps) || (typeof o.body === 'string' ? o.body : '');
}

/** How many distinct {{n}} placeholders the body has, so the form can ask for exactly that many values. */
export const countVars = (text: string) => new Set([...text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => m[1])).size;

export interface PaymentFacts { customer: string; shop: string; invoice: string; amount: string; balance: string; date: string }

/**
 * Sends an approved template to one number. `to_and_components` groups recipients with the values for them; we
 * always send a single group of one, because each confirmation carries that customer's own figures.
 */
export async function sendWaTemplate(to: string, name: string, lang: string, values: string[], feature = 'wa_template', from?: string): Promise<Record<string, any>> {
  const key = await need();
  // `from` overrides the saved sender, so a test can prove a number before it is saved.
  const sender = from || (await waSettings()).integratedNumber;
  if (!sender) throw new HttpError(501, 'No WhatsApp sender number is chosen.', 'not_configured');
  const components = Object.fromEntries(values.map((value, i) => [`body_${i + 1}`, { type: 'text', value }]));
  const out = await msg91Json(feature, `${WA_BASE}/whatsapp-outbound-message/bulk`, {
    method: 'POST',
    body: JSON.stringify({
      integrated_number: sender,
      content_type: 'template',
      payload: {
        messaging_product: 'whatsapp',
        type: 'template',
        template: {
          name, language: { code: lang || 'en', policy: 'deterministic' },
          to_and_components: [{ to: [to.replace(/\D/g, '')], components }],
        },
      },
    }),
  }, key) as Record<string, any>;
  /*
   * MSG91 has accepted it. Whether WhatsApp delivered it is a separate question, and one we could not answer at
   * all until the delivery-report callback existed. The reference is whatever MSG91 hands back to match on.
   */
  await recordSend({
    channel: 'whatsapp',
    feature,
    providerRef: String(out?.data?.requestId ?? out?.requestId ?? out?.message ?? ''),
    mobile: to,
  });
  return out;
}

/**
 * The confirmation a customer gets when their payment is recorded. Called after the transaction has committed:
 * the money is banked and the receipt exists whether or not WhatsApp accepts the message, so nothing here is
 * allowed to surface as a failed payment. Every attempt shows in Super admin → Logs → API calls.
 */
export async function notifyPaymentOnWhatsapp(
  shopId: string,
  inv: { number: string; customer?: { name?: string; companyName?: string; phone?: string } | null; total: number; amountPaid: number; amountCredited: number },
  paid: number,
) {
  try {
    if (!(await payWaOn())) return;
    const { waDigits } = await import('../../../shared/support');
    const to = waDigits(inv.customer?.phone ?? '');
    if (!to) return;
    const s = await waSettings();
    const [shop] = await query<{ name: string }>('SELECT name FROM shops WHERE id = $1', [shopId]);
    const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const balance = Math.max(0, Math.round((inv.total - inv.amountPaid - inv.amountCredited) * 100) / 100);
    const facts: PaymentFacts = {
      customer: inv.customer?.companyName || inv.customer?.name || 'Customer',
      shop: shop?.name ?? '',
      invoice: inv.number,
      amount: rupees(paid),
      balance: rupees(balance),
      date: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
    };
    await sendWaTemplate(to, s.pay!.name, s.pay!.lang, (s.pay!.vars ?? []).map((v) => facts[v] ?? ''), 'payment_confirm');
  } catch {
    // trackedFetch has logged it; a payment is never failed over a message.
  }
}

/* ---------- Sign-in codes through the OTP widget ---------- */

/**
 * Sends a code to a mobile number. Returns MSG91's reqId, which every later call needs.
 *
 * `widgetId` overrides the saved one, which is how the super admin tests a widget before saving it: the point of
 * the test is to find out whether the ID is right, so insisting it be saved first would be the wrong way round.
 */
export async function widgetSendOtp(identifier: string, widgetId?: string): Promise<{ reqId: string; said: string }> {
  const key = await need();
  const id = widgetId || (await waSettings()).otp?.widgetId;
  if (!id) throw new HttpError(501, 'No OTP widget is configured.', 'not_configured');
  const body = (await msg91Json('widget_send', `${WIDGET_BASE}/sendOtp`, {
    method: 'POST', body: JSON.stringify({ widgetId: id, identifier }),
  }, key)) as Record<string, any>;
  const reqId = String(body.reqId ?? body.data?.reqId ?? body.message ?? '');
  if (!reqId) throw new HttpError(502, 'MSG91 accepted the request but sent no reqId back.', 'msg91_error');
  // `said` is MSG91's own wording. Whether the code reaches the phone is decided inside MSG91 — by the widget's
  // channels and the templates behind them — and nothing in the reply says so, which is why the test shows this
  // text and the reqId: those are what MSG91's own support needs to trace a code that never arrived.
  await recordSend({ channel: 'whatsapp', feature: 'otp_widget_send', providerRef: reqId, mobile: identifier });
  return { reqId, said: typeof body.message === 'string' ? body.message : '' };
}

/** Resends the code, on another channel when the widget has more than one. */
export async function widgetRetryOtp(reqId: string, retryChannel?: string, widgetId?: string) {
  const key = await need();
  const id = widgetId || (await waSettings()).otp?.widgetId;
  if (!id) throw new HttpError(501, 'No OTP widget is configured.', 'not_configured');
  return msg91Json('widget_retry', `${WIDGET_BASE}/retryOtp`, {
    method: 'POST', body: JSON.stringify({ widgetId: id, reqId, ...(retryChannel ? { retryChannel } : {}) }),
  }, key);
}

/**
 * Checks the code the user typed, then asks MSG91 which identifier that token belongs to. Both steps matter: the
 * token proves a code was verified, and verifyAccessToken is what says *whose* number it was. Returns the digits
 * MSG91 verified, never what the browser claimed.
 */
export async function widgetVerifyOtp(reqId: string, otp: string): Promise<string> {
  const key = await need();
  const s = await waSettings();
  const verified = (await msg91Json('widget_verify', `${WIDGET_BASE}/verifyOtp`, {
    method: 'POST', body: JSON.stringify({ widgetId: s.otp!.widgetId, reqId, otp }),
  }, key)) as Record<string, any>;
  const token = String(verified.message ?? verified.data?.accessToken ?? verified['access-token'] ?? '');
  if (!token) throw new HttpError(502, 'MSG91 verified the code but sent no access token back.', 'msg91_error');
  const who = (await msg91Json('widget_token', `${WIDGET_BASE}/verifyAccessToken`, {
    method: 'POST', body: JSON.stringify({ authkey: key, 'access-token': token }),
  }, key)) as Record<string, any>;
  const identifier = String(who.identifier ?? who.data?.identifier ?? who.message ?? '');
  const digits = identifier.replace(/\D/g, '');
  if (digits.length < 10) throw new HttpError(502, 'MSG91 did not say which number was verified.', 'msg91_error');
  return digits.slice(-10);
}

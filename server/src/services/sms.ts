/**
 * Bills by SMS through MSG91 (Flow API), with the DLT-approved template set in Super admin → Configuration → SMS.
 *
 * The approved template reads, for example:
 *   "Dear {#var#}, thank you for shopping at {#var#}. Your bill {#var#} for Rs.{#var#} is ready.
 *    View and download: https://corpus360lite.com/share/{#var#} -CORPUS360"
 * In MSG91 the same template has named variables (##var1## …); the settings say which name holds which value:
 * customer name, shop name, bill number, amount, and the link code (first 24 characters of the bill's link, since DLT
 * allows at most 30 characters per variable). Every value is cut to 30 characters for the same reason.
 */
import { one, query, type Db } from '../db';
import { badRequest, HttpError } from '../http';
import { trackedFetch } from './outbound';
import { recordSend } from './deliveryReceipts';

export interface SmsSettings {
  authKey: string; templateId: string; enabled: boolean; dailyPerShop: number;
  /** Sign-in OTP: the DLT-approved template in MSG91 → OTP → Templates ("##OTP## is your OTP to log in …"). */
  otpTemplateId?: string; otpEnabled?: boolean;
  /** Punch SMS to the shop owner: the DLT-approved attendance template and which MSG91 variable holds which value. */
  attendance?: AttendanceSmsTemplate;
  vars: { name: string; shop: string; bill: string; amount: string; code: string };
}
export const DEFAULT_VARS: SmsSettings['vars'] = { name: 'var1', shop: 'var2', bill: 'var3', amount: 'var4', code: 'var5' };

export async function smsSettings(): Promise<SmsSettings | null> {
  const [r] = await query<{ sms: SmsSettings | null }>('SELECT sms FROM platform_config WHERE id = 1');
  return r?.sms?.authKey && r.sms.templateId ? { ...r.sms, vars: { ...DEFAULT_VARS, ...r.sms.vars } } : null;
}
/** The MSG91 key and OTP template, when sign-in by OTP is set up (it doesn't need the bill template). */
export async function otpSettings(): Promise<{ authKey: string; templateId: string; enabled: boolean } | null> {
  const [r] = await query<{ sms: SmsSettings | null }>('SELECT sms FROM platform_config WHERE id = 1');
  const s = r?.sms;
  return s?.authKey && s.otpTemplateId ? { authKey: s.authKey, templateId: s.otpTemplateId, enabled: !!s.otpEnabled } : null;
}
export const smsOn = async () => !!(await smsSettings())?.enabled;

/** A 10-digit Indian mobile (with or without +91 / 0) as MSG91 wants it: 91XXXXXXXXXX. */
export function smsNumber(phone: string): string | null {
  const d = phone.replace(/\D/g, '');
  const ten = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(ten) ? `91${ten}` : null;
}

const cut = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 30);

export interface BillSms { phone: string; customer: string; shop: string; bill: string; amount: number; linkToken: string }

/**
 * A refused SMS. The provider's own reason is for the Super admin's test buttons (and the server log); shops and
 * visitors get a plain message without internal details.
 */
function smsFailed(status: number, why: string, forAdmin: boolean, plain: string) {
  if (forAdmin) return new HttpError(status, `MSG91 didn’t send it: ${why}`, 'sms_failed');
  console.warn(`[sms] MSG91 refused: ${why}`);
  return new HttpError(status, plain, 'sms_failed');
}

/** Sends one bill SMS. Throws a clear error when MSG91 refuses it. */
export async function sendBillSms(b: BillSms, s?: SmsSettings, opts: { test?: boolean } = {}) {
  const set = s ?? (await smsSettings());
  if (!set) throw badRequest(opts.test ? 'SMS isn’t set up yet (Super admin → Configuration → SMS).' : 'Sending bills by SMS isn’t available yet.');
  if (!set.enabled && !opts.test) throw badRequest('Sending bills by SMS is switched off.');
  const to = smsNumber(b.phone);
  if (!to) throw badRequest('Enter a 10-digit Indian mobile number.', { phone: 'Enter a 10-digit Indian mobile number' });
  const v = set.vars;
  const recipient: Record<string, string> = { mobiles: to };
  recipient[v.name] = cut(b.customer || 'Customer');
  recipient[v.shop] = cut(b.shop);
  recipient[v.bill] = cut(b.bill);
  recipient[v.amount] = b.amount.toFixed(2);
  recipient[v.code] = b.linkToken.slice(0, 24);
  const res = await trackedFetch('msg91', opts.test ? 'sms_test' : 'sms_invoice', 'https://control.msg91.com/api/v5/flow', {
    method: 'POST', headers: { authkey: set.authKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ template_id: set.templateId, short_url: '0', recipients: [recipient] }), signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => null) as { type?: string; message?: string } | null;
  if (!res.ok || body?.type === 'error') {
    const why = body?.message || `HTTP ${res.status}`;
    throw smsFailed(res.status === 401 || /auth/i.test(why) ? 502 : 400, why, !!opts.test, 'The SMS couldn’t be sent right now. Check the number, or try again in a few minutes.');
  }
  const requestId = body?.message ?? '';
  // MSG91 has accepted it; whether it arrives is what the delivery report will say, if one comes.
  await recordSend({ channel: 'sms', feature: opts.test ? 'sms_test' : 'sms_invoice', providerRef: requestId, mobile: to });
  return { requestId, to };
}

/** How many bill SMS this shop sent today (India time): the ones MSG91 accepted (each leaves an audit entry). */
export async function smsSentToday(db: Db, shopId: string) {
  const r = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM audit_log WHERE shop_id = $1 AND action = 'sms_sent'
      AND at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`, [shopId]);
  return r?.n ?? 0;
}

/* ---------- Sign-in OTP (MSG91 OTP API: MSG91 makes the code, sends it with the OTP template, and checks it) ---------- */

type Msg91Reply = { type?: string; message?: string; request_id?: string } | null;

/** Sends a 6-digit code, valid 10 minutes, to a 10-digit mobile. */
export async function sendLoginOtp(mobile10: string, set: { authKey: string; templateId: string }, feature = 'otp_send') {
  const url = `https://control.msg91.com/api/v5/otp?${new URLSearchParams({ template_id: set.templateId, mobile: `91${mobile10}`, otp_length: '6', otp_expiry: '10' })}`;
  const res = await trackedFetch('msg91', feature, url, {
    method: 'POST', headers: { authkey: set.authKey, 'content-type': 'application/json', accept: 'application/json' }, body: '{}', signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => null) as Msg91Reply;
  if (!res.ok || body?.type !== 'success') throw smsFailed(502, body?.message || `HTTP ${res.status}`, feature === 'otp_test', 'We couldn’t send the code right now. Try again in a minute, or sign in another way.');
  const requestId = body.request_id ?? '';
  await recordSend({ channel: 'sms', feature, providerRef: requestId, mobile: `91${mobile10}` });
  return requestId;
}

/** True when the code is right. A wrong, expired or already-used code is false; an MSG91 outage throws. */
export async function verifyLoginOtp(mobile10: string, otp: string, set: { authKey: string }) {
  const url = `https://control.msg91.com/api/v5/otp/verify?${new URLSearchParams({ otp, mobile: `91${mobile10}` })}`;
  const res = await trackedFetch('msg91', 'otp_verify', url, { method: 'GET', headers: { authkey: set.authKey, accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  const body = await res.json().catch(() => null) as Msg91Reply;
  if (body?.type === 'success' && /verified/i.test(body.message ?? '') && !/already/i.test(body.message ?? '')) return true;
  if (!res.ok && res.status >= 500) throw new HttpError(502, 'The OTP service isn’t answering. Try again, or sign in with your email.', 'sms_failed');
  return false;
}

/* ---------- Attendance: SMS to the owner when staff punch in / out ---------- */

/** Values an attendance SMS can carry; each is mapped to a variable of the MSG91 template ('' = not in the template). */
export const ATTENDANCE_VALUES = ['staff', 'action', 'time', 'date', 'shop', 'location'] as const;
export type AttendanceValue = typeof ATTENDANCE_VALUES[number];
/**
 * One template for both (with an IN / OUT variable), or a separate DLT template for punch OUT (outTemplateId), each
 * with its own variable names: MSG91 names are case-sensitive and the two templates may differ.
 */
export interface AttendanceSmsTemplate { templateId: string; enabled: boolean; vars: Record<AttendanceValue, string>; outTemplateId?: string; outVars?: Record<AttendanceValue, string> }
export const DEFAULT_ATTENDANCE_VARS: Record<AttendanceValue, string> = { staff: 'var1', action: 'var2', time: 'var3', date: 'var4', shop: 'var5', location: '' };

export async function attendanceSmsTemplate(): Promise<(AttendanceSmsTemplate & { authKey: string }) | null> {
  const [r] = await query<{ sms: SmsSettings | null }>('SELECT sms FROM platform_config WHERE id = 1');
  const s = r?.sms;
  const a = s?.attendance;
  return s?.authKey && a?.templateId && a.enabled
    ? { ...a, vars: { ...DEFAULT_ATTENDANCE_VARS, ...a.vars }, outVars: { ...DEFAULT_ATTENDANCE_VARS, ...(a.outVars ?? a.vars) }, authKey: s.authKey } : null;
}

/** location: the branch where it happened (kiosk / person's branch), else the shop's name. */
export interface Punch { staff: string; kind: 'in' | 'out'; at: Date; shop: string; location?: string }

/** The values as the SMS shows them: "IN"/"OUT", 09:05 AM, 30-11-2026 (India time). */
export function punchValues(p: Punch): Record<AttendanceValue, string> {
  const ist = new Date(p.at.getTime() + 330 * 60_000);
  const hh = ist.getUTCHours(); const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  const time = `${String(hh % 12 || 12).padStart(2, '0')}:${mm} ${hh < 12 ? 'AM' : 'PM'}`;
  const date = `${String(ist.getUTCDate()).padStart(2, '0')}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${ist.getUTCFullYear()}`;
  return { staff: cut(p.staff), action: p.kind === 'in' ? 'IN' : 'OUT', time, date, shop: cut(p.shop), location: cut(p.location || p.shop) };
}

/**
 * The message text to register on DLT, and what MSG91 will actually be sent for a given variable mapping.
 *
 * Registering a template is the step shops and we both get stuck on: the text has to be approved by the
 * telecom operator before a single SMS can go out, the approved text has to match what is sent word for word,
 * and the {#var#} placeholders are filled strictly in the order they appear. Getting the order wrong produces
 * an SMS reading "Ravi Kumar punched 09:05 AM at IN", which is only discovered after approval. So the text is
 * written out here, in the order this code fills it, rather than left to be worked out.
 */
export const DLT_TEMPLATE_TEXT =
  '{#var#} punched {#var#} at {#var#} on {#var#} at {#var#}. - Corpus360 Lite';
/** Which value fills each {#var#}, in the order they appear in the text above. */
export const DLT_TEMPLATE_ORDER: AttendanceValue[] = ['staff', 'action', 'time', 'date', 'shop'];

/**
 * Exactly what would be posted to MSG91 for one punch, without sending anything. Built from the same
 * `punchValues` the real send uses, so a mapping that reads correctly here reads correctly in the SMS.
 */
export function attendancePreview(vars: Record<AttendanceValue, string>, kind: 'in' | 'out') {
  const p: Punch = { staff: 'Ravi Kumar', kind, at: new Date(), shop: 'Sri Krishna Stores', location: 'Main branch' };
  const v = punchValues(p);
  const payload: Record<string, string> = {};
  for (const k of ATTENDANCE_VALUES) if (vars[k]) payload[vars[k]] = v[k];
  // The text as the phone would show it, by filling the registered template in placeholder order.
  let i = 0;
  const text = DLT_TEMPLATE_TEXT.replace(/\{#var#\}/g, () => {
    const which = DLT_TEMPLATE_ORDER[i++];
    return which ? v[which] : '{#var#}';
  });
  return { payload, text, unmapped: ATTENDANCE_VALUES.filter((k) => DLT_TEMPLATE_ORDER.includes(k) && !vars[k]) };
}

/**
 * Thrown when the attempt never got an answer out of MSG91 -- the network failed, it timed out, or MSG91 itself
 * returned a 5xx. Only these are worth trying again: if MSG91 answered and refused, trying again just refuses again,
 * and if it answered and accepted, the message is already on its way.
 */
export class SmsRetryable extends Error {}

export async function sendAttendanceSms(to10: string, p: Punch, t: AttendanceSmsTemplate & { authKey: string }, feature = 'sms_attendance') {
  const recipient: Record<string, string> = { mobiles: `91${to10}` };
  const v = punchValues(p);
  const out = p.kind === 'out' && !!t.outTemplateId;
  const vars = out ? { ...DEFAULT_ATTENDANCE_VARS, ...t.outVars } : t.vars;
  for (const k of ATTENDANCE_VALUES) if (vars[k]) recipient[vars[k]] = v[k];
  let res: Response;
  try {
    res = await trackedFetch('msg91', feature, 'https://control.msg91.com/api/v5/flow', {
      method: 'POST', headers: { authkey: t.authKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ template_id: out ? t.outTemplateId : t.templateId, short_url: '0', recipients: [recipient] }), signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    // Never reached MSG91 at all, so nothing can have been sent: worth another go.
    throw new SmsRetryable((e as Error).message);
  }
  const body = await res.json().catch(() => null) as { type?: string; message?: string } | null;
  if (res.status >= 500) throw new SmsRetryable(body?.message || `HTTP ${res.status}`);
  if (!res.ok || body?.type === 'error') throw smsFailed(502, body?.message || `HTTP ${res.status}`, feature === 'sms_attendance_test', 'The attendance SMS couldn’t be sent.');
  await recordSend({ channel: 'sms', feature, providerRef: body?.message ?? '', mobile: `91${to10}` });
}

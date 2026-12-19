/**
 * After a staff member punches in or out (kiosk thumb scanner, their phone, or marked by hand), the shop owner gets an
 * SMS when the shop has it switched on (Attendance → Settings) and the super admin has set up the attendance template.
 * Sent after the mark is saved, never holding it up, and never able to undo it; counted in the shop's daily SMS
 * limit. An attempt that never reached MSG91 is retried; either way the outcome is written to the audit log, so the
 * owner's history shows what did not arrive as well as what did.
 */
import { query, withTenant } from '../db';
import { audit } from '../audit';
import { attendanceSmsTemplate, sendAttendanceSms, SmsRetryable, smsSettings, smsSentToday, type Punch } from './sms';

/** How long to wait before each further attempt. Exported so a test can make them instant. */
export const RETRY_WAITS_MS = [2_000, 6_000];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface AttendanceSmsSetting { on: boolean; to: string }

export async function attendanceSmsSetting(shopId: string): Promise<AttendanceSmsSetting> {
  const [r] = await query<{ attendance_sms: AttendanceSmsSetting | null }>('SELECT attendance_sms FROM shops WHERE id = $1', [shopId]);
  return { on: !!r?.attendance_sms?.on, to: r?.attendance_sms?.to ?? '' };
}

/** Where the SMS goes: the number set in Attendance settings, else the owner's mobile. */
export async function punchSmsTo(shopId: string, set: AttendanceSmsSetting): Promise<string> {
  if (set.to) return set.to;
  const [o] = await query<{ phone: string }>("SELECT phone FROM users WHERE shop_id = $1 AND role = 'Owner' AND active ORDER BY created_at LIMIT 1", [shopId]);
  return o?.phone ?? '';
}

export async function notifyPunch(shopId: string, p: Omit<Punch, 'shop'>, markId: string): Promise<'sent' | 'off' | 'no_number' | 'limit' | 'failed'> {
  try {
    const set = await attendanceSmsSetting(shopId);
    if (!set.on) return 'off';
    const t = await attendanceSmsTemplate();
    if (!t) return 'off';
    const to = await punchSmsTo(shopId, set);
    if (!/^[6-9]\d{9}$/.test(to)) return 'no_number';
    const limit = (await smsSettings())?.dailyPerShop ?? 200;
    const sent = await withTenant(shopId, (db) => smsSentToday(db, shopId));
    if (sent >= limit) return 'limit';
    const [shop] = await query<{ name: string }>('SELECT name FROM shops WHERE id = $1', [shopId]);

    /*
     * A punch is a fact; the SMS about it is a courtesy that must not be lost to one dropped connection. So an
     * attempt that never reached MSG91 -- a network failure, a timeout, a 5xx -- is tried again, twice. An attempt
     * MSG91 answered is not: it either accepted the message (sending again would mean two SMS for one punch) or
     * refused it, and refusing again costs the shop another wait for nothing.
     */
    let last: Error | null = null;
    for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
      if (attempt > 0) await wait(RETRY_WAITS_MS[attempt - 1]!);
      try {
        await sendAttendanceSms(to, { ...p, shop: shop?.name ?? '', location: p.location }, t);
        await withTenant(shopId, (db) => audit(db, null, shopId, 'sms_sent', 'attendance_mark', markId, { to: `••••••${to.slice(6)}`, kind: p.kind, attempt: attempt + 1 }));
        return 'sent';
      } catch (e) {
        last = e as Error;
        if (!(e instanceof SmsRetryable)) break;
        console.warn(`[sms] Attendance SMS for shop ${shopId} attempt ${attempt + 1} failed: ${last.message}`);
      }
    }
    // Written down either way, so the owner's notification history shows what did not arrive, not only what did.
    console.error(`[sms] Attendance SMS for shop ${shopId} failed: ${last?.message}`);
    await withTenant(shopId, (db) => audit(db, null, shopId, 'sms_failed', 'attendance_mark', markId, { to: `••••••${to.slice(6)}`, kind: p.kind, why: last?.message ?? 'unknown' }));
    return 'failed';
  } catch (e) {
    // Anything outside the send itself (the shop row, the limit check). The punch still stands.
    console.error(`[sms] Attendance SMS for shop ${shopId} failed: ${(e as Error).message}`);
    return 'failed';
  }
}

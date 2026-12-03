/**
 * After a staff member punches in or out (kiosk thumb scanner, their phone, or marked by hand), the shop owner gets an
 * SMS when the shop has it switched on (Attendance → Settings) and the super admin has set up the attendance template.
 * Sent after the mark is saved, never holding it up; counted in the shop's daily SMS limit; failures are only logged.
 */
import { query, withTenant } from '../db';
import { audit } from '../audit';
import { attendanceSmsTemplate, sendAttendanceSms, smsSettings, smsSentToday, type Punch } from './sms';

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
    await sendAttendanceSms(to, { ...p, shop: shop?.name ?? '', location: p.location }, t);
    await withTenant(shopId, (db) => audit(db, null, shopId, 'sms_sent', 'attendance_mark', markId, { to: `••••••${to.slice(6)}`, kind: p.kind }));
    return 'sent';
  } catch (e) {
    console.error(`[sms] Attendance SMS for shop ${shopId} failed: ${(e as Error).message}`);
    return 'failed';
  }
}

/**
 * HR rules on top of attendance marks: each day's status against the person's shift, holidays and leave, and the
 * period's totals (payable days, present, on duty, paid leave, holidays, weekend). Used by the server for the
 * attendance summary and by the screens, so the numbers are worked out the same way everywhere.
 */
import type { DaySummary } from './attendance';

export interface Shift {
  id: string; name: string; start: string; end: string; graceMin: number; breakMin: number; weeklyOff: number[];
  /**
   * An optional second sitting, for a shop that shuts for the afternoon and opens again in the evening.
   * Both are set or neither is. The hours between the two are the shop being shut, not a break.
   */
  secondStart?: string | null; secondEnd?: string | null;
}

/** The sittings a shift is made of: one for most shops, two for the ones that shut in the middle of the day. */
export function shiftWindows(s: Pick<Shift, 'start' | 'end' | 'secondStart' | 'secondEnd'>): Array<{ start: string; end: string }> {
  const w = [{ start: s.start, end: s.end }];
  if (s.secondStart && s.secondEnd) w.push({ start: s.secondStart, end: s.secondEnd });
  return w;
}
export interface LeaveDay { day: string; type: string; paid: boolean; half: boolean }
export type DayStatus = 'present' | 'late' | 'half' | 'absent' | 'weekend' | 'holiday' | 'leave' | 'today' | 'upcoming';

export interface DayRow {
  day: string; weekday: number; status: DayStatus;
  firstIn: string | null; lastOut: string | null; minutes: number; payableMinutes: number; payable: number;
  lateByMin: number; open: boolean; onDuty: boolean;
  /**
   * How much of lateByMin came from the first sitting. On a split shift the rest was a late return after the
   * shop reopened, and saying "50 min late" under a nine o'clock arrival would be a plain misreading.
   */
  lateFirstMin: number;
  /** Minutes they were punched out and back during the day, and how many sittings the day was made of. */
  breakTakenMin: number; sittings: number;
  holiday: string | null; leave: LeaveDay | null; regularization: string | null;
}
export interface Totals {
  days: number; payableDays: number; present: number; late: number; onDuty: number; paidLeave: number; unpaidLeave: number;
  holidays: number; weekend: number; absent: number; minutes: number; payableMinutes: number;
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
/** When a person has no shift and the shop has no default: Sunday off, no late / half-day rules. */
export const NO_SHIFT_WEEKLY_OFF = [0];

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number) as [number, number]; return h * 60 + m; };
/**
 * Payable minutes for one day, once the shift's break is accounted for.
 *
 * The rule that matters: **the break is only taken off to the extent it has not already been taken.**
 *
 * Worked minutes are the sum of the sittings, so any time a person punched out for is already missing from
 * them. Subtracting the shift's break on top of that charged a shop's staff for lunch twice -- once because
 * the hour was not counted, and again because the hour was deducted. On a nine-to-six shift with an hour's
 * break that turned an honest eight-hour day into seven payable hours, every day, for every person who
 * punched out to eat. It is also what made split shifts come out wrong: a morning and an evening sitting with
 * three hours between them had a further hour removed for a break plainly already taken.
 *
 * So: deduct only the shortfall. Somebody who worked straight through has the full break deducted, as before.
 * Somebody who punched out for as long as their break has nothing further taken. Somebody who took twenty
 * minutes of a sixty-minute break has the remaining forty taken off.
 *
 * Capped at the shift's own length, so extra hours are not paid as a matter of course -- overtime is a
 * decision for the shop, not something that appears by itself in a total.
 */
export function shiftPayableMinutes(
  worked: number,
  breakTakenMin: number,
  shift: Pick<Shift, 'start' | 'end' | 'breakMin'> | null,
): number {
  if (!shift) return Math.max(0, worked);
  const stillOwed = Math.max(0, shift.breakMin - Math.max(0, breakTakenMin));
  return Math.min(Math.max(0, worked - stillOwed), shiftMinutes(shift));
}

/** How long one window runs, in minutes; one that ends past midnight is fine. */
function windowMinutes(start: string, end: string): number {
  let len = toMin(end) - toMin(start);
  if (len <= 0) len += 1440;
  return len;
}

/** Shift length in minutes: every sitting added up, less the break (a shift that ends past midnight is fine). */
export function shiftMinutes(s: Pick<Shift, 'start' | 'end' | 'breakMin' | 'secondStart' | 'secondEnd'>): number {
  const len = shiftWindows(s).reduce((t, w) => t + windowMinutes(w.start, w.end), 0);
  return Math.max(0, len - s.breakMin);
}

/**
 * How late somebody was, counting each sitting of the shift separately.
 *
 * With one sitting this is the old rule: how far past the start, less the grace. With two, a person can be on
 * time in the morning and an hour late after the shop reopens, and only measuring the morning would never
 * once mark them late -- which is the whole reason a shop asked to describe its afternoon properly.
 *
 * Each window is matched to the earliest sitting that began within it (allowing an early arrival up to two
 * hours before it opens, which is not lateness). A window nobody turned up for adds nothing here: that is an
 * absence for part of the day, not a late arrival, and it already shows in the hours.
 */
export function lateMinutes(
  shift: Pick<Shift, 'start' | 'end' | 'graceMin' | 'secondStart' | 'secondEnd'>,
  sittingStartsMinOfDay: number[],
): number {
  const EARLY = 120;
  let late = 0;
  for (const w of shiftWindows(shift)) {
    const open = toMin(w.start);
    const shut = open + windowMinutes(w.start, w.end);
    const inWindow = sittingStartsMinOfDay
      .map((m) => (m < open - EARLY && shut > 1440 ? m + 1440 : m))   // a sitting after midnight belongs to the window that runs into it
      .filter((m) => m >= open - EARLY && m < shut)
      .sort((a, b) => a - b);
    const first = inWindow[0];
    if (first === undefined) continue;
    late += Math.max(0, first - open - shift.graceMin);
  }
  return late;
}
/** Minutes after midnight, India time, of an ISO timestamp. */
export const istMinuteOfDay = (iso: string) => Math.floor(((new Date(iso).getTime() + 330 * 60_000) % 86_400_000) / 60_000);
export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** Every day from `from` to `to`, inclusive (YYYY-MM-DD). */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); t <= end && out.length < 400; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Working days a leave takes: weekly offs and holidays inside it don't count; a half day is 0.5. */
export function leaveDays(from: string, to: string, half: boolean, weeklyOff: number[], holidays: Set<string>): number {
  const n = daysBetween(from, to).filter((d) => !weeklyOff.includes(weekdayOf(d)) && !holidays.has(d)).length;
  return half ? (n ? 0.5 : 0) : n;
}

export interface SummaryInput {
  days: string[]; today: string; shift: Shift | null;
  holidays: Map<string, string>; leaves: LeaveDay[]; att: Record<string, DaySummary>;
  onDutyDays?: Set<string>; regularizations?: Map<string, string>;
}

/** One person's days and totals for a period. Totals count only days up to today. */
export function summarise(i: SummaryInput): { rows: DayRow[]; totals: Totals } {
  const off = i.shift?.weeklyOff ?? NO_SHIFT_WEEKLY_OFF;
  const len = i.shift ? shiftMinutes(i.shift) : 0;
  const leaveOn = new Map(i.leaves.map((l) => [l.day, l]));
  const t: Totals = { days: 0, payableDays: 0, present: 0, late: 0, onDuty: 0, paidLeave: 0, unpaidLeave: 0, holidays: 0, weekend: 0, absent: 0, minutes: 0, payableMinutes: 0 };
  const rows = i.days.map((day): DayRow => {
    const s = i.att[day];
    const weekday = weekdayOf(day);
    const holiday = i.holidays.get(day) ?? null;
    const leave = leaveOn.get(day) ?? null;
    const minutes = s?.minutes ?? 0;
    const worked = !!s;
    const payableMinutes = worked ? shiftPayableMinutes(minutes, s.breakTakenMin ?? 0, i.shift) : 0;
    // Every sitting is offered, so a shift with an afternoon break can mark a late return as well as a late start.
    const startsMin = worked ? (s.sittingStarts?.length ? s.sittingStarts : s.firstIn ? [s.firstIn] : []).map(istMinuteOfDay) : [];
    const lateByMin = worked && i.shift ? lateMinutes(i.shift, startsMin) : 0;
    const lateFirstMin = worked && i.shift ? lateMinutes({ ...i.shift, secondStart: null, secondEnd: null }, startsMin) : 0;
    const onDuty = worked && !!i.onDutyDays?.has(day);
    const row: DayRow = { day, weekday, status: 'absent', firstIn: s?.firstIn ?? null, lastOut: s?.lastOut ?? null, minutes, payableMinutes, payable: 0, lateByMin, open: !!s?.open, onDuty, holiday, leave, regularization: i.regularizations?.get(day) ?? null, breakTakenMin: s?.breakTakenMin ?? 0, sittings: s?.sittings ?? 0, lateFirstMin };
    const past = day <= i.today;

    if (holiday) { row.status = 'holiday'; row.payable = 1; if (past) t.holidays++; }
    else if (off.includes(weekday)) { row.status = 'weekend'; row.payable = 1; if (past) t.weekend++; }
    else if (leave && !leave.half) {
      row.status = 'leave'; row.payable = leave.paid ? 1 : 0;
      if (past) { if (leave.paid) t.paidLeave++; else t.unpaidLeave++; }
    } else if (worked) {
      const halfLeave = leave?.half ?? false;
      const short = !halfLeave && i.shift && !s.open && day < i.today && payableMinutes < len / 2;
      row.status = halfLeave || short ? 'half' : lateByMin > 0 ? 'late' : 'present';
      row.payable = halfLeave ? (leave!.paid ? 1 : 0.5) : short ? 0.5 : 1;
      if (past) {
        t.present += halfLeave || short ? 0.5 : 1;
        if (halfLeave) { if (leave!.paid) t.paidLeave += 0.5; else t.unpaidLeave += 0.5; }
        if (short && !halfLeave) t.absent += 0.5;
        if (lateByMin > 0) t.late++;
        if (onDuty) t.onDuty++;
      }
    } else if (leave?.half) {
      row.status = day < i.today ? 'half' : day === i.today ? 'today' : 'upcoming';
      row.payable = leave.paid ? 0.5 : 0;
      if (day < i.today) { if (leave.paid) t.paidLeave += 0.5; else t.unpaidLeave += 0.5; t.absent += 0.5; }
    } else if (day === i.today) row.status = 'today';
    else if (day > i.today) row.status = 'upcoming';
    else { row.status = 'absent'; t.absent++; }

    if (past) { t.days++; t.minutes += minutes; t.payableMinutes += payableMinutes; if (row.status !== 'today') t.payableDays += row.payable; }
    return row;
  });
  return { rows, totals: t };
}

export const STATUS_LABEL: Record<DayStatus, string> = {
  present: 'Present', late: 'Late', half: 'Half day', absent: 'Absent', weekend: 'Weekend', holiday: 'Holiday', leave: 'Leave', today: 'Not in yet', upcoming: '—',
};

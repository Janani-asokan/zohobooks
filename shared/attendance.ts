/** Staff attendance: turning check-in / check-out marks into days present and hours worked. */
import { istDate } from './support';

export interface Mark { userId: string; kind: 'in' | 'out'; day: string; at: string; outside?: boolean; method?: string; manual?: boolean; note?: string }
export interface DaySummary { status: 'present' | 'in' | 'absent'; firstIn: string | null; lastOut: string | null; minutes: number; open: boolean }
export interface PersonSummary { daysPresent: number; minutes: number; days: Record<string, DaySummary>; outsideMarks: number; noBiometricMarks: number; manualMarks: number }

/** The day before an ISO date, so a shift that runs past midnight can be closed on the day it started. */
function dayBefore(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The longest a single session may run before we stop believing the two marks belong together. It only applies to
 * pairing a check-out with the day before: it stops a check-in someone forgot to close being joined to an
 * unrelated check-out the next evening.
 */
const MAX_SHIFT_MS = 18 * 60 * 60 * 1000;

/**
 * Per person and day: first check-in, last check-out and minutes worked (each check-in paired with the next
 * check-out). A day still open counts up to now when it is today; an earlier day left open (no check-out) counts
 * as present but adds no hours, and is flagged so the owner can fix it by hand.
 *
 * A shop that shuts after midnight makes sessions that start on one day and end on the next. The check-out then
 * carries the next day's date, so it is paired back to the session still open on the day before and the hours are
 * credited to the day the shift started. Without that, a 10pm-to-2am shift counted as no hours at all.
 */
export function attendanceSummary(marks: Mark[], _from: string, _to: string, now: Date): Record<string, PersonSummary> {
  const today = istDate(now);
  const out: Record<string, PersonSummary> = {};
  const sorted = [...marks].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const open = new Map<string, number>(); // userId|day → check-in time
  const day = (p: PersonSummary, iso: string) => (p.days[iso] ??= { status: 'present', firstIn: null, lastOut: null, minutes: 0, open: false });
  for (const m of sorted) {
    const p = (out[m.userId] ??= { daysPresent: 0, minutes: 0, days: {}, outsideMarks: 0, noBiometricMarks: 0, manualMarks: 0 });
    if (m.outside) p.outsideMarks++;
    if (m.manual) p.manualMarks++;
    if (m.note?.startsWith('No fingerprint')) p.noBiometricMarks++;
    const k = `${m.userId}|${m.day}`;
    const t = new Date(m.at).getTime();
    if (m.kind === 'in') {
      const d = day(p, m.day);
      d.firstIn ??= m.at;
      if (!open.has(k)) open.set(k, t);
    } else {
      let key = k;
      let start = open.get(k);
      if (start === undefined) {
        // Nothing open today: this may be the end of a shift that began yesterday and ran past midnight.
        const prev = `${m.userId}|${dayBefore(m.day)}`;
        const ps = open.get(prev);
        if (ps !== undefined && t - ps <= MAX_SHIFT_MS) { key = prev; start = ps; }
      }
      if (start === undefined) {
        // A check-out with nothing before it. Recorded on its own day; it adds no hours and cannot go negative.
        day(p, m.day).lastOut = m.at;
      } else {
        // Credited to the day the session started, which is the day whose hours it belongs to.
        const d = day(p, key.slice(m.userId.length + 1));
        d.lastOut = m.at;
        d.minutes += Math.max(0, Math.round((t - start) / 60000));
        open.delete(key);
      }
    }
  }
  for (const [k, start] of open) {
    const [userId, day] = k.split('|') as [string, string];
    const d = out[userId]!.days[day]!;
    d.open = true;
    if (day === today) { d.status = 'in'; d.minutes += Math.max(0, Math.round((now.getTime() - start) / 60000)); }
  }
  for (const p of Object.values(out)) {
    p.daysPresent = Object.keys(p.days).length;
    p.minutes = Object.values(p.days).reduce((s, d) => s + d.minutes, 0);
  }
  return out;
}

export const hoursText = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;

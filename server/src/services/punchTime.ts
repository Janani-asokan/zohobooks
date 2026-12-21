/**
 * When a punch actually happened, for punches a device had been holding.
 *
 * A phone with no signal, or the shop tablet when the broadband is down, keeps its punches and sends them later
 * (src/lib/attendanceQueue.ts). The device sends the time it was made at, because the time it arrives is not the
 * time anyone worked. That time is the device's word, so it is bounded rather than believed:
 *
 *   - nothing in the future (beyond a little clock drift), so nobody can book tomorrow's shift;
 *   - nothing older than a week, so a punch cannot be slipped into a payroll month that is already closed;
 *   - every punch that did not arrive live is marked late_sync, with the delay written on it, so the owner can
 *     always tell a live punch from one that sat on a device.
 *
 * The register, the dashboard and the reports all read `at`, so a late punch counts for the day it was made on,
 * not the day it arrived.
 */
import { badRequest } from '../http';
import { one, type Db } from '../db';

/** Clock drift we accept on a device that is a little fast. */
export const PUNCH_FUTURE_MS = 2 * 60_000;
/** How far back a held punch may reach. A week covers a long weekend with the broadband down. */
export const PUNCH_PAST_MS = 7 * 24 * 60 * 60_000;
/** Later than this after the fact and we call it a late punch rather than a live one. */
export const PUNCH_LIVE_MS = 2 * 60_000;

export interface PunchTime {
  /** When the punch was made. The register and every report use this. */
  at: Date;
  /** It reached us well after it was made, so it is flagged for the owner. */
  late: boolean;
  /** Minutes between making it and sending it, when that is worth saying. */
  delayMin: number;
}

/**
 * Works out when a punch happened from what the device sent. `madeAt` absent (an ordinary live punch) means now.
 * Throws a message the person on the device can act on when the time cannot be right.
 */
export function punchTime(madeAt: string | undefined, now = new Date()): PunchTime {
  if (!madeAt) return { at: now, late: false, delayMin: 0 };
  const at = new Date(madeAt);
  if (Number.isNaN(at.getTime())) throw badRequest('That punch has no usable time on it.');
  const behind = now.getTime() - at.getTime();
  if (behind < -PUNCH_FUTURE_MS) throw badRequest('This device’s clock is ahead of real time. Fix the date and time on it, then send the punch again.');
  if (behind > PUNCH_PAST_MS) throw badRequest('This punch is more than a week old, so it can’t be added now. Ask the owner to mark that day by hand.');
  const late = behind > PUNCH_LIVE_MS;
  return { at: late ? at : now, late, delayMin: late ? Math.round(behind / 60_000) : 0 };
}

/** What goes on the mark's note so the owner can see it was held on a device. */
export function lateNote(p: PunchTime): string {
  if (!p.late) return '';
  const h = Math.floor(p.delayMin / 60);
  const ago = h >= 24 ? `${Math.floor(h / 24)} day(s) later` : h >= 1 ? `${h} hour(s) later` : `${p.delayMin} minute(s) later`;
  return `Sent from the device ${ago} (no internet at the time)`;
}

/**
 * Duplicate-scan protection: how long after a punch the same person's next one is the same touch rather than a
 * new one. A finger resting on the glass reads several times a second, and a person who thinks the page has not
 * responded taps again — neither should become a check-out. The owner sets it in Shifts & setup; 0 turns it off
 * for a shop that genuinely punches twice in a row.
 */
export const debounceSeconds = async (db: Db, shopId: string) => {
  const r = await one(db, 'SELECT punch_debounce_seconds FROM shops WHERE id = $1', [shopId]);
  const n = Number(r?.punch_debounce_seconds ?? 60);
  return Number.isFinite(n) ? Math.min(600, Math.max(0, Math.round(n))) : 60;
};

/** Minutes worked today: each "in" paired with the "out" after it, an open "in" counted up to now. */
export function workedMinutes(marks: Array<{ kind: string; at: Date }>) {
  let total = 0;
  let since: Date | null = null;
  for (const m of marks) {
    if (m.kind === 'in') since ??= new Date(m.at);
    else if (since) { total += (new Date(m.at).getTime() - since.getTime()) / 60_000; since = null; }
  }
  if (since) total += (Date.now() - since.getTime()) / 60_000;
  return Math.max(0, Math.round(total));
}

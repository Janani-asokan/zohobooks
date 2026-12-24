/**
 * The financial year a shop is working in.
 *
 * India's year runs 1 April to 31 March, and at the turn of it a shop's document numbers start again at 1.
 * That is the whole of what "closing the year" does here. No row is moved, copied or deleted: last year's
 * invoices stay in the invoices table, are still found by search, and still appear in every report that
 * covers their dates. "Archived" describes what the screens show by default, not where the data lives --
 * which is the only honest way to build it, because the books must stay whole and a shop asking what it sold
 * three years ago has to get an answer.
 *
 * The year is a stored fact rather than something each screen derives from the clock, for two reasons. A
 * shop that is away over the new year must not have its numbering restart behind its back while a part-typed
 * invoice is open; and the restart is a thing the owner is told about and agrees to, which means there has
 * to be a record of them agreeing.
 */
import { many, one, type Db } from '../db';
import { fyLabel, fyStartYear } from '../../../shared/fy';
import { nextSeq, platformConfig } from './common';
import { badRequest } from '../http';

/** The document series that start again each year. Invoices and credit notes were already year-keyed. */
export const YEARLY_SERIES = ['inv', 'cn', 'qt', 'so', 'dc', 'po', 'bill', 'pm', 'journal', 'tr', 'adj'] as const;

export interface FyState {
  /** The year the shop is working in, e.g. '2026-27'. */
  current: string;
  /** The year today falls in, by the calendar. Different from `current` when a rollover is waiting. */
  today: string;
  /** True when the calendar has moved on and the shop has not opened the new year yet. */
  rolloverDue: boolean;
  openedOn: string;
  /** Years this shop has closed, newest first. Readable, searchable, and not going anywhere. */
  closed: Array<{ fy: string; openedOn: string; closedOn: string }>;
}

/** The open year for a shop, creating one for a shop that has never had it recorded. */
export async function currentFy(db: Db, shopId: string): Promise<string> {
  const r = await one<{ fy: string }>(db,
    'SELECT fy FROM financial_years WHERE shop_id = $1 AND closed_on IS NULL ORDER BY fy DESC LIMIT 1', [shopId]);
  if (r) return r.fy;
  // A shop created after this feature shipped, on its very first document. Opened silently at the year it is
  // actually in: there is nothing to tell the owner about, because no numbering is restarting.
  const cfg = await platformConfig(db);
  const fy = fyLabel(new Date(), cfg.fyStartMonth);
  await db.query('INSERT INTO financial_years (shop_id, fy) VALUES ($1, $2) ON CONFLICT DO NOTHING', [shopId, fy]);
  return fy;
}

export async function fyState(db: Db, shopId: string): Promise<FyState> {
  const cfg = await platformConfig(db);
  // Make sure the shop has a year on record before reporting on it. A shop created before this feature
  // existed, or by the seed, has none, and reporting a year nobody ever opened would leave `openedOn` blank
  // and the first rollover with nothing to close.
  const current = await currentFy(db, shopId);
  const rows = await many(db,
    'SELECT fy, opened_on, closed_on FROM financial_years WHERE shop_id = $1 ORDER BY fy DESC', [shopId]);
  const open = rows.find((r) => !r.closed_on);
  const today = fyLabel(new Date(), cfg.fyStartMonth);
  return {
    current,
    today,
    // Only ever forward. A clock set wrongly into the past must not offer to "open" a year already closed.
    rolloverDue: current < today,
    openedOn: String(open?.opened_on ?? '').slice(0, 10),
    closed: rows.filter((r) => r.closed_on).map((r) => ({
      fy: r.fy as string,
      openedOn: String(r.opened_on).slice(0, 10),
      closedOn: String(r.closed_on).slice(0, 10),
    })),
  };
}

/**
 * Close the year the shop is in and open the one the calendar is in.
 *
 * Counters are not touched. Each series' key carries the year, so the new year's first document simply finds
 * no counter and starts at 1 -- and last year's counter stays exactly where it was, which is what makes the
 * numbers already issued safe. Deleting them is the one thing that could duplicate a number.
 */
export async function openNewYear(db: Db, shopId: string, by: string | null): Promise<{ from: string; to: string }> {
  const cfg = await platformConfig(db);
  const to = fyLabel(new Date(), cfg.fyStartMonth);
  // Locked, because two people signing in at nine o'clock on the first of April is the ordinary case, not
  // the rare one: without this both would open the year and one would fail on the unique index.
  const open = await one<{ id: string; fy: string }>(db,
    'SELECT id, fy FROM financial_years WHERE shop_id = $1 AND closed_on IS NULL ORDER BY fy DESC LIMIT 1 FOR UPDATE', [shopId]);
  const from = open?.fy ?? to;
  if (open && open.fy >= to) throw badRequest(`${from} is the current financial year. There is nothing to close yet.`);
  if (open) await db.query('UPDATE financial_years SET closed_on = CURRENT_DATE WHERE id = $1', [open.id]);
  await db.query(
    `INSERT INTO financial_years (shop_id, fy, opened_on, opened_by) VALUES ($1, $2, CURRENT_DATE, $3)
     ON CONFLICT (shop_id, fy) DO UPDATE SET closed_on = NULL, opened_by = $3`,
    [shopId, to, by]);
  return { from, to };
}

/** First and last day of a year's label, for filtering lists and reports by year. */
export function fyBounds(fy: string, startMonth = 4): { start: string; end: string } {
  const y = Number(fy.slice(0, 4));
  if (!Number.isInteger(y)) throw badRequest('Pick a financial year');
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { start: iso(new Date(y, startMonth - 1, 1)), end: iso(new Date(y + 1, startMonth - 1, 0)) };
}

export { fyLabel, fyStartYear };

/**
 * The next number in a series that starts again each financial year.
 *
 * The year goes into the counter's key, so a new year finds no counter and begins at 1, and it goes into the
 * number itself, so QT-2026-27-0001 and QT-2027-28-0001 are two different quotes rather than one number
 * issued twice. That second half is not decoration: without it, restarting the count would hand out a
 * duplicate on the first working day of April.
 *
 * Where the platform has auto-reset switched off, both halves fall away and the series counts straight up as
 * it always has, which is what a shop that numbers its papers continuously expects.
 */
export async function seriesNumber(db: Db, shopId: string, kind: string, prefix: string, date?: string | null, pad = 4): Promise<string> {
  const cfg = await platformConfig(db);
  if (!cfg.autoReset) {
    const n = await nextSeq(db, shopId, kind);
    return `${prefix}-${String(n).padStart(pad, '0')}`;
  }
  /*
   * The document's own date decides its year, the way invoices have always worked here: a challan dated the
   * 31st of March that somebody types in on the 2nd of April belongs to the year it is dated, not the year
   * the typing happened in. Only when a document carries no date does the shop's open year decide.
   */
  const fy = date ? fyLabel(date, cfg.fyStartMonth) : await currentFy(db, shopId);
  const n = await nextSeq(db, shopId, `${kind}:${fy}`);
  return `${prefix}-${fy}-${String(n).padStart(pad, '0')}`;
}

/**
 * Which way a shop pays for its licence, and what the next payment covers.
 *
 * Yearly is what every shop had before: a block of 365 days added to whatever is left. Monthly is billed on
 * calendar months — the first payment runs to the real last day of the month it is made in, and from then on
 * every cycle is the 1st to the last day. The month arithmetic lives in shared/billing.ts and is tested there.
 *
 * Nothing in here is automatic. A monthly cycle is a month of licence, paid for; when it runs out the shop is
 * told and pays again. See renewalDue() and the note on it: this payment gateway is not set up to collect by
 * itself, and a licence is never extended on the strength of a card we hold.
 */
import { one, query, type Db } from '../db';
import { badRequest } from '../http';
import {
  DEFAULT_BILLING_POLICY, firstMonthlyCharge, lastDayOfMonth, monthlyGraceEnd, nextDay,
  type BillingCycle, type BillingPolicy, type FirstPeriodPolicy, type Period,
} from '../../../shared/billing';
import { istDate } from '../../../shared/support';

export type { BillingCycle };

/** Today where the business lives (the process runs on that timezone; see src/tz.ts). */
export const businessToday = () => istDate(new Date());

/** The super admin's billing policy, with the documented defaults when nothing has been set. */
export async function billingPolicy(): Promise<BillingPolicy> {
  const [r] = await query<{ billing: Partial<BillingPolicy> | null }>('SELECT billing FROM platform_config WHERE id = 1');
  const b = r?.billing ?? null;
  const firstPeriod: FirstPeriodPolicy = b?.firstPeriod === 'full' ? 'full' : DEFAULT_BILLING_POLICY.firstPeriod;
  const graceDays = Number.isFinite(Number(b?.graceDays)) ? Math.min(31, Math.max(0, Math.trunc(Number(b!.graceDays)))) : DEFAULT_BILLING_POLICY.graceDays;
  return { firstPeriod, graceDays };
}

export interface CycleQuote {
  cycle: BillingCycle;
  /** Years bought, for a yearly payment. Always 1 for a monthly one. */
  years: number;
  /** The price before tax. */
  base: number;
  /** What this payment covers. */
  period: Period;
  /** Plain words for the screen and the invoice: exactly what is being charged and for which days. */
  note: string;
  /** True when this is a part month at the start of a monthly subscription. */
  partMonth: boolean;
}

/**
 * What the next payment on this plan costs and covers.
 *
 * A monthly payment starts the day after the licence currently runs to, or today if that is later — so paying
 * early never loses days, and a lapsed shop starts from today rather than being charged for the gap.
 */
export async function quoteCycle(
  db: Db,
  shopId: string,
  plan: { id: string; price_per_year: unknown; price_per_month: unknown },
  want: { cycle: BillingCycle; years: number },
): Promise<CycleQuote> {
  const today = businessToday();
  if (want.cycle === 'yearly') {
    const base = Number(plan.price_per_year) * want.years;
    const shop = await one<{ license_end: string }>(db, 'SELECT to_char(license_end, \'YYYY-MM-DD\') AS license_end FROM shops WHERE id = $1', [shopId]);
    const start = shop && shop.license_end > today ? nextDay(shop.license_end) : today;
    const endMs = Date.parse(`${start}T00:00:00Z`) + want.years * 365 * 86400000 - 86400000;
    const end = new Date(endMs).toISOString().slice(0, 10);
    return {
      cycle: 'yearly', years: want.years, base,
      period: { start, end, days: want.years * 365, whole: true },
      note: `${want.years} year${want.years > 1 ? 's' : ''}, ${start} to ${end}.`,
      partMonth: false,
    };
  }

  const perMonth = Number(plan.price_per_month);
  if (!(perMonth > 0)) throw badRequest('This plan has no monthly price yet. Pay for the year, or ask us to set one.');
  const policy = await billingPolicy();
  const shop = await one<{ license_end: string }>(db, 'SELECT to_char(license_end, \'YYYY-MM-DD\') AS license_end FROM shops WHERE id = $1', [shopId]);
  // Carrying on from a licence that still has time left: the next cycle starts the day after it ends. Otherwise
  // the shop is starting (or starting again) today.
  const start = shop && shop.license_end >= today ? nextDay(shop.license_end) : today;
  const charge = firstMonthlyCharge(perMonth, start, policy.firstPeriod);
  return {
    cycle: 'monthly', years: 1, base: charge.amount, period: charge.period,
    note: `${charge.period.start} to ${charge.period.end}. ${charge.note}`,
    partMonth: !charge.period.whole,
  };
}

/** Puts a paid period onto the shop's licence. Monthly and yearly differ only in where the new end date comes from. */
/* Paying for another period is also the plainest way of saying "yes, carry on", so it puts renewal back on. */
export async function applyPaidPeriod(db: Db, shopId: string, planId: string, p: { cycle: BillingCycle; periodEnd: string | null; years: number }): Promise<{ startsOn: string; endsOn: string }> {
  if (p.cycle === 'monthly') {
    if (!p.periodEnd) throw new Error('a monthly payment has no period to apply');
    // GREATEST so a replayed or late settlement can never shorten a licence.
    const { rows } = await db.query(
      `UPDATE shops SET plan_id = $2, billing_cycle = 'monthly', license_end = GREATEST(license_end, $3::date),
         last_expiry_reminder = NULL, renews = true, renewal_stopped_at = NULL WHERE id = $1
       RETURNING to_char(license_end, 'YYYY-MM-DD') AS ends_on`,
      [shopId, planId, p.periodEnd],
    );
    // The stretch this payment bought, for the history: the month it was quoted and charged for.
    return { startsOn: String(p.periodEnd).slice(0, 10).replace(/-\d{2}$/, '-01'), endsOn: String(rows[0]?.ends_on ?? p.periodEnd) };
  }
  // Read the old expiry first, so the history can say where this stretch began rather than guessing at today.
  const { rows: before } = await db.query("SELECT to_char(GREATEST(license_end, current_date), 'YYYY-MM-DD') AS from_day FROM shops WHERE id = $1", [shopId]);
  const { rows } = await db.query(
    `UPDATE shops SET plan_id = $2, billing_cycle = 'yearly', license_end = GREATEST(license_end, current_date) + ($3::int * 365),
       last_expiry_reminder = NULL, renews = true, renewal_stopped_at = NULL WHERE id = $1
     RETURNING to_char(license_end, 'YYYY-MM-DD') AS ends_on`,
    [shopId, planId, p.years],
  );
  return { startsOn: String(before[0]?.from_day ?? ''), endsOn: String(rows[0]?.ends_on ?? '') };
}

export interface RenewalDue {
  shopId: string;
  planId: string;
  /** The period the shop would be paying for next. */
  period: Period;
  /** The day the licence stops working if nothing is paid. */
  graceEnd: string;
  /** True once the period has started and nothing has been paid for it. */
  overdue: boolean;
}

/**
 * Monthly shops whose licence runs out within `withinDays`, or has already.
 *
 * This is a list of people to tell, not a list of cards to charge. The gateway this product uses takes one-off
 * payments through a hosted checkout; no mandate, autopay or subscription is set up with it, so nothing here can
 * collect money on its own and no licence is ever extended until a payment is actually settled.
 */
export async function monthlyRenewalsDue(withinDays = 3): Promise<RenewalDue[]> {
  const policy = await billingPolicy();
  const today = businessToday();
  const rows = await query<{ id: string; plan_id: string; license_end: string }>(
    `SELECT id, plan_id, to_char(license_end, 'YYYY-MM-DD') AS license_end FROM shops
       WHERE active AND billing_cycle = 'monthly' AND plan_id <> 'trial' AND renews
         AND license_end <= current_date + make_interval(days => $1)`,
    [withinDays],
  );
  return rows.map((s) => {
    const start = nextDay(s.license_end);
    return {
      shopId: s.id,
      planId: s.plan_id,
      period: { start, end: lastDayOfMonth(start), days: 0, whole: true },
      graceEnd: monthlyGraceEnd(s.license_end, policy.graceDays),
      overdue: s.license_end < today,
    };
  });
}

/**
 * The same calendar-month rule for an add-on.
 *
 * An add-on bought by the month runs to the last day of the month it starts in, then whole months from the 1st —
 * so a shop paying monthly has its licence and its add-ons falling due together, on one date, instead of a
 * different renewal every few weeks. Time already paid for is never thrown away: a month bought while an add-on
 * is still running starts the day after it ends.
 */
export async function quoteAddonCycle(
  db: Db,
  shopId: string,
  featureKey: string,
  price: { monthly: number; yearly: number },
  want: { cycle: BillingCycle; years: number },
): Promise<CycleQuote> {
  const today = businessToday();
  const cur = await one<{ ends_on: string | null }>(
    db,
    `SELECT to_char(ends_on, 'YYYY-MM-DD') AS ends_on FROM shop_features
       WHERE shop_id = $1 AND feature_key = $2 AND status = 'active'
         AND starts_on <= current_date AND (ends_on IS NULL OR ends_on >= current_date)
     ORDER BY ends_on DESC NULLS FIRST LIMIT 1`,
    [shopId, featureKey],
  );
  const start = cur?.ends_on && cur.ends_on >= today ? nextDay(cur.ends_on) : today;

  if (want.cycle === 'yearly') {
    const endMs = Date.parse(`${start}T00:00:00Z`) + want.years * 365 * 86400000 - 86400000;
    const end = new Date(endMs).toISOString().slice(0, 10);
    return {
      cycle: 'yearly', years: want.years, base: price.yearly * want.years,
      period: { start, end, days: want.years * 365, whole: true },
      note: `${want.years} year${want.years > 1 ? 's' : ''}, ${start} to ${end}.`,
      partMonth: false,
    };
  }

  if (!(price.monthly > 0)) throw badRequest('This add-on is not sold by the month. Pay for the year, or ask us.');
  const policy = await billingPolicy();
  const charge = firstMonthlyCharge(price.monthly, start, policy.firstPeriod);
  return {
    cycle: 'monthly', years: 1, base: charge.amount, period: charge.period,
    note: `${charge.period.start} to ${charge.period.end}. ${charge.note}`,
    partMonth: !charge.period.whole,
  };
}

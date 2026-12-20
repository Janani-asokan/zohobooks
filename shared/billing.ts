/**
 * Monthly subscriptions, billed on calendar months.
 *
 * A shop that starts on 20 December pays for 20–31 December, and from then on every cycle is a whole calendar
 * month: 1–31 January, 1–28 February, 1–31 March. The last day is always the real last day of that month —
 * nothing here ever assumes 31, and February and the leap years fall out of the arithmetic rather than being
 * special cases.
 *
 * All dates are plain YYYY-MM-DD strings in the business timezone. They are compared as strings, which is safe
 * because the format sorts the same way the calendar does, and no Date object is kept around to drift by a
 * timezone.
 */

export type BillingCycle = 'yearly' | 'monthly';
/** What a shop pays for the part month it starts on. The super admin picks one; code never assumes. */
export type FirstPeriodPolicy = 'prorated' | 'full';

export interface BillingPolicy {
  /** 'prorated': the first part month costs only the days left in it. 'full': it costs a whole month. */
  firstPeriod: FirstPeriodPolicy;
  /** Days a monthly shop keeps working after a renewal falls due and before the licence is treated as over. */
  graceDays: number;
}

export const DEFAULT_BILLING_POLICY: BillingPolicy = { firstPeriod: 'prorated', graceDays: 5 };

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The parts of a YYYY-MM-DD date. Throws rather than quietly returning NaN, which would become a wrong bill. */
export function parseDate(iso: string): { y: number; m: number; d: number } {
  const m = ISO.exec(iso);
  if (!m) throw new Error(`not a date: ${iso}`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

const pad = (n: number) => String(n).padStart(2, '0');
export const toISO = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/**
 * The real number of days in a month: 28, 29, 30 or 31. Day 0 of the next month is the last day of this one, and
 * the Date constructor knows the leap years, so this needs no table and no rule about centuries.
 */
export function daysInMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

/** The last calendar day of the month a date falls in. Never hardcoded as 31. */
export function lastDayOfMonth(iso: string): string {
  const { y, m } = parseDate(iso);
  return toISO(y, m, daysInMonth(y, m));
}

/** The first day of the month after the one a date falls in. */
export function firstOfNextMonth(iso: string): string {
  const { y, m } = parseDate(iso);
  return m === 12 ? toISO(y + 1, 1, 1) : toISO(y, m + 1, 1);
}

/** The day after a date, crossing month and year ends properly. */
export function nextDay(iso: string): string {
  const { y, m, d } = parseDate(iso);
  if (d < daysInMonth(y, m)) return toISO(y, m, d + 1);
  return firstOfNextMonth(iso);
}

export interface Period { start: string; end: string; days: number; whole: boolean }

/**
 * The period a monthly payment made on `from` covers.
 *
 * Starting mid-month gives a short first period that ends on the last day of that month, so the next one starts
 * on the 1st and every renewal after that falls on the 1st. Starting on the 1st gives a whole month straight away.
 */
export function monthlyPeriod(from: string): Period {
  const { y, m, d } = parseDate(from);
  const total = daysInMonth(y, m);
  const end = toISO(y, m, total);
  return { start: from, end, days: total - d + 1, whole: d === 1 };
}

/** The cycle after a period that ended on the last day of a month: the whole of the next month. */
export function nextMonthlyPeriod(previousEnd: string): Period {
  const start = nextDay(previousEnd);
  return monthlyPeriod(start);
}

/** Rupees, rounded to paise. Money is never left with floating-point tails on an invoice. */
const money = (n: number) => Math.round(n * 100) / 100;

/**
 * What the first monthly payment costs, under the policy the super admin chose.
 *
 * 'prorated' charges only the days left in the month, which is what a part month honestly is.
 * 'full' charges a whole month for it. Either is defensible; what is not is charging one and saying the other,
 * so the caller is handed both the amount and the words to show.
 */
export function firstMonthlyCharge(pricePerMonth: number, from: string, policy: FirstPeriodPolicy): {
  period: Period; amount: number; note: string;
} {
  const period = monthlyPeriod(from);
  if (period.whole) return { period, amount: money(pricePerMonth), note: 'A whole month.' };
  const inMonth = daysInMonth(parseDate(from).y, parseDate(from).m);
  if (policy === 'full') {
    return {
      period,
      amount: money(pricePerMonth),
      note: `A whole month is charged for the part month you are starting in (${period.days} of ${inMonth} days).`,
    };
  }
  return {
    period,
    amount: money((pricePerMonth * period.days) / inMonth),
    note: `Only the ${period.days} days left of this month are charged, out of ${inMonth}.`,
  };
}

export interface PlanPrices {
  /** What the plan costs for a year, from the price list. */
  perYear: number;
  /** What the plan costs for a month, from the price list — not the yearly price divided by twelve. */
  perMonth: number;
}

export interface PriceComparison {
  perMonth: number;
  perYear: number;
  /** What a year works out to per month when it is paid yearly. */
  annualEffectiveMonthly: number;
  /** What paying monthly for twelve months costs. */
  monthlyTwelve: number;
  /** What paying for the year saves against twelve monthly payments. Zero when monthly is not dearer. */
  annualSaving: number;
  /** How much dearer the monthly rate is, as a percentage of the annual effective monthly rate. */
  monthlyUpliftPct: number;
}

/** The numbers a shop needs to compare the two ways of paying, all from the price list. */
export function comparePrices(p: PlanPrices): PriceComparison {
  const annualEffectiveMonthly = money(p.perYear / 12);
  const monthlyTwelve = money(p.perMonth * 12);
  return {
    perMonth: money(p.perMonth),
    perYear: money(p.perYear),
    annualEffectiveMonthly,
    monthlyTwelve,
    annualSaving: Math.max(0, money(monthlyTwelve - p.perYear)),
    monthlyUpliftPct: annualEffectiveMonthly > 0 ? Math.round(((p.perMonth - annualEffectiveMonthly) / annualEffectiveMonthly) * 1000) / 10 : 0,
  };
}

/** The date a monthly licence is treated as over: the end of the period, plus the grace days. */
export function monthlyGraceEnd(periodEnd: string, graceDays: number): string {
  let d = periodEnd;
  for (let i = 0; i < Math.max(0, graceDays); i += 1) d = nextDay(d);
  return d;
}

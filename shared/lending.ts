/*
 * Money lending: what a loan costs, what the borrower pays back, and when.
 *
 * This is the arithmetic the whole module stands on, kept here with no database and no network so it runs the same
 * in the browser (where the owner sees the quote before saving) and on the server (which is the only place the
 * numbers are ever trusted from). The server recomputes every figure the browser sends.
 *
 * How these loans work, which is not how a bank loan works:
 *
 *   Interest is taken upfront. A borrower who asks for ₹10,000 signs for ₹10,000 and walks out with ₹10,000 less
 *   the interest for the whole term and any processing fee. The instalments then repay the principal only. That is
 *   why the ledger books the full principal as receivable on day one, the smaller amount as cash paid out, and the
 *   difference as income — and why the balance on a loan falls by exactly the instalment each time.
 *
 * Because the borrower never has the full principal, the flat rate understates what the money costs. `apr` states
 * the real annual cost against the money actually handed over, so it can be shown on the loan and in the records.
 */

export type LoanType = 'Daily 100-Day' | 'Weekly' | 'Monthly EMI';
export const LOAN_TYPES: LoanType[] = ['Daily 100-Day', 'Weekly', 'Monthly EMI'];

export type PaymentMode = 'Cash' | 'UPI' | 'Bank Transfer';
export const PAYMENT_MODES: PaymentMode[] = ['Cash', 'UPI', 'Bank Transfer'];

export type LoanStatus = 'Active' | 'Closed' | 'Written Off';
export type BorrowerStatus = 'Pending Verification' | 'Verified' | 'Manual Verification Approved' | 'Verification Failed';

/** How many instalments each kind of loan normally runs for, and what a period is. */
export const LOAN_SHAPE: Record<LoanType, { unit: 'day' | 'week' | 'month'; periods: number; fixedPeriods: boolean; label: string }> = {
  'Daily 100-Day': { unit: 'day', periods: 100, fixedPeriods: true, label: 'every day for 100 days' },
  Weekly: { unit: 'week', periods: 10, fixedPeriods: false, label: 'once a week' },
  'Monthly EMI': { unit: 'month', periods: 12, fixedPeriods: false, label: 'once a month' },
};

/** The rounding that keeps a cash payout countable: the borrower is handed a round ten-rupee amount. */
export const CASH_STEP = 10;

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/* ---------------- Dates ---------------- */

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Parsed at noon UTC so a shift of a few hours either way can never move the date. */
const at = (ymd: string) => new Date(`${ymd}T12:00:00.000Z`);

export const addDays = (ymd: string, n: number) => iso(new Date(at(ymd).getTime() + n * DAY));
export const addWeeks = (ymd: string, n: number) => addDays(ymd, n * 7);

/** The same day of a later month, pulled back to the last day where that month is shorter (31 Jan + 1 → 28 Feb). */
export function addMonths(ymd: string, n: number) {
  const d = at(ymd);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, 12));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return iso(target);
}

export const dueAfter = (from: string, unit: 'day' | 'week' | 'month', n: number) =>
  unit === 'day' ? addDays(from, n) : unit === 'week' ? addWeeks(from, n) : addMonths(from, n);

/** Whole days between two dates, negative when `b` is before `a`. */
export const daysBetween = (a: string, b: string) => Math.round((at(b).getTime() - at(a).getTime()) / DAY);

/* ---------------- Pricing ---------------- */

export interface LoanTerms {
  loanType: LoanType;
  principal: number;
  /** Flat rate per month, in percent, on the whole principal. */
  monthlyRate: number;
  periods: number;
  processingFee?: number;
  borrowDate: string;
}

export interface ScheduleRow { n: number; due: string; amount: number }

export interface LoanQuote {
  loanType: LoanType;
  principal: number;
  monthlyRate: number;
  periods: number;
  termMonths: number;
  /** Interest for the whole term, deducted before the money is handed over. */
  upfrontInterest: number;
  processingFee: number;
  /** Principal less interest and fee, before the payout is rounded. */
  calculatedNet: number;
  /** What the borrower is actually handed. */
  netDisbursed: number;
  /** calculatedNet − netDisbursed: kept on the loan so the books balance to the paisa. */
  cashRounding: number;
  instalment: number;
  /** The last instalment, which carries whatever rounding the others left over. */
  lastInstalment: number;
  totalRepayable: number;
  apr: number;
  borrowDate: string;
  firstDue: string;
  maturity: string;
  schedule: ScheduleRow[];
}

/** A term in months, so one flat monthly rate prices all three kinds of loan the same way. */
export function termMonths(loanType: LoanType, periods: number) {
  const { unit } = LOAN_SHAPE[loanType];
  if (unit === 'month') return periods;
  return round2((periods * (unit === 'week' ? 7 : 1)) / 30);
}

export interface TermProblem { field: keyof LoanTerms; message: string }

/** Everything wrong with the terms, so a form can show each message against its own field. */
export function checkTerms(t: Partial<LoanTerms>): TermProblem[] {
  const out: TermProblem[] = [];
  const shape = t.loanType ? LOAN_SHAPE[t.loanType] : undefined;
  if (!t.loanType || !shape) out.push({ field: 'loanType', message: 'Pick the kind of loan' });
  if (!t.principal || t.principal <= 0) out.push({ field: 'principal', message: 'Enter the loan amount' });
  else if (t.principal > 1e8) out.push({ field: 'principal', message: 'That is larger than this module handles' });
  if (t.monthlyRate == null || t.monthlyRate < 0) out.push({ field: 'monthlyRate', message: 'Enter the monthly rate' });
  else if (t.monthlyRate > 30) out.push({ field: 'monthlyRate', message: 'A rate above 30% a month is not allowed' });
  if (!t.periods || t.periods < 1) out.push({ field: 'periods', message: 'Enter how many instalments' });
  else if (t.periods > 600) out.push({ field: 'periods', message: 'At most 600 instalments' });
  else if (shape?.fixedPeriods && t.periods !== shape.periods) out.push({ field: 'periods', message: `A ${t.loanType} loan runs for exactly ${shape.periods} instalments` });
  if ((t.processingFee ?? 0) < 0) out.push({ field: 'processingFee', message: 'A fee cannot be negative' });
  if (!t.borrowDate || !/^\d{4}-\d{2}-\d{2}$/.test(t.borrowDate)) out.push({ field: 'borrowDate', message: 'Pick the date the money is given' });
  // The borrower must be left with something after interest and fee, or the loan is a fee dressed as a loan.
  if (!out.length) {
    const q = quote(t as LoanTerms);
    if (q.netDisbursed <= 0) out.push({ field: 'monthlyRate', message: 'The interest and fee use up the whole loan — lower the rate, the fee or the term' });
  }
  return out;
}

/**
 * Price a loan and lay out its instalments.
 *
 * Instalments repay the principal only, since the interest was already taken. They are whole rupees so a collector
 * can take the same note every day; the last one absorbs whatever the rounding left, and is never larger than the
 * others by more than the number of instalments.
 */
export function quote(t: LoanTerms): LoanQuote {
  const shape = LOAN_SHAPE[t.loanType];
  const principal = round2(t.principal);
  const periods = Math.trunc(t.periods);
  const months = termMonths(t.loanType, periods);
  const processingFee = round2(t.processingFee ?? 0);
  const upfrontInterest = round2((principal * t.monthlyRate * months) / 100);
  const calculatedNet = round2(principal - upfrontInterest - processingFee);
  // Rounded down, never up: the shop never hands over more than the loan actually leaves.
  const netDisbursed = Math.floor(Math.max(0, calculatedNet) / CASH_STEP) * CASH_STEP;
  const cashRounding = round2(calculatedNet - netDisbursed);

  const instalment = Math.floor(principal / periods);
  const lastInstalment = round2(principal - instalment * (periods - 1));
  const schedule: ScheduleRow[] = [];
  for (let n = 1; n <= periods; n++) {
    schedule.push({ n, due: dueAfter(t.borrowDate, shape.unit, n), amount: n === periods ? lastInstalment : instalment });
  }

  // What the money costs, against what the borrower actually received, over a year.
  const cost = round2(upfrontInterest + processingFee);
  const apr = netDisbursed > 0 && months > 0 ? round2((cost / netDisbursed) * (12 / months) * 100) : 0;

  return {
    loanType: t.loanType, principal, monthlyRate: t.monthlyRate, periods, termMonths: months,
    upfrontInterest, processingFee, calculatedNet, netDisbursed, cashRounding,
    instalment, lastInstalment, totalRepayable: principal, apr,
    borrowDate: t.borrowDate, firstDue: schedule[0]!.due, maturity: schedule[periods - 1]!.due, schedule,
  };
}

/* ---------------- Where a loan stands ---------------- */

export interface LoanPosition {
  /** Principal repaid so far, from posted receipts only. */
  paid: number;
  /** Principal still owed. */
  balance: number;
  /** What should have been repaid by `asOf`, from the schedule. */
  dueByNow: number;
  /** dueByNow − paid, floored at zero. */
  overdue: number;
  /** Whole instalments behind, rounded down. */
  instalmentsBehind: number;
  /** Instalments settled, rounded down: how far down the schedule the money reaches. */
  instalmentsPaid: number;
  /** Late charges and penalties raised, less waivers, that the receipts have not covered. */
  penaltyDue: number;
  /** The first instalment that is overdue and unpaid, or null when nothing is behind. */
  oldestOverdue: ScheduleRow | null;
  settled: boolean;
}

export interface PositionInput {
  principal: number;
  schedule: ScheduleRow[];
  /** Principal parts of posted receipts. Reversed receipts must not be included. */
  principalPaid: number;
  /** Late charges and penalties raised, less waivers. */
  penaltyRaised?: number;
  /** Penalty parts of posted receipts. */
  penaltyPaid?: number;
  asOf: string;
}

export function position(p: PositionInput): LoanPosition {
  const paid = round2(Math.min(p.principalPaid, p.principal));
  const balance = round2(p.principal - paid);

  let dueByNow = 0;
  let instalmentsPaid = 0;
  let running = 0;
  let oldestOverdue: ScheduleRow | null = null;
  for (const row of p.schedule) {
    running = round2(running + row.amount);
    if (running <= paid + 0.004) instalmentsPaid++;
    if (row.due <= p.asOf) {
      dueByNow = round2(dueByNow + row.amount);
      if (!oldestOverdue && running > paid + 0.004) oldestOverdue = row;
    }
  }

  const overdue = round2(Math.max(0, dueByNow - paid));
  const typical = p.schedule[0]?.amount ?? 0;
  return {
    paid, balance, dueByNow, overdue,
    instalmentsBehind: typical > 0 ? Math.floor(overdue / typical) : 0,
    instalmentsPaid,
    penaltyDue: round2(Math.max(0, (p.penaltyRaised ?? 0) - (p.penaltyPaid ?? 0))),
    oldestOverdue,
    settled: balance <= 0.004,
  };
}

/**
 * How a receipt is split. Penalties are cleared first, because a borrower who is behind should not see the late
 * charge grow while they are paying; whatever is left reduces the principal, and never by more than is owed.
 */
export function splitReceipt(amount: number, penaltyDue: number, balance: number) {
  const penaltyPart = round2(Math.min(Math.max(0, penaltyDue), amount));
  const principalPart = round2(Math.min(balance, round2(amount - penaltyPart)));
  return { penaltyPart, principalPart, excess: round2(amount - penaltyPart - principalPart) };
}

/* ---------------- Codes and numbers ---------------- */

/** A borrower's code: the area, then a running number — BR0007 in area BR. */
export const borrowerCode = (areaCode: string, seq: number) => `${areaCode.toUpperCase()}${String(seq).padStart(4, '0')}`;
/** A loan number, unique per shop and readable on a paper card: L-2026-0007. */
export const loanNumber = (year: number, seq: number) => `L-${year}-${String(seq).padStart(4, '0')}`;
/** A receipt number for a collection: R-2026-000007. */
export const receiptNumber = (year: number, seq: number) => `R-${year}-${String(seq).padStart(6, '0')}`;

export const AREA_CODE_RE = /^[A-Z]{2,4}$/;

import { describe, expect, it } from 'vitest';
import {
  addMonths, borrowerCode, checkTerms, daysBetween, loanNumber, position, quote, receiptNumber, splitReceipt, termMonths,
} from './lending';

const DAILY = { loanType: 'Daily 100-Day' as const, principal: 10000, monthlyRate: 3, periods: 100, borrowDate: '2026-01-01' };

describe('dates', () => {
  it('keeps the same day of the month', () => {
    expect(addMonths('2026-01-15', 1)).toBe('2026-02-15');
    expect(addMonths('2026-01-15', 12)).toBe('2027-01-15');
  });

  it('pulls back to the last day of a shorter month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29'); // a leap year
    expect(addMonths('2026-03-31', 1)).toBe('2026-04-30');
  });

  it('counts whole days either way', () => {
    expect(daysBetween('2026-01-01', '2026-01-31')).toBe(30);
    expect(daysBetween('2026-01-31', '2026-01-01')).toBe(-30);
  });
});

describe('term', () => {
  it('measures all three kinds of loan in months', () => {
    expect(termMonths('Monthly EMI', 12)).toBe(12);
    expect(termMonths('Weekly', 10)).toBe(2.33); // 70 days
    expect(termMonths('Daily 100-Day', 100)).toBe(3.33);
  });
});

describe('quote', () => {
  it('takes the interest upfront and hands over the rest', () => {
    const q = quote(DAILY);
    // 3% a month for 3.33 months on ₹10,000.
    expect(q.upfrontInterest).toBe(999);
    expect(q.calculatedNet).toBe(9001);
    expect(q.netDisbursed).toBe(9000); // rounded down to a countable amount
    expect(q.cashRounding).toBe(1);
  });

  it('repays the principal only, never the interest again', () => {
    const q = quote(DAILY);
    expect(q.totalRepayable).toBe(10000);
    expect(q.schedule.reduce((s, r) => s + r.amount, 0)).toBe(10000);
  });

  it('gives whole-rupee instalments with the remainder on the last one', () => {
    const q = quote({ ...DAILY, principal: 10050 });
    expect(q.instalment).toBe(100);
    expect(q.lastInstalment).toBe(150);
    expect(q.schedule.filter((r) => r.amount === 100)).toHaveLength(99);
    expect(q.schedule.reduce((s, r) => s + r.amount, 0)).toBe(10050);
  });

  it('lays a daily loan out one day at a time', () => {
    const q = quote(DAILY);
    expect(q.schedule).toHaveLength(100);
    expect(q.firstDue).toBe('2026-01-02');
    expect(q.maturity).toBe('2026-04-11');
  });

  it('lays a weekly loan out a week at a time', () => {
    const q = quote({ loanType: 'Weekly', principal: 20000, monthlyRate: 2.5, periods: 10, borrowDate: '2026-02-02' });
    expect(q.firstDue).toBe('2026-02-09');
    expect(q.maturity).toBe('2026-04-13');
    expect(q.instalment).toBe(2000);
  });

  it('lays a monthly loan out on the same date each month', () => {
    const q = quote({ loanType: 'Monthly EMI', principal: 60000, monthlyRate: 2, periods: 12, borrowDate: '2026-01-31' });
    expect(q.firstDue).toBe('2026-02-28');
    expect(q.schedule[2]!.due).toBe('2026-04-30');
    expect(q.maturity).toBe('2027-01-31');
    expect(q.upfrontInterest).toBe(14400);
  });

  it('subtracts a processing fee from what is handed over, not from what is owed', () => {
    const q = quote({ ...DAILY, processingFee: 200 });
    expect(q.netDisbursed).toBe(8800);
    expect(q.totalRepayable).toBe(10000); // unchanged
  });

  it('states the real annual cost of the money actually received', () => {
    const q = quote(DAILY);
    // ₹999 to borrow ₹9,000 for 3.33 months.
    expect(q.apr).toBeCloseTo(39.99, 1);
    expect(q.apr).toBeGreaterThan(q.monthlyRate * 12); // the flat rate always understates it
  });

  it('never rounds the payout up', () => {
    for (const principal of [7777, 12345, 999, 50505]) {
      const q = quote({ ...DAILY, principal });
      expect(q.netDisbursed).toBeLessThanOrEqual(q.calculatedNet);
      expect(q.netDisbursed % 10).toBe(0);
      expect(q.cashRounding).toBeGreaterThanOrEqual(0);
      expect(q.cashRounding).toBeLessThan(10);
    }
  });

  it('balances: principal = payout + interest + fee + rounding', () => {
    const q = quote({ ...DAILY, principal: 33333, processingFee: 150 });
    expect(q.netDisbursed + q.upfrontInterest + q.processingFee + q.cashRounding).toBeCloseTo(q.principal, 2);
  });
});

describe('checkTerms', () => {
  it('passes a sound loan', () => {
    expect(checkTerms(DAILY)).toEqual([]);
  });

  it('refuses a daily loan that is not 100 days', () => {
    expect(checkTerms({ ...DAILY, periods: 60 })).toContainEqual({ field: 'periods', message: 'A Daily 100-Day loan runs for exactly 100 instalments' });
  });

  it('allows a weekly loan any sensible length', () => {
    expect(checkTerms({ loanType: 'Weekly', principal: 5000, monthlyRate: 2, periods: 15, borrowDate: '2026-01-01' })).toEqual([]);
  });

  it('refuses a rate that eats the whole loan', () => {
    const p = checkTerms({ loanType: 'Monthly EMI', principal: 10000, monthlyRate: 9, periods: 12, borrowDate: '2026-01-01' });
    expect(p.map((x) => x.message)).toContain('The interest and fee use up the whole loan — lower the rate, the fee or the term');
  });

  it('refuses a rate above the cap, an empty amount and a missing date', () => {
    const p = checkTerms({ loanType: 'Weekly', principal: 0, monthlyRate: 40, periods: 10, borrowDate: '' });
    expect(p.map((x) => x.field).sort()).toEqual(['borrowDate', 'monthlyRate', 'principal']);
  });

  it('refuses a negative fee', () => {
    expect(checkTerms({ ...DAILY, processingFee: -1 })).toContainEqual({ field: 'processingFee', message: 'A fee cannot be negative' });
  });
});

describe('position', () => {
  const q = quote(DAILY);
  const base = { principal: q.principal, schedule: q.schedule };

  it('is fully behind on a loan nobody has paid', () => {
    const p = position({ ...base, principalPaid: 0, asOf: '2026-01-11' });
    expect(p.dueByNow).toBe(1000); // ten instalments due
    expect(p.overdue).toBe(1000);
    expect(p.instalmentsBehind).toBe(10);
    expect(p.oldestOverdue!.n).toBe(1);
    expect(p.settled).toBe(false);
  });

  it('is square when the instalments due have been paid', () => {
    const p = position({ ...base, principalPaid: 1000, asOf: '2026-01-11' });
    expect(p.overdue).toBe(0);
    expect(p.instalmentsBehind).toBe(0);
    expect(p.instalmentsPaid).toBe(10);
    expect(p.oldestOverdue).toBeNull();
    expect(p.balance).toBe(9000);
  });

  it('counts a part payment as part of an instalment, not a whole one', () => {
    const p = position({ ...base, principalPaid: 950, asOf: '2026-01-11' });
    expect(p.instalmentsPaid).toBe(9);
    expect(p.overdue).toBe(50);
    expect(p.instalmentsBehind).toBe(0); // half a hundred is not a whole instalment behind
    expect(p.oldestOverdue!.n).toBe(10);
  });

  it('counts nothing as due before the first instalment', () => {
    const p = position({ ...base, principalPaid: 0, asOf: '2026-01-01' });
    expect(p.dueByNow).toBe(0);
    expect(p.overdue).toBe(0);
    expect(p.oldestOverdue).toBeNull();
  });

  it('is settled when the principal is repaid, even before maturity', () => {
    const p = position({ ...base, principalPaid: 10000, asOf: '2026-01-20' });
    expect(p.settled).toBe(true);
    expect(p.balance).toBe(0);
    expect(p.overdue).toBe(0);
  });

  it('never shows a balance below zero when more came in than was owed', () => {
    const p = position({ ...base, principalPaid: 11000, asOf: '2026-05-01' });
    expect(p.balance).toBe(0);
    expect(p.paid).toBe(10000);
  });

  it('carries unpaid late charges separately from the principal', () => {
    const p = position({ ...base, principalPaid: 1000, penaltyRaised: 300, penaltyPaid: 100, asOf: '2026-01-11' });
    expect(p.penaltyDue).toBe(200);
    expect(p.balance).toBe(9000); // a late charge is not principal
  });

  it('shows nothing owed in charges once the waivers cancel them', () => {
    expect(position({ ...base, principalPaid: 0, penaltyRaised: 0, penaltyPaid: 0, asOf: '2026-02-01' }).penaltyDue).toBe(0);
  });

  it('is square at maturity when every instalment was paid', () => {
    const p = position({ ...base, principalPaid: 10000, asOf: q.maturity });
    expect(p.dueByNow).toBe(10000);
    expect(p.overdue).toBe(0);
    expect(p.instalmentsPaid).toBe(100);
  });
});

describe('splitReceipt', () => {
  it('clears the late charge first, then the principal', () => {
    expect(splitReceipt(500, 200, 9000)).toEqual({ penaltyPart: 200, principalPart: 300, excess: 0 });
  });

  it('puts it all on the principal when nothing is charged', () => {
    expect(splitReceipt(500, 0, 9000)).toEqual({ penaltyPart: 0, principalPart: 500, excess: 0 });
  });

  it('goes no further than the charge when the receipt is smaller', () => {
    expect(splitReceipt(150, 200, 9000)).toEqual({ penaltyPart: 150, principalPart: 0, excess: 0 });
  });

  it('never repays more principal than is owed, and reports the excess', () => {
    expect(splitReceipt(1000, 0, 400)).toEqual({ penaltyPart: 0, principalPart: 400, excess: 600 });
  });

  it('closes a loan exactly when the receipt is the balance', () => {
    const s = splitReceipt(9000, 0, 9000);
    expect(s.principalPart).toBe(9000);
    expect(s.excess).toBe(0);
  });
});

describe('codes', () => {
  it('numbers borrowers inside their area', () => {
    expect(borrowerCode('BR', 7)).toBe('BR0007');
    expect(borrowerCode('nglr', 123)).toBe('NGLR0123');
  });

  it('numbers loans and receipts by year', () => {
    expect(loanNumber(2026, 7)).toBe('L-2026-0007');
    expect(receiptNumber(2026, 7)).toBe('R-2026-000007');
  });
});

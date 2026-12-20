import { describe, expect, it } from 'vitest';
import {
  comparePrices, daysInMonth, firstMonthlyCharge, firstOfNextMonth, lastDayOfMonth, monthlyGraceEnd,
  monthlyPeriod, nextDay, nextMonthlyPeriod,
} from './billing';

describe('the real last day of a month', () => {
  it('is never assumed to be 31', () => {
    expect(lastDayOfMonth('2026-12-20')).toBe('2026-12-31');
    expect(lastDayOfMonth('2026-11-02')).toBe('2026-11-30');
    expect(lastDayOfMonth('2027-02-14')).toBe('2027-02-28');
    expect(lastDayOfMonth('2028-02-01')).toBe('2028-02-29'); // leap year
    expect(lastDayOfMonth('2100-02-09')).toBe('2100-02-28'); // a century that is not a leap year
  });

  it('counts the days in each month of a year, leap and not', () => {
    expect([...Array(12)].map((_, i) => daysInMonth(2027, i + 1))).toEqual([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
    expect(daysInMonth(2028, 2)).toBe(29);
  });

  it('rolls over the end of a month and the end of a year', () => {
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
    expect(nextDay('2027-02-28')).toBe('2027-03-01');
    expect(nextDay('2028-02-28')).toBe('2028-02-29');
    expect(firstOfNextMonth('2026-12-20')).toBe('2027-01-01');
  });
});

describe('what a monthly payment covers', () => {
  it('runs from the day it is bought to the last day of that month', () => {
    // The example the shop gave: paying on 20 December is billed up to the 31st.
    expect(monthlyPeriod('2026-12-20')).toEqual({ start: '2026-12-20', end: '2026-12-31', days: 12, whole: false });
  });

  it('is a whole month when it starts on the 1st', () => {
    expect(monthlyPeriod('2027-01-01')).toEqual({ start: '2027-01-01', end: '2027-01-31', days: 31, whole: true });
  });

  it('then renews on the 1st of every month, whatever the month is worth', () => {
    let p = monthlyPeriod('2026-12-20');
    const got: string[] = [];
    for (let i = 0; i < 4; i += 1) { p = nextMonthlyPeriod(p.end); got.push(`${p.start}..${p.end}`); }
    expect(got).toEqual(['2027-01-01..2027-01-31', '2027-02-01..2027-02-28', '2027-03-01..2027-03-31', '2027-04-01..2027-04-30']);
  });

  it('handles a February start and a leap February', () => {
    expect(monthlyPeriod('2028-02-20')).toEqual({ start: '2028-02-20', end: '2028-02-29', days: 10, whole: false });
    expect(nextMonthlyPeriod('2028-02-29').start).toBe('2028-03-01');
  });
});

describe('the part month at the start, under each policy', () => {
  it('prorated: only the days that are left', () => {
    // 1199 a month, 12 of December's 31 days left: 1199 * 12 / 31.
    const r = firstMonthlyCharge(1199, '2026-12-20', 'prorated');
    expect(r.period.end).toBe('2026-12-31');
    expect(r.amount).toBe(464.13);
    expect(r.note).toMatch(/Only the 12 days left of this month are charged, out of 31/);
  });

  it('full: a whole month, and it says so rather than hiding it', () => {
    const r = firstMonthlyCharge(1199, '2026-12-20', 'full');
    expect(r.amount).toBe(1199);
    expect(r.note).toMatch(/A whole month is charged for the part month/);
  });

  it('charges a whole month either way when the month is started on the 1st', () => {
    for (const policy of ['prorated', 'full'] as const) {
      expect(firstMonthlyCharge(1199, '2027-03-01', policy)).toMatchObject({ amount: 1199, note: 'A whole month.' });
    }
  });

  it('prices February and a 30-day month on their own length', () => {
    expect(firstMonthlyCharge(2800, '2027-02-15', 'prorated').amount).toBe(1400); // 14 of 28 days
    expect(firstMonthlyCharge(3000, '2027-04-21', 'prorated').amount).toBe(1000); // 10 of 30 days
  });
});

describe('comparing the two ways of paying', () => {
  it('shows the monthly rate, the yearly rate, what a year works out to a month, and the saving', () => {
    expect(comparePrices({ perYear: 11999, perMonth: 1199 })).toEqual({
      perMonth: 1199,
      perYear: 11999,
      annualEffectiveMonthly: 999.92,
      monthlyTwelve: 14388,
      annualSaving: 2389,
      monthlyUpliftPct: 19.9,
    });
  });

  it('never shows a negative saving when monthly is not the dearer way', () => {
    expect(comparePrices({ perYear: 12000, perMonth: 900 }).annualSaving).toBe(0);
  });

  it('copes with a free plan without dividing by zero', () => {
    expect(comparePrices({ perYear: 0, perMonth: 0 })).toMatchObject({ annualEffectiveMonthly: 0, monthlyUpliftPct: 0, annualSaving: 0 });
  });
});

describe('the grace days after a renewal falls due', () => {
  it('counts whole days on from the end of the period, across a month end', () => {
    expect(monthlyGraceEnd('2026-12-31', 5)).toBe('2027-01-05');
    expect(monthlyGraceEnd('2027-02-28', 3)).toBe('2027-03-03');
    expect(monthlyGraceEnd('2027-01-31', 0)).toBe('2027-01-31');
  });
});

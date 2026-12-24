import { describe, expect, it } from 'vitest';
import { sampleNumber, shouldPromptNewYear } from './financialYear';
import { fyLabel, formatInvoiceNumber, invoiceCounterKey } from '../../shared/fy';
import type { FinancialYear } from '@/api/types';

const fy = (over: Partial<FinancialYear> = {}): FinancialYear => ({
  current: '2026-27', today: '2026-27', rolloverDue: false, openedOn: '2026-04-01', closed: [], ...over,
});

describe('when the new financial year prompt appears', () => {
  it('stays out of the way while the shop is in the year the calendar is in', () => {
    expect(shouldPromptNewYear(fy(), true, false)).toBe(false);
  });

  it('appears once the shop is a year behind', () => {
    expect(shouldPromptNewYear(fy({ current: '2026-27', today: '2027-28', rolloverDue: true }), true, false)).toBe(true);
  });

  it('is not shown to staff who cannot act on it', () => {
    // A salesperson opening the shop first thing must not be asked to close the books.
    expect(shouldPromptNewYear(fy({ rolloverDue: true }), false, false)).toBe(false);
  });

  it('goes away when put off, for this sign-in only', () => {
    const waiting = fy({ rolloverDue: true });
    expect(shouldPromptNewYear(waiting, true, true)).toBe(false);
    // The state itself is untouched, so the next sign-in asks again -- documents are still being numbered
    // into a year that has ended, which is not something to dismiss once and forget.
    expect(shouldPromptNewYear(waiting, true, false)).toBe(true);
  });

  it('shows nothing before the shop’s year is known', () => {
    expect(shouldPromptNewYear(undefined, true, false)).toBe(false);
  });
});

describe('the numbers a new year produces', () => {
  it('carries the year, so two years cannot produce the same number', () => {
    expect(sampleNumber('2027-28')).toBe('INV-2027-28-0001');
    expect(sampleNumber('2027-28', 'QT')).toBe('QT-2027-28-0001');
    expect(sampleNumber('2027-28')).not.toBe(sampleNumber('2026-27'));
  });

  it('matches what the server actually writes on an invoice', () => {
    // The prompt promises INV-<year>-0001; this is the function that makes the real one.
    expect(formatInvoiceNumber(1, '2027-28', true)).toBe(sampleNumber('2027-28'));
  });

  it('counts each year separately, and counts continuously when auto-reset is off', () => {
    expect(invoiceCounterKey('inv', '2026-27', true)).not.toBe(invoiceCounterKey('inv', '2027-28', true));
    expect(invoiceCounterKey('inv', '2026-27', false)).toBe(invoiceCounterKey('inv', '2027-28', false));
  });

  it('puts the 31st of March in the year that ends, and the 1st of April in the one that starts', () => {
    expect(fyLabel('2027-03-31')).toBe('2026-27');
    expect(fyLabel('2027-04-01')).toBe('2027-28');
  });
});

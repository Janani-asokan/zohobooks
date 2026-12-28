import { describe, expect, it } from 'vitest';
import { daysUntil, formatInvoiceNumber, fyLabel, fyRange, fyStartYear, invoiceCounterKey } from './fy';

describe('the financial year', () => {
  it('turns over on 1 April, not 1 January', () => {
    expect(fyLabel('2026-03-31')).toBe('2025-26');
    expect(fyLabel('2026-04-01')).toBe('2026-27');
    expect(fyStartYear('2026-01-15')).toBe(2025);
    expect(fyStartYear('2026-12-31')).toBe(2026);
  });

  it('respects a shop whose year starts in another month', () => {
    expect(fyLabel('2026-06-30', 7)).toBe('2025-26');
    expect(fyLabel('2026-07-01', 7)).toBe('2026-27');
    expect(fyLabel('2026-02-01', 1)).toBe('2026-27');   // a January start
  });

  it('labels the turn of a century without losing the leading zero', () => {
    expect(fyLabel('2099-05-01')).toBe('2099-00');
    expect(fyLabel('2100-05-01')).toBe('2100-01');
  });

  it('runs from the first of the start month to the last day before it comes round again', () => {
    const r = fyRange('2026-10-14');
    expect(r.start.getFullYear()).toBe(2026);
    expect(r.start.getMonth()).toBe(3);                 // April
    expect(r.start.getDate()).toBe(1);
    expect(r.end.getFullYear()).toBe(2027);
    expect(r.end.getMonth()).toBe(2);                   // March
    expect(r.end.getDate()).toBe(31);
    // A leap year must not shorten or lengthen it.
    expect(fyRange('2024-05-01').end.getDate()).toBe(31);
  });
});

describe('counting days to a date', () => {
  it('counts whole days either side of today', () => {
    const today = new Date('2026-12-28T15:40:00');
    expect(daysUntil('2026-12-28', today)).toBe(0);
    expect(daysUntil('2026-12-29', today)).toBe(1);
    expect(daysUntil('2026-12-27', today)).toBe(-1);
    expect(daysUntil('2027-01-28', today)).toBe(31);
  });

  it('ignores the time of day on both sides', () => {
    // A licence expiring today must read 0 whether it is looked at in the morning or at night.
    for (const h of ['00:01', '09:00', '23:59']) expect(daysUntil('2026-12-31', new Date(`2026-12-31T${h}:00`)), h).toBe(0);
  });

  it('does not move the date it was handed', () => {
    const today = new Date('2026-12-28T15:40:00');
    daysUntil('2027-03-01', today);
    expect(today.getHours(), 'daysUntil changed the caller’s date').toBe(15);
  });
});

describe('invoice numbers', () => {
  it('pads to four digits and keeps going past them', () => {
    expect(formatInvoiceNumber(1, '2026-27', false)).toBe('INV-0001');
    expect(formatInvoiceNumber(9999, '2026-27', false)).toBe('INV-9999');
    expect(formatInvoiceNumber(10000, '2026-27', false)).toBe('INV-10000');
    expect(formatInvoiceNumber(7, '2026-27', false, 'POS')).toBe('POS-0007');
  });

  it('puts the year in the number when the series restarts each year', () => {
    expect(formatInvoiceNumber(1, '2026-27', true)).toBe('INV-2026-27-0001');
  });

  it('cannot repeat a number when a shop switches the yearly restart on or off', () => {
    // Switching it on starts the count again at 1. The year in the number is what keeps the new 1 from
    // colliding with the old one, so a shop never issues two bills with the same number.
    const before = formatInvoiceNumber(1, '2026-27', false);
    const after = formatInvoiceNumber(1, '2026-27', true);
    expect(after).not.toBe(before);
    // And the two counters are kept apart, so switching does not rewind the one in use.
    expect(invoiceCounterKey('invoice', '2026-27', true)).toBe('invoice:2026-27');
    expect(invoiceCounterKey('invoice', '2026-27', false)).toBe('invoice:all');
    expect(invoiceCounterKey('invoice', '2026-27', true)).not.toBe(invoiceCounterKey('invoice', '2027-28', true));
    // Each kind of document counts on its own.
    expect(invoiceCounterKey('quote', '2026-27', true)).not.toBe(invoiceCounterKey('invoice', '2026-27', true));
  });

  it('gives every year of a decade its own series key', () => {
    const keys = new Set(['2024-25', '2025-26', '2026-27', '2027-28'].map((fy) => invoiceCounterKey('invoice', fy, true)));
    expect(keys.size).toBe(4);
  });
});

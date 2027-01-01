import { describe, expect, it } from 'vitest';
import { cleanNumber } from './columnMap';

/**
 * Reading the number out of a spreadsheet cell.
 *
 * Found while fixing the Excel dates: the same files put amounts through here, and four shapes a real
 * accounting export writes were being read wrongly and without a word — in money columns, which is the worst
 * place for it. A date that cannot be read is refused and the shop sees the row. A rate of ₹1,250 read as ₹1
 * is entered, balanced, and filed.
 */

const n = (v: string) => cleanNumber(v);

describe('the shapes that were read wrongly', () => {
  it('reads accounting brackets as a negative', () => {
    // (500) is how Tally and most packages write minus five hundred. It used to come through as +500.
    expect(n('(500)')).toBe(-500);
    expect(n('(1,250.50)')).toBe(-1250.5);
    expect(n('(₹500.00)')).toBe(-500);
  });

  it('reads a trailing or parted minus as a negative', () => {
    expect(n('500-')).toBe(-500);
    expect(n('1,250.50-')).toBe(-1250.5);
    expect(n('- 500')).toBe(-500);
  });

  it('reads a space or an apostrophe standing in for the thousands separator', () => {
    // This was the dangerous one: 1 250.00 came through as 1, a bill short by 99.9% and nothing said so.
    expect(n('1 250.00')).toBe(1250);
    expect(n('1 250 000')).toBe(1250000);
    expect(n("1'250")).toBe(1250);
    expect(n('1\u00a0250')).toBe(1250); // a non-breaking space, which is what Excel actually writes
  });

  it('reads scientific notation, which Excel falls back on', () => {
    expect(n('1.2E3')).toBe(1200);
    expect(n('1.5e-2')).toBeCloseTo(0.015, 10);
  });
});

describe('everything that already worked still does', () => {
  it('reads the ways money is written here', () => {
    expect(n('1250')).toBe(1250);
    expect(n('₹1,250.00')).toBe(1250);
    expect(n('Rs. 1,250')).toBe(1250);
    expect(n('1,25,000')).toBe(125000); // lakhs, grouped the Indian way
    expect(n('1250.00 Cr')).toBe(1250);
    expect(n('  1250  ')).toBe(1250);
  });

  it('keeps "1250/-" positive, where the dash is part of the rupee mark', () => {
    // The trailing-minus rule must not catch this: it would turn every such amount into a debt.
    expect(n('1250/-')).toBe(1250);
    expect(n('₹1,250/-')).toBe(1250);
  });

  it('reads a plain negative and a plain zero', () => {
    expect(n('-500')).toBe(-500);
    expect(n('-500.25')).toBe(-500.25);
    expect(n('0')).toBe(0);
    expect(n('0.00')).toBe(0);
  });

  it('reads a percentage', () => {
    expect(n('18%')).toBe(18);
    expect(n('18.5%')).toBe(18.5);
  });

  it('answers NaN, not zero, for a cell with no number in it', () => {
    // The callers tell an empty cell from a genuine zero this way.
    for (const v of ['', '   ', '-', '—', 'N/A', 'Service Charge', '(abc)', '()']) {
      expect(Number.isNaN(n(v)), `${JSON.stringify(v)} should be NaN`).toBe(true);
    }
  });
});

describe('not inventing numbers that are not there', () => {
  it('does not join separate numbers into one', () => {
    // "2 x 500" is two of something, not two thousand five hundred.
    expect(n('2 x 500')).toBe(2);
    expect(n('1 25')).toBe(1); // not a thousands group: only three digits count
    expect(n('98400 12345')).toBe(98400);
  });

  it('never returns an infinity', () => {
    expect(Number.isNaN(n('1e999'))).toBe(true);
  });
});

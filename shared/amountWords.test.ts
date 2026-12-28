import { describe, expect, it } from 'vitest';
import { amountInWords } from './amountWords';

/*
 * The amount in words goes on a tax invoice, which is a legal document, so the two ways this used to come
 * apart both printed on paper: a fraction that rounded up to a hundred paise produced the word "undefined",
 * and a negative amount never returned at all.
 */
describe('rupees in words, Indian numbering', () => {
  it('words the ordinary amounts', () => {
    expect(amountInWords(0)).toBe('Rupees Zero Only');
    expect(amountInWords(1)).toBe('Rupees One Only');
    expect(amountInWords(19)).toBe('Rupees Nineteen Only');
    expect(amountInWords(99)).toBe('Rupees Ninety Nine Only');
    expect(amountInWords(100)).toBe('Rupees One Hundred Only');
    expect(amountInWords(1000)).toBe('Rupees One Thousand Only');
  });

  it('groups in lakhs and crores, not in millions', () => {
    expect(amountInWords(100000)).toBe('Rupees One Lakh Only');
    expect(amountInWords(1234567)).toBe('Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven Only');
    expect(amountInWords(10000000)).toBe('Rupees One Crore Only');
    expect(amountInWords(123456789)).toBe('Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Only');
  });

  it('says the paise, and leaves them out when there are none', () => {
    expect(amountInWords(0.5)).toBe('Rupees Zero and Fifty Paise Only');
    expect(amountInWords(1.05)).toBe('Rupees One and Five Paise Only');
    expect(amountInWords(99.99)).toBe('Rupees Ninety Nine and Ninety Nine Paise Only');
    expect(amountInWords(250)).toBe('Rupees Two Hundred Fifty Only');
  });

  it('carries a hundred paise into the rupees instead of printing "undefined"', () => {
    // Splitting before rounding gave 99 rupees and 100 paise, and a hundred is off the end of the tens table.
    expect(amountInWords(99.999)).toBe('Rupees One Hundred Only');
    expect(amountInWords(0.999)).toBe('Rupees One Only');
    expect(amountInWords(1234.9999)).toBe('Rupees One Thousand Two Hundred Thirty Five Only');
    // The shape that floating point arithmetic actually produces when amounts are added up.
    expect(amountInWords(4999.999999999999)).toBe('Rupees Five Thousand Only');
    for (const n of [99.999, 0.999, 1234.9999, 12.995, 7.996]) expect(amountInWords(n)).not.toMatch(/undefined/);
  });

  it('words a negative amount instead of never returning', () => {
    // This used to recurse until the stack gave out, because Math.floor(-500 / 1e7) is -1, not 0.
    expect(amountInWords(-500)).toBe('Rupees Minus Five Hundred Only');
    expect(amountInWords(-0.75)).toBe('Rupees Minus Zero and Seventy Five Paise Only');
    expect(amountInWords(-1234567)).toMatch(/^Rupees Minus Twelve Lakh/);
  });

  it('never prints a missing word, whatever it is given', () => {
    for (let n = 0; n <= 2000; n += 1) expect(amountInWords(n / 7)).not.toMatch(/undefined|NaN/);
  });
});

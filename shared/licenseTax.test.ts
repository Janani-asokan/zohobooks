import { describe, expect, it } from 'vitest';
import { LICENSE_GST_RATE, licenseTax, SELLER_STATE_CODE } from './licenseTax';

/* The GST on what a shop pays us. Its parts are printed on a tax invoice, so they have to add back up. */
describe('GST on the subscription itself', () => {
  it('adds 18% on top of the plan price', () => {
    const t = licenseTax(1000, 'Kerala');
    expect(LICENSE_GST_RATE).toBe(0.18);
    expect(t.base).toBe(1000);
    expect(t.total).toBe(1180);
  });

  it('always has its parts adding back up to the total', () => {
    // A split that loses a paisa makes an invoice that does not add up, which is the one thing a tax invoice
    // may not do. Odd amounts are where that shows.
    for (const amount of [1, 7, 99, 149, 299, 333.33, 999, 1234.56, 4999, 99999.99]) {
      for (const state of ['Kerala', 'Tamil Nadu', '']) {
        const t = licenseTax(amount, state);
        expect(t.cgst + t.sgst + t.igst, `tax parts for ${amount} in "${state}"`).toBeCloseTo(t.total - t.base, 10);
        expect(Math.round(t.total * 100) / 100, `${amount} in "${state}"`).toBe(t.total);
        for (const part of [t.cgst, t.sgst, t.igst]) expect(Math.round(part * 100) / 100).toBe(part);
      }
    }
  });

  it('charges CGST + SGST at home and IGST away', () => {
    const home = licenseTax(1000, 'Kerala');
    expect(home.interState).toBe(false);
    expect(home.igst).toBe(0);
    expect(home.cgst + home.sgst).toBe(180);
    expect(home.placeOfSupply).toBe(SELLER_STATE_CODE);

    const away = licenseTax(1000, 'Tamil Nadu');
    expect(away.interState).toBe(true);
    expect(away.igst).toBe(180);
    expect(away.cgst + away.sgst).toBe(0);
    expect(away.placeOfSupply).toBe('33');
  });

  it('does not decide the split from how the shop’s state was typed', () => {
    // The code read the state name case-sensitively, so a shop saved as "kerala" was told it had paid IGST
    // on an intra-state supply. The amount was right either way; the invoice was not.
    for (const kerala of ['Kerala', 'kerala', '  KERALA ', '32']) {
      const t = licenseTax(1000, kerala);
      expect(t.interState, `"${kerala}" should be intra-state`).toBe(false);
      expect(t.placeOfSupply, `"${kerala}"`).toBe('32');
    }
    for (const away of ['Tamil Nadu', 'tamil nadu', '33']) expect(licenseTax(1000, away).interState, `"${away}"`).toBe(true);
  });

  it('charges the right amount even when the state is unknown', () => {
    const t = licenseTax(1000, '');
    expect(t.total).toBe(1180);
    expect(t.placeOfSupply).toBe('');
    expect(t.interState).toBe(false);
  });

  it('charges nothing on nothing', () => {
    const t = licenseTax(0, 'Kerala');
    expect(t.total).toBe(0);
    expect(t.cgst + t.sgst + t.igst).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import { licenseTax, LICENSE_GST_RATE, SELLER_STATE_CODE } from '../../shared/licenseTax';

/**
 * GST on the subscription a shop buys from us. Every published policy says our prices exclude GST, so the only
 * thing these tests really guard is that the tax is added on top of the price and that its parts add back up to
 * the amount actually charged -- a tax invoice that doesn't add up is worse than no invoice.
 */
describe('GST on a licence', () => {
  it('adds the tax on top of the plan price rather than carving it out', () => {
    const t = licenseTax(11999, 'Kerala');
    expect(t.base).toBe(11999);
    expect(t.total).toBe(14158.82);
    expect(t.total).toBeGreaterThan(t.base);
    expect(LICENSE_GST_RATE).toBe(0.18);
  });

  it('splits a shop in our own state into CGST and SGST', () => {
    const t = licenseTax(11999, 'Kerala');
    expect(t.interState).toBe(false);
    expect(t.igst).toBe(0);
    expect(t.cgst).toBe(1079.91);
    expect(t.sgst).toBe(1079.91);
    expect(t.cgst + t.sgst + t.base).toBeCloseTo(t.total, 2);
    expect(t.placeOfSupply).toBe(SELLER_STATE_CODE);
  });

  it('charges a shop in another state IGST instead', () => {
    const t = licenseTax(11999, 'Tamil Nadu');
    expect(t.interState).toBe(true);
    expect(t.cgst).toBe(0);
    expect(t.sgst).toBe(0);
    expect(t.igst).toBe(2159.82);
    expect(t.igst + t.base).toBeCloseTo(t.total, 2);
    expect(t.placeOfSupply).toBe('33');
  });

  it('still charges the right amount when the shop never saved a state', () => {
    const t = licenseTax(11999, '');
    // Unknown place of supply: treated as our own state, because the amount is the same either way and only an
    // invoice has to tell CGST + SGST from IGST.
    expect(t.total).toBe(14158.82);
    expect(t.placeOfSupply).toBe('');
    expect(t.interState).toBe(false);
  });

  it('takes a state code as readily as a state name', () => {
    expect(licenseTax(100, '33')).toMatchObject({ interState: true, igst: 18, total: 118 });
    expect(licenseTax(100, '32')).toMatchObject({ interState: false, cgst: 9, sgst: 9, total: 118 });
  });

  it('keeps the parts adding up to the total on an odd amount', () => {
    // 18% of 999.99 is 179.9982, which cannot be split in two equal paise amounts.
    const t = licenseTax(999.99, 'Kerala');
    expect(t.cgst + t.sgst).toBeCloseTo(t.total - t.base, 2);
    expect(Number((t.cgst * 100).toFixed(0))).toBe(Math.round(t.cgst * 100));
    expect(t.total).toBe(1179.99);
  });

  it('multiplies by the years before taxing, not after', () => {
    const one = licenseTax(11999, 'Kerala');
    const three = licenseTax(11999 * 3, 'Kerala');
    expect(three.base).toBe(one.base * 3);
    expect(three.total).toBeCloseTo(one.total * 3, 2);
  });
});

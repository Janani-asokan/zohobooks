import { describe, expect, it } from 'vitest';
import { applyBillAdjustments, computeTotals, r2 } from './calc';
import { formatInvoiceNumber, fyLabel, fyRange, invoiceCounterKey } from './fy';
import { invoiceStatus } from './status';
import { gstinMatchesState, isInterState } from './gst';
import { parseCsv, toCsv } from './csv';

describe('computeTotals', () => {
  const lines = [
    { qty: 2, rate: 100, taxRate: 18, discount: 0 },
    { qty: 1, rate: 50, taxRate: 5, discount: 10 },
  ];
  it('splits CGST/SGST for intra-state', () => {
    const t = computeTotals(lines, true, false);
    expect(t.subTotal).toBe(245);
    expect(t.taxTotal).toBe(38.25);
    expect(t.cgst + t.sgst).toBe(38.25);
    expect(t.igst).toBe(0);
    expect(t.total).toBe(283);
    expect(t.roundOff).toBe(-0.25);
  });
  it('uses IGST for inter-state', () => {
    const t = computeTotals(lines, true, true);
    expect(t.igst).toBe(38.25);
    expect(t.cgst).toBe(0);
  });
  it('ignores tax in net mode', () => {
    const t = computeTotals(lines, false);
    expect(t.taxTotal).toBe(0);
    expect(t.total).toBe(245);
  });
  it('adds TCS on taxable + GST', () => {
    const t = computeTotals([{ qty: 1, rate: 100000, taxRate: 18 }], true, false, 0.1);
    expect(t.tcs).toBe(118);
    expect(t.total).toBe(118118);
  });
});

describe('financial year', () => {
  it('runs April to March', () => {
    expect(fyLabel('2026-03-31')).toBe('2025-26');
    expect(fyLabel('2026-04-01')).toBe('2026-27');
    const r = fyRange('2026-10-14');
    expect(r.start.getMonth()).toBe(3);
    expect(r.end.getMonth()).toBe(2);
    expect(r.end.getDate()).toBe(31);
  });
  it('embeds FY in numbers only when auto-reset is on', () => {
    expect(formatInvoiceNumber(7, '2026-27', true)).toBe('INV-2026-27-0007');
    expect(formatInvoiceNumber(7, '2026-27', false)).toBe('INV-0007');
    expect(invoiceCounterKey('inv', '2026-27', true)).toBe('inv:2026-27');
    expect(invoiceCounterKey('inv', '2026-27', false)).toBe('inv:all');
  });
});

describe('invoice status', () => {
  const base = { status: 'Issued' as const, total: 1000, amountPaid: 0, amountCredited: 0, dueDate: '2099-01-01' };
  it('derives payment state', () => {
    expect(invoiceStatus(base)).toBe('Sent');
    expect(invoiceStatus({ ...base, amountPaid: 400 })).toBe('Partially Paid');
    expect(invoiceStatus({ ...base, amountPaid: 600, amountCredited: 400 })).toBe('Paid');
    expect(invoiceStatus({ ...base, dueDate: '2000-01-01' })).toBe('Overdue');
    expect(invoiceStatus({ ...base, status: 'Cancelled' })).toBe('Void');
  });
});

describe('gst helpers', () => {
  it('matches GSTIN state codes', () => {
    expect(gstinMatchesState('33AABCA1234F1Z5', 'Tamil Nadu')).toBe(true);
    expect(gstinMatchesState('29AABCA1234F1Z5', 'Tamil Nadu')).toBe(false);
    expect(isInterState('Tamil Nadu', 'Kerala')).toBe(true);
  });
});

describe('csv', () => {
  it('round-trips quotes, commas and newlines', () => {
    const csv = toCsv([{ a: 'x, "y"', b: 'line1\nline2' }], [{ key: 'a', label: 'Name' }, { key: 'b', label: 'Notes' }]);
    expect(parseCsv(csv)).toEqual([{ name: 'x, "y"', notes: 'line1\nline2' }]);
  });
});

describe('bill discount and MRP billing', () => {
  const lines = [{ qty: 2, rate: 500, taxRate: 18 }, { qty: 1, rate: 1000, taxRate: 5 }];
  it('a 10% bill discount takes 10% off the taxable value before GST', () => {
    const t = computeTotals(applyBillAdjustments(lines, { withGst: true, billDiscount: { kind: 'percent', value: 10 } }), true);
    expect(t.subTotal).toBe(1800);
    expect(t.taxTotal).toBe(r2(900 * 0.18 + 900 * 0.05));
  });
  it('a rupee bill discount comes off the taxable value', () => {
    const t = computeTotals(applyBillAdjustments(lines, { withGst: true, billDiscount: { kind: 'amount', value: 200 } }), true);
    expect(t.subTotal).toBe(1800);
  });
  it('MRP billing: the customer pays the price typed, GST is inside it', () => {
    const t = computeTotals(applyBillAdjustments([{ qty: 3, rate: 118, taxRate: 18 }, { qty: 1, rate: 105, taxRate: 5 }], { withGst: true, pricesIncludeTax: true }), true);
    expect(t.total).toBe(459);
    expect(t.subTotal).toBe(400);
  });
  it('MRP billing with a rupee discount reduces what the customer pays by that amount', () => {
    const t = computeTotals(applyBillAdjustments([{ qty: 1, rate: 1180, taxRate: 18 }], { withGst: true, pricesIncludeTax: true, billDiscount: { kind: 'amount', value: 180 } }), true);
    expect(t.total).toBe(1000);
  });
  it('without GST, inclusive prices are left alone', () => {
    expect(applyBillAdjustments([{ qty: 1, rate: 118, taxRate: 18 }], { withGst: false, pricesIncludeTax: true })[0]!.rate).toBe(118);
  });
});

import { parseCsvRaw } from './csv';
describe('reading CSV from other software', () => {
  it('keeps header text and handles semicolons, tabs and quoted commas', () => {
    expect(parseCsvRaw('Item Name,Sale Price\n"Pen, blue",10\n')).toEqual({ headers: ['Item Name', 'Sale Price'], rows: [{ 'Item Name': 'Pen, blue', 'Sale Price': '10' }] });
    expect(parseCsvRaw('Name;GST %\nBulb;12\n').rows[0]).toEqual({ Name: 'Bulb', 'GST %': '12' });
    expect(parseCsvRaw('Name\tPrice\nA, B\t5\n').rows[0]).toEqual({ Name: 'A, B', Price: '5' });
  });
});

import { parseScale, qtyFromReading } from './scale';
describe('weighing scale readings', () => {
  it('reads the common scale formats', () => {
    expect(parseScale('ST,GS,+  1.250kg')).toEqual({ kg: 1.25, stable: true });
    expect(parseScale('US,GS,+  0.980kg')).toEqual({ kg: 0.98, stable: false });
    expect(parseScale('   2.005 kg')).toEqual({ kg: 2.005, stable: true });
    expect(parseScale('750 g')).toEqual({ kg: 0.75, stable: true });
    expect(parseScale('+001250')).toEqual({ kg: 1.25, stable: true });
    expect(parseScale('W:0001.250')).toEqual({ kg: 1.25, stable: true });
    expect(parseScale('READY')).toBeNull();
  });
  it('turns a reading into the item’s unit', () => {
    expect(qtyFromReading(1.25, 'kg')).toBe(1.25);
    expect(qtyFromReading(0.75, 'g')).toBe(750);
  });
});

/*
 * Reverse charge. On these supplies the recipient pays the GST to the government directly, so the supplier
 * does not collect it: the tax belongs on the invoice, because both sides have to report it, but not in the
 * amount the customer is asked to pay.
 */
describe('a supply where the recipient pays the tax', () => {
  const lines = [{ qty: 1, rate: 1000, discount: 0, taxRate: 5 }];

  it('does not ask the customer for the tax', () => {
    const t = computeTotals(lines, true, false, 0, true);
    expect(t.total, 'the customer was billed tax the supplier does not collect').toBe(1000);
  });

  it('still works the tax out, because both sides must report it', () => {
    const t = computeTotals(lines, true, false, 0, true);
    expect(t.taxTotal).toBe(50);
    expect(t.cgst).toBe(25);
    expect(t.sgst).toBe(25);
    expect(t.breakup).toEqual([{ rate: 5, taxable: 1000, tax: 50 }]);
  });

  it('charges it as usual on an ordinary supply', () => {
    const t = computeTotals(lines, true, false, 0, false);
    expect(t.total).toBe(1050);
    expect(computeTotals(lines, true, false, 0).total, 'the old call shape must bill exactly as before').toBe(1050);
  });

  it('works TCS out on what is actually collected', () => {
    const t = computeTotals(lines, true, false, 1, true);
    expect(t.tcs, 'TCS was taken on tax the customer never pays').toBe(10);
    expect(t.total).toBe(1010);
  });
});

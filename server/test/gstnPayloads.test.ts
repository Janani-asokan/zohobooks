import { describe, expect, it } from 'vitest';
import { buildEInvoice, buildEwayBill } from '../src/integrations/gstn';

/**
 * What the IRP and the e-way bill portal are sent. Both re-add the tax heads they are given and reject a
 * document value that does not match, so a reverse-charge invoice -- whose total deliberately leaves the GST
 * out, because the customer is not asked for it -- must still declare what the document is worth.
 */
const org = { gstin: '33AABCA1234F1Z5', name: 'Aravind Computer Store', address: '12 Mount Road', city: 'Chennai', state: 'Tamil Nadu', pincode: '600002' };
const base = {
  number: 'INV-2026-27-0007', date: '2027-01-01', doc_type: 'TAX INVOICE', place_of_supply: 'Tamil Nadu',
  sub_total: 1000, cgst: 90, sgst: 90, igst: 0, round_off: 0, total: 1180, tcs: 0, reverse_charge: false,
  customer: { name: 'Bala Traders', gstin: '33AAGCB9988L1Z1', address: '5 Bazaar Street', state: 'Tamil Nadu', pincode: '600001' },
  lines: [{ name: 'Pen drive', type: 'Goods', hsn: '8523', qty: 1, rate: 1000, amount: 1000, taxRate: 18, discount: 0, unit: 'pcs' }],
};
const transport = { mode: 1 as const, distanceKm: 20, vehicleNo: 'TN01AB1234' };

describe('the document value sent to the portals', () => {
  it('is the invoice total on an ordinary supply', () => {
    expect(buildEInvoice(org, base).ValDtls.TotInvVal).toBe(1180);
    expect((buildEwayBill(org, base, transport) as any).billLists[0].totInvValue).toBe(1180);
  });

  it('adds the uncollected tax back on a reverse-charge supply', () => {
    const rcm = { ...base, reverse_charge: true, total: 1000 };
    const e = buildEInvoice(org, rcm);
    expect(e.TranDtls.RegRev).toBe('Y');
    expect(e.ValDtls.AssVal + e.ValDtls.CgstVal + e.ValDtls.SgstVal + e.ValDtls.IgstVal + e.ValDtls.RndOffAmt,
      'the portal works this sum out itself and rejects a total that disagrees').toBe(e.ValDtls.TotInvVal);
    expect(e.ValDtls.TotInvVal).toBe(1180);
  });

  it('declares the same value on the e-way bill', () => {
    const rcm = { ...base, reverse_charge: true, total: 1000 };
    const w = (buildEwayBill(org, rcm, transport) as any).billLists[0];
    expect(w.totInvValue, 'Number("") would have sent null here').toBe(1180);
    expect(w.totalValue, 'the taxable value is unchanged').toBe(1000);
    expect(w.cgstValue + w.sgstValue + w.igstValue + w.totalValue).toBe(w.totInvValue);
  });
});

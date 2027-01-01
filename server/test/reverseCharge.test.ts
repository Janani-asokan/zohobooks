import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';

/**
 * On a reverse-charge supply the recipient pays the GST to the government themselves, so the supplier must
 * not collect it. The tax still belongs on the invoice and in the return, because both sides report it; what
 * changes is the amount the customer is asked for.
 */
let owner: Awaited<ReturnType<typeof login>>;
let customerId: string;
let itemId: string;
const today = () => new Date().toISOString().slice(0, 10);

/*
 * Several of these bill the same item, which runs its stock down; what is being checked here is the tax, not
 * the stock, so each one is allowed through without it. Without this the later invoices 409 and the failure
 * looks like a tax bug -- which is how it first showed up, on a machine whose stock happened to last longer.
 */
const bill = (over: Record<string, unknown> = {}) => owner.post('/api/shop/invoices').send({
  customerId, date: today(), dueDate: today(), withGst: true,
  lines: [{ itemId, qty: 1, rate: 1000, tier: 'SP1' }],
  stockOverride: { reason: 'Test fixture: these check tax, not stock on hand.' }, ...over,
});

/** The rate the chosen item is taxed at, read from the seed rather than assumed. */
let rate: number;

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  // B2B, so the invoice reaches the b2b block of the return.
  const cs = (await owner.get('/api/shop/customers')).body;
  customerId = (cs.find((c: { gstin?: string }) => (c.gstin ?? '').length === 15) ?? cs[0]).id;
  const item = (await owner.get('/api/shop/items')).body.find((i: { type: string; taxRate?: number }) => i.type === 'Goods');
  itemId = item.id;
  rate = Number(item.taxRate); // read from the seed, not assumed, so reordering the seed cannot break these
});

describe('a reverse-charge invoice', () => {
  it('does not ask the customer for the tax', async () => {
    const r = await bill({ reverseCharge: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(Number(r.body.subTotal)).toBe(1000);
    expect(Number(r.body.total), 'the customer was billed tax the supplier never collects').toBe(1000);
  });

  it('still records the tax, because the return has to carry it', async () => {
    const r = await bill({ reverseCharge: true });
    expect(Number(r.body.taxTotal)).toBe(rate * 10);
    expect(Number(r.body.cgst) + Number(r.body.sgst) + Number(r.body.igst)).toBe(rate * 10);
  });

  it('leaves an ordinary invoice exactly as it was', async () => {
    const r = await bill({ reverseCharge: false });
    expect(Number(r.body.total)).toBe(1000 + rate * 10);
    const silent = await bill({});
    expect(Number(silent.body.total), 'an invoice that says nothing about reverse charge must not change').toBe(1000 + rate * 10);
  });

  it('leaves only the amount actually owed outstanding', async () => {
    const r = await bill({ reverseCharge: true, issue: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const row = (await owner.get(`/api/shop/invoices/${r.body.id}`)).body;
    expect(Number(row.total)).toBe(1000);
    expect(Number(row.balance ?? row.total) - Number(row.amountPaid ?? 0)).toBe(1000);
  });

  it('credits it without tripping over the invoice total', async () => {
    const inv = await bill({ reverseCharge: true, issue: true });
    expect(inv.status, JSON.stringify(inv.body)).toBe(200);
    const note = await owner.post('/api/shop/credit-notes').send({
      invoiceId: inv.body.id, date: today(), reason: 'Sales return', restock: false,
      lines: [{ lineId: inv.body.lines[0].id, qty: 1 }],
    });
    expect(note.status, JSON.stringify(note.body)).toBe(200);
    expect(Number(note.body.total), 'the credit note collected tax the invoice never did').toBe(1000);
  });
});

describe('what the government is told', () => {
  it('states what the document is worth, tax included, even though it was not collected', async () => {
    const inv = await bill({ reverseCharge: true, issue: true });
    expect(inv.status, JSON.stringify(inv.body)).toBe(200);
    expect(Number(inv.body.total)).toBe(1000);
    // download=1 returns the filing JSON itself, which is what the portal reads.
    const r = await owner.get(`/api/shop/gst/gstr1?period=${today().slice(0, 7)}&download=1`);
    expect(r.status, JSON.stringify(r.body).slice(0, 200)).toBe(200);
    const rows = (r.body.b2b ?? []).flatMap((b: { inv: any[] }) => b.inv);
    const mine = rows.find((x: { inum: string }) => x.inum === inv.body.number);
    expect(mine, 'the reverse-charge invoice is missing from the return').toBeTruthy();
    expect(mine.rchrg).toBe('Y');
    expect(Number(mine.val), 'the return understated the document by the tax').toBe(1000 + rate * 10);
  });
});

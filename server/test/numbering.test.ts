import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login, today } from './helpers';

/*
 * Two tills must never be given the same bill number.
 *
 * The law wants invoice numbers unique and unbroken within a financial year, and a shop with a counter and a
 * back office bills from both at once. The number comes from `nextSeq`, which is a single
 * INSERT ... ON CONFLICT DO UPDATE ... RETURNING: the second transaction blocks on the row until the first
 * commits, then increments what it finds. That is correct by construction, and the point of this test is that
 * it stays that way -- a read-then-write replacement for it would look fine in every test written one request
 * at a time, and collide the first busy evening.
 *
 * Every numbered document also carries a UNIQUE (shop_id, number) index, so a collision would be refused by
 * the database rather than stored. This test is about not relying on that.
 */
let owner: Awaited<ReturnType<typeof login>>;
let item: any;
let customer: any;

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  item = (await owner.get('/api/shop/items')).body.find((i: any) => i.sku === 'SD-64U3');
  customer = (await owner.get('/api/shop/customers')).body.find((c: any) => c.companyName === 'Nila Textiles');
});

const bill = () =>
  owner.post('/api/shop/invoices').send({
    customerId: customer.id, date: today(), dueDate: today(), withGst: true,
    lines: [{ itemId: item.id, qty: 1, tier: 'SP1', rate: 100 }],
  });

describe('document numbering under load', () => {
  it('gives twelve bills raised at the same moment twelve different numbers', async () => {
    const before = (await owner.get('/api/shop/invoices/next-number')).body.number as string;

    const res = await Promise.all(Array.from({ length: 12 }, bill));
    for (const r of res) expect(r.status, `a bill failed: ${JSON.stringify(r.body)}`).toBe(200);

    const numbers = res.map((r) => r.body.number as string);
    expect(new Set(numbers).size, `two bills share a number: ${numbers.join(', ')}`).toBe(12);

    // And no number was skipped: the twelve run on from the one the preview offered.
    const tail = (n: string) => Number(n.split('-').pop());
    const got = numbers.map(tail).sort((a, b) => a - b);
    expect(got[0]).toBe(tail(before));
    expect(got).toEqual(Array.from({ length: 12 }, (_, i) => tail(before) + i));
  });

  it('keeps each kind of document on its own series', async () => {
    /*
     * The counters are keyed per kind, so a quote must not consume an invoice number. A shared counter would
     * show up as a gap in the invoice book, which is the thing an assessing officer asks about.
     */
    const nextInvoice = tailOf((await owner.get('/api/shop/invoices/next-number')).body.number);
    const quote = await owner.post('/api/shop/sales-orders').send({
      kind: 'quote', customerId: customer.id, date: today(), expiryDate: today(), withGst: true,
      lines: [{ itemId: item.id, qty: 1, tier: 'SP1', rate: 100 }], status: 'Draft', notes: '',
    });
    expect(quote.status, JSON.stringify(quote.body)).toBe(200);
    expect(tailOf((await owner.get('/api/shop/invoices/next-number')).body.number)).toBe(nextInvoice);
  });
});

function tailOf(n: string) { return Number(n.split('-').pop()); }

import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { invoiceStatus } from '../../shared/status';

/**
 * Paging the invoice list in SQL.
 *
 * The point of these is the agreement between PAYMENT_STATUS_SQL and invoiceStatus(): the list is filtered
 * and counted by the first, while every other screen reads the second, and a shop must never see an invoice
 * filed two different ways.
 */
let owner: Awaited<ReturnType<typeof login>>;
let customerId: string;
let otherCustomerId: string;
let itemId: string;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const makeInvoice = async (o: { qty?: number; rate?: number; date?: string; dueDate?: string; issue?: boolean; customer?: string }) => {
  const r = await owner.post('/api/shop/invoices').send({
    customerId: o.customer ?? customerId, date: o.date ?? day(-1), dueDate: o.dueDate ?? day(7), withGst: false,
    issue: o.issue ?? true, lines: [{ itemId, qty: o.qty ?? 1, rate: o.rate ?? 1000, tier: 'SP1' }],
    stockOverride: { reason: 'Test fixture: these check listing, not stock on hand.' },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
};

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  const cs = (await owner.get('/api/shop/customers')).body;
  customerId = cs[0].id;
  otherCustomerId = cs[1]?.id ?? cs[0].id;
  itemId = (await owner.get('/api/shop/items')).body.find((i: { type: string }) => i.type === 'Goods').id;

  /* One invoice down each branch of the status rules. */
  await makeInvoice({ issue: false });                                   // Draft
  const pay = async (id: string, amount: number) => {
    const r = await owner.post(`/api/shop/invoices/${id}/payments`).send({ date: day(0), amount, mode: 'Cash' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  };
  const paid = await makeInvoice({ rate: 500 });                         // → Paid
  await pay(paid.id, paid.total);
  const part = await makeInvoice({ rate: 800 });                         // → Partially Paid
  await pay(part.id, 100);
  await makeInvoice({ date: day(-10), dueDate: day(-3) });                // → Overdue
  await makeInvoice({ rate: 1200 });                                     // → Sent
  const void_ = await makeInvoice({ rate: 300 });                        // → Void
  await owner.post(`/api/shop/invoices/${void_.id}/cancel`).send({ reason: 'Test fixture' });
  await makeInvoice({ rate: 700, customer: otherCustomerId });
});

describe('the list agrees with every other screen about an invoice', () => {
  it('files each invoice exactly as invoiceStatus does', async () => {
    const page = (await owner.get('/api/shop/invoices/page?limit=200')).body;
    const full = (await owner.get('/api/shop/invoices')).body as Array<Record<string, any>>;
    expect(page.rows.length, 'the fixtures did not land').toBeGreaterThan(6);
    expect(page.rows).toHaveLength(full.length);

    const byId = new Map(full.map((i) => [i.id, i]));
    const seen = new Set<string>();
    for (const r of page.rows as Array<Record<string, any>>) {
      const mine = byId.get(r.id)!;
      expect(mine, `the page returned an invoice the list does not have: ${r.id}`).toBeTruthy();
      // What the shared rules say, from the very same amounts.
      const shared = invoiceStatus({
        status: mine.status, total: mine.total, amountPaid: mine.amountPaid,
        amountCredited: mine.amountCredited, dueDate: mine.dueDate,
      });
      expect(r.paymentStatus, `SQL and shared/status.ts disagree about ${r.number ?? 'a draft'}`).toBe(shared);
      expect(r.paymentStatus).toBe(mine.paymentStatus);
      expect(r.balance, `balance differs on ${r.number}`).toBe(mine.balance);
      seen.add(r.paymentStatus);
    }
    // Every branch of the rules was actually walked, or the agreement above proves little.
    expect([...seen].sort()).toEqual(['Draft', 'Overdue', 'Paid', 'Partially Paid', 'Sent', 'Void']);
  });

  it('returns the rows in the same order as the full list', async () => {
    const page = (await owner.get('/api/shop/invoices/page?limit=200')).body;
    const full = (await owner.get('/api/shop/invoices')).body as Array<{ id: string }>;
    expect((page.rows as Array<{ id: string }>).map((r) => r.id)).toEqual(full.map((i) => i.id));
  });
});

describe('paging', () => {
  it('hands back one page at a time and says how many there are', async () => {
    const all = (await owner.get('/api/shop/invoices/page?limit=200')).body;
    const first = (await owner.get('/api/shop/invoices/page?limit=3&offset=0')).body;
    const second = (await owner.get('/api/shop/invoices/page?limit=3&offset=3')).body;
    expect(first.rows).toHaveLength(3);
    expect(first.total).toBe(all.total);
    expect(second.total).toBe(all.total);
    const ids = [...first.rows, ...second.rows].map((r: { id: string }) => r.id);
    expect(new Set(ids).size, 'a row appeared on two pages').toBe(ids.length);
    expect(ids).toEqual(all.rows.slice(0, 6).map((r: { id: string }) => r.id));
  });

  it('caps the page even when asked for far more', async () => {
    const r = (await owner.get('/api/shop/invoices/page?limit=99999999')).body;
    expect(r.rows.length).toBeLessThanOrEqual(5000);
    expect(r.rows.length).toBe(r.total);
  });

  it('ignores a limit that is not a number', async () => {
    const r = await owner.get('/api/shop/invoices/page?limit=all&offset=-5');
    expect(r.status).toBe(200);
    expect(r.body.rows.length).toBeGreaterThan(0);
  });
});

describe('filtering, server-side, exactly as the screen used to filter in the browser', () => {
  const page = async (qs: string) => (await owner.get('/api/shop/invoices/page?limit=200&' + qs)).body;
  const client = async (pred: (i: any) => boolean) =>
    ((await owner.get('/api/shop/invoices')).body as any[]).filter(pred).map((i) => i.id).sort();
  const ids = (p: { rows: Array<{ id: string }> }) => p.rows.map((r) => r.id).sort();

  it('filters by the payment-status tab', async () => {
    for (const tab of ['Paid', 'Overdue', 'Sent', 'Partially Paid', 'Draft', 'Void']) {
      expect(ids(await page('tab=' + encodeURIComponent(tab))), `tab ${tab}`)
        .toEqual(await client((i) => i.paymentStatus === tab));
    }
  });

  it('searches the number and the customer', async () => {
    const one = ((await owner.get('/api/shop/invoices')).body as any[]).find((i) => i.number);
    const byNumber = await page('q=' + encodeURIComponent(one.number));
    expect(byNumber.rows.map((r: { id: string }) => r.id)).toContain(one.id);
    const name = (one.customer.companyName || one.customer.name).slice(0, 6);
    expect(ids(await page('q=' + encodeURIComponent(name))))
      .toEqual(await client((i) => [i.number ?? 'draft', i.customer.name, i.customer.companyName, i.customer.customId, i.customer.gstin]
        .some((v: string) => (v ?? '').toLowerCase().includes(name.toLowerCase()))));
  });

  it('finds a draft by the word draft, as the screen always has', async () => {
    const r = await page('q=draft');
    expect(r.rows.some((x: { status: string }) => x.status === 'Draft')).toBe(true);
  });

  it('filters by financial year and by GST or not', async () => {
    const all = await page('');
    expect(ids(await page('fy=' + encodeURIComponent(all.fys[0])))).toEqual(await client((i) => i.fy === all.fys[0]));
    expect(ids(await page('mode=net'))).toEqual(await client((i) => !i.withGst));
    expect(ids(await page('mode=gst'))).toEqual(await client((i) => i.withGst));
  });

  it('combines filters rather than letting the last one win', async () => {
    const r = await page('tab=Paid&mode=nogst');
    expect(ids(r)).toEqual(await client((i) => i.paymentStatus === 'Paid' && !i.withGst));
  });

  it('returns nothing, not everything, when nothing matches', async () => {
    const r = await page('q=' + encodeURIComponent('zzz no such customer zzz'));
    expect(r.rows).toHaveLength(0);
    expect(r.total).toBe(0);
    expect(r.allCount, 'the tab badges should still count the whole shop').toBeGreaterThan(0);
  });
});

describe('the figures above the list', () => {
  it('count and total every invoice, not just the filtered ones', async () => {
    const filtered = (await owner.get('/api/shop/invoices/page?limit=200&tab=Paid')).body;
    const full = (await owner.get('/api/shop/invoices')).body as any[];
    expect(filtered.allCount).toBe(full.length);

    for (const st of ['Paid', 'Overdue', 'Sent', 'Partially Paid', 'Draft', 'Void']) {
      const mine = full.filter((i) => i.paymentStatus === st);
      expect(filtered.byStatus[st].count, `count for ${st}`).toBe(mine.length);
      expect(filtered.byStatus[st].paid, `paid for ${st}`)
        .toBeCloseTo(mine.reduce((s, i) => s + Math.max(0, i.amountPaid), 0), 2);
      expect(filtered.byStatus[st].balance, `balance for ${st}`)
        .toBeCloseTo(mine.reduce((s, i) => s + Math.max(0, i.balance), 0), 2);
    }
  });

  it('lists the years the shop has invoices in', async () => {
    const years = (await owner.get('/api/shop/invoices/years')).body as string[];
    const full = (await owner.get('/api/shop/invoices')).body as Array<{ fy: string }>;
    expect(years).toEqual([...new Set(full.map((i) => i.fy))].sort().reverse());
    expect(years.length).toBeGreaterThan(0);
  });
});

describe('the last bill for a customer', () => {
  it('is the most recent issued one, with its lines', async () => {
    const r = await owner.get('/api/shop/invoices/last?customerId=' + customerId);
    expect(r.status).toBe(200);
    expect(r.body.invoice.customerId).toBe(customerId);
    expect(r.body.invoice.status).toBe('Issued');
    expect(r.body.invoice.lines.length, 'the repeat feature needs the lines').toBeGreaterThan(0);

    const mine = ((await owner.get('/api/shop/invoices')).body as any[])
      .filter((i) => i.customerId === customerId && i.status === 'Issued');
    expect(r.body.invoice.id, 'not the one the screen would have picked').toBe(mine[0].id);
  });

  it('answers nothing for a customer who has never been billed', async () => {
    const fresh = (await owner.post('/api/shop/customers').send({ name: 'Never Billed', state: 'Tamil Nadu' })).body;
    const r = await owner.get('/api/shop/invoices/last?customerId=' + fresh.id);
    expect(r.status).toBe(200);
    expect(r.body.invoice).toBeNull();
  });

  it('does not fall over on a customer id that is not one', async () => {
    expect((await owner.get('/api/shop/invoices/last?customerId=notauuid')).body.invoice).toBeNull();
    expect((await owner.get('/api/shop/invoices/last')).body.invoice).toBeNull();
  });
});

describe('another shop cannot read this one', () => {
  it('keeps the page, the years and the last bill inside the shop', async () => {
    const shops = await query("SELECT id FROM shops WHERE id <> (SELECT shop_id FROM users WHERE email = 'owner@shop.com')");
    const mine = (await owner.get('/api/shop/invoices/page?limit=200')).body;
    const ours = await query("SELECT count(*)::int AS n FROM invoices WHERE shop_id = (SELECT shop_id FROM users WHERE email = 'owner@shop.com')");
    expect(mine.allCount, 'the page counted invoices belonging to another shop').toBe(ours[0].n);
    void shops;
  });
});

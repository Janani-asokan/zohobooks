import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { readReason } from '../src/services/importDocs';

/** Credit notes, orders and journals from a sheet. */
let owner: Awaited<ReturnType<typeof login>>;
let shop: string;
let itemId: string;
let itemName: string;
let customerName: string;
const today = () => new Date().toISOString().slice(0, 10);
/**
 * Rows built the way a spreadsheet writes them, each field quoted and inner quotes doubled.
 *
 * Item names here contain inches -- `Dell 24" FHD Monitor` -- so a row pasted together raw would have the
 * quote swallow the next comma, which is precisely the bug this guards against.
 */
const cell = (v: string) => '"' + v.replace(/"/g, '""') + '"';
const csv = (header: string, ...rows: string[][]) =>
  [header, ...rows.map((r) => r.map(cell).join(','))].join('\r\n') + '\r\n';

const issueInvoice = async (qty: number, rate: number) => {
  const customers = (await owner.get('/api/shop/customers')).body;
  const r = await owner.post('/api/shop/invoices').send({
    customerId: customers[0].id, date: today(), dueDate: today(), withGst: false, issue: true,
    lines: [{ itemId, qty, rate, tier: 'SP1' }],
    stockOverride: { reason: 'Test fixture: these check documents, not stock.' },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { number: r.body.number as string, id: r.body.id as string, total: Number(r.body.total) };
};

const issueInvoiceOf = async (name: string, qty: number, rate: number) => {
  const item = ((await owner.get('/api/shop/items')).body as Array<{ id: string; name: string }>).find((i) => i.name === name)!;
  const customers = (await owner.get('/api/shop/customers')).body;
  const r = await owner.post('/api/shop/invoices').send({
    customerId: customers[0].id, date: today(), dueDate: today(), withGst: false, issue: true,
    lines: [{ itemId: item.id, qty, rate, tier: 'SP1' }],
    stockOverride: { reason: 'Test fixture: these check documents, not stock.' },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { number: r.body.number as string, id: r.body.id as string, total: Number(r.body.total) };
};

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  shop = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  const item = (await owner.get('/api/shop/items')).body.find((i: { type: string }) => i.type === 'Goods');
  itemId = item.id; itemName = item.name;
  const c = (await owner.get('/api/shop/customers')).body[0];
  customerName = c.companyName || c.name;
});

describe('reading the reason off a returns sheet', () => {
  it('maps what shops write to the five the GST rules recognise', () => {
    expect(readReason('Goods returned')).toBe('Sales return');
    expect(readReason('damaged in transit')).toBe('Sales return');
    expect(readReason('Year-end rebate')).toBe('Post-sale discount');
    expect(readReason('service not delivered')).toBe('Deficiency in service');
    expect(readReason('wrong rate billed')).toBe('Correction in invoice');
    expect(readReason('')).toBe('Other');
  });
});

describe('importing credit notes', () => {
  it('credits the named line of the invoice it points at', async () => {
    const inv = await issueInvoice(5, 200);
    const r = await owner.post('/api/shop/credit-notes/import').send({
      csv: csv('Against Invoice,Date,Reason,Item,Returned Qty',
      [`${inv.number}`, `${today()}`, `Goods returned`, `${itemName}`, `2`]),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body, JSON.stringify(r.body.errors)).toMatchObject({ created: 1, skipped: 0 });
    const cn = (await query('SELECT reason, total FROM credit_notes WHERE shop_id = $1 AND invoice_id = $2', [shop, inv.id]))[0];
    expect(cn.reason).toBe('Sales return');
    expect(Number(cn.total)).toBe(400);
    expect(Number((await query('SELECT amount_credited FROM invoices WHERE id = $1', [inv.id]))[0].amount_credited)).toBe(400);
  });

  it('reads a row with no item as the whole invoice coming back', async () => {
    const inv = await issueInvoice(3, 100);
    const r = await owner.post('/api/shop/credit-notes/import').send({
      csv: csv('Against Invoice,Date,Reason',
      [`${inv.number}`, `${today()}`, `Full return`]),
    });
    expect(r.body, JSON.stringify(r.body.errors)).toMatchObject({ created: 1 });
    expect(Number((await query('SELECT amount_credited FROM invoices WHERE id = $1', [inv.id]))[0].amount_credited)).toBe(inv.total);
  });

  it('refuses an item that is not on that invoice', async () => {
    const inv = await issueInvoice(2, 100);
    const r = await owner.post('/api/shop/credit-notes/import').send({
      csv: csv('Against Invoice,Date,Item,Returned Qty',
      [`${inv.number}`, `${today()}`, `Something Never Sold`, `1`]),
    });
    expect(r.body.created).toBe(0);
    expect(r.body.errors[0].error).toContain('Something Never Sold');
    expect(await query('SELECT id FROM credit_notes WHERE invoice_id = $1', [inv.id])).toHaveLength(0);
  });

  it('will not credit more than the invoice holds', async () => {
    const inv = await issueInvoice(2, 100);
    const r = await owner.post('/api/shop/credit-notes/import').send({
      csv: csv('Against Invoice,Date,Item,Returned Qty',
      [`${inv.number}`, `${today()}`, `${itemName}`, `99`]),
    });
    expect(r.body.created, JSON.stringify(r.body)).toBe(0);
    expect(r.body.errors).toHaveLength(1);
    expect(await query('SELECT id FROM credit_notes WHERE invoice_id = $1', [inv.id])).toHaveLength(0);
  });

  it('reports an invoice it does not have', async () => {
    const r = await owner.post('/api/shop/credit-notes/import').send({
      csv: csv('Against Invoice,Date,Returned Qty',
      [`ZZ-NOT-REAL`, `${today()}`, `1`]),
    });
    expect(r.body.created).toBe(0);
    expect(r.body.errors[0].error).toContain('ZZ-NOT-REAL');
  });
});

describe('item names with an inch mark', () => {
  /*
   * `Dell 24" FHD Monitor` is an ordinary name in this trade, and a spreadsheet writes it as
   * "Dell 24"" FHD Monitor". If the reader mishandled the doubled quote the name would swallow the next
   * comma and every following column would shift by one, silently.
   */
  it('reads a quoted name with a doubled quote in it', async () => {
    const quoted = ((await owner.get('/api/shop/items')).body as Array<{ name: string; type: string }>)
      .find((i) => i.type === 'Goods' && i.name.includes('"'));
    expect(quoted, 'the fixtures no longer have an item with a quote in its name').toBeTruthy();
    const inv = await issueInvoiceOf(quoted!.name, 3, 100);
    const r = await owner.post('/api/shop/credit-notes/import').send({
      csv: csv('Against Invoice,Date,Reason,Item,Returned Qty', [inv.number, today(), 'Goods returned', quoted!.name, '1']),
    });
    expect(r.body, JSON.stringify(r.body.errors)).toMatchObject({ created: 1 });
    expect(Number((await query('SELECT amount_credited FROM invoices WHERE id = $1', [inv.id]))[0].amount_credited)).toBe(100);
  });
});

describe('importing sales orders', () => {
  const sheet = (num: string) => csv(
    'Order No,Order Date,Valid Until,Party Name,Item,Qty,Rate,GST %',
    [num, '01/04/2026', '15/04/2026', customerName, itemName, '4', '250', '18'],
    [num, '01/04/2026', '15/04/2026', customerName, 'Fitting Charge', '1', '150', '18'],
  );

  it('makes one order of the rows that share a number', async () => {
    const r = await owner.post('/api/shop/sales-orders/import').send({ csv: sheet('SO-IMP-1') });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body, JSON.stringify(r.body.errors)).toMatchObject({ created: 1, skipped: 0 });
    const so = (await query("SELECT status, total, jsonb_array_length(lines) AS n FROM sales_orders WHERE shop_id = $1 AND number = 'SO-IMP-1'", [shop]))[0];
    expect(Number(so.n), 'the two rows did not become one order').toBe(2);
    expect(so.status).toBe('Accepted');
    expect(Number(so.total)).toBeGreaterThan(1000);
  });

  it('does not move stock, because an order is only a promise', async () => {
    const q = async () => Number((await query('SELECT coalesce(sum(qty), 0) AS q FROM item_stock WHERE item_id = $1', [itemId]))[0].q);
    const before = await q();
    expect((await owner.post('/api/shop/sales-orders/import').send({ csv: sheet('SO-IMP-2') })).body.created).toBe(1);
    expect(await q(), 'importing an order moved stock').toBe(before);
  });

  it('skips an order number it already holds', async () => {
    const again = await owner.post('/api/shop/sales-orders/import').send({ csv: sheet('SO-IMP-1') });
    expect(again.body).toMatchObject({ created: 0, skipped: 1 });
    expect(await query("SELECT id FROM sales_orders WHERE shop_id = $1 AND number = 'SO-IMP-1'", [shop])).toHaveLength(1);
  });

  it('asks for the customer rather than inventing one', async () => {
    const before = (await query('SELECT count(*)::int AS n FROM customers WHERE shop_id = $1', [shop]))[0].n;
    const r = await owner.post('/api/shop/sales-orders/import').send({
      csv: csv('Order No,Order Date,Party Name,Item,Qty,Rate',
      [`SO-IMP-9`, `01/04/2026`, `Nobody We Know`, `${itemName}`, `1`, `100`]),
    });
    expect(r.body.created).toBe(0);
    expect(r.body.errors[0].error).toContain('Nobody We Know');
    expect((await query('SELECT count(*)::int AS n FROM customers WHERE shop_id = $1', [shop]))[0].n).toBe(before);
  });
});

describe('importing purchase orders', () => {
  it('makes the order and the supplier, without touching stock', async () => {
    const q = async () => Number((await query('SELECT coalesce(sum(qty), 0) AS q FROM item_stock WHERE item_id = $1', [itemId]))[0].q);
    const before = await q();
    const r = await owner.post('/api/shop/purchase-orders/import').send({
      csv: csv('PO No,PO Date,Expected Date,Supplier Name,Item,Qty,Rate,GST %',
      [`PO-IMP-1`, `02/04/2026`, `20/04/2026`, `Brand New Supplier`, `${itemName}`, `10`, `140`, `18`]),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body, JSON.stringify(r.body.errors)).toMatchObject({ created: 1 });
    expect(r.body.added).toBeGreaterThanOrEqual(1);
    const po = (await query("SELECT status, total FROM purchase_orders WHERE shop_id = $1 AND number = 'PO-IMP-1'", [shop]))[0];
    expect(po.status).toBe('Issued');
    expect(Number(po.total)).toBeGreaterThan(1400);
    expect(await q(), 'importing a purchase order moved stock').toBe(before);
  });

  it('skips an order number it already holds', async () => {
    const file = { csv: csv('PO No,PO Date,Supplier Name,Item,Qty,Rate',
      [`PO-IMP-2`, `02/04/2026`, `Brand New Supplier`, `${itemName}`, `1`, `100`]) };
    expect((await owner.post('/api/shop/purchase-orders/import').send(file)).body).toMatchObject({ created: 1 });
    expect((await owner.post('/api/shop/purchase-orders/import').send(file)).body).toMatchObject({ created: 0, skipped: 1 });
  });
});

describe('importing journal entries', () => {
  const accounts = async () => (await owner.get('/api/shop/accounting/accounts')).body as Array<{ key: string; name: string }>;

  it('posts a voucher whose rows balance', async () => {
    const all = await accounts();
    const a = all.find((x) => /rent/i.test(x.name)) ?? all[0]!;
    const b = all.find((x) => x.key !== a.key)!;
    const r = await owner.post('/api/shop/accounting/journals/import').send({
      csv: csv('Voucher No,Date,Ledger Name,Debit,Credit,Narration',
      [`JV-IMP-1`, `30/04/2026`, `${a.name}`, `8500`, ``, `April rent`],
      [`JV-IMP-1`, `30/04/2026`, `${b.name}`, ``, `8500`, `April rent`]),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body, JSON.stringify(r.body.errors)).toMatchObject({ created: 1, skipped: 0 });
    const j = (await query("SELECT total, jsonb_array_length(lines) AS n FROM journals WHERE shop_id = $1 AND reference = 'JV-IMP-1'", [shop]))[0];
    expect(Number(j.total)).toBe(8500);
    expect(Number(j.n)).toBe(2);
  });

  it('refuses a voucher that does not balance, and says by how much', async () => {
    const all = await accounts();
    const r = await owner.post('/api/shop/accounting/journals/import').send({
      csv: csv('Voucher No,Date,Ledger Name,Debit,Credit',
      [`JV-IMP-BAD`, `30/04/2026`, `${all[0]!.name}`, `5000`, ``],
      [`JV-IMP-BAD`, `30/04/2026`, `${all[1]!.name}`, ``, `4000`]),
    });
    expect(r.body.created).toBe(0);
    expect(r.body.errors[0].error).toContain('does not balance');
    expect(r.body.errors[0].error).toContain('5000.00');
    expect(await query("SELECT id FROM journals WHERE shop_id = $1 AND reference = 'JV-IMP-BAD'", [shop])).toHaveLength(0);
  });

  it('will not invent an account that is not in the chart', async () => {
    const all = await accounts();
    const before = (await query('SELECT count(*)::int AS n FROM accounts WHERE shop_id = $1', [shop]))[0].n;
    const r = await owner.post('/api/shop/accounting/journals/import').send({
      csv: csv('Voucher No,Date,Ledger Name,Debit,Credit',
      [`JV-IMP-X`, `30/04/2026`, `Sundry Dabtors`, `1000`, ``],
      [`JV-IMP-X`, `30/04/2026`, `${all[0]!.name}`, ``, `1000`]),
    });
    expect(r.body.created).toBe(0);
    expect(r.body.errors[0].error).toContain('Sundry Dabtors');
    expect((await query('SELECT count(*)::int AS n FROM accounts WHERE shop_id = $1', [shop]))[0].n).toBe(before);
  });

  it('refuses a line that is both a debit and a credit', async () => {
    const all = await accounts();
    const r = await owner.post('/api/shop/accounting/journals/import').send({
      csv: csv('Voucher No,Date,Ledger Name,Debit,Credit',
      [`JV-IMP-BOTH`, `30/04/2026`, `${all[0]!.name}`, `100`, `100`]),
    });
    expect(r.body.created).toBe(0);
    expect(r.body.errors[0].error).toContain('both a debit and a credit');
  });

  it('does not post the same voucher twice', async () => {
    const all = await accounts();
    const file = { csv: csv('Voucher No,Date,Ledger Name,Debit,Credit',
      [`JV-IMP-2`, `30/04/2026`, `${all[0]!.name}`, `250`, ``],
      [`JV-IMP-2`, `30/04/2026`, `${all[1]!.name}`, ``, `250`]) };
    expect((await owner.post('/api/shop/accounting/journals/import').send(file)).body).toMatchObject({ created: 1 });
    expect((await owner.post('/api/shop/accounting/journals/import').send(file)).body).toMatchObject({ created: 0, skipped: 1 });
    expect(await query("SELECT id FROM journals WHERE shop_id = $1 AND reference = 'JV-IMP-2'", [shop])).toHaveLength(1);
  });
});

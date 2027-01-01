import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { readMode } from '../src/services/importMoney';

/**
 * Bringing money in from a sheet: receipts against invoices, payments against bills, and everyday expenses.
 * What matters most here is that importing the same statement twice does not pay anything twice.
 */
let owner: Awaited<ReturnType<typeof login>>;
let shop: string;
let itemId: string;
const today = () => new Date().toISOString().slice(0, 10);
const csv = (...lines: string[]) => lines.join('\r\n') + '\r\n';

/** An issued invoice to receive money against, with its number and total. */
const issueInvoice = async (rate: number) => {
  const customers = (await owner.get('/api/shop/customers')).body;
  const r = await owner.post('/api/shop/invoices').send({
    customerId: customers[0].id, date: today(), dueDate: today(), withGst: false, issue: true,
    lines: [{ itemId, qty: 1, rate, tier: 'SP1' }],
    stockOverride: { reason: 'Test fixture: these check money, not stock on hand.' },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { number: r.body.number as string, total: Number(r.body.total), id: r.body.id as string };
};

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  shop = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  itemId = (await owner.get('/api/shop/items')).body.find((i: { type: string }) => i.type === 'Goods').id;
});

describe('reading what a shop calls a payment method', () => {
  it('knows the words a bank statement and a receipt book use', () => {
    for (const [raw, mode] of [['NEFT', 'Bank Transfer'], ['neft/imps', 'Bank Transfer'], ['Net Banking', 'Bank Transfer'],
      ['GPay', 'UPI'], ['PhonePe', 'UPI'], ['upi', 'UPI'], ['Cash', 'Cash'], ['Chq 4471', 'Cheque'], ['Debit Card', 'Card']] as const) {
      expect(readMode(raw), raw).toMatchObject({ mode, guessed: false });
    }
  });
  it('takes a word it does not know as a bank transfer, and says it guessed', () => {
    expect(readMode('sundry adjustment')).toEqual({ mode: 'Bank Transfer', guessed: true });
    expect(readMode('')).toEqual({ mode: 'Bank Transfer', guessed: false });
  });
});

describe('importing payments received', () => {
  it('puts a receipt against its invoice and moves the balance', async () => {
    const inv = await issueInvoice(1000);
    const r = await owner.post('/api/shop/payments/import').send({
      csv: csv('Invoice No,Date,Amount Received,Mode,UTR No', `${inv.number},${today()},400,NEFT,UTR55512`),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ created: 1, skipped: 0 });
    expect(r.body.errors).toEqual([]);
    const row = (await query('SELECT amount_paid, status FROM invoices WHERE id = $1', [inv.id]))[0];
    expect(Number(row.amount_paid)).toBe(400);
    const pay = await query('SELECT mode, reference FROM payments WHERE invoice_id = $1', [inv.id]);
    expect(pay).toHaveLength(1);
    expect(pay[0]).toMatchObject({ mode: 'Bank Transfer', reference: 'UTR55512' });
  });

  it('does not pay twice when the same statement is imported again', async () => {
    const inv = await issueInvoice(1000);
    const file = { csv: csv('Invoice No,Date,Amount Received,Mode,UTR No', `${inv.number},${today()},250,UPI,RRN771`) };
    const first = await owner.post('/api/shop/payments/import').send(file);
    expect(first.body).toMatchObject({ created: 1, skipped: 0 });
    const again = await owner.post('/api/shop/payments/import').send(file);
    expect(again.body, 'the second import paid it again').toMatchObject({ created: 0, skipped: 1 });
    expect(await query('SELECT id FROM payments WHERE invoice_id = $1', [inv.id])).toHaveLength(1);
    expect(Number((await query('SELECT amount_paid FROM invoices WHERE id = $1', [inv.id]))[0].amount_paid)).toBe(250);
  });

  it('reports an invoice it has never heard of instead of inventing one', async () => {
    const before = (await query('SELECT count(*)::int AS n FROM invoices WHERE shop_id = $1', [shop]))[0].n;
    const r = await owner.post('/api/shop/payments/import').send({
      csv: csv('Invoice No,Date,Amount Received', `NOT-A-REAL-BILL,${today()},100`),
    });
    expect(r.body.created).toBe(0);
    expect(r.body.errors[0].error).toContain('NOT-A-REAL-BILL');
    expect((await query('SELECT count(*)::int AS n FROM invoices WHERE shop_id = $1', [shop]))[0].n).toBe(before);
  });

  it('keeps the good rows when one row is too much for its invoice', async () => {
    const a = await issueInvoice(500);
    const b = await issueInvoice(700);
    const r = await owner.post('/api/shop/payments/import').send({
      csv: csv('Invoice No,Date,Amount Received,Mode',
        `${a.number},${today()},999999,Cash`,
        `${b.number},${today()},700,Cash`),
    });
    expect(r.body.created, 'a bad row took the good one with it').toBe(1);
    expect(r.body.errors).toHaveLength(1);
    expect(r.body.errors[0].row).toBe(2);
    expect(Number((await query('SELECT amount_paid FROM invoices WHERE id = $1', [a.id]))[0].amount_paid)).toBe(0);
    expect(Number((await query('SELECT amount_paid FROM invoices WHERE id = $1', [b.id]))[0].amount_paid)).toBe(700);
  });

  /*
   * A draft cannot be reached this way at all -- it has no number until it is issued -- so the status that
   * matters is a cancelled invoice, which keeps its number and must not take money.
   */
  it('will not take a receipt against a cancelled invoice', async () => {
    const inv = await issueInvoice(300);
    const off = await owner.post(`/api/shop/invoices/${inv.id}/cancel`).send({ reason: 'Raised against the wrong customer.' });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    const r = await owner.post('/api/shop/payments/import').send({
      csv: csv('Invoice No,Date,Amount Received', `${inv.number},${today()},300`),
    });
    expect(r.body.created).toBe(0);
    expect(r.body.errors[0].error.toLowerCase()).toContain('cancelled');
    expect(await query('SELECT id FROM payments WHERE invoice_id = $1', [inv.id])).toHaveLength(0);
  });

  it('never leaves a balance that is not a number, whatever the TDS column holds', async () => {
    const inv = await issueInvoice(900);
    const r = await owner.post('/api/shop/payments/import').send({
      csv: csv('Invoice No,Date,Amount Received,TDS', `${inv.number},${today()},500,`, `${inv.number},${today()},400,n/a`),
    });
    expect(r.body.created).toBe(2);
    const row = (await query('SELECT amount_paid FROM invoices WHERE id = $1', [inv.id]))[0];
    expect(Number.isFinite(Number(row.amount_paid)), `amount_paid came out as ${row.amount_paid}`).toBe(true);
    expect(Number(row.amount_paid)).toBe(900);
    // What the shop is shown is worked out from the amounts, so check that rather than the stored status.
    const shown = (await owner.get(`/api/shop/invoices/${inv.id}`)).body;
    expect(shown.paymentStatus).toBe('Paid');
    expect(Number(shown.balance)).toBe(0);
  });
});

describe('importing expenses', () => {
  it('records one, splitting the GST out of a gross amount', async () => {
    const r = await owner.post('/api/shop/expenses/import').send({
      csv: csv('Date,Amount,Category,Paid to,Paid by,Reference,GST %', `${today()},1180,Repairs,,Cash,RPR-1,18`),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ created: 1, skipped: 0 });
    const e = (await query("SELECT amount, tax_amount FROM expenses WHERE shop_id = $1 AND reference = 'RPR-1'", [shop]))[0];
    expect(Number(e.amount)).toBe(1000);
    expect(Number(e.tax_amount)).toBe(180);
  });

  it('does not record the same expense twice', async () => {
    const file = { csv: csv('Date,Amount,Category,Reference', `${today()},4000,Electricity,EB-APR`) };
    expect((await owner.post('/api/shop/expenses/import').send(file)).body).toMatchObject({ created: 1 });
    expect((await owner.post('/api/shop/expenses/import').send(file)).body).toMatchObject({ created: 0, skipped: 1 });
    expect(await query("SELECT id FROM expenses WHERE shop_id = $1 AND reference = 'EB-APR'", [shop])).toHaveLength(1);
  });

  it('notes a payee who is not a supplier rather than making one up', async () => {
    const before = (await query('SELECT count(*)::int AS n FROM vendors WHERE shop_id = $1', [shop]))[0].n;
    const r = await owner.post('/api/shop/expenses/import').send({
      csv: csv('Date,Amount,Category,Paid to,Reference', `${today()},300,Food & Refreshments,Corner Tea Stall,TEA-9`),
    });
    expect(r.body.created).toBe(1);
    expect(r.body.warnings.join(' ')).toContain('Corner Tea Stall');
    expect((await query('SELECT count(*)::int AS n FROM vendors WHERE shop_id = $1', [shop]))[0].n).toBe(before);
  });
});

describe('importing payments made to suppliers', () => {
  it('puts one against its bill and does not pay it twice', async () => {
    const bill = (await owner.get('/api/shop/bills')).body.find((b: { status: string }) => b.status !== 'Paid');
    if (!bill) return;
    const file = { csv: csv('Bill No,Date,Amount Paid,Mode,UTR', `${bill.number},${today()},100,NEFT,UTR-PM-1`) };
    const first = await owner.post('/api/shop/bill-payments/import').send(file);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ created: 1, skipped: 0 });
    const again = await owner.post('/api/shop/bill-payments/import').send(file);
    expect(again.body, 'the supplier was paid twice').toMatchObject({ created: 0, skipped: 1 });
    expect(await query("SELECT id FROM bill_payments WHERE shop_id = $1 AND reference = 'UTR-PM-1'", [shop])).toHaveLength(1);
  });
});

describe('importing past invoices from the invoices screen', () => {
  it('reads a sales register and builds the invoices', async () => {
    const r = await owner.post('/api/shop/invoices/import').send({
      csv: csv('Invoice No,Invoice Date,Party Name,Item,Qty,Rate,GST %',
        'OLD-9001,01/04/2026,Migrated Buyer,Ceiling Fan,2,1500,18',
        'OLD-9001,01/04/2026,Migrated Buyer,Wall Bracket,1,250,18',
        'OLD-9002,02/04/2026,Migrated Buyer,Ceiling Fan,1,1500,18'),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.created, JSON.stringify(r.body.errors)).toBe(2);
    const made = await query("SELECT number, jsonb_array_length(lines) AS n FROM invoices WHERE shop_id = $1 AND number LIKE 'OLD-900%' ORDER BY number", [shop]);
    expect(made.map((m) => m.number)).toEqual(['OLD-9001', 'OLD-9002']);
    expect(Number(made[0].n), 'the two rows of one bill did not become one invoice').toBe(2);
  });

  it('skips an invoice number it already holds', async () => {
    const file = { csv: csv('Invoice No,Invoice Date,Party Name,Item,Qty,Rate,GST %', 'OLD-9003,03/04/2026,Migrated Buyer,Ceiling Fan,1,1500,18') };
    expect((await owner.post('/api/shop/invoices/import').send(file)).body).toMatchObject({ created: 1 });
    expect((await owner.post('/api/shop/invoices/import').send(file)).body).toMatchObject({ created: 0, skipped: 1 });
  });
});

describe('importing purchase bills', () => {
  const register = (num: string) => csv(
    'Bill No,Bill Date,Due Date,Supplier Name,Item,HSN,Qty,Rate,GST %',
    `${num},02/04/2026,02/05/2026,Annapoorna Traders,Steel Almirah,9403,2,7000,18`,
    `${num},02/04/2026,02/05/2026,Annapoorna Traders,Almirah Handle,8302,2,150,18`,
  );

  it('makes one bill of the rows that share a number, and adds the supplier', async () => {
    const r = await owner.post('/api/shop/bills/import').send({ csv: register('ANN-7781') });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body, JSON.stringify(r.body.errors)).toMatchObject({ created: 1, skipped: 0, vendorsAdded: 1, lines: 2 });
    const bill = (await query("SELECT taxable_amount, tax_amount, amount, stock_added, jsonb_array_length(lines) AS n FROM bills WHERE shop_id = $1 AND vendor_bill_no = 'ANN-7781'", [shop]))[0];
    expect(Number(bill.n), 'the two rows did not become one bill').toBe(2);
    expect(Number(bill.taxable_amount)).toBe(14300);
    expect(Number(bill.tax_amount)).toBe(2574);
    expect(Number(bill.amount)).toBe(16874);
  });

  it('leaves stock alone, because these goods came in before the shop started here', async () => {
    const before = (await query("SELECT coalesce(sum(qty), 0) AS q FROM item_stock s JOIN items i ON i.id = s.item_id WHERE i.shop_id = $1 AND lower(i.name) = 'steel almirah'", [shop]))[0];
    const r = await owner.post('/api/shop/bills/import').send({ csv: register('ANN-7782') });
    expect(r.body.created).toBe(1);
    expect(r.body.warnings.join(' ')).toContain('without adding to stock');
    const after = (await query("SELECT coalesce(sum(qty), 0) AS q FROM item_stock s JOIN items i ON i.id = s.item_id WHERE i.shop_id = $1 AND lower(i.name) = 'steel almirah'", [shop]))[0];
    expect(Number(after.q), 'importing a bill moved stock').toBe(Number(before.q));
    expect((await query("SELECT stock_added FROM bills WHERE shop_id = $1 AND vendor_bill_no = 'ANN-7782'", [shop]))[0].stock_added).toBe(false);
  });

  it('does not double the payables when the register is imported again', async () => {
    const file = { csv: register('ANN-7783') };
    expect((await owner.post('/api/shop/bills/import').send(file)).body).toMatchObject({ created: 1 });
    const again = await owner.post('/api/shop/bills/import').send(file);
    expect(again.body, 'the same bill was entered twice').toMatchObject({ created: 0, skipped: 1 });
    expect(await query("SELECT id FROM bills WHERE shop_id = $1 AND vendor_bill_no = 'ANN-7783'", [shop])).toHaveLength(1);
  });

  it('takes a row with no item as a lump-sum bill', async () => {
    const r = await owner.post('/api/shop/bills/import').send({
      csv: csv('Bill No,Bill Date,Supplier Name,Taxable Amount,GST Amount,Notes', 'BSNL-4410,05/04/2026,Annapoorna Traders,2000,360,Broadband for April'),
    });
    expect(r.body, JSON.stringify(r.body.errors)).toMatchObject({ created: 1, lines: 0 });
    const bill = (await query("SELECT taxable_amount, tax_amount, amount FROM bills WHERE shop_id = $1 AND vendor_bill_no = 'BSNL-4410'", [shop]))[0];
    expect([Number(bill.taxable_amount), Number(bill.tax_amount), Number(bill.amount)]).toEqual([2000, 360, 2360]);
  });

  it('reports a bill with no amount at all rather than recording an empty one', async () => {
    const r = await owner.post('/api/shop/bills/import').send({
      csv: csv('Bill No,Bill Date,Supplier Name,Taxable Amount', 'EMPTY-1,06/04/2026,Annapoorna Traders,'),
    });
    expect(r.body.created).toBe(0);
    expect(r.body.errors[0].error.toLowerCase()).toContain('no amount');
    expect(await query("SELECT id FROM bills WHERE shop_id = $1 AND vendor_bill_no = 'EMPTY-1'", [shop])).toHaveLength(0);
  });

  it('can then be paid by the payments-made importer, matching on the supplier’s own number', async () => {
    const r = await owner.post('/api/shop/bill-payments/import').send({
      csv: csv('Supplier Invoice,Date Paid,Amount Paid,Mode,UTR', 'ANN-7781,10/04/2026,16874,NEFT,UTR-ANN-1'),
    });
    expect(r.body, JSON.stringify(r.body.errors)).toMatchObject({ created: 1 });
    const bill = (await query("SELECT amount_paid, status FROM bills WHERE shop_id = $1 AND vendor_bill_no = 'ANN-7781'", [shop]))[0];
    expect(Number(bill.amount_paid)).toBe(16874);
    expect(bill.status).toBe('Paid');
  });
});

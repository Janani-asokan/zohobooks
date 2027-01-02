/*
 * Bringing a shop's past sales across from whatever they used before.
 *
 * The things that matter are not the happy path but the three promises an imported bill makes: it keeps the
 * shop's own number and date, it moves no stock, and it leaves the live invoice series alone.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { importDate } from '../src/services/importInvoices';

let shopId = '';
const post = async (rows: Array<Record<string, string>>) => {
  const owner = await login('owner@shop.com', 'owner123');
  return owner.post('/api/shop/data-import').send({ kind: 'invoices', rows });
};

beforeAll(async () => {
  await freshDb();
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
});

describe('reading the dates Indian software writes', () => {
  it('takes all four shapes and refuses the rest', () => {
    expect(importDate('2026-04-01')).toBe('2026-04-01');
    expect(importDate('01/04/2026')).toBe('2026-04-01');
    expect(importDate('1-4-26')).toBe('2026-04-01');
    expect(importDate('1 Apr 2026')).toBe('2026-04-01');
    expect(importDate('last Tuesday')).toBeNull();
    expect(importDate('')).toBeNull();
  });

  it('reads the bare day number a sheet exported from Excel can carry', () => {
    /*
     * A shop's file of past invoices arrived with every date as a number -- "45517.0" -- and every row was
     * refused. That is Excel's own way of storing 13 August 2024, and a tool that exports a sheet without
     * marking the column as a date leaves the numbers bare.
     */
    expect(importDate('45517')).toBe('2024-08-13');
    expect(importDate('45517.0')).toBe('2024-08-13');
    expect(importDate('45728.0')).toBe('2025-03-12');
    expect(importDate('45750.0')).toBe('2025-04-03');
  });

  it('still refuses a number that cannot be a date, rather than inventing one', () => {
    // A lone year, a quantity or an amount in the date column is a mistake worth reporting.
    expect(importDate('2024')).toBeNull();
    expect(importDate('12')).toBeNull();
    expect(importDate('999999')).toBeNull();
    expect(importDate('-45517')).toBeNull();
  });

  it('refuses a date that is not a day on the calendar', () => {
    // These used to be taken at face value, or quietly turned into a date in 1999-2001.
    expect(importDate('2024-13-45')).toBeNull();
    expect(importDate('31/02/2026')).toBeNull();
    expect(importDate('2026-02-30')).toBeNull();
    expect(importDate('0')).toBeNull();
    expect(importDate('1.5')).toBeNull();
  });

  it('takes the packed form some accounting exports write', () => {
    expect(importDate('20260401')).toBe('2026-04-01');
    expect(importDate('20261301')).toBeNull();
  });
});

describe('importing past sales invoices', () => {
  it('makes one bill out of the rows that share a number, with the file’s own number and date', async () => {
    const r = await post([
      { number: 'OLD-1', date: '01/04/2026', customer: 'Ravi Kumar', customer_state: 'Tamil Nadu', item: 'Ceiling fan', qty: '2', rate: '1899', tax_rate: '18' },
      { number: 'OLD-1', date: '01/04/2026', customer: 'Ravi Kumar', customer_state: 'Tamil Nadu', item: 'Installation', qty: '1', rate: '250', tax_rate: '18' },
      { number: 'OLD-2', date: '02/04/2026', customer: 'Ravi Kumar', item: 'Ceiling fan', qty: '1', rate: '1899', tax_rate: '18' },
    ]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ created: 2, lines: 3, customersAdded: 1, itemsAdded: 2 });
    expect(r.body.errors).toEqual([]);

    const rows = await query("SELECT number, to_char(date,'YYYY-MM-DD') AS d, status, source, total, jsonb_array_length(lines) AS n FROM invoices WHERE shop_id = $1 AND source = 'import' ORDER BY number", [shopId]);
    expect(rows.map((x) => x.number)).toEqual(['OLD-1', 'OLD-2']);
    expect(rows[0]).toMatchObject({ d: '2026-04-01', status: 'Issued', source: 'import', n: 2 });
    // 2 × 1899 + 250 = 4048 before GST, 18% on top = 4776.64, rounded to the rupee.
    expect(Number(rows[0]!.total)).toBeCloseTo(4777, 0);
  });

  it('moves no stock, because the opening stock a shop imports is already what is on the shelf', async () => {
    const [item] = await query("SELECT id FROM items WHERE shop_id = $1 AND name = 'Ceiling fan'", [shopId]);
    const moves = await query('SELECT count(*)::int AS n FROM stock_movements WHERE shop_id = $1 AND item_id = $2', [shopId, item.id]);
    expect(moves[0]!.n).toBe(0);
  });

  it('leaves the shop’s own numbering alone', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const [cust] = await query('SELECT id FROM customers WHERE shop_id = $1 LIMIT 1', [shopId]);
    const [item] = await query("SELECT id FROM items WHERE shop_id = $1 AND name = 'Ceiling fan'", [shopId]);
    const made = await owner.post('/api/shop/invoices').send({
      customerId: cust.id, date: new Date().toISOString().slice(0, 10), dueDate: new Date().toISOString().slice(0, 10),
      lines: [{ itemId: item.id, qty: 1, tier: 'SP1', discount: 0 }], withGst: true, notes: '', issue: true,
      // The item was created by the import with no stock, which is the point of the test above; selling one
      // now is about the numbering, not the shelf.
      stockOverride: { reason: 'Checking the numbering' },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    // Not OLD-3: an imported bill never takes a number out of the live series.
    expect(made.body.number).not.toMatch(/^OLD-/);
  });

  it('refuses a bill whose number is already here, rather than renumbering it quietly', async () => {
    const r = await post([{ number: 'OLD-1', date: '01/04/2026', customer: 'Ravi Kumar', item: 'Ceiling fan', qty: '1', rate: '1899', tax_rate: '18' }]);
    expect(r.body).toMatchObject({ created: 0, skipped: 1 });
    expect((await query("SELECT count(*)::int AS n FROM invoices WHERE shop_id = $1 AND number = 'OLD-1'", [shopId]))[0]!.n).toBe(1);
  });

  it('says which row is wrong instead of refusing the file', async () => {
    const r = await post([
      { number: 'OLD-9', date: 'whenever', customer: 'Ravi Kumar', item: 'Ceiling fan', qty: '1', rate: '100' },
      { number: 'OLD-10', date: '03/04/2026', customer: '', item: 'Ceiling fan', qty: '1', rate: '100' },
      { number: 'OLD-11', date: '03/04/2026', customer: 'Ravi Kumar', item: 'Ceiling fan', qty: '1', rate: '100' },
    ]);
    expect(r.body.created).toBe(1);
    expect(r.body.errors).toHaveLength(2);
    expect(JSON.stringify(r.body.errors)).toMatch(/not a date|No customer/);
  });

  it('bills the amount the sheet says, however the sheet writes it', async () => {
    /*
     * A rate of "1 250.00" was being read as 1 -- the bill entered at a thousandth of its value, with nothing
     * to say so. These go through the importer itself, not just the number reader, so the amount is checked
     * where it ends up: on the invoice.
     */
    const r = await post([
      { number: 'SHAPE-1', date: '01/04/2026', customer: 'Spacing Traders', item: 'Widget A', qty: '1', rate: '1 250.00', tax_rate: '0' },
      { number: 'SHAPE-2', date: '01/04/2026', customer: 'Spacing Traders', item: 'Widget A', qty: '1', rate: "1'250", tax_rate: '0' },
      { number: 'SHAPE-3', date: '01/04/2026', customer: 'Spacing Traders', item: 'Widget A', qty: '1', rate: '1.25E3', tax_rate: '0' },
      { number: 'SHAPE-4', date: '01/04/2026', customer: 'Spacing Traders', item: 'Widget A', qty: '1', rate: '1,250/-', tax_rate: '0' },
    ]);
    expect(r.status).toBe(200);
    expect(r.body.created, JSON.stringify(r.body.errors)).toBe(4);
    const got = await query(
      "SELECT number, total FROM invoices WHERE shop_id = $1 AND number LIKE 'SHAPE-%' ORDER BY number",
      [shopId],
    );
    expect(got.map((g: { total: string }) => Number(g.total)), 'a bill was entered at the wrong amount').toEqual([1250, 1250, 1250, 1250]);
  });

  it('reports a negative rate or quantity rather than billing it as a positive', async () => {
    // "(500)" is how an accounting export writes minus five hundred. It used to be read as +500 and billed.
    const r = await post([
      { number: 'NEG-1', date: '01/04/2026', customer: 'Returns Ltd', item: 'Widget A', qty: '1', rate: '(500)' },
      { number: 'NEG-2', date: '01/04/2026', customer: 'Returns Ltd', item: 'Widget A', qty: '(2)', rate: '500' },
      { number: 'NEG-3', date: '01/04/2026', customer: 'Returns Ltd', item: 'Widget A', qty: '1', rate: '500-' },
    ]);
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(0);
    // Each bad row is reported twice on purpose: what is wrong with the line, then that the bill has no lines left.
    const said = (r.body.errors as Array<{ row: number; error: string }>).map((e) => `${e.row}:${e.error}`);
    expect(said.filter((e) => /rate/i.test(e)).length, said.join(' | ')).toBe(2);
    expect(said.filter((e) => /negative quantity/i.test(e)).length, said.join(' | ')).toBe(1);
    expect(said.filter((e) => /no usable lines/i.test(e)).length).toBe(3);
    expect(await query("SELECT count(*)::int AS n FROM invoices WHERE shop_id = $1 AND number LIKE 'NEG-%'", [shopId]))
      .toEqual([{ n: 0 }]);
  });

  it('is refused to a role that may not write sales', async () => {
    const wh = await login('warehouse@shop.com', 'warehouse123');
    const r = await wh.post('/api/shop/data-import').send({ kind: 'invoices', rows: [{ number: 'X', date: '01/04/2026', customer: 'A', item: 'B', rate: '1' }] });
    expect(r.status).toBe(403);
  });
});

/*
 * The number is the thread tying a bill to its payments, its customer's records and the GST return. A tester
 * imported a sales register whose number column was not recognised: every bill came in cleanly with an invented
 * IMPORT/… number, the import reported success, and the payments file that named the real numbers then matched
 * nothing -- 967 rows, one useless error each, and nothing on screen pointing at the cause.
 *
 * Three things are pinned here: the headers that column really carries, that losing it is said out loud instead
 * of reported as success, and that the payments import names the cause rather than repeating the symptom.
 */
describe('the invoice number, which everything else hangs off', () => {
  it('recognises the headings real files use, including our own export', async () => {
    const { guessMapping } = await import('../../shared/columnMap');
    // "Invoice #" is what this product's own invoice export writes, so exporting and importing again must
    // round-trip. It did not: "#" was thrown away with the punctuation and the column matched nothing.
    for (const h of ['Invoice #', 'Inv #', 'Bill #', 'Invoice Number', 'Invoice No.', 'Voucher No.', 'Document Number']) {
      const m = guessMapping('invoices', [h, 'Date', 'Customer', 'Item', 'Rate']);
      expect(m.number, `a file headed "${h}" would have its invoice numbers thrown away`).toBe(h);
    }
  });

  it('keeps the numbers the file gives, and says nothing alarming', async () => {
    const r = await post([
      { number: 'INV-000013', date: '01/04/2026', customer: 'Number Test Co', item: 'Widget', qty: '1', rate: '100', tax_rate: '18' },
    ]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.created).toBe(1);
    const [row] = await query("SELECT number FROM invoices WHERE shop_id = $1 AND number = 'INV-000013'", [shopId]);
    expect(row, 'the shop’s own invoice number was not kept').toBeTruthy();
    expect(JSON.stringify(r.body.warnings ?? [])).not.toMatch(/IMPORT\//);
  });

  it('says plainly when it had to invent the numbers, instead of reporting a clean success', async () => {
    const r = await post([
      { date: '02/04/2026', customer: 'No Number Co', item: 'Widget', qty: '1', rate: '100', tax_rate: '18' },
      { date: '03/04/2026', customer: 'No Number Co', item: 'Widget', qty: '2', rate: '100', tax_rate: '18' },
    ]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.created).toBe(2);
    const warned = JSON.stringify(r.body.warnings ?? []);
    expect(warned, 'bills were silently renumbered and the import still looked clean').toMatch(/IMPORT\//);
    expect(warned, 'the warning does not say what will break next').toMatch(/payments/i);
    // And the old reassurance must not be shown when it is untrue.
    expect(warned).not.toMatch(/They keep their own numbers/);
  });

  it('tells a payments import why nothing matched, rather than repeating the symptom', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    // The state the tester was left in: bills on the books carrying invented numbers.
    const csv = 'Invoice number,Date received,Amount received\r\n'
      + 'INV-999901,05/04/2026,118\r\nINV-999902,05/04/2026,118\r\n';
    const pay = await owner.post('/api/shop/payments/import').send({ csv });
    expect(pay.status, JSON.stringify(pay.body)).toBe(200);
    expect(pay.body.created).toBe(0);
    const warned = JSON.stringify(pay.body.warnings ?? []);
    expect(warned, 'the payments import did not explain that the bills carry invented numbers').toMatch(/IMPORT\//);
    // Naming the screen matters as much as naming the cause: an issued bill cannot be deleted from the invoice
    // list, so "delete those bills" on its own would be advice the product cannot honour.
    expect(warned, 'it does not say where to go to put this right').toMatch(/Tally & Import/);
    expect(warned, 'it does not say what to do differently next time').toMatch(/invoice number column/i);
  });
});

/*
 * Taking a bad import back out again.
 *
 * An issued invoice cannot be deleted, and that is right -- it is part of the GST record. But a bill imported
 * without its number is not a record of anything: no payment can ever match it. Before this existed a shop that
 * imported 967 of them was stuck, and the advice the payments import now gives ("delete those bills") was advice
 * the product could not honour.
 */
describe('taking an import back out when the numbers were lost', () => {
  const count = async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const r = await owner.get('/api/shop/invoices/unnumbered-import');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as { total: number; heldBack: number };
  };

  it('removes only the bills it invented numbers for, and leaves real ones alone', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const before = await count();
    await post([
      { date: '10/04/2026', customer: 'Undo Co', item: 'Widget', qty: '1', rate: '100', tax_rate: '18' },
      { date: '11/04/2026', customer: 'Undo Co', item: 'Widget', qty: '1', rate: '100', tax_rate: '18' },
    ]);
    expect((await count()).total, 'the unnumbered bills were not counted').toBe(before.total + 2);

    // A bill with its own number must survive, whatever is typed in the box.
    await post([{ number: 'INV-KEEPME-1', date: '12/04/2026', customer: 'Undo Co', item: 'Widget', qty: '1', rate: '100', tax_rate: '18' }]);

    const r = await owner.post('/api/shop/invoices/unnumbered-import/remove').send({ confirm: 'delete' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.removed).toBe(before.total + 2);
    expect((await count()).total).toBe(0);

    const [kept] = await query("SELECT number FROM invoices WHERE shop_id = $1 AND number = 'INV-KEEPME-1'", [shopId]);
    expect(kept, 'a correctly numbered imported bill was deleted too').toBeTruthy();
  });

  it('will not act on anything but the word delete', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    await post([{ date: '13/04/2026', customer: 'Undo Co', item: 'Widget', qty: '1', rate: '100', tax_rate: '18' }]);
    for (const confirm of ['', 'yes', 'DELETE ALL', 'remove']) {
      const r = await owner.post('/api/shop/invoices/unnumbered-import/remove').send({ confirm });
      expect(r.status, `"${confirm}" was accepted as confirmation`).toBe(400);
    }
    expect((await count()).total, 'a refused confirmation still removed something').toBe(1);
  });

  it('holds back a bill that has a payment against it, and says how many', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const [inv] = await query("SELECT id FROM invoices WHERE shop_id = $1 AND number LIKE 'IMPORT/%' LIMIT 1", [shopId]);
    expect(inv, 'the previous test should have left one unnumbered bill').toBeTruthy();
    const paid = await owner.post(`/api/shop/invoices/${inv.id}/payments`).send({ date: '2026-04-14', amount: 10, mode: 'Cash' });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);

    expect((await count()).heldBack).toBe(1);
    const r = await owner.post('/api/shop/invoices/unnumbered-import/remove').send({ confirm: 'delete' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.removed, 'a bill with a payment against it was deleted').toBe(0);
    expect(r.body.heldBack).toBe(1);
    const [still] = await query('SELECT id FROM invoices WHERE id = $1', [inv.id]);
    expect(still, 'the bill carrying a payment is gone').toBeTruthy();
  });
});

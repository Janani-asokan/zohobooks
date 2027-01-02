import type { Request } from 'express';
import { many, one, type Db } from '../db';
import { r2 } from '../../../shared/calc';
import { cleanNumber } from '../../../shared/columnMap';
import { recordPayment } from './documents';
import { importDate, type ImportRow } from './importInvoices';

export interface MoneyImportResult {
  created: number;
  /** Rows deliberately passed over: already recorded, so importing them again would pay twice. */
  skipped: number;
  errors: Array<{ row: number; error: string }>;
  warnings: string[];
}

type Mode = 'Cash' | 'UPI' | 'Card' | 'Bank Transfer' | 'Cheque';

/*
 * A number from a cell, or nothing.
 *
 * cleanNumber answers NaN rather than null for a cell with no number in it, so `?? 0` does not catch it, and
 * NaN must never reach a money column: Postgres numeric accepts NaN, every comparison against it is false, so
 * an invoice whose amount_paid went NaN silently stops being settleable. That is how this was found.
 */
const money = (v: string | undefined): number | null => {
  const n = cleanNumber(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * What a shop writes in a "mode" column, read into the five we store.
 *
 * Bank statements say NEFT, IMPS, RTGS, "net banking", "online"; a receipts register says GPay or PhonePe.
 * Anything unrecognised is taken as a bank transfer, which is what an unexplained credit in a bank statement
 * almost always is, and the row says so in a warning rather than being rejected over a word.
 */
export function readMode(raw: string | undefined): { mode: Mode; guessed: boolean } {
  const v = (raw ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (!v) return { mode: 'Bank Transfer', guessed: false };
  if (/^(cash|bycash|cashpayment)$/.test(v) || v === 'cashinhand') return { mode: 'Cash', guessed: false };
  if (/upi|gpay|googlepay|phonepe|paytm|bhim|qr|scan/.test(v)) return { mode: 'UPI', guessed: false };
  if (/cheque|chq|check|dd|demanddraft/.test(v)) return { mode: 'Cheque', guessed: false };
  if (/card|credit|debit|swipe|pos/.test(v)) return { mode: 'Card', guessed: false };
  if (/neft|imps|rtgs|bank|transfer|online|netbanking|wire|ift/.test(v)) return { mode: 'Bank Transfer', guessed: false };
  return { mode: 'Bank Transfer', guessed: true };
}

/** Runs one row inside its own savepoint, so a row that fails cannot take the rest of the file with it. */
async function perRow<T>(db: Db, n: number, out: MoneyImportResult, work: () => Promise<T>): Promise<T | null> {
  await db.query(`SAVEPOINT row_${n}`);
  try {
    const r = await work();
    await db.query(`RELEASE SAVEPOINT row_${n}`);
    return r;
  } catch (e) {
    await db.query(`ROLLBACK TO SAVEPOINT row_${n}`);
    const msg = e instanceof Error ? e.message : String(e);
    out.errors.push({ row: n, error: msg.slice(0, 200) });
    return null;
  }
}

/**
 * Money received against invoices already on the books.
 *
 * A row is tied to its invoice by number. Nothing here invents an invoice: a number the shop does not have is
 * reported, not created, because a receipt with no sale behind it is a bookkeeping error rather than a new
 * document. Each payment is written through recordPayment, the same path the Record payment button uses, so
 * the invoice balance, the status and the bank book all move exactly as they would by hand.
 *
 * A row matching a payment already recorded against that invoice -- same day, same amount, same reference --
 * is skipped. Importing a statement twice is the normal way this gets used, and paying an invoice twice
 * because of it would be the worst thing this feature could do.
 */
export async function importPaymentsReceived(db: Db, req: Request | null, shopId: string, rows: ImportRow[]): Promise<MoneyImportResult> {
  const out: MoneyImportResult = { created: 0, skipped: 0, errors: [], warnings: [] };
  const invoices = new Map<string, { id: string; status: string }>();
  for (const r of await many(db, 'SELECT id, number, status FROM invoices WHERE shop_id = $1 AND number IS NOT NULL', [shopId]))
    invoices.set(String(r.number).trim().toLowerCase(), { id: r.id, status: r.status });

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const at = i + 2; // +1 for the header row, +1 because people count from one
    const key = (r.invoice ?? '').trim().toLowerCase();
    if (!key) { out.errors.push({ row: at, error: 'No invoice number, so there is nothing to put this against' }); continue; }
    const inv = invoices.get(key);
    if (!inv) { out.errors.push({ row: at, error: `No invoice numbered “${(r.invoice ?? '').trim().slice(0, 40)}”` }); continue; }
    if (inv.status !== 'Issued') { out.errors.push({ row: at, error: `Invoice ${(r.invoice ?? '').trim()} is ${String(inv.status).toLowerCase()}, so a payment cannot go against it` }); continue; }

    const amount = r2(money(r.amount) ?? 0);
    if (!(amount > 0)) { out.errors.push({ row: at, error: `“${(r.amount ?? '').slice(0, 20)}” is not an amount` }); continue; }
    const tds = r2(Math.max(0, money(r.tds) ?? 0));
    const date = r.date ? importDate(r.date) : null;
    if (r.date && !date) { out.errors.push({ row: at, error: `“${r.date.slice(0, 20)}” is not a date we can read` }); continue; }
    const on = date ?? new Date().toISOString().slice(0, 10);
    const reference = (r.reference ?? '').trim().slice(0, 100);
    const { mode, guessed } = readMode(r.mode);
    if (guessed) out.warnings.push(`Row ${at}: “${(r.mode ?? '').trim().slice(0, 30)}” isn’t a payment method we know, so it was taken as a bank transfer`);

    const already = await one(
      db,
      `SELECT id FROM payments WHERE shop_id = $1 AND invoice_id = $2 AND date = $3 AND round(amount::numeric, 2) = $4
         AND coalesce(reference, '') = $5 LIMIT 1`,
      [shopId, inv.id, on, amount, reference],
    );
    if (already) { out.skipped++; continue; }

    const done = await perRow(db, at, out, () =>
      recordPayment(db, req, shopId, inv.id, { date: on, amount, tdsAmount: tds, mode, reference, notes: (r.notes ?? '').trim().slice(0, 500) }),
    );
    if (done) out.created++;
  }

  /*
   * A wall of "No invoice numbered X" says what failed and nothing about why. The usual cause is not a bad
   * payments file at all: the invoices were imported earlier from a file whose number column was not
   * recognised, so every one was given an IMPORT/… number and nothing here can match. That is diagnosable from
   * where we stand -- unmatched rows, and invoices carrying invented numbers -- so it is said once, plainly,
   * instead of leaving someone to compare two spreadsheets by eye, 967 rows apart.
   */
  const unmatched = out.errors.filter((e) => e.error.startsWith('No invoice numbered')).length;
  if (unmatched) {
    const invented = await one<{ n: number }>(
      db,
      "SELECT count(*)::int AS n FROM invoices WHERE shop_id = $1 AND number LIKE 'IMPORT/%'",
      [shopId],
    );
    if ((invented?.n ?? 0) > 0) {
      out.warnings.unshift(
        `These could not be matched because ${invented!.n} of your bills were imported without their own numbers — `
        + 'they are numbered IMPORT/… instead. Go to Accounting → Tally & Import to remove those bills, import the '
        + 'invoice file again with the invoice number column picked, then import this file.',
      );
    } else if (unmatched === rows.length && rows.length > 1) {
      out.warnings.unshift('Not one of these invoice numbers is in Corpus360. Import the invoices first, or check that '
        + 'the column picked as the invoice number is the right one.');
    }
  }
  return out;
}

/** The account an imported row is booked against when the sheet doesn't say: cash to cash, the rest to bank. */
async function defaultAccount(db: Db, shopId: string, mode: Mode): Promise<string | null> {
  const a = await one(db, 'SELECT id FROM bank_accounts WHERE shop_id = $1 ORDER BY (type = $2) DESC, created_at LIMIT 1', [shopId, mode === 'Cash' ? 'Cash' : 'Bank']);
  return a?.id ?? null;
}

/**
 * Money paid out against purchase bills.
 *
 * A sheet may quote our own bill number or the supplier's, so both are looked up. Where the supplier's number
 * matches more than one bill -- nothing stops two suppliers both calling an invoice "001" -- the row is
 * reported rather than guessed at, because paying the wrong bill is not a mistake a shop can see later.
 */
export async function importPaymentsMade(db: Db, req: Request | null, shopId: string, userId: string | null, rows: ImportRow[]): Promise<MoneyImportResult> {
  const { payBill } = await import('../routes/shop/money');
  const out: MoneyImportResult = { created: 0, skipped: 0, errors: [], warnings: [] };
  const ours = new Map<string, string>();
  const theirs = new Map<string, string[]>();
  for (const r of await many(db, 'SELECT id, number, vendor_bill_no FROM bills WHERE shop_id = $1', [shopId])) {
    if (r.number) ours.set(String(r.number).trim().toLowerCase(), r.id);
    const v = String(r.vendor_bill_no ?? '').trim().toLowerCase();
    if (v) theirs.set(v, [...(theirs.get(v) ?? []), r.id]);
  }

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const at = i + 2;
    const raw = (r.bill ?? '').trim();
    const key = raw.toLowerCase();
    if (!key) { out.errors.push({ row: at, error: 'No bill number, so there is nothing to put this against' }); continue; }
    let billId = ours.get(key) ?? null;
    if (!billId) {
      const hits = theirs.get(key) ?? [];
      if (hits.length > 1) { out.errors.push({ row: at, error: `More than one bill is numbered “${raw.slice(0, 40)}” by its supplier, so this was left for you to place` }); continue; }
      billId = hits[0] ?? null;
    }
    if (!billId) { out.errors.push({ row: at, error: `No bill numbered “${raw.slice(0, 40)}”` }); continue; }

    const amount = r2(money(r.amount) ?? 0);
    if (!(amount > 0)) { out.errors.push({ row: at, error: `“${(r.amount ?? '').slice(0, 20)}” is not an amount` }); continue; }
    const tds = r2(Math.max(0, money(r.tds) ?? 0));
    const date = r.date ? importDate(r.date) : null;
    if (r.date && !date) { out.errors.push({ row: at, error: `“${r.date.slice(0, 20)}” is not a date we can read` }); continue; }
    const on = date ?? new Date().toISOString().slice(0, 10);
    const reference = (r.reference ?? '').trim().slice(0, 100);
    const { mode, guessed } = readMode(r.mode);
    if (guessed) out.warnings.push(`Row ${at}: “${(r.mode ?? '').trim().slice(0, 30)}” isn’t a payment method we know, so it was taken as a bank transfer`);

    const already = await one(
      db,
      `SELECT id FROM bill_payments WHERE shop_id = $1 AND bill_id = $2 AND date = $3 AND round(amount::numeric, 2) = $4
         AND coalesce(reference, '') = $5 LIMIT 1`,
      [shopId, billId, on, amount, reference],
    );
    if (already) { out.skipped++; continue; }

    const accountId = await defaultAccount(db, shopId, mode);
    if (!accountId) { out.errors.push({ row: at, error: 'This shop has no bank or cash account to pay from yet' }); continue; }
    const done = await perRow(db, at, out, () =>
      payBill(db, req, shopId, billId!, { accountId, date: on, amount, tdsAmount: tds, mode, reference, notes: (r.notes ?? '').trim().slice(0, 500) }, userId),
    );
    if (done) out.created++;
  }
  return out;
}

/**
 * Everyday spending that is not a supplier bill.
 *
 * There is no document to match against, so a duplicate can only be judged on the row itself: same day, same
 * amount, same category and same reference is taken as the same expense, which keeps a statement imported
 * twice from doubling the month's rent.
 */
export async function importExpenses(db: Db, req: Request | null, shopId: string, userId: string | null, rows: ImportRow[]): Promise<MoneyImportResult> {
  const out: MoneyImportResult = { created: 0, skipped: 0, errors: [], warnings: [] };
  const vendors = new Map<string, string>();
  for (const v of await many(db, 'SELECT id, name FROM vendors WHERE shop_id = $1', [shopId])) vendors.set(String(v.name).trim().toLowerCase(), v.id);

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const at = i + 2;
    const date = importDate(r.date ?? '');
    if (!date) { out.errors.push({ row: at, error: `“${(r.date ?? '').slice(0, 20)}” is not a date we can read` }); continue; }
    const amount = r2(money(r.amount) ?? 0);
    if (!(amount > 0)) { out.errors.push({ row: at, error: `“${(r.amount ?? '').slice(0, 20)}” is not an amount` }); continue; }

    const category = (r.category ?? '').trim().slice(0, 60) || 'Uncategorised';
    const reference = (r.reference ?? '').trim().slice(0, 80);
    const payee = (r.vendor ?? '').trim();
    const vendorId = payee ? vendors.get(payee.toLowerCase()) ?? null : null;
    if (payee && !vendorId) out.warnings.push(`Row ${at}: “${payee.slice(0, 40)}” isn’t one of your suppliers, so the expense was recorded without one`);
    const rate = money(r.tax_rate);
    // A sheet gives the rate, not the tax: 18 on ₹1,180 means ₹180 of it was GST.
    const taxAmount = rate && rate > 0 ? r2((amount * rate) / (100 + rate)) : 0;
    const description = (r.notes ?? '').trim().slice(0, 300) || (payee ? `${category} · ${payee}`.slice(0, 300) : category);

    const already = await one(
      db,
      `SELECT id FROM expenses WHERE shop_id = $1 AND date = $2 AND round(amount::numeric, 2) = $3 AND lower(category) = lower($4)
         AND coalesce(reference, '') = $5 LIMIT 1`,
      [shopId, date, amount, category, reference],
    );
    if (already) { out.skipped++; continue; }

    const { mode } = readMode(r.mode);
    const accountId = await defaultAccount(db, shopId, mode);
    if (!accountId) { out.errors.push({ row: at, error: 'This shop has no bank or cash account to pay from yet' }); continue; }

    const done = await perRow(db, at, out, async () => {
      const net = r2(amount - taxAmount);
      const e = await one(db, 'INSERT INTO expenses (shop_id, date, category, description, vendor_id, amount, tax_amount, account_id, reference, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id', [
        shopId, date, category, description, vendorId, net, taxAmount, accountId, reference, userId,
      ]);
      await db.query("INSERT INTO bank_transactions (shop_id, account_id, date, description, amount, category, ref_type, ref_id) VALUES ($1,$2,$3,$4,$5,$6,'expense',$7)", [
        shopId, accountId, date, description || category, -amount, category, e.id,
      ]);
      return e;
    });
    if (done) out.created++;
  }
  void req;
  return out;
}

export interface BillImportResult extends MoneyImportResult { vendorsAdded: number; itemsAdded: number; lines: number }

/**
 * Purchase bills already received, from the shop's own purchase register.
 *
 * Rows sharing a supplier's bill number become one bill, the same way past sales are grouped. A bill number
 * the shop already holds against that supplier is skipped, so importing the register twice does not double
 * the payables.
 *
 * Stock is deliberately left alone. These are bills for goods received months ago, already counted in
 * whatever opening stock the shop entered; adding it again would say the shop holds twice what it does. The
 * bills are recorded with stock_added false, exactly as the Bills screen records one with "add to stock"
 * turned off, and the reply says as much.
 */
export async function importBills(db: Db, req: Request | null, shopId: string, userId: string | null, rows: ImportRow[]): Promise<BillImportResult> {
  const { buildPurchaseLines, purchaseTotals } = await import('../routes/shop/purchasing');
  const { primaryBranchId } = await import('./common');
  const { seriesNumber } = await import('./financialYear');
  const out: BillImportResult = { created: 0, skipped: 0, vendorsAdded: 0, itemsAdded: 0, lines: 0, errors: [], warnings: [] };

  const vendors = new Map<string, string>();
  for (const v of await many(db, 'SELECT id, lower(name) AS n FROM vendors WHERE shop_id = $1', [shopId])) vendors.set(v.n as string, v.id as string);
  const items = new Map<string, string>();
  for (const i of await many(db, 'SELECT id, lower(name) AS n FROM items WHERE shop_id = $1 AND NOT archived AND NOT is_group', [shopId])) items.set(i.n as string, i.id as string);
  const slabs = await many(db, 'SELECT id, rate FROM tax_slabs WHERE active ORDER BY rate');
  const taken = new Set(
    (await many(db, "SELECT lower(vendor_bill_no) AS n FROM bills WHERE shop_id = $1 AND coalesce(vendor_bill_no, '') <> ''", [shopId])).map((r) => r.n as string),
  );
  const branchId = await primaryBranchId(db, shopId);

  /* Rows of one bill, kept in the order they appear, exactly as a purchase register lists them. */
  const groups: Array<{ number: string; at: number; rows: ImportRow[] }> = [];
  const byNumber = new Map<string, number>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const num = (r.number ?? '').trim();
    const key = num.toLowerCase();
    // A bill with no number is taken as its own row, the only reading that cannot merge two suppliers' bills.
    if (key && byNumber.has(key)) groups[byNumber.get(key)!]!.rows.push(r);
    else {
      if (key) byNumber.set(key, groups.length);
      groups.push({ number: num, at: i + 2, rows: [r] });
    }
  }

  for (const g of groups) {
    const head = g.rows[0]!;
    if (g.number && taken.has(g.number.toLowerCase())) { out.skipped++; continue; }

    const date = importDate(head.date ?? '');
    if (!date) { out.errors.push({ row: g.at, error: `“${(head.date ?? '').slice(0, 20)}” is not a date we can read` }); continue; }
    const name = (head.vendor ?? '').trim().slice(0, 150);
    if (!name) { out.errors.push({ row: g.at, error: 'No supplier name' }); continue; }

    const made = await perRow(db, g.at, out, async () => {
      let vendorId = vendors.get(name.toLowerCase()) ?? null;
      if (!vendorId) {
        const v = await one(db, 'INSERT INTO vendors (shop_id, name, gstin, phone, email, state) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [shopId, name, '', '', '', '']);
        vendorId = v!.id as string;
        vendors.set(name.toLowerCase(), vendorId);
        out.vendorsAdded++;
      }

      const lineInput: Array<{ itemId: string; qty: number; rate: number; taxRate?: number }> = [];
      let lump = 0;
      let lumpTax = 0;
      for (const r of g.rows) {
        const itemName = (r.item ?? '').trim().slice(0, 150);
        const gst = money(r.tax_rate);
        if (!itemName) {
          // No item on the row: a lump-sum bill. Take the taxable amount, or the rate as the whole of it.
          const amt = money(r.amount) ?? money(r.rate) ?? 0;
          lump += amt;
          lumpTax += money(r.tax_amount) ?? (gst && gst > 0 ? r2((amt * gst) / 100) : 0);
          continue;
        }
        let itemId = items.get(itemName.toLowerCase()) ?? null;
        const rate = money(r.rate) ?? 0;
        if (!itemId) {
          const hsn = (r.hsn ?? '').replace(/\D/g, '').slice(0, 8);
          const slab = gst !== null && slabs.length
            ? slabs.reduce((a, b) => (Math.abs(Number(b.rate) - gst) < Math.abs(Number(a.rate) - gst) ? b : a))
            : slabs.find((s) => Number(s.rate) === 18) ?? slabs.at(-1);
          const row = await one(
            db,
            `INSERT INTO items (shop_id, type, name, hsn, cost, sp1, sp2, sp3, tax_slab_id, unit, reorder_level)
             VALUES ($1,$2,$3,$4,$5,$5,$5,$5,$6,$7,0) RETURNING id`,
            [shopId, hsn.startsWith('99') ? 'Services' : 'Goods', itemName, hsn, r2(rate), slab?.id ?? null, hsn.startsWith('99') ? 'job' : 'pcs'],
          );
          itemId = row!.id as string;
          items.set(itemName.toLowerCase(), itemId);
          out.itemsAdded++;
        }
        lineInput.push({ itemId, qty: money(r.qty) ?? 1, rate: r2(rate), ...(gst !== null ? { taxRate: gst } : {}) });
      }

      const lines = lineInput.length ? await buildPurchaseLines(db, shopId, lineInput) : [];
      const t = lines.length ? purchaseTotals(lines) : { sub: r2(lump), tax: r2(lumpTax), total: r2(lump + lumpTax) };
      if (!(t.sub > 0)) throw new Error('No amount on this bill, and no items to work one out from');
      const due = head.due_date ? importDate(head.due_date) : null;
      const ourNumber = await seriesNumber(db, shopId, 'bill', 'BILL', date);
      const bill = await one(
        db,
        `INSERT INTO bills (shop_id, number, vendor_id, vendor_bill_no, date, due_date, taxable_amount, tax_amount, amount, status, description, lines, branch_id, stock_added)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Open',$10,$11,$12,false) RETURNING id`,
        [
          shopId, ourNumber, vendorId, g.number.slice(0, 60), date, due && due >= date ? due : date,
          t.sub, t.tax, t.total,
          (head.notes ?? '').trim().slice(0, 500) || lines.map((l) => l.name).slice(0, 3).join(', '),
          JSON.stringify(lines.map((l) => ({ ...l, received: 0 }))), branchId,
        ],
      );
      out.lines += lines.length;
      if (g.number) taken.add(g.number.toLowerCase());
      return bill;
    });
    if (made) out.created++;
  }
  if (out.created) out.warnings.push('These bills were recorded without adding to stock, since the goods were received before you started here. Your stock on hand is unchanged.');
  void req;
  void userId;
  return out;
}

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

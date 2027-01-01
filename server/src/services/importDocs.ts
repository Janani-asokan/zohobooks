import type { Request } from 'express';
import { many, one, type Db } from '../db';
import { r2 } from '../../../shared/calc';
import { cleanNumber } from '../../../shared/columnMap';
import { createCreditNote } from './documents';
import { importDate, type ImportRow } from './importInvoices';
import { chartOfAccounts } from './ledger';

export interface DocImportResult {
  created: number;
  skipped: number;
  /** Parties and items the file mentioned that the shop did not have yet. */
  added: number;
  errors: Array<{ row: number; error: string }>;
  warnings: string[];
}

const num = (v: string | undefined): number | null => {
  const n = cleanNumber(v);
  return Number.isFinite(n) ? n : null;
};

const blank = (): DocImportResult => ({ created: 0, skipped: 0, added: 0, errors: [], warnings: [] });

/** One row per savepoint, so a row that fails cannot take the rest of the file with it. */
async function perRow<T>(db: Db, n: number, out: DocImportResult, work: () => Promise<T>): Promise<T | null> {
  await db.query(`SAVEPOINT doc_${n}`);
  try {
    const r = await work();
    await db.query(`RELEASE SAVEPOINT doc_${n}`);
    return r;
  } catch (e) {
    await db.query(`ROLLBACK TO SAVEPOINT doc_${n}`);
    out.errors.push({ row: n, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
    return null;
  }
}

/** Rows of one document, kept in the order they appear; a row with no number stands alone. */
function group(rows: ImportRow[]): Array<{ number: string; at: number; rows: ImportRow[] }> {
  const out: Array<{ number: string; at: number; rows: ImportRow[] }> = [];
  const seen = new Map<string, number>();
  rows.forEach((r, i) => {
    const key = (r.number ?? '').trim().toLowerCase();
    if (key && seen.has(key)) out[seen.get(key)!]!.rows.push(r);
    else {
      if (key) seen.set(key, out.length);
      out.push({ number: (r.number ?? '').trim(), at: i + 2, rows: [r] });
    }
  });
  return out;
}

const REASONS = ['Sales return', 'Post-sale discount', 'Deficiency in service', 'Correction in invoice', 'Other'] as const;
type Reason = (typeof REASONS)[number];

/** What a shop writes in a reason column, read into the five the GST rules recognise. */
export function readReason(raw: string | undefined): Reason {
  const v = (raw ?? '').toLowerCase();
  if (/return|returned|back|reject|damag|short/.test(v)) return 'Sales return';
  if (/discount|rebate|scheme|allowance/.test(v)) return 'Post-sale discount';
  if (/service|deficien|not (done|delivered)|incomplete/.test(v)) return 'Deficiency in service';
  if (/correct|rectif|wrong|error|mistake|revis|amend/.test(v)) return 'Correction in invoice';
  return 'Other';
}

/**
 * Returns and reductions against invoices already issued.
 *
 * A credit note is never free-standing: it names the invoice it reverses, and the existing createCreditNote
 * does the rest -- it will not let one exceed what is left on the invoice, and it puts the stock back. Rows
 * sharing an invoice number become one note. A row naming an item credits that line of the invoice; a file
 * with no item column at all is read as the whole invoice coming back.
 *
 * A sheet cannot know our line ids, so a row's item is matched against the invoice's own lines by name. An
 * item that is not on that invoice is reported, because crediting a line the customer never bought would put
 * money back against the wrong sale.
 */
export async function importCreditNotes(db: Db, req: Request, shopId: string, rows: ImportRow[]): Promise<DocImportResult> {
  const out = blank();
  const invoices = new Map<string, { id: string; status: string; lines: Array<{ id: string; name: string; qty: number; rate: number }> }>();
  for (const r of await many(db, 'SELECT id, number, status, lines FROM invoices WHERE shop_id = $1 AND number IS NOT NULL', [shopId]))
    invoices.set(String(r.number).trim().toLowerCase(), { id: r.id, status: r.status, lines: r.lines ?? [] });

  /* Rows are grouped by the invoice they credit, since that -- not a note number -- is what ties them. */
  const byInvoice = new Map<string, { at: number; rows: ImportRow[] }>();
  rows.forEach((r, i) => {
    const key = (r.invoice ?? '').trim().toLowerCase();
    const g = byInvoice.get(key);
    if (g) g.rows.push(r);
    else byInvoice.set(key, { at: i + 2, rows: [r] });
  });

  for (const [key, g] of byInvoice) {
    const head = g.rows[0]!;
    const shown = (head.invoice ?? '').trim().slice(0, 40);
    if (!key) { out.errors.push({ row: g.at, error: 'No invoice number, so there is nothing to credit' }); continue; }
    const inv = invoices.get(key);
    if (!inv) { out.errors.push({ row: g.at, error: `No invoice numbered “${shown}”` }); continue; }
    if (inv.status !== 'Issued') { out.errors.push({ row: g.at, error: `Invoice ${shown} is ${String(inv.status).toLowerCase()}, so it cannot be credited` }); continue; }

    const date = importDate(head.date ?? '');
    if (!date) { out.errors.push({ row: g.at, error: `“${(head.date ?? '').slice(0, 20)}” is not a date we can read` }); continue; }

    const lines: Array<{ lineId: string; qty: number; rate?: number }> = [];
    let bad = false;
    for (const r of g.rows) {
      const itemName = (r.item ?? '').trim();
      if (!itemName) {
        // No item named: the whole invoice comes back, every line in full.
        for (const l of inv.lines) lines.push({ lineId: l.id, qty: Number(l.qty) });
        continue;
      }
      const line = inv.lines.find((l) => String(l.name).trim().toLowerCase() === itemName.toLowerCase());
      if (!line) { out.errors.push({ row: g.at, error: `“${itemName.slice(0, 40)}” is not on invoice ${shown}` }); bad = true; break; }
      const qty = num(r.qty) ?? Number(line.qty);
      if (!(qty > 0)) { out.errors.push({ row: g.at, error: `“${(r.qty ?? '').slice(0, 20)}” is not a quantity` }); bad = true; break; }
      const rate = num(r.rate);
      lines.push({ lineId: line.id, qty, ...(rate !== null && rate >= 0 ? { rate } : {}) });
    }
    if (bad || !lines.length) continue;

    const made = await perRow(db, g.at, out, () =>
      createCreditNote(db, req, shopId, { invoiceId: inv.id, date, reason: readReason(head.reason), lines, restock: true }),
    );
    if (made) out.created++;
  }
  return out;
}

/** Customers and items the file mentions, found or made, shared by the two order importers. */
async function partyAndItems(db: Db, shopId: string, table: 'customers' | 'vendors') {
  const parties = new Map<string, string>();
  const sql = table === 'customers'
    ? 'SELECT id, lower(name) AS n, lower(company_name) AS co FROM customers WHERE shop_id = $1'
    : 'SELECT id, lower(name) AS n, null AS co FROM vendors WHERE shop_id = $1';
  for (const r of await many(db, sql, [shopId])) {
    parties.set(r.n as string, r.id as string);
    if (r.co) parties.set(r.co as string, r.id as string);
  }
  const items = new Map<string, string>();
  for (const i of await many(db, 'SELECT id, lower(name) AS n FROM items WHERE shop_id = $1 AND NOT archived AND NOT is_group', [shopId]))
    items.set(i.n as string, i.id as string);
  const slabs = await many(db, 'SELECT id, rate FROM tax_slabs WHERE active ORDER BY rate');
  return { parties, items, slabs };
}

async function findOrMakeItem(
  db: Db, shopId: string, items: Map<string, string>, slabs: Array<{ id: string; rate: unknown }>,
  name: string, hsn: string, rate: number, gst: number | null,
): Promise<{ id: string; made: boolean }> {
  const hit = items.get(name.toLowerCase());
  if (hit) return { id: hit, made: false };
  const clean = hsn.replace(/\D/g, '').slice(0, 8);
  const slab = gst !== null && slabs.length
    ? slabs.reduce((a, b) => (Math.abs(Number(b.rate) - gst) < Math.abs(Number(a.rate) - gst) ? b : a))
    : slabs.find((s) => Number(s.rate) === 18) ?? slabs.at(-1);
  const row = await one(
    db,
    `INSERT INTO items (shop_id, type, name, hsn, cost, sp1, sp2, sp3, tax_slab_id, unit, reorder_level)
     VALUES ($1,$2,$3,$4,0,$5,$5,$5,$6,$7,0) RETURNING id`,
    [shopId, clean.startsWith('99') ? 'Services' : 'Goods', name, clean, r2(rate), slab?.id ?? null, clean.startsWith('99') ? 'job' : 'pcs'],
  );
  items.set(name.toLowerCase(), row!.id as string);
  return { id: row!.id as string, made: true };
}

/**
 * Orders taken but not yet billed.
 *
 * Nothing here touches stock or the invoice series: an order is a promise, and these are promises made in the
 * shop's old software. They are brought in as Accepted, since an order worth typing into a spreadsheet is one
 * the customer has agreed to; what has already been billed belongs in the invoice importer instead.
 */
export async function importSalesOrders(db: Db, req: Request | null, shopId: string, userId: string | null, rows: ImportRow[]): Promise<DocImportResult> {
  const { soNumber, soTotals } = await import('../routes/shop/sales');
  const out = blank();
  const { parties, items, slabs } = await partyAndItems(db, shopId, 'customers');
  const taken = new Set((await many(db, 'SELECT lower(number) AS n FROM sales_orders WHERE shop_id = $1', [shopId])).map((r) => r.n as string));

  for (const g of group(rows)) {
    const head = g.rows[0]!;
    if (g.number && taken.has(g.number.toLowerCase())) { out.skipped++; continue; }
    const date = importDate(head.date ?? '');
    if (!date) { out.errors.push({ row: g.at, error: `“${(head.date ?? '').slice(0, 20)}” is not a date we can read` }); continue; }
    const name = (head.customer ?? '').trim().slice(0, 150);
    if (!name) { out.errors.push({ row: g.at, error: 'No customer name' }); continue; }
    const customerId = parties.get(name.toLowerCase()) ?? null;
    if (!customerId) { out.errors.push({ row: g.at, error: `“${name.slice(0, 40)}” is not one of your customers yet — import your customers first` }); continue; }

    const made = await perRow(db, g.at, out, async () => {
      const lineInput: Array<{ itemId: string; qty: number; rate: number; taxRate?: number }> = [];
      for (const r of g.rows) {
        const itemName = (r.item ?? '').trim().slice(0, 150);
        if (!itemName) continue;
        const gst = num(r.tax_rate);
        const rate = num(r.rate) ?? 0;
        const item = await findOrMakeItem(db, shopId, items, slabs, itemName, r.hsn ?? '', rate, gst);
        if (item.made) out.added++;
        lineInput.push({ itemId: item.id, qty: num(r.qty) ?? 1, rate: r2(rate), ...(gst !== null ? { taxRate: gst } : {}) });
      }
      if (!lineInput.length) throw new Error('No items on this order');
      const withGst = g.rows.some((r) => (num(r.tax_rate) ?? 0) > 0);
      const expiry = head.expiry_date ? importDate(head.expiry_date) : null;
      const body = {
        customerId, date, expiryDate: expiry && expiry >= date ? expiry : date, withGst,
        status: 'Accepted' as const, notes: (head.notes ?? '').trim().slice(0, 2000), kind: 'order' as const,
        lines: lineInput.map((l) => ({ ...l, tier: 'SP1' as const, discount: 0 })),
      };
      const t = await soTotals(db, shopId, body);
      const number = g.number.slice(0, 40) || (await soNumber(db, shopId, 'order', date));
      return one(
        db,
        `INSERT INTO sales_orders (shop_id, kind, number, customer_id, date, expiry_date, lines, with_gst, status, notes, total, created_by)
         VALUES ($1,'order',$2,$3,$4,$5,$6,$7,'Accepted',$8,$9,$10) RETURNING id`,
        [shopId, number, customerId, date, body.expiryDate, JSON.stringify(t.lines), t.withGst, body.notes, t.total, userId],
      );
    });
    if (made) { out.created++; if (g.number) taken.add(g.number.toLowerCase()); }
  }
  return out;
}

/** Orders placed with suppliers but not yet received. Nothing here touches stock: the goods have not arrived. */
export async function importPurchaseOrders(db: Db, req: Request | null, shopId: string, userId: string | null, rows: ImportRow[]): Promise<DocImportResult> {
  const { buildPurchaseLines, purchaseTotals } = await import('../routes/shop/purchasing');
  const { primaryBranchId } = await import('./common');
  const { seriesNumber } = await import('./financialYear');
  const out = blank();
  const { parties, items, slabs } = await partyAndItems(db, shopId, 'vendors');
  const taken = new Set((await many(db, 'SELECT lower(number) AS n FROM purchase_orders WHERE shop_id = $1', [shopId])).map((r) => r.n as string));
  const branchId = await primaryBranchId(db, shopId);

  for (const g of group(rows)) {
    const head = g.rows[0]!;
    if (g.number && taken.has(g.number.toLowerCase())) { out.skipped++; continue; }
    const date = importDate(head.date ?? '');
    if (!date) { out.errors.push({ row: g.at, error: `“${(head.date ?? '').slice(0, 20)}” is not a date we can read` }); continue; }
    const name = (head.vendor ?? '').trim().slice(0, 150);
    if (!name) { out.errors.push({ row: g.at, error: 'No supplier name' }); continue; }

    const made = await perRow(db, g.at, out, async () => {
      let vendorId = parties.get(name.toLowerCase()) ?? null;
      if (!vendorId) {
        const v = await one(db, 'INSERT INTO vendors (shop_id, name, gstin, phone, email, state) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [shopId, name, '', '', '', '']);
        vendorId = v!.id as string;
        parties.set(name.toLowerCase(), vendorId);
        out.added++;
      }
      const lineInput: Array<{ itemId: string; qty: number; rate: number; taxRate?: number }> = [];
      for (const r of g.rows) {
        const itemName = (r.item ?? '').trim().slice(0, 150);
        if (!itemName) continue;
        const gst = num(r.tax_rate);
        const rate = num(r.rate) ?? 0;
        const item = await findOrMakeItem(db, shopId, items, slabs, itemName, r.hsn ?? '', rate, gst);
        if (item.made) out.added++;
        lineInput.push({ itemId: item.id, qty: num(r.qty) ?? 1, rate: r2(rate), ...(gst !== null ? { taxRate: gst } : {}) });
      }
      if (!lineInput.length) throw new Error('No items on this order');
      const lines = await buildPurchaseLines(db, shopId, lineInput);
      const t = purchaseTotals(lines);
      const expected = head.expected_date ? importDate(head.expected_date) : null;
      const number = g.number.slice(0, 40) || (await seriesNumber(db, shopId, 'po', 'PO', date));
      return one(
        db,
        `INSERT INTO purchase_orders (shop_id, number, vendor_id, branch_id, date, expected_date, lines, status, sub_total, tax_total, total, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'Issued',$8,$9,$10,$11,$12) RETURNING id`,
        [shopId, number, vendorId, branchId, date, expected && expected >= date ? expected : null, JSON.stringify(lines), t.sub, t.tax, t.total, (head.notes ?? '').trim().slice(0, 1000), userId],
      );
    });
    if (made) { out.created++; if (g.number) taken.add(g.number.toLowerCase()); }
  }
  void req;
  return out;
}

/**
 * Journal vouchers.
 *
 * Rows sharing a voucher number become one entry, and it must balance: a voucher whose debits and credits
 * differ is reported with both totals rather than posted, because a half-posted journal is worse than none.
 * Accounts are matched against the chart by name or code and are never created from a sheet -- a typo
 * inventing "Sundry Dabtors" would quietly fork the books.
 */
export async function importJournals(db: Db, req: Request | null, shopId: string, userId: string | null, userName: string, rows: ImportRow[]): Promise<DocImportResult> {
  const { seriesNumber } = await import('./financialYear');
  const { audit } = await import('../audit');
  const out = blank();
  const coa = await chartOfAccounts(db, shopId);
  const byName = new Map<string, string>();
  for (const a of coa.values()) {
    if (a.archived) continue;
    byName.set(String(a.name).trim().toLowerCase(), a.key);
    if (a.code) byName.set(String(a.code).trim().toLowerCase(), a.key);
  }
  const taken = new Set((await many(db, "SELECT lower(reference) AS n FROM journals WHERE shop_id = $1 AND coalesce(reference, '') <> ''", [shopId])).map((r) => r.n as string));

  for (const g of group(rows)) {
    const head = g.rows[0]!;
    if (g.number && taken.has(g.number.toLowerCase())) { out.skipped++; continue; }
    const date = importDate(head.date ?? '');
    if (!date) { out.errors.push({ row: g.at, error: `“${(head.date ?? '').slice(0, 20)}” is not a date we can read` }); continue; }

    const lines: Array<{ account: string; debit: number; credit: number; description: string }> = [];
    let bad = false;
    for (const r of g.rows) {
      const account = (r.account ?? '').trim();
      if (!account) { out.errors.push({ row: g.at, error: 'A line with no account' }); bad = true; break; }
      const key = byName.get(account.toLowerCase());
      if (!key) { out.errors.push({ row: g.at, error: `“${account.slice(0, 40)}” is not an account in your chart of accounts` }); bad = true; break; }
      const debit = r2(Math.max(0, num(r.debit) ?? 0));
      const credit = r2(Math.max(0, num(r.credit) ?? 0));
      if (debit && credit) { out.errors.push({ row: g.at, error: `“${account.slice(0, 40)}” has both a debit and a credit; a line is one or the other` }); bad = true; break; }
      if (!debit && !credit) continue;
      lines.push({ account: key, debit, credit, description: (r.notes ?? '').trim().slice(0, 200) });
    }
    if (bad) continue;
    if (lines.length < 2) { out.errors.push({ row: g.at, error: 'A journal needs at least two lines with amounts' }); continue; }
    const dr = r2(lines.reduce((s, l) => s + l.debit, 0));
    const cr = r2(lines.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(dr - cr) > 0.004) { out.errors.push({ row: g.at, error: `This voucher does not balance: debits ₹${dr.toFixed(2)} against credits ₹${cr.toFixed(2)}` }); continue; }

    const made = await perRow(db, g.at, out, async () => {
      const number = await seriesNumber(db, shopId, 'journal', 'JV', date);
      const j = await one(
        db,
        'INSERT INTO journals (shop_id, number, date, reference, notes, lines, total, created_by, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
        [shopId, number, date, g.number.slice(0, 60), (head.notes ?? '').trim().slice(0, 500), JSON.stringify(lines), dr, userId, userName],
      );
      if (req) await audit(db, req, shopId, 'create', 'journal', j!.id as string, { number, total: dr, imported: true });
      return j;
    });
    if (made) { out.created++; if (g.number) taken.add(g.number.toLowerCase()); }
  }
  return out;
}

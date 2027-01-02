/**
 * Bringing a shop's past sales in from whatever they used before.
 *
 * Every package exports a sales register the same way: one row per line of a bill, with the bill's number
 * repeated down the rows. Tally's Sales Register, Vyapar's "Sale" sheet and Zoho's Invoice.csv all look like
 * that, so rows that share an invoice number become one invoice here, in the order they appear.
 *
 * What an imported bill is, and what it is not. It is a record of something that already happened, so:
 *
 *  - it keeps the shop's OWN invoice number and date, because that is what their customer, their CA and the
 *    GST return already have. A number that clashes with one already in Corpus360 is refused rather than
 *    quietly renumbered, since two bills with one number is the worst outcome of the three;
 *  - it moves no stock. A shop imports its opening stock as it is TODAY, which is already net of these sales;
 *    deducting them again would leave every item short by a year of trading;
 *  - it takes no invoice number out of the live series, so the next bill the shop writes carries on exactly
 *    where their counter is set.
 *
 * Customers and items that the file names but the shop does not have yet are created, because a sales register
 * is usually the first thing a shop imports and refusing 400 rows for a missing item helps nobody. Both are
 * matched on name, case-insensitively, and both are counted in the result so the owner can see what happened.
 */
import crypto from 'node:crypto';
import type { Request } from 'express';
import { many, one, type Db } from '../db';
import { audit } from '../audit';
import { badRequest } from '../http';
import { getOrg, platformConfig, primaryBranchId } from './common';
import { adjustLines, buildLines, customerSnapshot, taxTreatment, type LineInput } from './documents';
import { computeTotals } from '../../../shared/calc';
import { fyLabel } from '../../../shared/fy';
import { GSTIN_RE, INDIAN_STATES, isInterState, stateFromCode } from '../../../shared/gst';
import { cleanNumber } from '../../../shared/columnMap';
import { insertCustomer } from '../routes/shop/sales';
import { fromSerial } from '../../../shared/xlsxRead';

export interface ImportRow { [k: string]: string }
export interface InvoiceImportResult {
  created: number; skipped: number; lines: number;
  customersAdded: number; itemsAdded: number;
  errors: Array<{ row: number; error: string }>; warnings: string[];
}

/** A real day on the calendar, written the one way there is no arguing about. */
function validIso(y: number, m: number, d: number): string | null {
  if (!(y >= 1900 && y <= 2200) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
  const at = new Date(Date.UTC(y, m - 1, d));
  // Rolls over for a day the month does not have, such as 31 February.
  if (at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * 2026-04-01, 01/04/2026, 01-04-26, 1 Apr 2026 — the four ways Indian software writes a date. Also 20260401, and
 * one that is not writing at all: a bare number like 45517, which is how Excel stores a date internally. A sheet
 * exported by a tool that did not mark the column as a date arrives with the raw numbers in it, and a shop's whole
 * year of invoices was being refused row by row over it.
 *
 * Anything else is refused rather than guessed at. A date is not a field to be creative with: an invoice filed in
 * the wrong year is a GST return filed wrong, and the shop would have no way of knowing.
 */
export function importDate(raw: string): string | null {
  const s = (raw ?? '').trim();
  if (!s) return null;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (iso) return validIso(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const dmy = /^(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{2}|\d{4})$/.exec(s);
  if (dmy) {
    const y = dmy[3]!.length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    return validIso(y, Number(dmy[2]), Number(dmy[1]));
  }

  // 20260401, which some accounting exports write.
  const packed = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (packed) return validIso(Number(packed[1]), Number(packed[2]), Number(packed[3]));

  /*
   * A bare number. Either Excel's day number, or a mistake. Day numbers are bounded to 1954-2064 on purpose: a
   * lone "2024" in a date column is a mistake to report, not a date in 1905. Every other bare number is refused,
   * because the alternative -- what Date.parse does with "12" -- is to call it December 2001 and say nothing.
   */
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    return n >= 20_000 && n <= 60_000 ? fromSerial(n) : null;
  }

  // Worded dates: 1 Apr 2026, April 1 2026. These must name a month, so they cannot be a number in disguise.
  if (!/[a-z]/i.test(s)) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  return validIso(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** Rows that belong to one bill, in the order the file has them. */
function group(rows: ImportRow[]): Array<{ number: string; rows: Array<{ r: ImportRow; line: number }> }> {
  const out: Array<{ number: string; rows: Array<{ r: ImportRow; line: number }> }> = [];
  const byNumber = new Map<string, number>();
  for (const [i, r] of rows.entries()) {
    const number = (r.number ?? '').trim();
    // No number means we cannot tell two bills apart, so each row stands alone rather than risk merging the
    // sales of two different customers into one document.
    if (!number) { out.push({ number: '', rows: [{ r, line: i + 2 }] }); continue; }
    const at = byNumber.get(number.toLowerCase());
    if (at === undefined) { byNumber.set(number.toLowerCase(), out.length); out.push({ number, rows: [{ r, line: i + 2 }] }); }
    else out[at]!.rows.push({ r, line: i + 2 });
  }
  return out;
}

export async function importInvoices(db: Db, req: Request | null, shopId: string, userId: string | null, rows: ImportRow[]): Promise<InvoiceImportResult> {
  const out: InvoiceImportResult = { created: 0, skipped: 0, lines: 0, customersAdded: 0, itemsAdded: 0, errors: [], warnings: [] };
  const org = await getOrg(db, shopId);
  const cfg = await platformConfig(db);
  const branchId = await primaryBranchId(db, shopId);

  const customers = new Map<string, string>();
  for (const c of await many(db, 'SELECT id, lower(name) AS n, lower(company_name) AS co FROM customers WHERE shop_id = $1', [shopId])) {
    customers.set(c.n as string, c.id as string);
    if (c.co) customers.set(c.co as string, c.id as string);
  }
  const items = new Map<string, { id: string; taxRate: number }>();
  for (const i of await many(db, `SELECT i.id, lower(i.name) AS n, s.rate FROM items i LEFT JOIN tax_slabs s ON s.id = i.tax_slab_id
      WHERE i.shop_id = $1 AND NOT i.archived AND NOT i.is_group`, [shopId])) {
    items.set(i.n as string, { id: i.id as string, taxRate: Number(i.rate ?? 0) });
  }
  const slabs = await many(db, 'SELECT id, rate FROM tax_slabs WHERE active ORDER BY rate');
  const taken = new Set((await many(db, 'SELECT lower(number) AS n FROM invoices WHERE shop_id = $1 AND number IS NOT NULL', [shopId])).map((r) => r.n as string));

  // Bills the file gave no number for, so we had to invent one. The warning at the end turns on this.
  let autoNumbered = 0;

  for (const g of group(rows)) {
    const head = g.rows[0]!;
    const at = head.line;
    try {
      if (g.number && taken.has(g.number.toLowerCase())) { out.skipped++; continue; }
      const date = importDate(head.r.date ?? '');
      if (!date) { out.errors.push({ row: at, error: `“${(head.r.date ?? '').slice(0, 20)}” is not a date we can read` }); continue; }

      const name = (head.r.customer ?? '').trim().slice(0, 150);
      if (!name) { out.errors.push({ row: at, error: 'No customer name' }); continue; }
      let customerId = customers.get(name.toLowerCase()) ?? null;
      if (!customerId) {
        let gstin = (head.r.customer_gstin ?? '').replace(/\s/g, '').toUpperCase();
        if (gstin && !GSTIN_RE.test(gstin)) { out.warnings.push(`${name}: “${gstin}” isn’t a valid GSTIN, the customer was added without it`); gstin = ''; }
        const state = INDIAN_STATES.find((x) => x.toLowerCase() === (head.r.customer_state ?? '').trim().toLowerCase())
          ?? (gstin ? stateFromCode(gstin.slice(0, 2)) : '') ?? org.state;
        const c = await insertCustomer(db, shopId, {
          type: gstin ? 'Business' : 'Individual', name, companyName: gstin ? name : '', gstin, email: '', phone: '',
          state, address: '', tier: 'SP1',
        }, org.state);
        customerId = (c as { id: string }).id;
        customers.set(name.toLowerCase(), customerId);
        out.customersAdded++;
      }

      const lines: LineInput[] = [];
      for (const { r, line } of g.rows) {
        const item = (r.item ?? '').trim().slice(0, 200);
        if (!item) { out.errors.push({ row: line, error: 'No item name' }); continue; }
        const rate = cleanNumber(r.rate);
        if (!Number.isFinite(rate) || rate < 0) { out.errors.push({ row: line, error: 'No rate on this line' }); continue; }
        const qty = cleanNumber(r.qty);
        /*
         * A blank quantity means one, which is the usual shorthand. A negative one means something else: the
         * sheet is writing a return or a credit, which does not belong on a sales invoice. Saying so beats
         * quietly billing the customer for one of them.
         */
        if (Number.isFinite(qty) && qty < 0) { out.errors.push({ row: line, error: `“${(r.qty ?? '').slice(0, 20)}” is a negative quantity — a return belongs on a credit note` }); continue; }
        let known = items.get(item.toLowerCase());
        if (!known) {
          const gst = cleanNumber(r.tax_rate);
          const slab = Number.isFinite(gst) && gst >= 0
            ? slabs.reduce((a, b) => (Math.abs(Number(b.rate) - gst) < Math.abs(Number(a.rate) - gst) ? b : a))
            : slabs.find((s) => Number(s.rate) === 18) ?? slabs.at(-1)!;
          const hsn = (r.hsn ?? '').replace(/\D/g, '').slice(0, 8);
          const made = await one(db, `INSERT INTO items (shop_id, type, name, hsn, cost, sp1, sp2, sp3, tax_slab_id, unit, reorder_level)
              VALUES ($1,$2,$3,$4,0,$5,$5,$5,$6,$7,0) RETURNING id`,
          [shopId, hsn.startsWith('99') ? 'Services' : 'Goods', item, hsn, Math.round(rate * 100) / 100, slab.id, hsn.startsWith('99') ? 'job' : 'pcs']);
          known = { id: made!.id as string, taxRate: Number(slab.rate) };
          items.set(item.toLowerCase(), known);
          out.itemsAdded++;
        }
        const disc = cleanNumber(r.discount);
        lines.push({
          itemId: known.id, qty: qty > 0 ? qty : 1, tier: 'SP1', rate: Math.round(rate * 100) / 100,
          discount: Number.isFinite(disc) && disc > 0 && disc <= 100 ? disc : 0,
        });
      }
      if (!lines.length) { out.errors.push({ row: at, error: 'No usable lines on this bill' }); continue; }

      const built = await buildLines(db, shopId, lines, branchId);
      const { snap } = await customerSnapshot(db, shopId, customerId, org.state);
      const { withGst, docType } = taxTreatment(org, built, true);
      const stored = adjustLines(built, {}, withGst);
      const pos = snap.state || org.state;
      const inter = isInterState(org.state, pos);
      const t = computeTotals(stored, withGst, inter, 0);
      // Their own number where the file has one; otherwise a clearly-marked imported number, never one from
      // the live series, so the shop's next real bill is unaffected.
      const number = g.number || `IMPORT/${date.replace(/-/g, '')}/${String(out.created + 1).padStart(4, '0')}`;
      if (!g.number) autoNumbered++;
      if (taken.has(number.toLowerCase())) { out.skipped++; continue; }

      const row = await one(db, `INSERT INTO invoices (shop_id, fy, number, customer_id, customer, date, due_date, branch_id, lines, with_gst, doc_type,
          place_of_supply, inter_state, status, sub_total, discount, tax_total, cgst, sgst, igst, tcs, round_off, total, notes, source,
          public_token, created_by, issued_at)
        VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,'Issued',$13,$14,$15,$16,$17,$18,0,$19,$20,$21,'import',$22,$23, now()) RETURNING id`,
      [shopId, fyLabel(date, cfg.fyStartMonth), number, customerId, JSON.stringify(snap), date, branchId, JSON.stringify(stored), withGst, docType,
        pos, inter, t.subTotal, t.discount, t.taxTotal, t.cgst, t.sgst, t.igst, t.roundOff, t.total,
        (head.r.notes ?? '').trim().slice(0, 2000), crypto.randomBytes(18).toString('hex'), userId]);
      await db.query('INSERT INTO public_links (token, shop_id, invoice_id) SELECT public_token, shop_id, id FROM invoices WHERE id = $1 ON CONFLICT DO NOTHING', [row!.id]);
      taken.add(number.toLowerCase());
      out.created++;
      out.lines += lines.length;
    } catch (e) {
      out.errors.push({ row: at, error: (e as { code?: string }).code === '23505' ? 'That invoice number is already used' : ((e as Error).message || 'Could not save this bill').slice(0, 200) });
    }
  }

  if (out.created) {
    out.warnings.unshift('Imported bills do not move stock: your opening stock is already what is on the shelf today.');
    /*
     * Saying "they keep their own numbers" when they did not is how a tester lost an afternoon: a file whose
     * number column was not recognised imported cleanly, every bill was quietly given an IMPORT/… number, and
     * the payments file that named the real numbers then matched nothing at all -- 967 rows, one useless error
     * each. The number is the thread tying a bill to its payments, its customer's records and the GST return,
     * so replacing it is the single most consequential thing this importer can do silently. It now says so
     * first, in the words of the next thing that will go wrong.
     */
    if (autoNumbered === out.created) {
      out.warnings.unshift('None of these bills had a number we could read, so each was given one like IMPORT/20260401/0001. '
        + 'If your file does have a number column, go back and pick it in the mapping step — otherwise a payments '
        + 'or credit-note file that names the real numbers will not find a single one of these bills.');
    } else if (autoNumbered) {
      out.warnings.unshift(`${autoNumbered} of these bills had no number in the file and were given one like IMPORT/20260401/0001. `
        + 'Payments that name the original numbers will not find those bills.');
    } else {
      out.warnings.push('They keep their own numbers and are not counted in your invoice series, so your next bill carries on as before.');
    }
  }
  if (out.customersAdded) out.warnings.push(`${out.customersAdded} customer${out.customersAdded === 1 ? ' was' : 's were'} added from this file. Add their phone numbers to send bills on WhatsApp.`);
  if (out.itemsAdded) out.warnings.push(`${out.itemsAdded} item${out.itemsAdded === 1 ? ' was' : 's were'} added from this file, with no stock. Check their prices and GST.`);
  if (out.skipped) out.warnings.push(`${out.skipped} bill${out.skipped === 1 ? '' : 's'} already existed with that number and ${out.skipped === 1 ? 'was' : 'were'} left alone.`);
  if (req) await audit(db, req, shopId, 'import', 'invoices', '', { created: out.created, skipped: out.skipped, errors: out.errors.length });
  return out;
}

/** Guards the size of one import, so a 50,000-row register is split rather than timing the request out. */
export function checkInvoiceRows(rows: unknown[]) {
  if (!rows.length) throw badRequest('The file has no rows');
  if (rows.length > 5000) throw badRequest('Import up to 5,000 rows at a time. Split the file by month or by quarter.');
}

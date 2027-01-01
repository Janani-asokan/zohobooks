import { many, one, type Db } from '../db';
import type { InvoiceStatus } from '../../../shared/status';

/**
 * Listing invoices without fetching every invoice ever issued.
 *
 * The list screens show twelve rows at a time but used to download the lot -- `lines` and the customer
 * snapshot included -- which is about 1.7 KB an invoice, so a shop five years in was pulling several
 * megabytes to look at one page of twelve. Filtering, counting and paging therefore happen here, in SQL.
 */

/**
 * The payment status a shop sees, in SQL.
 *
 * This is `invoiceStatus()` from shared/status.ts expressed for Postgres, and the two MUST agree: a row
 * that the list files under Overdue while the invoice screen calls it Paid would be a bug nobody could
 * explain. The test walks every branch of both and compares them, so changing one without the other fails
 * the suite rather than reaching a shop.
 *
 * The balance test reads oddly on purpose. The shared version is `Math.round(bal * 100) / 100 <= 0`, which
 * is true exactly when `bal < 0.005`, so that is what is written here rather than a rounded comparison.
 */
export const PAYMENT_STATUS_SQL = `CASE
  WHEN i.status = 'Draft' THEN 'Draft'
  WHEN i.status = 'Cancelled' THEN 'Void'
  WHEN i.total - i.amount_paid - i.amount_credited < 0.005 THEN 'Paid'
  WHEN i.due_date < $TODAY THEN 'Overdue'
  WHEN i.amount_paid > 0 THEN 'Partially Paid'
  ELSE 'Sent'
END`;

export interface ListFilters {
  /** A payment-status tab, or 'All'. */
  tab: string;
  /** Free text over the number and the customer's name, company, code and GSTIN. */
  q: string;
  fy: string;
  branch: string;
  /** 'gst', 'all', or anything else for net (no tax). */
  mode: string;
  /** Only invoices actually issued -- what the dashboard means by recent sales, drafts and voids excluded. */
  issuedOnly: boolean;
  limit: number;
  offset: number;
}

export interface InvoiceListRow {
  id: string; number: string | null; fy: string; customerId: string; date: string; dueDate: string;
  branchId: string | null; status: string; paymentStatus: InvoiceStatus; withGst: boolean; docType: string;
  total: number; amountPaid: number; amountCredited: number; balance: number; subTotal: number; taxTotal: number;
  publicToken: string | null; source: string | null;
  /** Only the parts of the customer a list row shows: enough to print it and send a reminder. */
  customer: { name: string; companyName: string; customId: string; gstin: string; phone: string; email: string };
}

export interface InvoiceListPage {
  rows: InvoiceListRow[];
  /** Invoices matching the filters, which is what the pager counts. */
  total: number;
  /**
   * Per-status count and money across every invoice the shop has, ignoring the filters -- which is what the
   * tab badges and the three figures above the list have always shown. `paid` is what has come in against
   * those invoices; `balance` is what is still owed on them.
   */
  byStatus: Record<string, { count: number; paid: number; balance: number }>;
  /** Every invoice the shop has, which is the All tab's badge. */
  allCount: number;
  /** Financial years the shop has invoices in, newest first, for the year filter. */
  fys: string[];
}

const TABS = ['Draft', 'Sent', 'Partially Paid', 'Paid', 'Overdue', 'Void'] as const;

/**
 * The WHERE clause and its values, built from whichever filters the screen has set.
 *
 * Today's date is bound only if something in this particular query actually needs it -- Postgres rejects a
 * statement handed a parameter it never mentions, so the count query, which usually needs no status rule,
 * must not be given one.
 */
function where(
  shopId: string, today: string,
  f: Pick<ListFilters, 'tab' | 'q' | 'fy' | 'branch' | 'mode' | 'issuedOnly'>,
  statusInSelect = false,
) {
  const vals: unknown[] = [shopId];
  const parts = ['i.shop_id = $1'];
  const add = (v: unknown) => '$' + vals.push(v);
  let todayAt: string | null = null;
  const status = () => {
    todayAt ??= add(today);
    return PAYMENT_STATUS_SQL.replace('$TODAY', todayAt);
  };
  if (f.tab && f.tab !== 'All') parts.push(status() + ' = ' + add(f.tab));
  if (f.fy && f.fy !== 'all') parts.push('i.fy = ' + add(f.fy));
  if (f.branch && f.branch !== 'all') parts.push('i.branch_id = ' + add(f.branch));
  if (f.issuedOnly) parts.push("i.status = 'Issued'");
  // The screen's select says 'net' for the untaxed option; anything but 'gst' and 'all' has always meant
  // "no tax on it", so that reading is kept rather than made stricter here.
  if (f.mode === 'gst') parts.push('i.with_gst');
  else if (f.mode && f.mode !== 'all') parts.push('NOT i.with_gst');
  const q = f.q.trim();
  if (q) {
    // The same five fields the screen searched in the browser, so a search finds what it always found.
    const p = add('%' + q.toLowerCase() + '%');
    parts.push(
      '(lower(coalesce(i.number, \'draft\')) LIKE ' + p
      + ' OR lower(coalesce(i.customer->>\'name\', \'\')) LIKE ' + p
      + ' OR lower(coalesce(i.customer->>\'companyName\', \'\')) LIKE ' + p
      + ' OR lower(coalesce(i.customer->>\'customId\', \'\')) LIKE ' + p
      + ' OR lower(coalesce(i.customer->>\'gstin\', \'\')) LIKE ' + p + ')',
    );
  }
  // The rows query prints the status as a column even when no tab is chosen, so it needs today either way.
  const selectStatus = statusInSelect ? status() : '';
  return { sql: parts.join(' AND '), vals, selectStatus };
}

const row = (r: any): InvoiceListRow => ({
  id: r.id, number: r.number, fy: r.fy, customerId: r.customer_id, date: r.date, dueDate: r.due_date,
  branchId: r.branch_id, status: r.status, paymentStatus: r.payment_status, withGst: r.with_gst,
  docType: r.doc_type, total: Number(r.total), amountPaid: Number(r.amount_paid),
  amountCredited: Number(r.amount_credited),
  balance: Math.round((Number(r.total) - Number(r.amount_paid) - Number(r.amount_credited)) * 100) / 100,
  subTotal: Number(r.sub_total), taxTotal: Number(r.tax_total),
  // A draft has no shareable link, matching serializeInvoice.
  publicToken: r.status === 'Issued' ? r.public_token : null,
  source: r.source ?? null,
  customer: {
    name: r.customer?.name ?? '', companyName: r.customer?.companyName ?? '', customId: r.customer?.customId ?? '',
    gstin: r.customer?.gstin ?? '', phone: r.customer?.phone ?? '', email: r.customer?.email ?? '',
  },
});

/** One page of the invoice list, with the totals the screen puts above it. */
export async function invoiceListPage(db: Db, shopId: string, today: string, f: ListFilters): Promise<InvoiceListPage> {
  const page = where(shopId, today, f, true);
  const tally = where(shopId, today, f);
  const status = PAYMENT_STATUS_SQL.replace('$TODAY', '$2');
  // A screen asks for twelve; an export asks for the lot, which is what it is for. Still bounded.
  const limit = Math.min(Math.max(f.limit, 1), 5000);
  const offset = Math.max(f.offset, 0);

  const rows = await many(
    db,
    `SELECT i.id, i.number, i.fy, i.customer_id, i.customer, i.date, i.due_date, i.branch_id, i.status,
            i.with_gst, i.doc_type, i.total, i.amount_paid, i.amount_credited, i.sub_total, i.tax_total, i.public_token,
            i.source, ${page.selectStatus} AS payment_status
       FROM invoices i WHERE ${page.sql}
      ORDER BY i.date DESC, i.created_at DESC
      LIMIT ${limit} OFFSET ${offset}`,
    page.vals,
  );
  const count = await one(db, `SELECT count(*)::int AS n FROM invoices i WHERE ${tally.sql}`, tally.vals);

  /*
   * The tab badges and the money above the list have always counted every invoice the shop has, not the
   * ones matching the current search, so they are asked for separately and without the filters.
   */
  const tallies = await many(
    db,
    `SELECT ${status} AS payment_status, count(*)::int AS n,
            coalesce(sum(greatest(i.amount_paid, 0)), 0) AS paid,
            coalesce(sum(greatest(i.total - i.amount_paid - i.amount_credited, 0)), 0) AS balance
       FROM invoices i WHERE i.shop_id = $1 GROUP BY 1`,
    [shopId, today],
  );
  const byStatus: Record<string, { count: number; paid: number; balance: number }> = {};
  for (const t of TABS) byStatus[t] = { count: 0, paid: 0, balance: 0 };
  let allCount = 0;
  for (const t of tallies) {
    byStatus[t.payment_status as string] = { count: t.n as number, paid: Number(t.paid), balance: Number(t.balance) };
    allCount += t.n as number;
  }

  return {
    rows: rows.map(row),
    total: count!.n as number,
    byStatus,
    allCount,
    fys: await invoiceYears(db, shopId),
  };
}

/** Financial years the shop has invoices in, newest first. Reports needs only this, not every invoice. */
export async function invoiceYears(db: Db, shopId: string): Promise<string[]> {
  return (await many(db, 'SELECT DISTINCT fy FROM invoices WHERE shop_id = $1 ORDER BY fy DESC', [shopId])).map((r) => r.fy as string);
}

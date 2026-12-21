import type { Db } from '../db';
import { one, query } from '../db';
import { htmlPdf } from './pdf';
import { sendMail } from '../mailer';
import { stateFromCode, stateCode } from '../../../shared/gst';
import { amountInWords } from '../../../shared/amountWords';
import { LICENSE_GST_RATE, SELLER_STATE_CODE } from '../../../shared/licenseTax';
import { featureByKey } from '../../../shared/features';
import { invoicingReady, seller, type Seller } from './sellerIdentity';

export { invoicingReady } from './sellerIdentity';

/**
 * The GST tax invoice a shop gets for its own subscription -- us billing them, not them billing a customer.
 * The Delivery policy promises one within 24 hours of payment, by email and from Settings -> Billing.
 */

/**
 * Indian financial year, April to March: a payment on 31 March 2027 belongs to 2026-27, one a day later to 2027-28.
 * Invoice numbers restart each year, which is why the year is part of the number.
 */
export function financialYear(d: Date): string {
  const y = d.getFullYear();
  const start = d.getMonth() >= 3 ? y : y - 1; // months are 0-based; March is 2
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/**
 * Hands out the next invoice number for the financial year. The counter row is locked by the UPSERT itself, so
 * two payments settling at the same instant get consecutive numbers instead of the same one.
 */
export async function nextInvoiceNo(db: Db, when: Date): Promise<string> {
  const fy = financialYear(when);
  const row = await one<{ last_no: number }>(
    db,
    `INSERT INTO license_invoice_counters (fy, last_no) VALUES ($1, 1)
     ON CONFLICT (fy) DO UPDATE SET last_no = license_invoice_counters.last_no + 1
     RETURNING last_no`,
    [fy],
  );
  return `CL/${fy}/${String(row!.last_no).padStart(4, '0')}`;
}

/**
 * Gives a paid row its invoice number, once. Called in the same transaction that marks the payment paid, so a
 * payment is never left paid-but-uninvoiced, and a replayed webhook cannot raise a second invoice for it.
 */
export async function assignInvoiceNo(db: Db, paymentId: string): Promise<string | null> {
  if (!await invoicingReady()) return null;
  const cur = await one<{ invoice_no: string | null }>(db, 'SELECT invoice_no FROM subscription_payments WHERE id = $1 FOR UPDATE', [paymentId]);
  if (!cur) return null;
  if (cur.invoice_no) return cur.invoice_no;
  const no = await nextInvoiceNo(db, new Date());
  await db.query('UPDATE subscription_payments SET invoice_no = $2, invoiced_at = now() WHERE id = $1', [paymentId, no]);
  return no;
}

export interface InvoiceData {
  invoiceNo: string;
  /** 'license' for a subscription renewal, 'addon' for one add-on bought on its own. */
  kind: 'license' | 'addon';
  invoiceDate: Date;
  reference: string;
  planName: string;
  years: number;
  base: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  placeOfSupply: string;
  placeOfSupplyName: string;
  interState: boolean;
  buyer: { name: string; legalName: string; gstin: string; address: string; state: string; email: string };
  /**
   * Who we were when this invoice was raised. Carried on the data rather than read inside the renderer, so
   * re-rendering an old invoice cannot quietly restamp it with a GSTIN or an address we only have today.
   */
  seller: Seller;
}

/** Everything the document shows, read back from the payment row rather than recomputed from today's prices. */
export async function invoiceData(shopId: string, paymentId: string): Promise<InvoiceData | null> {
  const [p] = await query(
    `SELECT sp.*, pl.name AS plan_name FROM subscription_payments sp JOIN plans pl ON pl.id = sp.plan_id
     WHERE sp.id = $1 AND sp.shop_id = $2`,
    [paymentId, shopId],
  );
  if (!p || p.status !== 'paid' || !p.invoice_no) return null;
  const [org] = await query('SELECT company_name, legal_name, gstin, address, state, email FROM organizations WHERE shop_id = $1', [shopId]);
  const [shop] = await query('SELECT name FROM shops WHERE id = $1', [shopId]);

  const base = Number(p.amount);
  const tax = Number(p.tax_amount ?? 0);
  // The split is taken from the place of supply recorded when the order was made, not from where the shop is
  // today: an invoice must keep saying what it said when it was raised.
  const me = await seller();
  const pos = String(p.place_of_supply ?? '') || stateCode(String(org?.state ?? ''));
  const interState = !!pos && pos !== SELLER_STATE_CODE;
  const half = Math.round((tax / 2) * 100) / 100;
  return {
    seller: me,
    invoiceNo: p.invoice_no,
    kind: (p.kind ?? 'license') === 'addon' ? 'addon' : 'license',
    invoiceDate: new Date(p.invoiced_at ?? p.paid_at ?? p.created_at),
    reference: String(p.reference ?? ''),
    // An add-on invoice has to name the add-on, not the shop's subscription plan.
    planName: (p.kind ?? 'license') === 'addon'
      ? [featureByKey(String(p.feature_key))?.name ?? String(p.feature_key), featureByKey(String(p.feature_key))?.levels.find((l) => l.key === p.feature_level)?.name]
        .filter(Boolean).join(' · ')
      : String(p.plan_name),
    years: Number(p.years),
    base,
    cgst: interState ? 0 : half,
    sgst: interState ? 0 : Math.round((tax - half) * 100) / 100,
    igst: interState ? tax : 0,
    total: Math.round((base + tax) * 100) / 100,
    placeOfSupply: pos,
    placeOfSupplyName: stateFromCode(pos) || String(org?.state ?? ''),
    interState,
    buyer: {
      name: String(org?.company_name || shop?.name || 'Customer'),
      legalName: String(org?.legal_name ?? ''),
      gstin: String(org?.gstin ?? ''),
      address: String(org?.address ?? ''),
      state: String(org?.state ?? ''),
      email: String(org?.email ?? ''),
    },
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const rs = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
/**
 * Addresses run over several lines. A shop types real line breaks, but ours comes from an environment variable,
 * which cannot hold one -- so a literal \n in the value breaks the line too.
 */
const lines = (s: string) => esc(s).split(/\r?\n|\\n/).map((l) => l.trim()).filter(Boolean).join('<br>');

/** The invoice as one self-contained page -- no scripts, no external files, so it renders offline. */
export function invoiceHtml(d: InvoiceData): string {
  const s = d.seller;
  const pct = Math.round(LICENSE_GST_RATE * 100);
  const taxRows = d.interState
    ? `<tr><td>IGST</td><td class="n">${pct}%</td><td class="n">${rs(d.igst)}</td></tr>`
    : `<tr><td>CGST</td><td class="n">${pct / 2}%</td><td class="n">${rs(d.cgst)}</td></tr>
       <tr><td>SGST</td><td class="n">${pct / 2}%</td><td class="n">${rs(d.sgst)}</td></tr>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Tax invoice ${esc(d.invoiceNo)}</title>
<style>
  * { box-sizing: border-box; }
  body { font: 12px/1.5 -apple-system, "Segoe UI", Roboto, sans-serif; color: #111; margin: 0; }
  h1 { font-size: 17px; margin: 0 0 2px; letter-spacing: .02em; }
  .muted { color: #666; }
  .small { font-size: 10.5px; }
  .head { display: flex; justify-content: space-between; gap: 24px; border-bottom: 2px solid #111; padding-bottom: 12px; }
  .title { text-align: right; }
  .title .tag { font-size: 15px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; }
  .parties { display: flex; gap: 24px; margin: 16px 0; }
  .parties > div { flex: 1; }
  .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: .08em; color: #777; margin-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { padding: 7px 8px; border-bottom: 1px solid #e4e4e4; text-align: left; vertical-align: top; }
  th { background: #f6f6f6; font-size: 10px; text-transform: uppercase; letter-spacing: .06em; color: #555; }
  .n { text-align: right; white-space: nowrap; }
  .totals { width: 58%; margin-left: auto; margin-top: 10px; }
  .totals td { border: none; padding: 4px 8px; }
  .totals .grand td { border-top: 2px solid #111; font-weight: 700; font-size: 13px; padding-top: 8px; }
  .words { margin-top: 14px; padding: 8px 10px; background: #f6f6f6; }
  .foot { margin-top: 24px; display: flex; justify-content: space-between; gap: 24px; align-items: flex-end; }
  .sign { text-align: right; }
  .sign .rule { margin-top: 38px; border-top: 1px solid #999; padding-top: 4px; }
</style></head>
<body>
  <div class="head">
    <div>
      <h1>${esc(s.legalName)}</h1>
      <div class="muted small">${lines(s.address)}</div>
      <div class="small" style="margin-top:6px"><strong>GSTIN:</strong> ${esc(s.gstin)} &nbsp; <strong>State:</strong> ${esc(s.state)} (${esc(SELLER_STATE_CODE)})</div>
      ${s.cin ? `<div class="small muted">CIN: ${esc(s.cin)}</div>` : ''}
      <div class="small muted">${esc(s.email)}${s.phone ? ` · ${esc(s.phone)}` : ''}</div>
    </div>
    <div class="title">
      <div class="tag">Tax Invoice</div>
      <div class="small muted" style="margin-top:8px">Invoice no.</div>
      <div><strong>${esc(d.invoiceNo)}</strong></div>
      <div class="small muted" style="margin-top:6px">Date</div>
      <div><strong>${day(d.invoiceDate)}</strong></div>
    </div>
  </div>

  <div class="parties">
    <div>
      <div class="lbl">Billed to</div>
      <div><strong>${esc(d.buyer.legalName || d.buyer.name)}</strong></div>
      ${d.buyer.legalName && d.buyer.name !== d.buyer.legalName ? `<div class="small muted">${esc(d.buyer.name)}</div>` : ''}
      ${d.buyer.address ? `<div class="small muted">${lines(d.buyer.address)}</div>` : ''}
      <div class="small" style="margin-top:6px">${d.buyer.gstin ? `<strong>GSTIN:</strong> ${esc(d.buyer.gstin)}` : '<span class="muted">Unregistered</span>'}</div>
    </div>
    <div>
      <div class="lbl">Supply</div>
      <table class="small" style="margin:0">
        <tr><td style="border:none;padding:2px 0" class="muted">Place of supply</td><td style="border:none;padding:2px 0">${esc(d.placeOfSupplyName)}${d.placeOfSupply ? ` (${esc(d.placeOfSupply)})` : ''}</td></tr>
        <tr><td style="border:none;padding:2px 0" class="muted">Reverse charge</td><td style="border:none;padding:2px 0">No</td></tr>
        ${d.reference ? `<tr><td style="border:none;padding:2px 0" class="muted">Payment ref.</td><td style="border:none;padding:2px 0">${esc(d.reference)}</td></tr>` : ''}
      </table>
    </div>
  </div>

  <table>
    <thead><tr><th>Description</th><th>SAC</th><th class="n">Taxable value</th></tr></thead>
    <tbody>
      <tr>
        <td>${d.kind === 'addon' ? `Corpus360 Lite add-on — ${esc(d.planName)}` : `Corpus360 Lite subscription — ${esc(d.planName)} plan`}<div class="small muted">${d.kind === 'addon' ? 'Add-on' : 'Licence'} for ${d.years} year${d.years > 1 ? 's' : ''}</div></td>
        <td>${esc(s.sac)}</td>
        <td class="n">${rs(d.base)}</td>
      </tr>
    </tbody>
  </table>

  <table class="totals">
    <tr><td>Taxable value</td><td class="n"></td><td class="n">${rs(d.base)}</td></tr>
    ${taxRows}
    <tr class="grand"><td>Total</td><td class="n"></td><td class="n">${rs(d.total)}</td></tr>
  </table>

  <div class="words small"><strong>Amount in words:</strong> ${esc(amountInWords(d.total))}</div>

  <div class="foot">
    <div class="small muted" style="max-width:52%">
      Paid in full — this invoice is issued against a settled payment and no amount is due.
      Fees, renewals and taxes are governed by the Subscription &amp; Billing Policy at corpus360lite.com.
    </div>
    <div class="sign small">
      <div>For <strong>${esc(s.legalName)}</strong></div>
      <div class="rule muted">Authorised signatory</div>
      <div class="muted" style="margin-top:6px">Computer-generated; valid without a signature.</div>
    </div>
  </div>
</body></html>`;
}

/** The invoice as a PDF, ready to download or attach to an email. */
export async function invoicePdfFor(shopId: string, paymentId: string): Promise<{ fileName: string; pdf: Buffer } | null> {
  const d = await invoiceData(shopId, paymentId);
  if (!d) return null;
  return { fileName: `Tax-invoice-${d.invoiceNo.replace(/\//g, '-')}.pdf`, pdf: await htmlPdf(invoiceHtml(d)) };
}

/**
 * Emails the invoice to the shop, as the Delivery policy promises. Never throws: a payment has already gone
 * through by the time this runs, and a mail or renderer problem must not turn a successful payment into an error.
 * The invoice stays downloadable from Settings -> Billing either way.
 */
export async function emailLicenseInvoice(shopId: string, paymentId: string): Promise<boolean> {
  try {
    if (!await invoicingReady()) return false;
    const d = await invoiceData(shopId, paymentId);
    if (!d) return false;
    const to = d.buyer.email || (await query('SELECT email FROM users WHERE shop_id = $1 AND role = $2 ORDER BY created_at LIMIT 1', [shopId, 'owner']))[0]?.email;
    if (!to) return false;
    const file = await invoicePdfFor(shopId, paymentId);
    const term = `${d.planName}${d.kind === 'addon' ? '' : ' plan'} · ${d.years} year${d.years > 1 ? 's' : ''}`;
    return await sendMail({
      to,
      shopId,
      kind: 'license_invoice',
      subject: `Tax invoice ${d.invoiceNo} · Corpus360 Lite`,
      text: `Thank you for your payment.\n\nTax invoice ${d.invoiceNo} for your Corpus360 Lite subscription (${term}) is attached, and is also available any time from Settings → Billing.\n\nTotal paid: ₹${d.total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}\n\n${d.seller.legalName}`,
      html: `<p>Thank you for your payment.</p><p>Tax invoice <strong>${esc(d.invoiceNo)}</strong> for your Corpus360 Lite subscription (${esc(term)}) is attached, and is also available any time from <strong>Settings → Billing</strong>.</p><p>Total paid: <strong>${rs(d.total)}</strong></p><p>${esc(d.seller.legalName)}</p>`,
      attachments: file ? [{ filename: file.fileName, content: file.pdf, contentType: 'application/pdf' }] : undefined,
    });
  } catch (e) {
    console.error('[license-invoice] could not send', paymentId, (e as Error).message);
    return false;
  }
}

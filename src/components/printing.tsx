import { useLayoutEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import type { Invoice, Item, Organization } from '@/api/types';
import { fmtDate, money } from '@/lib/format';
import {
  labelFontMm, paperWidthMm, rollPageMm, type BarcodeFieldKey, type BarcodeSettings, type ThermalSettings,
} from '../../shared/printSettings';
import { upiLink, useQr } from './qr';
import { moduleMm, resolveLayout, symbologyFor } from '../../shared/labelLayout';
import { announceReceipt, receiptWidth } from '@/lib/printerMemory';
import { isNativeApp } from '@/lib/native';
import { btPrinter, btPrintReceipt } from '@/lib/btPrinter';
import { useLogo } from '@/lib/useLogo';

/** Print just the `.print-area`, with a page size that matches the paper (receipt roll or label stock). */
export function printWithPage(pageCss: string, bodyClass: string) {
  const style = document.createElement('style');
  style.textContent = `@media print { @page { ${pageCss} } }`;
  document.head.appendChild(style);
  // Print a copy of the printable part on its own: the hidden app behind it would otherwise still take up space and
  // add blank pages (a 1-page receipt came out as 3–5 pages).
  const root = document.createElement('div');
  root.id = 'print-root';
  for (const el of document.querySelectorAll<HTMLElement>('.print-area')) {
    if (el.closest('#print-root') || !el.getClientRects().length) continue;
    root.appendChild(el.cloneNode(true));
  }
  document.body.appendChild(root);
  document.body.classList.add(bodyClass, 'printing');
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    style.remove(); root.remove(); document.body.classList.remove(bodyClass, 'printing'); window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
  // A browser's print() returns once printing is done; the phone app's print screen stays open, and afterprint
  // comes when it closes.
  if (!isNativeApp()) setTimeout(done, 1500);
}
/**
 * Receipt roll: the page is exactly the roll width and as long as the receipt, measured just before printing.
 * (CSS "size: 80mm auto" is invalid, so browsers ignored it and printed on A4.) The receipt is drawn at the roll
 * width on screen, so its on-screen height in CSS pixels converts straight to millimetres.
 */
/**
 * @page size for a receipt roll: the roll width, and the receipt's length plus room to spare, so it always prints on
 * ONE page. The length is measured on screen (browsers fire beforeprint before switching to print layout), but on a
 * counter PC the print often comes out a little taller: Windows fonts print slightly wider, so a long line wraps once
 * more, and some printers keep a few mm at the top and bottom. With only 4 mm spare, the last lines (the footer) went
 * onto a second slip. The spare is 10 mm plus 12% of the receipt: a short blank feed at the end, which a roll printer
 * needs anyway to tear past the cutter, and never a second page.
 */
export function rollPageSize(widthMm: number, el: Element | null) {
  if (!el) return `size: ${widthMm}mm 297mm; margin: 0;`;
  const measured = (el.getBoundingClientRect().height * 25.4) / 96;
  const height = Math.ceil(measured + 10 + measured * 0.12);
  return `size: ${widthMm}mm ${Math.max(40, height)}mm; margin: 0;`;
}
export function printRoll(widthMm: number, selector = '.print-area .receipt') {
  printWithPage(rollPageSize(widthMm, document.querySelector(selector)), 'print-receipt');
}
/** Prints a receipt at the page width this computer's printer takes, then asks once how it came out. */
export function printReceipt(s: ThermalSettings) {
  // Android app with a Bluetooth printer chosen: straight to the printer.
  const bt = btPrinter();
  if (bt) {
    btPrintReceipt(document.querySelector('.print-area .receipt'), bt)
      .catch((e) => window.dispatchEvent(new CustomEvent('c360:native-error', { detail: `${bt.name}: ${(e as Error).message}` })));
    return;
  }
  printRoll(rollPageMm(s.paper, receiptWidth(s.paper, s.pageWidth)));
  announceReceipt({ paper: s.paper, reprint: () => printReceipt(s) });
}

/* ---------------- Thermal receipt ---------------- */

export interface ReceiptLine { name: string; description?: string; /** Serial numbers and the line's note: always printed. */ detail?: string; hsn?: string; qty: number; unit?: string; rate: number; mrp?: number | null; taxRate: number; amount: number }
export interface ReceiptData {
  number: string; date: string; time?: string;
  customer: { name: string; phone?: string; gstin?: string };
  lines: ReceiptLine[];
  withGst: boolean; interState: boolean; subTotal: number; discount: number; cgst: number; sgst: number; igst: number; roundOff: number; total: number;
  amountPaid: number; paymentMode?: string; partyBalance?: number;
  offers?: Array<{ name: string; message: string; amount: number }>;
  loyalty?: { pointsUsed: number; discount: number; pointsEarned: number; balanceAfter: number | null };
  /** Printed under the bill number, e.g. for a bill made offline. */
  note?: string;
}
type ReceiptOrg = Pick<Organization, 'companyName' | 'address' | 'gstin' | 'phone' | 'logo' | 'invoiceFooter' | 'upiId'> & {
  /** The print bundle sends trade registrations and warehouse licence numbers (FSSAI …) as a labelled list; the
   * shop's own profile keeps them as a map, which the receipt leaves out. */
  tradeDetails?: Array<{ label: string; value: string }> | Record<string, string>;
};

export function receiptFromInvoice(inv: Invoice, items: Item[] = [], partyBalance?: number, paymentMode?: string): ReceiptData {
  const at = inv.issuedAt ?? inv.createdAt;
  return {
    number: inv.number ?? 'DRAFT', date: inv.date, time: at ? new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : undefined,
    customer: { name: inv.customer.companyName || inv.customer.name, phone: inv.customer.phone, gstin: inv.customer.gstin },
    lines: inv.lines.map((l) => {
      const it = items.find((i) => i.id === l.itemId);
      return { name: l.name, description: it?.description || undefined, detail: [l.serials?.length ? `IMEI/SN: ${l.serials.join(', ')}` : '', l.note ?? ''].filter(Boolean).join(' · ') || undefined, hsn: l.hsn, qty: l.qty, unit: l.unit, rate: l.rate, mrp: it?.mrp ?? null, taxRate: l.taxRate, amount: l.amount };
    }),
    withGst: inv.withGst, interState: inv.interState, subTotal: inv.subTotal, discount: inv.discount, cgst: inv.cgst, sgst: inv.sgst, igst: inv.igst, roundOff: inv.roundOff,
    total: inv.total, amountPaid: inv.amountPaid, paymentMode, partyBalance,
    offers: inv.offersApplied ?? [], loyalty: inv.loyalty,
  };
}

const n2 = (v: number) => v.toFixed(2);

export function ThermalReceipt({ data, org, s }: { data: ReceiptData; org: ReceiptOrg; s: ThermalSettings }) {
  const qr = useQr(s.showUpiQr && org.upiId && data.total - data.amountPaid > 0 ? upiLink(org, data.total - data.amountPaid, data.number) : null);
  const savings = data.lines.reduce((sum, l) => sum + (l.mrp && l.mrp > l.rate ? (l.mrp - l.rate) * l.qty : 0), 0);
  const slabs = Object.values(
    data.lines.reduce<Record<string, { rate: number; taxable: number; tax: number }>>((acc, l) => {
      const k = String(l.taxRate);
      acc[k] ??= { rate: l.taxRate, taxable: 0, tax: 0 };
      acc[k].taxable += l.amount;
      acc[k].tax += (l.amount * l.taxRate) / 100;
      return acc;
    }, {}),
  ).filter((x) => x.rate > 0);
  const t = s.theme;
  // Resolved here rather than taken from the record, so the logo is in hand when the bill prints.
  const logoSrc = useLogo(org.logo);
  const footer = s.footer || org.invoiceFooter;
  const firstAddr = org.address.split('\n').filter(Boolean);

  const header = (
    <div className={`rc-head ${t}`}>
      {s.showLogo && logoSrc && <img className="rc-logo" src={logoSrc} alt="" />}
      <div className="rc-shop">{org.companyName}</div>
      {(t === 'simple' ? firstAddr.slice(0, 1) : firstAddr).map((a) => <div key={a} className="c">{a}</div>)}
      {org.phone && t !== 'simple' && <div className="c">Ph: {org.phone}</div>}
      {s.showGstin && org.gstin && data.withGst && <div className="c b">GSTIN: {org.gstin}</div>}
      {Array.isArray(org.tradeDetails) && org.tradeDetails.map((d) => <div key={d.label + d.value} className="c">{d.label}: {d.value}</div>)}
      {t === 'classic' && <div className="rc-title">{data.withGst ? 'TAX INVOICE' : 'BILL OF SUPPLY'}</div>}
    </div>
  );

  const meta = (
    <div className="rc-meta">
      <div className="rr"><span>Bill No: <b>{data.number}</b></span><span>{fmtDate(data.date)}{s.showTime && data.time ? ` ${data.time}` : ''}</span></div>
      {data.note && <div className="receipt-offline-note">{data.note}</div>}
      <div>To: <b>{data.customer.name}</b>{data.customer.phone && t !== 'simple' ? ` · ${data.customer.phone}` : ''}</div>
      {s.showGstin && data.customer.gstin && <div>GSTIN: {data.customer.gstin}</div>}
    </div>
  );

  const itemsCompact = data.lines.map((l, i) => (
    <div key={i} className="rc-line">
      <div className="b">{l.name}</div>
      {s.showItemDescription && l.description && <div className="rc-desc">{l.description}</div>}
      {l.detail && <div className="rc-desc">{l.detail}</div>}
      {s.showHsn && l.hsn && <div className="rc-desc">HSN {l.hsn}{data.withGst ? ` · GST ${l.taxRate}%` : ''}</div>}
      <div className="rr"><span>{l.qty} × {n2(l.rate)}</span><span>{n2(l.amount)}</span></div>
    </div>
  ));

  const itemsTable = (
    <table className="rc-table">
      <thead><tr><th>Item</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Amt</th></tr></thead>
      <tbody>
        {data.lines.map((l, i) => (
          <tr key={i}>
            <td>
              <div className="b">{l.name}</div>
              {s.showItemDescription && l.description && <div className="rc-desc">{l.description}</div>}
              {l.detail && <div className="rc-desc">{l.detail}</div>}
              {(s.showHsn && l.hsn) || (t === 'advanced' && data.withGst) ? <div className="rc-desc">{[s.showHsn && l.hsn ? `HSN ${l.hsn}` : '', data.withGst ? `GST ${l.taxRate}%` : ''].filter(Boolean).join(' · ')}</div> : null}
              {t === 'advanced' && l.mrp && l.mrp > l.rate ? <div className="rc-desc">MRP {n2(l.mrp)}</div> : null}
            </td>
            <td className="r">{l.qty}</td>
            <td className="r">{n2(l.rate)}</td>
            <td className="r">{n2(l.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  const totals = (
    <div className="rc-totals">
      {/* Sub total before discount, the discount, then what GST is charged on: the lines add up to the total. */}
      <div className="rr"><span>Sub total ({data.lines.reduce((q, l) => q + l.qty, 0)} items)</span><span>{n2(data.subTotal + data.discount)}</span></div>
      {data.discount > 0 && <div className="rr"><span>Discount</span><span>-{n2(data.discount)}</span></div>}
      {data.discount > 0 && <div className="rr"><span>{data.withGst ? 'Taxable value' : 'After discount'}</span><span>{n2(data.subTotal)}</span></div>}

      {data.withGst && (data.interState
        ? <div className="rr"><span>IGST</span><span>{n2(data.igst)}</span></div>
        : <><div className="rr"><span>CGST</span><span>{n2(data.cgst)}</span></div><div className="rr"><span>SGST</span><span>{n2(data.sgst)}</span></div></>)}
      {Math.abs(data.roundOff) > 0 && <div className="rr"><span>Round off</span><span>{n2(data.roundOff)}</span></div>}
      <div className={`rr rc-grand ${t}`}><span>TOTAL</span><span>₹{n2(data.total)}</span></div>
      {data.amountPaid > 0 && <div className="rr"><span>Paid{data.paymentMode ? ` (${data.paymentMode})` : ''}</span><span>{n2(data.amountPaid)}</span></div>}
      {data.total - data.amountPaid > 0.005 && <div className="rr b"><span>Balance due</span><span>{n2(data.total - data.amountPaid)}</span></div>}
      {s.showPartyBalance && data.partyBalance !== undefined && <div className="rr"><span>Party balance (total due)</span><span>{n2(data.partyBalance)}</span></div>}
    </div>
  );

  const breakup = s.showTaxBreakup && data.withGst && slabs.length > 0 && t !== 'simple' && (
    <table className="rc-table rc-tax">
      <thead><tr><th>GST%</th><th className="r">Taxable</th><th className="r">{data.interState ? 'IGST' : 'CGST'}</th>{!data.interState && <th className="r">SGST</th>}</tr></thead>
      <tbody>
        {slabs.map((x) => (
          <tr key={x.rate}><td>{x.rate}%</td><td className="r">{n2(x.taxable)}</td>{data.interState ? <td className="r">{n2(x.tax)}</td> : <><td className="r">{n2(x.tax / 2)}</td><td className="r">{n2(x.tax / 2)}</td></>}</tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <div className={`receipt rc-${t} rc-${s.paper} ${receiptWidth(s.paper, s.pageWidth) === 'printable' ? 'rc-page-printable' : ''} light-scope`} style={{ width: `${paperWidthMm(s.paper)}mm` }}>
      {header}
      <hr />
      {meta}
      <hr />
      {t === 'compact' || t === 'simple' ? itemsCompact : itemsTable}
      <hr />
      {totals}
      {breakup && <><hr />{breakup}</>}
      {s.showSavings && savings > 0 && <div className="rc-saved">** YOU SAVED ₹{n2(savings)} **</div>}
      {(data.offers ?? []).map((o) => <div key={o.name} className="c">{o.name}: you saved ₹{n2(o.amount)}</div>)}
      {(data.loyalty?.discount ?? 0) > 0 && <div className="c">Paid with {data.loyalty!.pointsUsed} points: ₹{n2(data.loyalty!.discount)}</div>}
      {qr && <div className="c" style={{ marginTop: 6 }}><img src={qr} alt="UPI QR" style={{ width: '28mm', height: '28mm' }} /><div>Scan to pay via UPI</div></div>}
      {data.loyalty && (data.loyalty.pointsEarned > 0 || data.loyalty.pointsUsed > 0) && (
        <div className="c rc-points">Points: {data.loyalty.pointsEarned > 0 ? `+${data.loyalty.pointsEarned}` : ''}{data.loyalty.pointsUsed > 0 ? ` -${data.loyalty.pointsUsed}` : ''}{data.loyalty.balanceAfter != null ? ` · Balance ${data.loyalty.balanceAfter}` : ''}</div>
      )}
      {[...new Set([...(data.offers ?? []).map((o) => o.message), s.promo ?? ''].map((m) => m.trim()).filter(Boolean))].map((m) => <div key={m} className="c rc-promo">{m}</div>)}
      {footer && <><hr /><div className="c">{footer}</div></>}
    </div>
  );
}

/** A realistic sample bill for the settings preview. */
export const SAMPLE_RECEIPT: ReceiptData = {
  number: 'INV-2026-27-0042', date: new Date().toISOString().slice(0, 10), time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
  customer: { name: 'Nila Textiles', phone: '+91 94440 11223', gstin: '33AAFCN5678K1Z2' },
  lines: [
    { name: 'Laptop Stand', description: 'Aluminium, adjustable', hsn: '8473', qty: 2, rate: 1200, mrp: 1499, taxRate: 18, amount: 2400 },
    { name: 'Wireless Mouse', description: '2.4 GHz, silent click', hsn: '8471', qty: 1, rate: 800, mrp: 999, taxRate: 18, amount: 800 },
    { name: 'A4 Copier Paper', hsn: '4802', qty: 3, rate: 320, mrp: 350, taxRate: 12, amount: 960 },
  ],
  withGst: true, interState: false, subTotal: 4160, discount: 0, cgst: 345.6, sgst: 345.6, igst: 0, roundOff: -0.2, total: 4851, amountPaid: 4851, paymentMode: 'UPI', partyBalance: 2450,
};

/* ---------------- Barcode label ---------------- */

export interface LabelItem { name: string; barcode: string; sku: string; mrp: number | null; sp1: number; category?: string; brand?: string; unit?: string }

/** Blank space a scanner needs on each side of the bars, in narrow-bar widths (GS1: 11 for EAN/UPC; 10 for Code 128). */
const QUIET = 11;

/**
 * One barcode label. The bars are drawn at a whole number of printer dots per narrow bar, with blank margins on
 * both sides, and never stretched sideways: a stretched or clipped barcode is the usual reason a label won't scan.
 * Retail codes print as EAN-13 / EAN-8 / UPC-A, everything else as Code 128. A code no barcode can hold (Tamil,
 * Hindi, ₹…) shows what is wrong on the label instead of failing. The item name itself can be in any language.
 */
export function BarcodeLabel({ item, shop, s, preview, w, h }: { item: LabelItem; shop: string; s: BarcodeSettings; preview?: boolean; w?: number; h?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const dims = w && h ? { w, h } : resolveLayout(s);
  const sym = symbologyFor(item.barcode || item.sku);
  const code = 'code' in sym ? sym.code : '';
  const format = 'format' in sym ? sym.format : '';
  const barMm = (dims.h * s.barcodeHeight) / 100;
  const [err, setErr] = useState('');
  const on = (k: BarcodeFieldKey) => s.fields.find((f) => f.key === k && f.enabled);
  const style = (k: BarcodeFieldKey) => {
    const f = s.fields.find((x) => x.key === k)!;
    return { fontSize: `${labelFontMm(f.size)}mm`, fontWeight: f.bold ? 800 : 500, lineHeight: 1.12 };
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !code || !format) return;
    try {
      // width 1 → one SVG unit per narrow bar, so the SVG's width is the barcode's width in bars (quiet zones included).
      JsBarcode(el, code, { format, width: 1, height: 50, margin: 0, marginLeft: QUIET, marginRight: QUIET, displayValue: false, flat: true });
      const modules = Number(el.getAttribute('width')?.replace('px', '')) || 100;
      const mm = moduleMm(modules, dims.w - 2);
      el.removeAttribute('width'); el.removeAttribute('height');
      el.setAttribute('preserveAspectRatio', 'none');
      el.style.width = `${Math.round(modules * mm * 1000) / 1000}mm`;
      el.style.height = `${Math.max(3, barMm)}mm`;
      setErr(modules * 0.125 > dims.w - 2 + 0.01 ? 'Code too long for this label size' : '');
    } catch {
      setErr('This code can’t be drawn as a barcode');
    }
  }, [code, format, dims.w, barMm]);
  const order = s.fields.filter((f) => f.enabled).map((f) => f.key);
  const before = order.filter((k) => k === 'businessName');
  const priceRow = order.filter((k) => k === 'mrp' || k === 'sellingPrice');
  const after = order.filter((k) => !['businessName', 'itemCode', 'mrp', 'sellingPrice'].includes(k));
  const text = (k: BarcodeFieldKey) =>
    k === 'businessName' ? shop : k === 'itemName' ? item.name : k === 'category' ? item.category : k === 'brand' ? item.brand : k === 'unit' ? item.unit : '';
  const problem = 'error' in sym ? sym.error : err;
  return (
    <div className={`blabel ${preview ? 'preview' : ''}`} style={{ width: `${dims.w}mm`, height: `${dims.h}mm` }} data-format={format || undefined}>
      {before.map((k) => <div key={k} className="bl-t" style={style(k)}>{text(k)}</div>)}
      {code && !('error' in sym) && <svg ref={ref} className="bl-code" role="img" aria-label={`Barcode ${code}`} style={{ height: `${Math.max(3, barMm)}mm` }} />}
      {problem && <div className="bl-t bl-err" title={problem}>{problem}</div>}
      {on('itemCode') && (item.barcode || item.sku) && <div className="bl-t" style={style('itemCode')}>{item.barcode || item.sku}</div>}
      {after.map((k) => text(k) ? <div key={k} className="bl-t" style={style(k)}>{text(k)}</div> : null)}
      {priceRow.length > 0 && (
        <div className="bl-prices">
          {on('mrp') && item.mrp != null && <span style={style('mrp')}>MRP: {money(item.mrp).replace('.00', '')}</span>}
          {on('sellingPrice') && <span style={style('sellingPrice')}>SP: {money(item.sp1)}</span>}
        </div>
      )}
    </div>
  );
}

export const SAMPLE_LABEL_ITEM: LabelItem = { name: 'Item 1', barcode: '1234567890', sku: 'ITEM-1', mrp: 100, sp1: 100, category: 'General', brand: 'Brand', unit: 'pcs' };

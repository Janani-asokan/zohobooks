import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown, Minus, Plus, Loader2, Printer, Tag, Upload, Trash2 } from 'lucide-react';
import { api } from '@/api/client';
import { useItems, useMut, useOrg, usePrintSettings } from '@/api/hooks';
import { useShopUser } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { TaxInvoice, printOrgFrom } from '@/components/TaxInvoice';
import { SAMPLE_INVOICE } from '@/components/sampleInvoice';
import { readLogo } from '@/lib/image';
import { PhonePrinterCard } from '@/components/PhonePrinter';
import { isNativeApp } from '@/lib/native';
import { LabelPaperSteps } from '@/components/PrintCheck';
import { allStocks, autoFromSettings, labelDataFor, sameGeom, setDevice, settingsWithStock, stockFromSettings, useLabelSetup } from '@/components/labels/labelsApi';
import { LabelView } from '@/components/labels/LabelView';
import { billPrint, billPrintName, billPrinter, sameBill, setBillPrinter, shopBill, type BillPrinter } from '@/lib/printInvoice';
import { BILL_PRINT_AS } from '../../../shared/printSettings';
import { rowWidthMm } from '../../../shared/labelEngine';
import { SALES_KEYS } from '@/api/hooks';
import { SAMPLE_LABEL_ITEM, SAMPLE_RECEIPT, ThermalReceipt, printReceipt } from '@/components/printing';
import {
  BARCODE_FIELD_LABEL, COLUMN_LABEL_DEFAULT, COLUMN_LABEL_KEYS, LOGO_SHAPE_LABEL, LOGO_SHAPES, INVOICE_FIELDS, INVOICE_FIELD_LABEL, MANDATORY_INVOICE_FIELDS, MAX_BARCODE_FIELDS, withPrintDefaults,
  type BarcodeSettings, type InvoicePrintSettings, type InvoiceTemplate, type PrintSettings as PS, type ThermalSettings, type ThermalTheme,
} from '../../../shared/printSettings';
import { resolveLayout, rowWidth, type Turn } from '../../../shared/labelLayout';
import { Segmented } from '@/components/ui';
import { useLogo } from '@/lib/useLogo';

/** A long item name, to check the label still fits. */
const LONG_NAME = 'Hard Disk Western Digital 8TB My Book Desktop External USB 3.0 Drive';
const INVOICE_TEMPLATES: Array<{ id: InvoiceTemplate; label: string; tip: string }> = [
  { id: 'standard', label: 'Standard', tip: 'Ruled header, light table head.' },
  { id: 'modern', label: 'Modern', tip: 'Table head in your colour.' },
  { id: 'compact', label: 'Compact', tip: 'Smaller type for long invoices.' },
];
const COLOURS = ['#A9475A', '#54463A', '#5F6E59', '#1F3A5F', '#111111'];

const THEMES: Array<{ id: ThermalTheme; label: string; tip: string; isNew?: boolean }> = [
  { id: 'compact', label: 'Compact', tip: 'For businesses with shorter item names and fewer columns; clean and efficient.' },
  { id: 'advanced', label: 'Advanced', tip: 'Item table with HSN, GST rate, MRP and a tax breakup — best for GST-registered shops.', isNew: true },
  { id: 'simple', label: 'Simple', tip: 'Minimal bill with a large total — fast to read at the counter.' },
  { id: 'classic', label: 'Classic', tip: 'Boxed header and ruled totals in a traditional serif style.' },
];

function Mini({ theme }: { theme: ThermalTheme }) {
  return (
    <div className="mini" aria-hidden>
      {theme === 'classic' ? <i className="box" /> : <i className="d s" />}
      <i className="s" />
      <i />
      {theme === 'advanced' ? <><i className="d" /><i /><i /><i className="d" /><i /></> : theme === 'simple' ? <><i /><i /><i className="d s" style={{ height: 6 }} /></> : <><i /><i /><i /><i className="d" /></>}
      <i className="s" />
    </div>
  );
}

const Check = ({ checked, onChange, children, locked }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; locked?: boolean }) => (
  <label className={`ps-check ${locked ? 'locked' : ''}`} title={locked ? 'Required on a GST tax invoice, so it always prints' : undefined}>
    <input type="checkbox" checked={locked || checked} disabled={locked} onChange={(e) => onChange(e.target.checked)} /><span className="ps-check-text">{children}{locked && <span className="ps-lock">Required by GST</span>}</span>
  </label>
);

export default function PrintSettings() {
  const me = useShopUser();
  const toast = useToast();
  const org = useOrg().data;
  const logoSrc = useLogo(org?.logo);
  const items = useItems().data ?? [];
  const q = usePrintSettings();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<'invoice' | 'thermal' | 'barcode'>(() => (['thermal', 'barcode'].includes(params.get('tab') ?? '') ? params.get('tab') as 'thermal' | 'barcode' : 'invoice'));
  const logoRef = useRef<HTMLInputElement>(null);
  const signRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<PS | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({ details: true });
  const [hoverTheme, setHoverTheme] = useState<ThermalTheme | null>(null);
  const [longName, setLongName] = useState(false);
  const [bill, setBill] = useState<BillPrinter>(() => billPrint(withPrintDefaults(q.data).invoice.printAs));
  useEffect(() => { if (q.data) setBill(billPrint(withPrintDefaults(q.data).invoice.printAs)); }, [q.data]);
  const canEdit = me.can('admin');
  const labelSetup = useLabelSetup();

  useEffect(() => { if (q.data && !draft) setDraft(withPrintDefaults(q.data)); }, [q.data]);
  const dirty = useMemo(() => !!draft && !!q.data && JSON.stringify(draft) !== JSON.stringify(withPrintDefaults(q.data)), [draft, q.data]);
  const save = useMut((b: PS) => api.put<PS>('/shop/print-settings', b), [['printSettings']], { success: 'Print settings saved' });
  const saveLogo = useMut((logo: string) => api.put('/shop/organization', { ...org, logo }), [['org'], ...SALES_KEYS], { success: 'Logo updated' });

  if (!draft || !org) return <div className="page"><div className="skeleton" style={{ height: 480 }} /></div>;
  const th = draft.thermal;
  const bc = draft.barcode;
  const iv = draft.invoice;
  const setI = (p: Partial<InvoicePrintSettings>) => setDraft({ ...draft, invoice: { ...iv, ...p } });
  const setT = (p: Partial<ThermalSettings>) => setDraft({ ...draft, thermal: { ...th, ...p } });
  const setB = (p: Partial<BarcodeSettings>) => setDraft({ ...draft, barcode: { ...bc, ...p } });
  const enabledCount = bc.fields.filter((f) => f.enabled).length;
  const lay = resolveLayout(bc);
  const sampleItem = items.find((i) => i.barcode && i.mrp) ?? null;
  const previewItem = sampleItem ? { ...sampleItem, category: sampleItem.category, brand: sampleItem.brand } : SAMPLE_LABEL_ITEM;

  const field = (key: string, p: Partial<BarcodeSettings['fields'][number]>) =>
    setB({ fields: bc.fields.map((f) => (f.key === key ? { ...f, ...p } : f)) });

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Print settings</h1><p>How your invoices, receipts and barcode labels print. The preview updates as you change things.</p></div>
        <div className="row" style={{ gap: 8 }}>
          {dirty && <button className="btn btn-secondary" onClick={() => setDraft(withPrintDefaults(q.data))}>Discard</button>}
          <button className="btn btn-primary" disabled={!canEdit || !dirty || save.isPending} onClick={() => save.mutate(draft, { onSuccess: (r) => setDraft(withPrintDefaults(r)) })} title={canEdit ? undefined : 'Only the owner can change print settings'}>
            {save.isPending && <Loader2 size={15} className="spin" />} Save
          </button>
        </div>
      </div>

      <div className="ps-layout">
        <div className="ps-preview">
          {tab === 'invoice' ? (
            <>
              <div className="ps-paper-tag">{iv.paper.toUpperCase()} · {INVOICE_TEMPLATES.find((x) => x.id === iv.template)!.label} · sample invoice</div>
              <div className="ps-doc" style={{ zoom: iv.paper === 'a5' ? 0.82 : 0.6 } as React.CSSProperties}>
                <TaxInvoice inv={{ ...SAMPLE_INVOICE, terms: '' }} org={printOrgFrom(org)} s={iv} />
              </div>
              <div className="ps-help">Print from any invoice with <strong>Print</strong>. Downloads, emails and WhatsApp links use this same layout.</div>
            </>
          ) : tab === 'thermal' ? (
            <>
              <div className="ps-paper-tag">{th.paper === '2in' ? '2 inch (58 mm) roll' : '3 inch (80 mm) roll'} · {THEMES.find((x) => x.id === th.theme)!.label} theme · sample bill</div>
              {/* Marked printable so “Print a test receipt” prints this sample (in-app printing hides everything else). */}
              <div className="print-area ps-receipt-preview"><ThermalReceipt data={SAMPLE_RECEIPT} org={org} s={th} /></div>
              <div className="ps-help">Print from <strong>POS</strong> after a sale, or from any invoice with <strong>Print / PDF → Thermal receipt</strong>.</div>
              <details className="ps-help ps-setup">
                <summary>Setting up the counter printer and scanner</summary>
                <ol>
                  <li><strong>Printer:</strong> install the printer’s Windows driver, then in the print box choose it once, set paper to {th.paper === '2in' ? '58' : '80'} mm, margins to <em>None</em>, scale to <em>Default</em> (not “Fit to page”), and untick <em>Headers and footers</em>. Chrome remembers this.</li>
                  <li><strong>Receipt prints tiny, like an A4 page shrunk down (common with POS-58 printers):</strong> the driver’s paper size is still A4 or Letter. Open Windows Settings → Printers → your POS printer → <em>Printing preferences</em> → <em>Paper size</em> and choose the roll ({th.paper === '2in' ? '58 mm / 48 mm, e.g. “58(48) x 3276 mm”' : '80 mm / 72 mm, e.g. “80(72) x 3276 mm”'}). Then pick the same paper in Chrome’s print box under <em>More settings</em>. If the driver only lists a {th.paper === '2in' ? '48' : '72'} mm paper, choose <em>Printed width only</em> above.</li>
                  <li><strong>One-click printing:</strong> to skip the print box on every sale, start Chrome from a shortcut with <code>--kiosk-printing</code> added after <code>chrome.exe</code>. The receipt then goes straight to the default printer.</li>
                  <li><strong>Barcode scanner:</strong> any USB or Bluetooth scanner works. Plug it in, open <strong>POS</strong> and scan; no software is needed. If scans do not add items, set the scanner to send <em>Enter</em> after each code (see its manual).</li>
                </ol>
              </details>
            </>
          ) : (
            <>
              <div className="ps-dim" style={{ marginTop: 30 }}>
                <div className="w"><span>{lay.w}mm</span></div>
                {/* Shown enlarged for readability; prints at the real label size. */}
                <div style={{ zoom: Math.min(3, 320 / (lay.w * 3.78)) } as React.CSSProperties}>
                  {/* The same layout and renderer the label screen prints with, so what you see here is what prints. */}
                  <div className="ps-label-frame"><LabelView tpl={autoFromSettings(lay.w, lay.h, bc)} data={labelDataFor({ ...previewItem, unit: previewItem.unit ?? '', brand: previewItem.brand ?? '', category: previewItem.category ?? '', mrp: previewItem.mrp ?? null, sp1: previewItem.sp1 ?? 0, ...(longName ? { name: LONG_NAME } : {}) }, org.companyName)} /></div>
                </div>
                <div className="h"><span>{lay.h}mm</span></div>
              </div>
              <label className="small row" style={{ gap: 6, justifyContent: 'center', marginTop: 8 }}><input type="checkbox" checked={longName} onChange={(e) => setLongName(e.target.checked)} /> Preview with a long item name</label>
              <div className="ps-paper-tag" style={{ marginTop: 10 }}>{lay.stock === 'a4' ? `${lay.across * lay.rows} labels per A4 sheet` : `${lay.across} label${lay.across === 1 ? '' : 's'} across a ${lay.rollMm} mm roll`}</div>
              <div className="ps-help" style={{ marginTop: 40, textAlign: 'center' }}>
                <Tag size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Print from <Link to="/app/items/labels">Barcode labels</Link>, or select items on the <Link to="/app/items">Items</Link> page and choose <strong>Print barcode labels</strong>.
              </div>
              {bc.printer === 'label' && (
                <details className="ps-help ps-setup">
                  <summary>Setting up the label printer</summary>
                  <ol>
                    <li>In the printer’s driver (Printing preferences), set the label stock to <strong>{lay.stock === 'a4' ? 'A4' : `${lay.rotate ? lay.h : rowWidth(lay)} × ${lay.rotate ? rowWidth(lay) : lay.h} mm`}</strong>{lay.across > 1 && lay.stock === 'roll' ? ` (${lay.across} labels across)` : ''}, with the gap the roll has (usually 2–3 mm).</li>
                    <li>Run the printer’s <em>calibrate</em> or <em>auto-detect</em> once after loading a new roll, so labels do not drift.</li>
                    <li>In Chrome’s print box: margins <em>None</em>, scale <em>100</em>, and untick <em>Headers and footers</em>.</li>
                  </ol>
                </details>
              )}
            </>
          )}
        </div>

        <div>
          <div className="tabs" style={{ marginBottom: 14 }}>
            <button className={tab === 'invoice' ? 'active' : ''} onClick={() => setTab('invoice')}>Invoice</button>
            <button className={tab === 'thermal' ? 'active' : ''} onClick={() => setTab('thermal')}>Thermal receipt</button>
            <button className={tab === 'barcode' ? 'active' : ''} onClick={() => setTab('barcode')}>Barcode labels</button>
          </div>

          {tab === 'invoice' ? (
            <div className="card ps-panel">
              <div className="ps-sec">
                <h3>Template</h3>
                <div className="tpl-pick">
                  {INVOICE_TEMPLATES.map((x) => (
                    <button key={x.id} className={`ps-theme ${iv.template === x.id ? 'active' : ''}`} onClick={() => setI({ template: x.id })} aria-pressed={iv.template === x.id}>
                      <strong>{x.label}</strong><span className="small muted">{x.tip}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="ps-sec">
                <h3>Paper</h3>
                <div className="ps-radios">
                  {(['a4', 'a5'] as const).map((p) => (
                    <label key={p} className={`ps-radio ${iv.paper === p ? 'active' : ''}`}>{p.toUpperCase()}<input type="radio" name="ipaper" checked={iv.paper === p} onChange={() => setI({ paper: p })} /></label>
                  ))}
                </div>
                <p className="small muted" style={{ marginTop: 8 }}>A5 drops the line-total column to fit; totals are unchanged. 58 mm and 80 mm receipts use the Thermal receipt tab.</p>
              </div>
              <div className="ps-sec">
                <h3>Logo and colour</h3>
                <div className="row" style={{ gap: 12 }}>
                  <div className="thumb" style={{ width: 56, height: 56 }}>{org.logo ? <img src={logoSrc} alt="Logo" style={{ width: '100%', height: '100%', objectFit: 'contain' }} /> : <span className="small muted">None</span>}</div>
                  <input ref={logoRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { saveLogo.mutate(await readLogo(f)); } catch { toast('error', 'Could not read that image'); } }} />
                  <button className="btn btn-secondary btn-sm" disabled={!canEdit || saveLogo.isPending} onClick={() => logoRef.current?.click()}><Upload size={14} /> {org.logo ? 'Change logo' : 'Upload logo'}</button>
                  {org.logo && <button className="btn btn-ghost btn-sm" disabled={!canEdit} onClick={() => saveLogo.mutate('')}><Trash2 size={14} /> Remove</button>}
                </div>
                <div className="field" style={{ marginTop: 14 }}>
                  <label>Logo shape</label>
                  <div className="ps-radios ps-shapes">
                    {LOGO_SHAPES.map((sh) => (
                      <label key={sh} className={`ps-radio ${(iv.logoShape ?? 'original') === sh ? 'active' : ''}`}>
                        <span className={`ps-shape ps-shape-${sh}`} aria-hidden>{org.logo && <img src={logoSrc} alt="" />}</span>{LOGO_SHAPE_LABEL[sh]}
                        <input type="radio" name="logoShape" checked={(iv.logoShape ?? 'original') === sh} onChange={() => setI({ logoShape: sh })} />
                      </label>
                    ))}
                  </div>
                </div>
                <div className="field" style={{ marginTop: 12 }}>
                  <label>Logo size</label>
                  <div className="ps-radios">
                    {([['s', 'Small'], ['m', 'Medium'], ['l', 'Large']] as const).map(([v, l]) => (
                      <label key={v} className={`ps-radio ${(iv.logoSize ?? 'm') === v ? 'active' : ''}`}>{l}<input type="radio" name="logoSize" checked={(iv.logoSize ?? 'm') === v} onChange={() => setI({ logoSize: v })} /></label>
                    ))}
                  </div>
                </div>
                <div className="field" style={{ marginTop: 14 }}>
                  <label htmlFor="brand-color">Brand colour</label>
                  <div className="row" style={{ gap: 8 }}>
                    <input id="brand-color" type="color" value={iv.color} onChange={(e) => setI({ color: e.target.value.toUpperCase() })} style={{ width: 40, height: 32, padding: 0, border: '1px solid var(--border-strong)', borderRadius: 6, background: 'none' }} />
                    <input className="input mono" style={{ width: 110 }} value={iv.color} maxLength={7} onChange={(e) => setI({ color: e.target.value })} aria-label="Colour hex code" />
                    {COLOURS.map((c) => <button key={c} className="swatch" style={{ background: c }} aria-label={`Use ${c}`} aria-pressed={iv.color.toUpperCase() === c} onClick={() => setI({ color: c })} />)}
                  </div>
                  <span className="field-hint">Used for the title and rules only, so invoices stay readable on black-and-white printers.</span>
                </div>
              </div>
              <div className="ps-sec">
                <h3>Header and wording</h3>
                <div className="field">
                  <label htmlFor="inv-header">Line under your business name</label>
                  <input id="inv-header" className="input" maxLength={120} value={iv.headerText ?? ''} onChange={(e) => setI({ headerText: e.target.value })} placeholder="e.g. Wholesale & retail dealers in electricals" />
                  <span className="field-hint">Leave empty for no line.</span>
                </div>
                <div className="ps-grid2" style={{ marginTop: 12 }}>
                  {COLUMN_LABEL_KEYS.map((k) => (
                    <div key={k} className="field">
                      <label htmlFor={`col-${k}`}>“{COLUMN_LABEL_DEFAULT[k]}” column heading</label>
                      <input id={`col-${k}`} className="input" maxLength={24} value={iv.columnLabels?.[k] ?? ''} placeholder={COLUMN_LABEL_DEFAULT[k]} onChange={(e) => setI({ columnLabels: { ...(iv.columnLabels ?? {}), [k]: e.target.value } })} />
                    </div>
                  ))}
                </div>
                <span className="field-hint">For example “Product” instead of “Item”, or “Price” instead of “Rate”. Empty keeps the standard word.</span>
              </div>
              <div className="ps-sec">
                <h3>Show on the invoice</h3>
                <div className="ps-grid2">
                  {INVOICE_FIELDS.map((k) => <Check key={k} locked={MANDATORY_INVOICE_FIELDS.includes(k)} checked={iv.fields[k]} onChange={(v) => setI({ fields: { ...iv.fields, [k]: v } })}>{INVOICE_FIELD_LABEL[k]}</Check>)}
                </div>
              </div>
              <div className="ps-sec">
                <div className="field">
                  <label htmlFor="inv-terms">Default terms and conditions</label>
                  <textarea id="inv-terms" className="textarea" rows={4} maxLength={1500} value={iv.terms} onChange={(e) => setI({ terms: e.target.value })} />
                  <span className="field-hint">An invoice can override these with its own terms.</span>
                </div>
                <div className="field" style={{ marginTop: 12 }}>
                  <label htmlFor="inv-promo">Promotional message</label>
                  <input id="inv-promo" className="input" maxLength={140} value={iv.promo ?? ''} onChange={(e) => setI({ promo: e.target.value })} placeholder="e.g. Diwali sale: 10% off all toys till 5 Nov" />
                  <span className="field-hint">Printed on every invoice. A running offer prints its own message on bills that get it.</span>
                </div>
                <div className="field" style={{ marginTop: 12 }}>
                  <label htmlFor="sig-label">Signatory label</label>
                  <input id="sig-label" className="input" maxLength={60} value={iv.signatoryLabel} onChange={(e) => setI({ signatoryLabel: e.target.value })} />
                </div>
                <div className="row" style={{ gap: 12, marginTop: 12 }}>
                  <div className="thumb" style={{ width: 96, height: 44 }}>{iv.signatureImage ? <img src={iv.signatureImage} alt="Signature" style={{ width: '100%', height: '100%', objectFit: 'contain' }} /> : <span className="small muted">No signature</span>}</div>
                  <input ref={signRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { setI({ signatureImage: await readLogo(f, 480) }); } catch { toast('error', 'Could not read that image'); } }} />
                  <button className="btn btn-secondary btn-sm" onClick={() => signRef.current?.click()}><Upload size={14} /> Signature or stamp</button>
                  {iv.signatureImage && <button className="btn btn-ghost btn-sm" onClick={() => setI({ signatureImage: '' })}><Trash2 size={14} /> Remove</button>}
                </div>
              </div>
            </div>
          ) : tab === 'thermal' ? (
            <div className="card ps-panel">
              <div className="ps-sec">
                <div className="ps-themes">
                  {THEMES.map((x) => (
                    <div key={x.id} style={{ position: 'relative' }}>
                      <button className={`ps-theme ${th.theme === x.id ? 'active' : ''}`} style={{ width: '100%' }} onClick={() => setT({ theme: x.id })} onMouseEnter={() => setHoverTheme(x.id)} onMouseLeave={() => setHoverTheme(null)} aria-pressed={th.theme === x.id}>
                        {x.isNew && <span className="tag">NEW</span>}
                        <Mini theme={x.id} />
                        {x.label}
                      </button>
                      {hoverTheme === x.id && <div className="ps-tip" role="tooltip">{x.tip}</div>}
                    </div>
                  ))}
                </div>
              </div>
              <div className="ps-sec" data-testid="bill-printer">
                <h3>Printing bills</h3>
                <div className="small muted" style={{ marginBottom: 6 }}>What the Print button prints for a bill (invoice list, invoice page). Downloaded PDFs and emailed invoices stay A4.</div>
                <div className="small" style={{ margin: '8px 0 4px' }}><strong>Shop default</strong></div>
                <div className="ps-radios">
                  {BILL_PRINT_AS.map((v) => (
                    <label key={v} className={`ps-radio ${iv.printAs === v ? 'active' : ''}`}>{billPrintName(shopBill(v))}
                      <input type="radio" name="billShop" disabled={!canEdit} checked={iv.printAs === v} onChange={() => setI({ printAs: v })} /></label>
                  ))}
                </div>
                <div className="small" style={{ margin: '12px 0 4px' }}><strong>This computer</strong> <span className="muted">(saved here only, for a counter with a different printer)</span></div>
                <div className="ps-radios">
                  <label className={`ps-radio ${!billPrinter() ? 'active' : ''}`}>Same as the shop ({billPrintName(shopBill(iv.printAs))})
                    <input type="radio" name="billPrinter" checked={!billPrinter()} onChange={() => { setBillPrinter(null); setBill(billPrint(iv.printAs)); }} /></label>
                  {([{ paper: 'a4' }, { paper: 'a5' }, { paper: 'thermal', roll: '2in' }, { paper: 'thermal', roll: '3in' }] as BillPrinter[]).map((b) => {
                    const on = !!billPrinter() && sameBill(bill, b);
                    return <label key={billPrintName(b)} className={`ps-radio ${on ? 'active' : ''}`}>{billPrintName(b)}
                      <input type="radio" name="billPrinter" checked={on} onChange={() => { setBillPrinter(b); setBill(b); }} /></label>;
                  })}
                </div>
              </div>
              <div className="ps-sec">
                <h3>Print Settings</h3>
                <div className="small muted" style={{ marginBottom: 6 }}>Default roll width</div>
                <div className="ps-radios">
                  {(['2in', '3in'] as const).map((p) => (
                    <label key={p} className={`ps-radio ${th.paper === p ? 'active' : ''}`}>{p === '2in' ? '58 mm (2 inch)' : '80 mm (3 inch)'}<input type="radio" name="paper" checked={th.paper === p} onChange={() => setT({ paper: p })} /></label>
                  ))}
                </div>
                <p className="small muted" style={{ marginTop: 8 }}>Older and handheld printers use 58 mm rolls. You can still pick the other size each time you print.</p>
                <div className="small muted" style={{ margin: '12px 0 6px' }}>Page width sent to the printer (shop default)</div>
                <div className="ps-radios">
                  {(['roll', 'printable'] as const).map((w) => (
                    <label key={w} className={`ps-radio ${(th.pageWidth ?? 'roll') === w ? 'active' : ''}`}>{w === 'roll' ? `Full roll (${th.paper === '2in' ? 58 : 80} mm)` : `Printed width only (${th.paper === '2in' ? 48 : 72} mm)`}<input type="radio" name="pageWidth" checked={(th.pageWidth ?? 'roll') === w} onChange={() => setT({ pageWidth: w })} /></label>
                  ))}
                </div>
                <p className="small muted" style={{ marginTop: 8 }}>You normally don’t need to change this. After the first receipt on each computer, the app asks once how it came out and sets the width for that printer itself.</p>
              </div>
              <div className="ps-sec">
                <button className={`ps-acc ${open.logo ? 'open' : ''}`} onClick={() => setOpen({ ...open, logo: !open.logo })}>Upload Logo <ChevronDown size={18} /></button>
                {open.logo && (
                  <div style={{ marginTop: 12 }}>
                    <Check checked={th.showLogo} onChange={(v) => setT({ showLogo: v })}>Show business logo on receipts</Check>
                    <div className="row" style={{ gap: 12, marginTop: 6 }}>
                      {org.logo ? <img src={logoSrc} alt="Logo" style={{ width: 56, height: 56, objectFit: 'contain', border: '1px solid var(--border)', borderRadius: 8 }} /> : <span className="small muted">No logo yet.</span>}
                      <Link to="/app/organization" className="btn btn-secondary btn-sm"><Upload size={14} /> {org.logo ? 'Change logo' : 'Upload logo'}</Link>
                    </div>
                    <p className="small muted" style={{ marginTop: 8 }}>Logos print in black & white on thermal paper.</p>
                  </div>
                )}
              </div>
              <div className="ps-sec">
                <h3>Theme Settings</h3>
                <Check checked={th.showPartyBalance} onChange={(v) => setT({ showPartyBalance: v })}>Show party balance in invoice</Check>
                <Check checked={th.showItemDescription} onChange={(v) => setT({ showItemDescription: v })}>Show item description in invoice</Check>
                <Check checked={th.showTime} onChange={(v) => setT({ showTime: v })}>Show time on invoices</Check>
                <Check checked={th.showSavings} onChange={(v) => setT({ showSavings: v })}>Show “You saved” (MRP − selling price)</Check>
              </div>
              <div className="ps-sec">
                <button className={`ps-acc ${open.details ? 'open' : ''}`} onClick={() => setOpen({ ...open, details: !open.details })}>Invoice Details <ChevronDown size={18} /></button>
                {open.details && (
                  <div style={{ marginTop: 10 }}>
                    <Check checked={th.showGstin} onChange={(v) => setT({ showGstin: v })}>Show GSTIN (yours and the customer’s)</Check>
                    <Check checked={th.showHsn} onChange={(v) => setT({ showHsn: v })}>Show HSN / SAC code per item</Check>
                    <Check checked={th.showTaxBreakup} onChange={(v) => setT({ showTaxBreakup: v })}>Show GST breakup by rate</Check>
                    <Check checked={th.showUpiQr} onChange={(v) => setT({ showUpiQr: v })}>Show UPI QR when a balance is due{!org.upiId && <span className="small muted"> · add a UPI ID in Business profile</span>}</Check>
                    <div className="field" style={{ marginTop: 10 }}>
                      <label>Receipt footer</label>
                      <input className="input" maxLength={200} value={th.footer} onChange={(e) => setT({ footer: e.target.value })} placeholder={org.invoiceFooter || 'Thank you, visit again!'} />
                      <span className="field-hint">Leave empty to use the footer from your Business profile.</span>
                    </div>
                    <div className="field" style={{ marginTop: 10 }}>
                      <label htmlFor="th-promo">Promotional message</label>
                      <input id="th-promo" className="input" maxLength={140} value={th.promo ?? ''} onChange={(e) => setT({ promo: e.target.value })} placeholder="e.g. Diwali sale: 10% off all toys!" />
                      <span className="field-hint">Printed on every receipt, above the footer.</span>
                    </div>
                  </div>
                )}
              </div>
              <PhonePrinterCard defaultWidth={th.paper === '3in' ? 80 : 58} />
              <div className="ps-sec">
                <button className="btn btn-secondary btn-block" onClick={() => printReceipt(th)}><Printer size={15} /> Print a test receipt</button>
              </div>
            </div>
          ) : (
            <div className="card ps-panel">
              <div className="ps-sec">
                <h3>Label stock</h3>
                <p className="small" style={{ margin: '2px 0 8px' }}>
                  <strong>{lay.w} × {lay.h} mm</strong>, {lay.stock === 'a4' ? `${lay.across} × ${lay.rows} on an A4 sheet` : `${lay.across} across a ${lay.rollMm} mm roll${lay.rotate ? `, turned ${lay.rotate}°` : ''}`}
                </p>
                {(() => {
                  const rows = allStocks(labelSetup.data).filter((x) => x.geometry.sheet !== 'letter');
                  const cur = stockFromSettings(draft);
                  const curId = rows.find((x) => sameGeom(x.geometry, cur))?.id ?? '';
                  const roll = cur.sheet === 'roll';
                  const rw = rowWidthMm(cur);
                  return (<>
                    <div className="field">
                      <label htmlFor="ps-stock">Label stock for this shop</label>
                      <select id="ps-stock" className="select" value={curId} disabled={!canEdit}
                        onChange={(e) => { const x = rows.find((r) => r.id === e.target.value); if (x) { setDraft(settingsWithStock(draft, x.geometry, x.geometry.sheet === 'roll' ? lay.rotate : 0)); setDevice({ stockId: undefined }); } }}>
                        {!curId && <option value="">{lay.w} × {lay.h} mm, {lay.across} across (custom)</option>}
                        <optgroup label="Label printer rolls">{rows.filter((x) => x.geometry.sheet === 'roll').map((x) => <option key={x.id} value={x.id}>{x.name}{x.preset ? '' : ' (yours)'}</option>)}</optgroup>
                        <optgroup label="A4 label sheets">{rows.filter((x) => x.geometry.sheet === 'a4').map((x) => <option key={x.id} value={x.id}>{x.name}{x.preset ? '' : ' (yours)'}</option>)}</optgroup>
                      </select>
                      <span className="field-hint">Every computer and phone of the shop starts with this stock. Save to keep it.</span>
                    </div>
                    {roll && (
                      <div className="field" data-testid="ps-gaps">
                        <label>Spacing between stickers</label>
                        <Segmented value={cur.media === 'continuous' ? 'none' : cur.gutter === 0 && cur.across > 1 ? 'rows' : 'gap'}
                          onChange={(v: string) => canEdit && setDraft(settingsWithStock(draft, v === 'none' ? { ...cur, gutter: 0, rowGap: 0, media: 'continuous' } : v === 'rows' ? { ...cur, gutter: 0, rowGap: cur.rowGap || 3, media: 'die-cut' } : { ...cur, gutter: cur.across > 1 ? (cur.gutter || 2) : 0, rowGap: cur.rowGap || 3, media: 'die-cut' }, lay.rotate))}
                          options={[{ value: 'gap', label: 'Gapped roll' }, ...(cur.across > 1 ? [{ value: 'rows', label: 'No gap across' }] : []), { value: 'none', label: 'No gap at all' }]} />
                        <div className="ls-two" style={{ marginTop: 6 }}>
                          {cur.across > 1 && <label className="small">Gap between labels across (mm)
                            <input className="input" type="number" step={0.1} min={0} max={30} disabled={!canEdit} value={cur.gutter}
                              onChange={(e) => { const n = Math.max(0, Math.min(30, Math.round(Number(e.target.value) * 10) / 10 || 0)); setDraft(settingsWithStock(draft, { ...cur, gutter: n }, lay.rotate)); }} /></label>}
                          <label className="small">Gap between rows (mm)
                            <input className="input" type="number" step={0.1} min={0} max={20} disabled={!canEdit} value={cur.rowGap}
                              onChange={(e) => { const n = Math.max(0, Math.min(20, Math.round(Number(e.target.value) * 10) / 10 || 0)); setDraft(settingsWithStock(draft, { ...cur, rowGap: n, media: n === 0 ? 'continuous' : 'die-cut' }, lay.rotate)); }} /></label>
                        </div>
                        <span className="field-hint">Gapped rolls show backing paper between stickers. Measure across: row width is now <strong>{rw} mm</strong>.</span>
                      </div>
                    )}
                    {roll && (
                      <div className="field">
                        <label>Labels come out of the printer</label>
                        <Segmented value={String(lay.rotate) as '0' | '90' | '180' | '270'} onChange={(v: string) => canEdit && setDraft(settingsWithStock(draft, cur, Number(v) as Turn))}
                          options={[{ value: '0', label: 'As shown' }, { value: '90', label: 'Turn 90°' }, { value: '180', label: 'Turn 180°' }, { value: '270', label: 'Turn 270°' }]} />
                        <span className="field-hint">Only if your printer turns them. Most don’t once the paper size below is set.</span>
                      </div>
                    )}
                    {roll && (
                      isNativeApp()
                        ? <p className="small ps-paper-note" data-testid="paper-size-note">In the app, choose <strong>Send labels → Bluetooth or Wi-Fi</strong> on the label screen to print straight to the label printer at exactly {rw} × {cur.h} mm.</p>
                        : <LabelPaperSteps testId="paper-size-note" w={rw} h={cur.h} gap={cur.rowGap} />
                    )}
                  </>);
                })()}
                <Link to="/app/items/labels" className="btn btn-secondary btn-sm"><Tag size={14} /> Open Barcode &amp; Labels</Link>
                <div className="field" style={{ marginTop: 12 }}>
                  <label>Barcode height · {bc.barcodeHeight}% of the label</label>
                  <input type="range" min={20} max={70} value={bc.barcodeHeight} onChange={(e) => setB({ barcodeHeight: Number(e.target.value) })} style={{ accentColor: '#1c1917' }} />
                </div>
              </div>
              <div className="ps-sec">
                <h3 style={{ marginBottom: 4 }}>Show or hide details</h3>
                <div className="strong" style={{ fontSize: 14, marginTop: 10 }}>Fixed Columns</div>
                <p className="small muted" style={{ margin: '2px 0 10px' }}>Select up to {MAX_BARCODE_FIELDS} columns to display on the barcode. {enabledCount}/{MAX_BARCODE_FIELDS} selected.</p>
                <div className="ps-fields">
                  {bc.fields.map((f) => {
                    const blocked = !f.enabled && enabledCount >= MAX_BARCODE_FIELDS;
                    return (
                      <div key={f.key} className={`ps-field ${f.enabled ? '' : 'off'}`}>
                        <label title={blocked ? `Up to ${MAX_BARCODE_FIELDS} columns` : undefined}>
                          <input type="checkbox" checked={f.enabled} disabled={blocked} onChange={(e) => { if (e.target.checked && enabledCount >= MAX_BARCODE_FIELDS) return toast('info', `Select up to ${MAX_BARCODE_FIELDS} columns`); field(f.key, { enabled: e.target.checked }); }} />
                          {BARCODE_FIELD_LABEL[f.key]}
                        </label>
                        <div className="ps-step" aria-label={`${BARCODE_FIELD_LABEL[f.key]} font size`}>
                          <button onClick={() => field(f.key, { size: Math.max(8, f.size - 1) })} disabled={f.size <= 8} aria-label="Smaller"><Minus size={13} /></button>
                          <span>{f.size}</span>
                          <button onClick={() => field(f.key, { size: Math.min(40, f.size + 1) })} disabled={f.size >= 40} aria-label="Larger"><Plus size={13} /></button>
                        </div>
                        <button className={`ps-bold ${f.bold ? 'on' : ''}`} onClick={() => field(f.key, { bold: !f.bold })} aria-pressed={f.bold} title="Bold">B</button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

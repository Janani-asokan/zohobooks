import { useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, CheckCircle2, FileSpreadsheet, FileUp, Loader2, Sparkles, AlertTriangle, BookOpen, Users, Truck, Package, FileText } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, download } from '@/api/client';
import { useShopUser } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { PageHeader } from '@/components/ui';
import { DateRange, periodPresets, type Range } from '@/components/DateRange';
import { parseCsvRaw } from '../../../shared/csv';
import { IMPORT_FIELDS, applyMapping, type ImportKind } from '../../../shared/columnMap';
import { isXlsName, isXlsxName, xlsxToCsv } from '../../../shared/xlsxRead';

interface ImportResult { created: number; skipped: number; errors: Array<{ row: number; error: string }>; warnings: string[]; serials?: number }
interface TallyPreview { company: string | null; counts: { customers: number; vendors: number; items: number; otherLedgers: number }; sample: { customers: Array<{ name: string; gstin: string; state: string }>; vendors: Array<{ name: string; gstin: string }>; items: Array<{ name: string; hsn: string; taxRate: number | null; price: number | null }> } }
const KIND_LABEL: Record<ImportKind, string> = { customers: 'Customers', vendors: 'Vendors', items: 'Items', invoices: 'Past sales invoices', payments: 'Payments received', payments_made: 'Payments made', expenses: 'Expenses', bills: 'Purchase bills', credit_notes: 'Credit notes', sales_orders: 'Sales orders', purchase_orders: 'Purchase orders', journals: 'Journal entries' };
const KIND_ICON = { customers: Users, vendors: Truck, items: Package, invoices: FileText, payments: FileText, payments_made: FileText, expenses: FileText, bills: FileText, credit_notes: FileText, sales_orders: FileText, purchase_orders: FileText, journals: FileText };

/*
 * An example file per kind: the column names the importer knows best, and one row filled in so it is obvious
 * what goes where. Written here rather than fetched, because it is only ever the field list we already hold.
 */
const SAMPLE_ROWS: Record<ImportKind, string[][]> = {
  customers: [['Ravi Kumar', 'Kumar Traders', '33AABCU9603R1ZV', '9840012345', 'ravi@kumartraders.in', 'Tamil Nadu', '12 Anna Salai, Chennai']],
  vendors: [['Sri Lakshmi Agencies', '33AACCS1234A1Z5', '04428123456', 'orders@srilakshmi.in', 'Tamil Nadu']],
  items: [['Ceiling fan 1200mm', 'FAN-1200', '8901234567890', 'pcs', '8414', '1450', '1899', '2099', 'Fans', 'Crompton', '18', '24', 'Main store', '5', '', '']],
  invoices: [
    ['INV-2026-001', '01/04/2026', 'Ravi Kumar', '33AABCU9603R1ZV', 'Tamil Nadu', 'Ceiling fan 1200mm', '8414', '2', '1899', '0', '18', 'Delivered same day'],
    ['INV-2026-001', '01/04/2026', 'Ravi Kumar', '33AABCU9603R1ZV', 'Tamil Nadu', 'Installation', '995', '1', '250', '0', '18', ''],
  ],
  credit_notes: [['INV-2026-001', '12/04/2026', 'Sales return', 'Ceiling fan 1200mm', '1', '1899', 'Fan returned, motor noise']],
  sales_orders: [
    ['SO-2026-014', '08/04/2026', '22/04/2026', 'Ravi Kumar', 'Ceiling fan 1200mm', '8414', '5', '1899', '18', ''],
    ['SO-2026-014', '08/04/2026', '22/04/2026', 'Ravi Kumar', 'Installation', '995', '5', '250', '18', ''],
  ],
  purchase_orders: [['PO-2026-009', '09/04/2026', '20/04/2026', 'Sri Lakshmi Agencies', 'Ceiling fan 1200mm', '8414', '20', '1450', '18', '']],
  journals: [
    ['JV-001', '30/04/2026', 'Rent', '8500', '', 'April rent accrued'],
    ['JV-001', '30/04/2026', 'Accounts Payable', '', '8500', 'April rent accrued'],
  ],
  bills: [
    ['SLA-5512', '02/04/2026', '02/05/2026', 'Sri Lakshmi Agencies', 'Ceiling fan 1200mm', '8414', '10', '1450', '18', '', '', ''],
    ['SLA-5512', '02/04/2026', '02/05/2026', 'Sri Lakshmi Agencies', 'Wall bracket', '8302', '10', '120', '18', '', '', ''],
  ],
  payments: [['INV-2026-001', '05/04/2026', '4482', 'UPI', '448210367712', '0', 'Part payment']],
  payments_made: [['SLA-5512', '07/04/2026', '12500', 'Bank Transfer', 'UTR9920117733', '0', 'Against April supply']],
  expenses: [['03/04/2026', '8500', 'Rent', 'Anand Properties', 'Bank Transfer', 'RENT-APR', '', '', 'Shop rent for April']],
};

function sampleCsv(kind: ImportKind) {
  const cols = IMPORT_FIELDS[kind];
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [cols.map((f) => cell(f.label)).join(',')];
  for (const row of SAMPLE_ROWS[kind]) lines.push(cols.map((_, i) => cell(row[i] ?? '')).join(','));
  // A BOM, so Excel opens Indian names and the rupee sign correctly instead of as mojibake.
  const blob = new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `corpus360-${kind}-example.csv`;
  // In the document, not only in memory: Chrome ignores a click on an anchor that was never attached.
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

/** Tally files can be UTF-16 (Tally's default) or UTF-8; read either. */
async function readText(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  return new TextDecoder('utf-8').decode(buf);
}

function Results({ r, title }: { r: ImportResult; title: string }) {
  return (
    <div className="import-result">
      <div className="row" style={{ gap: 8, fontWeight: 700, color: 'var(--green-700)' }}><CheckCircle2 size={16} /> {title}: {r.created} added{r.skipped ? `, ${r.skipped} already here (skipped)` : ''}{r.serials ? ` · ${r.serials} IMEI / serial number${r.serials === 1 ? '' : 's'} saved` : ''}</div>
      {r.warnings.map((w) => <div key={w} className="small" style={{ color: 'var(--amber-700)' }}><AlertTriangle size={12} /> {w}</div>)}
      {r.errors.length > 0 && <details className="small"><summary>{r.errors.length} row{r.errors.length === 1 ? '' : 's'} not imported</summary>{r.errors.slice(0, 50).map((e) => <div key={e.row}>Row {e.row}: {e.error}</div>)}</details>}
    </div>
  );
}

/** Tally export/import and lists from any other software, with AI matching the columns. */
export default function DataTransfer() {
  const me = useShopUser();
  const toast = useToast();
  const qc = useQueryClient();
  const canExport = me.can('accounting.read') || me.can('reports.read');
  const fy = useMemo(() => periodPresets(me.platform.fyStartMonth).find((p) => p.id === 'this_fy')!, [me.platform.fyStartMonth]);
  const [range, setRange] = useState<Range>({ from: fy.from, to: fy.to });
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = () => ['customers', 'vendors', 'items', 'stockInsights'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  const exportXml = async (what: 'masters' | 'vouchers') => {
    setBusy(what);
    try {
      await download(what === 'masters' ? '/shop/tally/masters.xml' : `/shop/tally/vouchers.xml?from=${range.from}&to=${range.to}`, what === 'masters' ? 'tally-masters.xml' : `tally-vouchers-${range.from}-to-${range.to}.xml`);
      toast('success', what === 'masters' ? 'Masters downloaded' : 'Vouchers downloaded', 'Import it in Tally: Gateway of Tally → Import → ' + (what === 'masters' ? 'Masters' : 'Transactions'));
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(null); }
  };

  /* ---- Tally import ---- */
  const tallyRef = useRef<HTMLInputElement>(null);
  const [tally, setTally] = useState<{ file: string; xml: string; preview: TallyPreview } | null>(null);
  const [tallyInc, setTallyInc] = useState({ customers: true, vendors: true, items: true });
  const [tallyRes, setTallyRes] = useState<Record<string, ImportResult> | null>(null);
  const pickTally = async (f?: File | null) => {
    if (!f) return;
    setTallyRes(null);
    setBusy('tally-preview');
    try {
      const xml = await readText(f);
      const preview = await api.post<TallyPreview>('/shop/tally/preview', { xml });
      setTally({ file: f.name, xml, preview });
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(null); }
  };
  const runTally = async () => {
    if (!tally) return;
    setBusy('tally-import');
    try { setTallyRes(await api.post<Record<string, ImportResult>>('/shop/tally/import', { xml: tally.xml, include: tallyInc })); refresh(); }
    catch (e) { toast('error', (e as Error).message); } finally { setBusy(null); }
  };

  /* ---- Any software: CSV with column mapping ---- */
  const csvRef = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<{ file: string; headers: string[]; rows: Array<Record<string, string>>; kind: ImportKind; mapping: Record<string, string | null>; method: 'ai' | 'names'; note: string | null } | null>(null);
  const [sheetRes, setSheetRes] = useState<ImportResult | null>(null);
  const pickCsv = async (f?: File | null) => {
    if (!f) return;
    setSheetRes(null);
    if (isXlsName(f.name)) return toast('info', 'Save it as .xlsx or CSV first', 'This is an old Excel 97–2003 file. In Excel: File → Save As → Excel Workbook (.xlsx) or CSV.');
    setBusy('map');
    try {
      const { headers, rows } = parseCsvRaw(isXlsxName(f.name) ? await xlsxToCsv(await f.arrayBuffer()) : await readText(f));
      if (!rows.length) throw new Error('The file has no data rows under the header row');
      const m = await api.post<{ kind: ImportKind; mapping: Record<string, string | null>; note: string | null; method: 'ai' | 'names' }>('/shop/data-import/map', { headers, sample: rows.slice(0, 5) });
      setSheet({ file: f.name, headers, rows, kind: m.kind, mapping: { ...Object.fromEntries(IMPORT_FIELDS[m.kind].map((x) => [x.key, null])), ...m.mapping }, method: m.method, note: m.note });
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(null); }
  };
  const remap = async (kind: ImportKind) => {
    if (!sheet) return;
    setBusy('map');
    try {
      const m = await api.post<{ kind: ImportKind; mapping: Record<string, string | null>; note: string | null; method: 'ai' | 'names' }>('/shop/data-import/map', { kind, headers: sheet.headers, sample: sheet.rows.slice(0, 5) });
      setSheet({ ...sheet, kind, mapping: { ...Object.fromEntries(IMPORT_FIELDS[kind].map((x) => [x.key, null])), ...m.mapping }, method: m.method, note: m.note });
    } finally { setBusy(null); }
  };
  const mapped = sheet ? applyMapping(sheet.rows, sheet.mapping) : [];
  // An item list needs a price: the selling price, or MRP when that is all the file has.
  const isRequired = (f: (typeof IMPORT_FIELDS)['items'][number]) => !!f.required || (sheet?.kind === 'items' && f.key === 'sp1' && !sheet.mapping.mrp);
  const missing = sheet ? IMPORT_FIELDS[sheet.kind].filter((f) => isRequired(f) && !sheet.mapping[f.key]) : [];
  /*
   * Kinds whose own document number ties them to everything imported afterwards. Losing it is not fatal to the
   * import itself, so it cannot be required, but it quietly breaks the next file — which is why it is called out.
   */
  const numberUnmapped = sheet && ['invoices', 'bills', 'sales_orders', 'purchase_orders'].includes(sheet.kind)
    && !sheet.mapping.number
    ? IMPORT_FIELDS[sheet.kind].find((f) => f.key === 'number')?.label ?? null
    : null;
  const runSheet = async () => {
    if (!sheet) return;
    setBusy('sheet');
    try { setSheetRes(await api.post<ImportResult>('/shop/data-import', { kind: sheet.kind, rows: mapped })); refresh(); }
    catch (e) { toast('error', (e as Error).message); } finally { setBusy(null); }
  };

  return (
    <div className="page">
      <PageHeader title="Tally & Import" crumbs={<>Accounting <span>/</span> Tally &amp; Import</>}
        subtitle="Send your books to Tally for your CA, or bring customers, vendors and items in from Tally, Vyapar, Busy, Zoho or any Excel sheet." />

      {canExport && (
        <section className="card dt-card">
          <div className="dt-head"><span className="dt-icon"><ArrowUpFromLine size={18} /></span><div><h3>Export to Tally</h3><p className="small muted">TallyPrime and Tally.ERP 9. Import masters first, then vouchers.</p></div></div>
          <div className="dt-body">
            <div className="dt-steps">
              <div className="dt-step"><span>1</span><div><strong>Masters</strong><div className="small muted">Customers, vendors, stock items with HSN and GST, units, tax and bank ledgers.</div></div>
                <button className="btn btn-secondary" disabled={!!busy} onClick={() => exportXml('masters')}>{busy === 'masters' ? <Loader2 size={15} className="spin" /> : <ArrowDownToLine size={15} />} Download masters.xml</button></div>
              <div className="dt-step"><span>2</span><div><strong>Vouchers</strong><div className="small muted">Sales invoices with items and GST, receipts, purchase bills and vendor payments.</div>
                <div style={{ marginTop: 8 }}><DateRange value={range} onChange={setRange} fyStartMonth={me.platform.fyStartMonth} /></div></div>
                <button className="btn btn-primary" disabled={!!busy} onClick={() => exportXml('vouchers')}>{busy === 'vouchers' ? <Loader2 size={15} className="spin" /> : <ArrowDownToLine size={15} />} Download vouchers.xml</button></div>
            </div>
            <div className="dt-howto small"><BookOpen size={14} /><span>In Tally: open the company → <strong>Gateway of Tally → Import → Masters</strong> (choose masters.xml), then <strong>Import → Transactions</strong> (vouchers.xml). Ledgers are named Sales, Purchase, Output/Input CGST, SGST, IGST and Round Off.</span></div>
          </div>
        </section>
      )}

      <section className="card dt-card mt-16">
        <div className="dt-head"><span className="dt-icon sage"><ArrowDownToLine size={18} /></span><div><h3>Import from Tally</h3><p className="small muted">In Tally: Export → Masters → All Masters, format XML. Customers come from Sundry Debtors, vendors from Sundry Creditors.</p></div></div>
        <div className="dt-body">
          <input ref={tallyRef} type="file" accept=".xml,text/xml,application/xml" hidden onChange={(e) => { void pickTally(e.target.files?.[0]); e.target.value = ''; }} />
          {!tally ? (
            <button className="dt-drop" onClick={() => tallyRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pickTally(e.dataTransfer.files[0]); }}>
              {busy === 'tally-preview' ? <Loader2 size={26} className="spin" /> : <FileUp size={26} />}<strong>Choose Tally XML file</strong><span className="small muted">or drop it here</span>
            </button>
          ) : (
            <div className="stack" style={{ gap: 12 }}>
              <div className="small muted">{tally.file}{tally.preview.company ? ` · company “${tally.preview.company}”` : ''}</div>
              <div className="dt-kinds">
                {(['customers', 'vendors', 'items'] as const).map((k) => { const I = KIND_ICON[k]; return (
                  <label key={k} className={`dt-kind ${tallyInc[k] ? 'on' : ''}`}>
                    <input type="checkbox" className="checkbox" checked={tallyInc[k]} onChange={(e) => setTallyInc({ ...tallyInc, [k]: e.target.checked })} disabled={!tally.preview.counts[k]} />
                    <I size={16} /><span><strong>{tally.preview.counts[k]}</strong> {KIND_LABEL[k].toLowerCase()}</span>
                    <span className="small muted">{tally.preview.sample[k].slice(0, 3).map((x) => x.name).join(', ')}</span>
                  </label>
                ); })}
              </div>
              {tallyRes ? Object.entries(tallyRes).map(([k, r]) => <Results key={k} r={r} title={KIND_LABEL[k as ImportKind]} />) : (
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn btn-secondary" onClick={() => setTally(null)}>Choose another file</button>
                  <button className="btn btn-primary" disabled={!!busy} onClick={runTally}>{busy === 'tally-import' && <Loader2 size={15} className="spin" />} Import</button>
                </div>
              )}
              {tallyRes && <button className="btn btn-secondary" style={{ alignSelf: 'flex-start' }} onClick={() => { setTally(null); setTallyRes(null); }}>Import another file</button>}
            </div>
          )}
        </div>
      </section>

      <section className="card dt-card mt-16">
        <div className="dt-head"><span className="dt-icon gold"><FileSpreadsheet size={18} /></span><div><h3>Import from any software</h3><p className="small muted">Vyapar, Busy, Marg, Zoho, Tally reports or your own Excel sheet (.xlsx or CSV). AI works out which column is which; check it before importing.</p></div></div>
        <div className="dt-body">
          <input ref={csvRef} type="file" accept=".csv,.txt,.tsv,.xlsx,.xls,text/csv" hidden onChange={(e) => { void pickCsv(e.target.files?.[0]); e.target.value = ''; }} />
          {!sheet ? (
            <>
            <button className="dt-drop" onClick={() => csvRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pickCsv(e.dataTransfer.files[0]); }}>
              {busy === 'map' ? <Loader2 size={26} className="spin" /> : <FileUp size={26} />}<strong>Choose an Excel or CSV file</strong><span className="small muted">customers, vendors, items, or your past sales invoices</span>
            </button>
            {/* Not everybody has a file to start from. An example with the right columns and one filled-in row
                is the shortest way from "I have my data in a book" to a file that imports cleanly. */}
            <div className="dt-samples small">
              <span className="muted">No file yet? Start from an example, fill it in and bring it back:</span>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                {(['customers', 'vendors', 'items', 'invoices'] as const).map((k) => {
                  const I = KIND_ICON[k];
                  return <button key={k} className="btn btn-secondary btn-sm" onClick={() => sampleCsv(k)}><I size={14} /> {KIND_LABEL[k]}</button>;
                })}
              </div>
              <p className="muted" style={{ margin: '8px 0 0' }}>
                A sales file has one row per line of a bill, with the bill number repeated — exactly how Tally,
                Vyapar and Zoho export a sales register. Imported bills keep their own numbers and dates, move
                no stock, and don’t touch the numbering of the bills you write here.
              </p>
            </div>
            </>
          ) : (
            <div className="stack" style={{ gap: 12 }}>
              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <span className="small muted">{sheet.file} · {sheet.rows.length} rows</span>
                <span className={`badge ${sheet.method === 'ai' ? 'badge-blue' : 'badge-gray'}`}>{sheet.method === 'ai' ? <><Sparkles size={11} /> Matched by AI</> : 'Matched by column names'}</span>
                <label className="row small" style={{ gap: 6, marginLeft: 'auto' }}>This file has
                  <select className="select" style={{ width: 170 }} value={sheet.kind} aria-label="What the file has" onChange={(e) => void remap(e.target.value as ImportKind)}>{(['customers', 'vendors', 'items', 'invoices'] as const).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
                </label>
              </div>
              {sheet.note && <div className="small" style={{ color: 'var(--amber-700)' }}><AlertTriangle size={12} /> {sheet.note}</div>}
              <div className="dt-map">
                {IMPORT_FIELDS[sheet.kind].map((f) => (
                  <label key={f.key} className={`dt-field ${isRequired(f) && !sheet.mapping[f.key] ? 'need' : ''}`}>
                    <span>{f.label}{isRequired(f) && ' *'}</span>
                    <select className="select" value={sheet.mapping[f.key] ?? ''} aria-label={`Column for ${f.label}`} onChange={(e) => setSheet({ ...sheet, mapping: { ...sheet.mapping, [f.key]: e.target.value || null } })}>
                      <option value="">— not in file —</option>{sheet.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <div className="table-wrap"><table className="table">
                <thead><tr>{IMPORT_FIELDS[sheet.kind].filter((f) => sheet.mapping[f.key]).map((f) => <th key={f.key}>{f.label}</th>)}</tr></thead>
                <tbody>{mapped.slice(0, 5).map((r, i) => <tr key={i}>{IMPORT_FIELDS[sheet.kind].filter((f) => sheet.mapping[f.key]).map((f) => <td key={f.key}>{r[f.key]}</td>)}</tr>)}</tbody>
              </table></div>
              {sheetRes ? (
                <><Results r={sheetRes} title={KIND_LABEL[sheet.kind]} /><button className="btn btn-secondary" style={{ alignSelf: 'flex-start' }} onClick={() => { setSheet(null); setSheetRes(null); }}>Import another file</button></>
              ) : (
                <>
                  {/*
                    * The number is not required — plenty of shops keep no numbering — but losing it is the most
                    * expensive thing this screen can do quietly. A file imported without it gets IMPORT/… numbers,
                    * and the payments file that names the real numbers then matches nothing: 967 rows, one useless
                    * error each, and no way to tell from there what went wrong. Said here, before anything is
                    * written, while it still costs one click to fix.
                    */}
                  {numberUnmapped && (
                    <p className="small" style={{ margin: '0 0 8px', color: 'var(--amber-700)' }}>
                      <strong>No column is picked for {numberUnmapped.replace(/\.$/, '')}.</strong> These {KIND_LABEL[sheet.kind].toLowerCase()} will be
                      given numbers like IMPORT/20260401/0001 instead of their own — and a payments or credit-note file
                      that names the real numbers will not find any of them. If your file has that column, pick it above.
                    </p>
                  )}
                  <div className="row" style={{ gap: 8 }}>
                    <button className="btn btn-secondary" onClick={() => setSheet(null)}>Choose another file</button>
                    <button className="btn btn-primary" disabled={!!busy || missing.length > 0} onClick={runSheet}>{busy === 'sheet' && <Loader2 size={15} className="spin" />} Import {sheet.rows.length} {KIND_LABEL[sheet.kind].toLowerCase()}</button>
                    {missing.length > 0 && <span className="small text-red">Choose the column for {missing.map((m) => m.label).join(', ')}</span>}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </section>

      <UndoUnnumberedImport />
    </div>
  );
}

/*
 * Taking a bad import back out again.
 *
 * An issued invoice cannot be deleted, and that is right: it is part of the GST record. But a bill imported from
 * a file whose number column was never recognised is not a record of anything -- it carries an invented IMPORT/…
 * number and no payment can ever be matched to it. A shop that imported 967 of those had no way forward at all,
 * and the advice to "import the file again" was useless while the first attempt sat on the books.
 *
 * The card only exists while such bills do, so it is invisible on a shop that has never hit this.
 */
function UndoUnnumberedImport() {
  const toast = useToast();
  const qc = useQueryClient();
  const me = useShopUser();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const { data, refetch } = useQuery({
    queryKey: ['unnumberedImport'],
    queryFn: () => api.get<{ total: number; heldBack: number }>('/shop/invoices/unnumbered-import'),
  });
  if (!data?.total || !me.can('sales.write')) return null;

  const removable = data.total - data.heldBack;
  const run = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ removed: number; heldBack: number }>('/shop/invoices/unnumbered-import/remove', { confirm: typed });
      toast('success', `${r.removed} bill${r.removed === 1 ? '' : 's'} removed`,
        r.heldBack ? `${r.heldBack} were kept because money or a credit note is recorded against them.` : 'Import the file again with the invoice number column picked.');
      setTyped('');
      await refetch();
      qc.invalidateQueries({ queryKey: ['invoices'] });
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); }
  };

  return (
    <section className="card dt-card mt-16">
      <div className="dt-head"><span className="dt-icon" style={{ background: 'var(--amber-100)', color: 'var(--amber-700)' }}><AlertTriangle size={18} /></span>
        <div><h3>{data.total} bill{data.total === 1 ? '' : 's'} imported without {data.total === 1 ? 'its' : 'their'} number</h3>
          <p className="small muted">
            {data.total === 1 ? 'It was' : 'They were'} given {data.total === 1 ? 'a number' : 'numbers'} like IMPORT/20260401/0001 because no invoice
            number column was picked, so a payments file naming the real numbers cannot match {data.total === 1 ? 'it' : 'them'}. Remove{data.total === 1 ? ' it' : ' them'} here,
            then import the file again with that column picked.
          </p>
        </div>
      </div>
      <div className="stack" style={{ gap: 10 }}>
        {data.heldBack > 0 && (
          <p className="small" style={{ margin: 0, color: 'var(--amber-700)' }}>
            {data.heldBack} of them will be kept: money or a credit note is already recorded against {data.heldBack === 1 ? 'it' : 'them'}, and that is a record worth
            more than the number. {removable === 0 ? 'That leaves nothing to remove here.' : `The other ${removable} can go.`}
          </p>
        )}
        {removable > 0 && (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="small" htmlFor="undo-import-confirm">Type <strong>delete</strong> to confirm</label>
            <input id="undo-import-confirm" className="input" style={{ width: 130 }} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="delete" autoComplete="off" />
            <button className="btn btn-danger" disabled={busy || typed.trim().toLowerCase() !== 'delete'} onClick={run}>
              {busy && <Loader2 size={15} className="spin" />} Remove {removable} bill{removable === 1 ? '' : 's'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

import { useMemo, useRef, useState } from 'react';
import { FileUp, Loader2, CheckCircle2, AlertTriangle, Download, X, ArrowRight, ArrowLeft } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/api/client';
import { Field, Modal } from './ui';
import { isXlsName, isXlsxName, xlsxToCsv } from '../../shared/xlsxRead';
import { parseCsvRaw, toCsv } from '../../shared/csv';
import { guessMapping, IMPORT_FIELDS } from '../../shared/columnMap';

/** Mandatory before anything can be imported. Everything else is optional and may be left unmatched. */
const MUST_HAVE = ['name'];

const TEMPLATE = [
  'Item Name,SKU,Barcode,Category,Brand,Unit,Purchase Price,Selling Price,MRP,Opening Stock,Reorder Level,HSN Code,GST %,Warehouse',
  'Brass Hinge 4 inch,BH-4,8901234567890,Hardware,Ashirvad,pcs,120,180,200,24,5,8302,18,',
  'Teak Beading 8ft,TB-8,,Timber,,pcs,210,320,360,12,4,4409,18,',
].join('\r\n') + '\r\n';

interface Result {
  created: number; updated: number; rows: number; dryRun: boolean;
  errors: Array<{ row: number; error: string }>;
  warnings?: string[];
  serials?: number;
}

/**
 * Bringing a shop's existing stock list in from its own spreadsheet.
 *
 * The steps are deliberate. A shop owner arrives with a file somebody else's software wrote and no idea
 * which of its columns we understand, so nothing is written until they have seen what we made of their
 * headings and what the import will do. The check step is not a second, simpler reading of the file: the
 * server runs the real import inside a savepoint and undoes it, so the figures shown are the figures that
 * committing will produce.
 */
export function StockImport({ open, onClose, branches }: { open: boolean; onClose: () => void; branches: Array<{ id: string; name: string }> }) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [csv, setCsv] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rowCount, setRowCount] = useState(0);
  const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [check, setCheck] = useState<Result | null>(null);
  const [done, setDone] = useState<Result | null>(null);

  const fields = IMPORT_FIELDS.items;
  const reset = () => { setStep(0); setFile(null); setCsv(''); setHeaders([]); setRowCount(0); setMapping({}); setCheck(null); setDone(null); setError(''); };
  const shut = () => { reset(); onClose(); };

  const take = async (f: File | null) => {
    setError(''); setCheck(null); setDone(null);
    if (!f) return;
    if (isXlsName(f.name)) return setError('This is an old Excel 97–2003 (.xls) file. In Excel use File → Save As → Excel Workbook (.xlsx) or CSV, then upload that.');
    setBusy(true);
    try {
      const text = isXlsxName(f.name) ? await xlsxToCsv(await f.arrayBuffer()) : await f.text();
      const { headers: h, rows } = parseCsvRaw(text);
      if (!rows.length) { setError('That file has a heading row but nothing under it.'); setBusy(false); return; }
      const guess = guessMapping('items', h);
      setFile(f); setCsv(text); setHeaders(h); setRowCount(rows.length);
      setMapping(Object.fromEntries(Object.entries(guess).filter(([, v]) => v).map(([k, v]) => [k, v!])));
      setStep(1);
    } catch {
      setError('That file could not be read. Save it again as .xlsx or CSV and try once more.');
    } finally { setBusy(false); }
  };

  const missing = useMemo(() => fields.filter((f) => MUST_HAVE.includes(f.key) && !mapping[f.key]).map((f) => f.label), [fields, mapping]);
  const unused = useMemo(() => headers.filter((h) => !Object.values(mapping).includes(h)), [headers, mapping]);

  const run = async (dryRun: boolean) => {
    setBusy(true); setError('');
    try {
      const r = await api.post<Result>('/shop/items/import', { csv, branchId, dryRun, mapping });
      if (dryRun) { setCheck(r); setStep(3); } else {
        setDone(r); setStep(4);
        for (const k of ['items', 'branches', 'stockAlerts', 'stockSummary']) qc.invalidateQueries({ queryKey: [k] });
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The import could not be completed. Nothing was saved.');
    } finally { setBusy(false); }
  };

  const problems = (check ?? done)?.errors ?? [];
  const problemHref = `data:text/csv;charset=utf-8,${encodeURIComponent(toCsv(problems as any, [{ key: 'row', label: 'Row in your file' }, { key: 'error', label: 'What needs fixing' }]))}`;
  const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`;
  const warehouse = branches.find((b) => b.id === branchId)?.name ?? '';
  const STEPS = ['Your file', 'Warehouse', 'Columns', 'Check', 'Done'];

  return (
    <Modal open={open} onClose={shut} title="Import stock from a spreadsheet" subtitle={STEPS[step]}
      footer={
        step === 4 ? <button className="btn btn-primary" onClick={shut}>Done</button> : (
          <>
            <button className="btn btn-secondary" onClick={step === 0 ? shut : () => setStep(step - 1)} disabled={busy}>
              {step === 0 ? 'Cancel' : <><ArrowLeft size={15} /> Back</>}
            </button>
            {step === 1 && <button className="btn btn-primary" disabled={!branchId} onClick={() => setStep(2)}>Next <ArrowRight size={15} /></button>}
            {step === 2 && <button className="btn btn-primary" disabled={busy || missing.length > 0} onClick={() => void run(true)}>{busy && <Loader2 size={15} className="spin" />} Check the file</button>}
            {step === 3 && <button className="btn btn-primary" disabled={busy || !check || check.created + check.updated === 0} onClick={() => void run(false)}>{busy && <Loader2 size={15} className="spin" />} Import {check ? check.created + check.updated : 0} item{check && check.created + check.updated === 1 ? '' : 's'}</button>}
          </>
        )
      }>
      <div className="stack" style={{ gap: 14 }}>
        <ol className="imp-steps">
          {STEPS.map((s, i) => <li key={s} className={i === step ? 'on' : i < step ? 'past' : ''}>{s}</li>)}
        </ol>

        {step === 0 && (
          <>
            <button type="button" onClick={() => fileRef.current?.click()} className="imp-drop"
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void take(e.dataTransfer.files[0] ?? null); }}>
              {busy ? <Loader2 size={26} className="spin" /> : <FileUp size={26} style={{ color: 'var(--brand-600)' }} />}
              <div style={{ fontWeight: 600, marginTop: 8 }}>Choose an Excel (.xlsx) or CSV file, or drop it here</div>
              <div className="small muted">Up to 5,000 rows at a time</div>
            </button>
            <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden
              onChange={(e) => { void take(e.target.files?.[0] ?? null); e.target.value = ''; }} />
            <a href={templateHref} download="corpus360-stock-template.csv" className="row small" style={{ gap: 6 }}><Download size={14} /> Download our template</a>
            <div className="small muted">
              Only <strong>Item Name</strong> is required. Everything else is optional: SKU, barcode, category, brand, unit,
              purchase and selling price, MRP, opening stock, reorder level, HSN and GST %. Your own column names are fine —
              we match them on the next steps and you can correct anything we get wrong.
            </div>
          </>
        )}

        {step >= 1 && file && step < 4 && (
          <div className="row between imp-file">
            <span className="small"><strong>{file.name}</strong> · {Math.max(1, Math.round(file.size / 1024))} KB · {rowCount} row{rowCount === 1 ? '' : 's'}</span>
            <button type="button" className="link-btn small" onClick={() => { reset(); }}><X size={13} /> Choose another</button>
          </div>
        )}

        {step === 1 && (
          <Field label="Put this stock in">
            <select className="select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <div className="small muted" style={{ marginTop: 6 }}>
              Rows that name a warehouse of their own go there instead. Any name we don’t recognise comes here, and we’ll say which.
            </div>
          </Field>
        )}

        {step === 2 && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="small muted">This is what we made of your headings. Change anything that isn’t right.</div>
            <div className="imp-map">
              {fields.map((f) => (
                <div key={f.key} className="imp-map-row">
                  <span className="small" style={{ fontWeight: 600 }}>{f.label}{MUST_HAVE.includes(f.key) && <span style={{ color: 'var(--red-600)' }}> *</span>}</span>
                  <select className="select" value={mapping[f.key] ?? ''} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value })}>
                    <option value="">— not in my file —</option>
                    {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
              ))}
            </div>
            {unused.length > 0 && <div className="small muted">Columns we aren’t using: {unused.join(', ')}</div>}
            {missing.length > 0 && (
              <div className="small" style={{ color: 'var(--amber-700)' }}>
                <AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> Choose which column holds the {missing.join(' and ')} before going on.
              </div>
            )}
          </div>
        )}

        {step === 3 && check && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="small">Nothing has been saved yet. If you import, here is what will happen to <strong>{warehouse}</strong>:</div>
            <div className="imp-counts">
              <div><strong>{check.rows}</strong><span>rows read</span></div>
              <div><strong>{check.created}</strong><span>new items</span></div>
              <div><strong>{check.updated}</strong><span>already here, will be updated</span></div>
              <div className={problems.length ? 'bad' : ''}><strong>{problems.length}</strong><span>rows we can’t use</span></div>
            </div>
            {(check.warnings ?? []).map((w) => (
              <div key={w} className="small" style={{ color: 'var(--amber-700)' }}><AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> {w}</div>
            ))}
            {problems.length > 0 && (
              <>
                <div className="small" style={{ color: 'var(--amber-700)' }}>These rows will be left out. Everything else still imports.</div>
                <div className="imp-problems">
                  {problems.slice(0, 50).map((e) => <div key={e.row} className="small">Row {e.row}: {e.error}</div>)}
                </div>
                <a href={problemHref} download="rows-to-fix.csv" className="row small" style={{ gap: 6 }}><Download size={14} /> Download these rows</a>
              </>
            )}
          </div>
        )}

        {step === 4 && done && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="row" style={{ gap: 10, color: 'var(--green-700)', fontWeight: 600 }}>
              <CheckCircle2 size={18} /> {done.created} added, {done.updated} updated in {warehouse}
              {done.serials ? ` · ${done.serials} IMEI / serial number${done.serials === 1 ? '' : 's'}` : ''}
            </div>
            {(done.warnings ?? []).map((w) => <div key={w} className="small" style={{ color: 'var(--amber-700)' }}>{w}</div>)}
            {problems.length > 0 && (
              <>
                <div className="small" style={{ color: 'var(--amber-700)' }}>{problems.length === 1 ? '1 row was' : `${problems.length} rows were`} left out.</div>
                <a href={problemHref} download="rows-to-fix.csv" className="row small" style={{ gap: 6 }}><Download size={14} /> Download them with the reason</a>
              </>
            )}
          </div>
        )}

        {error && <div className="field-error">{error}</div>}
      </div>
    </Modal>
  );
}

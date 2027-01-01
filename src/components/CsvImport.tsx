import { useRef, useState } from 'react';
import { FileUp, Loader2, CheckCircle2, AlertTriangle, Download } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/api/client';
import { Modal } from './ui';
import { isXlsName, isXlsxName, xlsxToCsv } from '../../shared/xlsxRead';
import { parseCsvRaw } from '../../shared/csv';
import { guessMapping, IMPORT_FIELDS, type ImportKind } from '../../shared/columnMap';

interface Result {
  created: number; updated: number; errors: Array<{ row: number; error: string }>; warnings?: string[]; serials?: number;
  /** Rows passed over because the shop already has them -- a statement imported twice, say. */
  skipped?: number;
}

/** CSV import dialog (Excel → "Save as CSV"). Shows per-row errors without losing the good rows. */
export function CsvImport({ open, onClose, endpoint, title, template, invalidate, kind }: { open: boolean; onClose: () => void; endpoint: string; title: string; template: string; invalidate: string[]; kind: ImportKind }) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  /*
   * What we make of the file's columns, worked out as soon as it is chosen rather than after it is sent.
   * A shop's own sheet almost never uses our column names, and being told "Name is required" three hundred
   * times afterwards is no way to find that out. Shown here, the same reading the server will do.
   */
  const [plan, setPlan] = useState<{ mapped: Array<[string, string]>; unused: string[]; missing: string[] } | null>(null);

  const reset = () => { setFile(null); setResult(null); setError(''); setPlan(null); };

  const look = async (f: File | null) => {
    setFile(f);
    setPlan(null);
    setError('');
    if (!f || isXlsName(f.name)) return;
    try {
      const text = isXlsxName(f.name) ? await xlsxToCsv(await f.arrayBuffer()) : await f.text();
      // The raw read keeps the headings as the shop typed them, so the preview can quote their own words
      // back at them rather than our tidied-up version of them.
      const { headers, rows } = parseCsvRaw(text);
      if (!rows.length) { setError('That file has a heading row but no data under it.'); return; }
      const mapping = guessMapping(kind, headers);
      const label = (k: string) => IMPORT_FIELDS[kind].find((x) => x.key === k)?.label ?? k;
      const used = new Set(Object.values(mapping).filter(Boolean) as string[]);
      setPlan({
        mapped: Object.entries(mapping).filter(([, h]) => h).map(([k, h]) => [h!, label(k)]),
        unused: headers.filter((h) => !used.has(h)),
        missing: IMPORT_FIELDS[kind].filter((x) => x.required && !mapping[x.key]).map((x) => x.label),
      });
    } catch {
      // Reading it here is a courtesy; if it cannot be read the server will say why in plain words.
    }
  };
  const run = async () => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      if (isXlsName(file.name)) throw new ApiError(400, 'This is an old Excel 97–2003 (.xls) file. In Excel use File → Save As → Excel Workbook (.xlsx) or CSV, then upload that.');
      // An Excel workbook is read here as it is (IMEIs keep every digit); a CSV is sent as text.
      const csv = isXlsxName(file.name) ? await xlsxToCsv(await file.arrayBuffer()) : await file.text();
      const r = await api.post<Result>(endpoint, { csv });
      setResult(r);
      for (const k of invalidate) qc.invalidateQueries({ queryKey: [k] });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };
  const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(template)}`;

  return (
    <Modal open={open} onClose={() => { reset(); onClose(); }} title={title} subtitle="Upload the Excel file (.xlsx) as it is, or a CSV file."
      footer={result ? <button className="btn btn-primary" onClick={() => { reset(); onClose(); }}>Done</button> : (
        <><button className="btn btn-secondary" onClick={() => { reset(); onClose(); }}>Cancel</button><button className="btn btn-primary" disabled={!file || busy} onClick={run}>{busy && <Loader2 size={15} className="spin" />} Import</button></>
      )}>
      {result ? (
        <div className="stack" style={{ gap: 12 }}>
          <div className="row" style={{ gap: 10, color: 'var(--green-700)', fontWeight: 600 }}><CheckCircle2 size={18} /> {result.created} created{result.updated ? `, ${result.updated} updated` : ''}{result.serials ? ` · ${result.serials} IMEI / serial number${result.serials === 1 ? '' : 's'} saved` : ''}</div>
          {/*
            * Rows the shop already had. Without this, importing the same statement twice reads "0 created"
            * with no reason given, which looks broken when it is the feature working exactly as intended.
            */}
          {!!result.skipped && (
            <div className="small muted">
              {result.skipped} row{result.skipped > 1 ? 's were' : ' was'} already on your books, so {result.skipped > 1 ? 'they were' : 'it was'} left alone — nothing has been entered twice.
            </div>
          )}
          {(result.warnings ?? []).length > 0 && (
            <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
              {result.warnings!.map((w) => <div key={w} className="small" style={{ padding: '6px 10px', borderBottom: '1px solid var(--ink-150)', color: 'var(--amber-700)' }}>{w}</div>)}
            </div>
          )}
          {result.errors.length > 0 && (
            <div>
              <div className="row small" style={{ gap: 6, color: 'var(--amber-700)', fontWeight: 600, marginBottom: 6 }}><AlertTriangle size={15} /> {result.errors.length} row{result.errors.length > 1 ? 's' : ''} could not be imported</div>
              <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
                {result.errors.map((e) => <div key={e.row} className="small" style={{ padding: '6px 10px', borderBottom: '1px solid var(--ink-150)' }}>Row {e.row}: {e.error}</div>)}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="stack" style={{ gap: 14 }}>
          <button type="button" onClick={() => fileRef.current?.click()} style={{ border: '2px dashed var(--border-strong)', borderRadius: 8, padding: 28, background: 'var(--ink-50)', cursor: 'pointer', color: 'var(--ink-700)' }}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void look(e.dataTransfer.files[0] ?? null); }}>
            <FileUp size={26} style={{ color: 'var(--brand-600)' }} />
            <div style={{ fontWeight: 600, marginTop: 8 }}>{file ? file.name : 'Choose an Excel (.xlsx) or CSV file, or drop it here'}</div>
            {file && <div className="small muted">{Math.round(file.size / 1024)} KB</div>}
          </button>
          <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => void look(e.target.files?.[0] ?? null)} />
          {plan && (
            <div className="stack" style={{ gap: 8, border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px' }}>
              <div className="small" style={{ fontWeight: 600 }}>What we read from your columns</div>
              {plan.mapped.length === 0 && <div className="small muted">None of the headings were recognised. Check the first row holds the column names.</div>}
              {plan.mapped.map(([from, to]) => (
                <div key={from} className="small row" style={{ gap: 6 }}>
                  <span className="mono">{from}</span><span className="muted">→</span><span style={{ fontWeight: 600 }}>{to}</span>
                </div>
              ))}
              {plan.unused.length > 0 && <div className="small muted">Not used: {plan.unused.join(', ')}</div>}
              {plan.missing.length > 0 && (
                <div className="small" style={{ color: 'var(--amber-700)' }}>
                  <AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> No column found for {plan.missing.join(' or ')}. Rename that heading in your file, or use the sample template below.
                </div>
              )}
            </div>
          )}
          <a href={templateHref} download="template.csv" className="row small" style={{ gap: 6 }}><Download size={14} /> Download a sample template</a>
          {error && <div className="field-error">{error}</div>}
        </div>
      )}
    </Modal>
  );
}

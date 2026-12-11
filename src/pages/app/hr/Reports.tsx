import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, ChevronLeft, Download } from 'lucide-react';
import { api } from '@/api/client';
import { Empty, H, Section, niceDay, todayIst } from './common';
import { addDays } from '../../../../shared/people';

interface ReportMeta { key: string; title: string; group: string; description: string }
interface Report { key: string; title: string; description: string; from: string; to: string; scope: string; columns: string[]; rows: Array<Array<string | number>> }

/** Reports with a date range (the others show the current state). */
const DATED = new Set(['career-history', 'time-logs', 'timesheets', 'claims']);

export function ReportList() {
  const list = useQuery({ queryKey: ['hr', 'reports'], queryFn: () => api.get<{ reports: ReportMeta[]; scope: string }>(`${H}/reports`) });
  const groups = [...new Set((list.data?.reports ?? []).map((r) => r.group))];
  return (
    <div>
      <p className="small muted" style={{ marginTop: 0 }}>Reports cover {list.data?.scope ?? '…'}. Managers see their team; HR sees everyone.</p>
      {groups.map((g) => (
        <section key={g} className="hrp-ops">
          <h2 className="hr-h">{g}</h2>
          <div className="hrp-tiles">
            {list.data!.reports.filter((r) => r.group === g).map((r) => (
              <Link key={r.key} to={`/app/hr/reports/${r.key}`} className="card hrp-tile">
                <span className="hrp-tile-icon"><BarChart3 size={20} /></span>
                <span><strong>{r.title}</strong><span className="small muted">{r.description}</span></span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const csvCell = (v: string | number) => { const s = String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };

export function ReportView() {
  const { key = '' } = useParams();
  const t = todayIst();
  const [from, setFrom] = useState(addDays(t, -30));
  const [to, setTo] = useState(t);
  const r = useQuery({ queryKey: ['hr', 'report', key, from, to], queryFn: () => api.get<Report>(`${H}/reports/${key}?from=${from}&to=${to}`), retry: false });
  const exportCsv = () => {
    if (!r.data) return;
    const csv = [r.data.columns, ...r.data.rows].map((row) => row.map(csvCell).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    a.download = `${key}-${from}-to-${to}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  if (r.isError) return <Empty>{(r.error as Error).message}</Empty>;
  const d = r.data;
  return (
    <div>
      <Link to="/app/hr/reports" className="btn btn-ghost btn-sm" style={{ marginBottom: 8 }}><ChevronLeft size={14} /> All reports</Link>
      <Section title={d?.title ?? 'Report'} pad={false} actions={<>
        {DATED.has(key) && <>
          <input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From" style={{ width: 'auto' }} />
          <input className="input" type="date" value={to} min={from} max={t} onChange={(e) => setTo(e.target.value)} aria-label="To" style={{ width: 'auto' }} />
        </>}
        <button className="btn btn-secondary btn-sm" disabled={!d?.rows.length} onClick={exportCsv}><Download size={14} /> CSV</button>
      </>}>
        {d && <div className="card-body small muted" style={{ paddingBottom: 0 }}>{d.description} Covers {d.scope}{DATED.has(key) ? `, ${niceDay(d.from)} – ${niceDay(d.to)}` : ''}.</div>}
        {!d ? <div className="skeleton" style={{ height: 200, margin: 16 }} /> : d.rows.length ? (
          <div className="table-wrap"><table className="table">
            <thead><tr>{d.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{d.rows.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j} className={j === 0 ? 'strong' : ''}>{v}</td>)}</tr>)}</tbody>
          </table></div>
        ) : <div className="card-body"><Empty>Nothing to show for this period.</Empty></div>}
      </Section>
    </div>
  );
}

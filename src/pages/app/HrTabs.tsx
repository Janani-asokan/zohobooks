import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck2, CalendarDays, CalendarPlus, Check, Clock, Coffee, Pencil, Plane, Plus, Sparkles, Trash2, UserCheck, UserRound, Users, X } from 'lucide-react';
import { api, fieldErrors } from '@/api/client';
import { useMut } from '@/api/hooks';
import { Badge, EmptyState, Field, Modal } from '@/components/ui';
import { ExportMenu } from '@/components/ExportMenu';
import type { ReportTable } from '@/lib/report';
import { hoursText } from '../../../shared/attendance';
import { istMinuteOfDay, STATUS_LABEL, WEEKDAYS, type DayRow, type DayStatus, type Totals } from '../../../shared/hr';
import { istTime } from '../../../shared/support';

/* ---------- shared bits ---------- */

const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const niceDay = (d: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { ...opts, timeZone: 'UTC' });
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const STATUS_TONE: Record<DayStatus, string> = { present: 'green', late: 'amber', half: 'amber', absent: 'red', weekend: 'gray', holiday: 'teal', leave: 'blue', today: 'gray', upcoming: 'gray' };
const REQ_TONE: Record<string, string> = { pending: 'amber', approved: 'green', rejected: 'red', cancelled: 'gray' };
const StatusBadge = ({ s }: { s: DayStatus }) => (s === 'upcoming' ? <span className="muted">—</span> : <Badge tone={STATUS_TONE[s]} plain>{STATUS_LABEL[s]}</Badge>);
const hm = (iso: string) => { const m = istMinuteOfDay(iso); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const late = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m late` : `${m} min late`);
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

interface ShiftLite { id: string; name: string; start: string; end: string; weeklyOff: number[]; secondStart?: string | null; secondEnd?: string | null }
// A shop that shuts for the afternoon reads as a four-hour shift unless the evening is named too.
const shiftText = (s: ShiftLite | null) =>
  (s ? `${s.name} · ${s.start}–${s.end}${s.secondStart && s.secondEnd ? ` and ${s.secondStart}–${s.secondEnd}` : ''}` : 'No shift set');

/** This week / last week / this month / last month, as India dates. */
function periods() {
  const t = todayIst();
  const wd = (new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const monday = addDays(t, -wd);
  const first = `${t.slice(0, 7)}-01`;
  const lastMonthEnd = addDays(first, -1);
  return {
    week: { label: 'This week', from: monday, to: addDays(monday, 6) },
    lastWeek: { label: 'Last week', from: addDays(monday, -7), to: addDays(monday, -1) },
    month: { label: 'This month', from: first, to: addDays(`${addDays(first, 32).slice(0, 7)}-01`, -1) },
    lastMonth: { label: 'Last month', from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
  };
}
type PeriodKey = keyof ReturnType<typeof periods>;

function PeriodPicker({ value, onChange }: { value: PeriodKey; onChange: (k: PeriodKey) => void }) {
  const p = periods();
  return (
    <div className="segmented" role="group" aria-label="Period">
      {(Object.keys(p) as PeriodKey[]).map((k) => <button key={k} type="button" className={value === k ? 'active' : ''} onClick={() => onChange(k)}>{p[k].label}</button>)}
    </div>
  );
}

/** Zoho-style footer: payable days, present, on duty, paid leave, holidays, weekend… */
function TotalsBar({ t }: { t: Totals }) {
  const items: Array<[string, number, string]> = [
    ['Payable days', t.payableDays, 'brand'], ['Present', t.present, 'green'], ['On duty', t.onDuty, 'blue'], ['Paid leave', t.paidLeave, 'blue'],
    ['Unpaid leave', t.unpaidLeave, 'gray'], ['Holidays', t.holidays, 'teal'], ['Weekend', t.weekend, 'gray'], ['Absent', t.absent, 'red'], ['Late', t.late, 'amber'],
  ];
  return (
    <div className="hr-totals">
      {items.map(([l, v, tone]) => <div key={l} className={`hr-total hr-t-${tone}`}><strong>{v}{l === 'Late' ? (v === 1 ? ' time' : ' times') : v === 1 ? ' day' : ' days'}</strong><span>{l}</span></div>)}
      <div className="hr-total"><strong>{hoursText(t.payableMinutes)}</strong><span>Payable hours</span></div>
    </div>
  );
}

/* ---------- Team today (reportees board) ---------- */

interface TeamPerson { id: string; name: string; role: string; managerName: string | null; shift: ShiftLite | null; state: 'in' | 'out' | 'not-in' | 'leave' | 'holiday' | 'weekend'; firstIn: string | null; lastOut: string | null; minutes: number; lateByMin: number; onDuty: boolean; leave: { type: string; half: boolean } | null; holiday: string | null }
interface LeaveReq { id: string; userId: string; userName: string; typeId: string; typeName: string; paid: boolean; color: string; from: string; to: string; halfDay: boolean; days: number; reason: string; status: string; decidedBy: string | null; decidedAt: string | null; decisionNote: string; createdAt: string }
interface Team { day: string; scope: 'all' | 'reportees'; pending: { leave: number; regularization: number }; holidays: Array<{ day: string; name: string }>; upcomingLeave: LeaveReq[]; people: TeamPerson[] }
const STATE: Record<TeamPerson['state'], [string, string]> = { in: ['In', 'green'], out: ['Checked out', 'gray'], 'not-in': ['Not in yet', 'amber'], leave: ['On leave', 'blue'], holiday: ['Holiday', 'teal'], weekend: ['Weekly off', 'gray'] };

export function TeamToday({ children, goTab }: { children?: ReactNode; goTab: (t: string) => void }) {
  const q = useQuery({ queryKey: ['attendance', 'team'], queryFn: () => api.get<Team>('/shop/attendance/team'), refetchInterval: 15_000, refetchOnWindowFocus: true });
  const [filter, setFilter] = useState<'all' | TeamPerson['state']>('all');
  const d = q.data;
  const count = (s: TeamPerson['state']) => d?.people.filter((p) => p.state === s).length ?? 0;
  const shown = (d?.people ?? []).filter((p) => filter === 'all' || p.state === filter);
  const pending = (d?.pending.leave ?? 0) + (d?.pending.regularization ?? 0);
  return (
    <>
      <div className="hr-kpis">
        {([['all', 'Team', d?.people.length ?? 0, Users], ['in', 'In now', count('in'), UserCheck], ['not-in', 'Not in yet', count('not-in'), Clock], ['leave', 'On leave', count('leave'), Plane], ['out', 'Checked out', count('out'), Coffee]] as const).map(([k, l, n, Icon]) => (
          <button key={k} type="button" className={`card hr-kpi ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)} aria-pressed={filter === k}>
            <Icon size={18} /><span className="stat-value">{n}</span><span>{l}</span>
          </button>
        ))}
        {pending > 0 && (
          <button type="button" className="card hr-kpi hr-kpi-alert" onClick={() => goTab('leave')}><CalendarCheck2 size={18} /><span className="stat-value">{pending}</span><span>Requests to decide</span></button>
        )}
      </div>
      <div className="hr-team-layout">
        <section>
          <h3 className="hr-h">{d?.scope === 'reportees' ? 'My reportees' : 'Everyone'} today</h3>
          {!d ? <div className="skeleton" style={{ height: 180 }} /> : shown.length === 0 ? <p className="muted">Nobody here.</p> : (
            <div className="hr-cards">
              {shown.map((p) => (
                <div key={p.id} className="card hr-person">
                  <div className="hr-avatar" aria-hidden="true">{initials(p.name)}</div>
                  <div className="hr-person-main">
                    <strong>{p.name}</strong>
                    <span className="small muted">{p.role}{p.managerName ? ` · reports to ${p.managerName}` : ''}</span>
                    <span className="small">{shiftText(p.shift)}</span>
                    <div className="hr-person-row">
                      <Badge tone={STATE[p.state][1]} plain>{STATE[p.state][0]}</Badge>
                      {p.firstIn && <span className="small">In {istTime(p.firstIn)}{p.lastOut && p.state === 'out' ? ` · Out ${istTime(p.lastOut)}` : ''}</span>}
                      {p.lateByMin > 0 && <Badge tone="amber" plain>{late(p.lateByMin)}</Badge>}
                      {p.onDuty && <Badge tone="blue" plain>On duty</Badge>}
                      {p.leave && <span className="small muted">{p.leave.type}{p.leave.half ? ' (half day)' : ''}</span>}
                      {p.holiday && <span className="small muted">{p.holiday}</span>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
        <aside className="hr-side">
          <div className="card card-body">
            <h4 className="hr-h4"><Plane size={16} /> On leave in the next 2 weeks</h4>
            {!d?.upcomingLeave.length ? <p className="small muted">No approved leave coming up.</p> : (
              <ul className="hr-mini">{d.upcomingLeave.map((l) => <li key={l.id}><strong>{l.userName}</strong><span className="small muted">{niceDay(l.from)}{l.to !== l.from ? ` – ${niceDay(l.to)}` : ''} · {l.typeName}</span></li>)}</ul>
            )}
          </div>
          <div className="card card-body">
            <h4 className="hr-h4"><CalendarDays size={16} /> Next holidays</h4>
            {!d?.holidays.length ? <p className="small muted">No holidays added. <button type="button" className="link-btn" onClick={() => goTab('holidays')}>Add holidays</button></p> : (
              <ul className="hr-mini">{d.holidays.map((h) => <li key={h.day}><strong>{h.name}</strong><span className="small muted">{niceDay(h.day, { weekday: 'long', day: 'numeric', month: 'long' })}</span></li>)}</ul>
            )}
          </div>
        </aside>
      </div>
      {children}
    </>
  );
}

/* ---------- Attendance summary ---------- */

interface PersonSummary { id: string; name: string; role: string; managerName: string | null; shift: ShiftLite | null; rows: DayRow[]; totals: Totals }
interface Reg { id: string; userId: string; userName: string; day: string; inTime: string | null; outTime: string | null; reason: string; status: string; decidedBy: string | null; decisionNote: string; createdAt: string }

export function Summary({ canSeeOthers }: { canSeeOthers: boolean }) {
  const [period, setPeriod] = useState<PeriodKey>('week');
  const [view, setView] = useState<'person' | 'everyone'>('person');
  const [userId, setUserId] = useState('');
  const range = periods()[period];
  return (
    <>
      <div className="row hr-toolbar">
        {canSeeOthers && (
          <div className="segmented" role="group" aria-label="View">
            <button type="button" className={view === 'person' ? 'active' : ''} onClick={() => setView('person')}><UserRound size={14} /> One person</button>
            <button type="button" className={view === 'everyone' ? 'active' : ''} onClick={() => setView('everyone')}><Users size={14} /> Everyone</button>
          </div>
        )}
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>
      {view === 'person' ? <PersonSummaryView from={range.from} to={range.to} label={range.label} userId={userId} setUserId={setUserId} /> : <EveryoneSummary from={range.from} to={range.to} label={range.label} />}
    </>
  );
}

function PersonSummaryView({ from, to, label, userId, setUserId }: { from: string; to: string; label: string; userId: string; setUserId: (v: string) => void }) {
  const q = useQuery({
    queryKey: ['attendance', 'summary', from, to, userId],
    queryFn: () => api.get<{ from: string; to: string; person: PersonSummary; people: Array<{ id: string; name: string }> }>(`/shop/attendance/summary?from=${from}&to=${to}${userId ? `&userId=${userId}` : ''}`),
  });
  const regs = useQuery({ queryKey: ['attendance', 'regs'], queryFn: () => api.get<{ canApprove: boolean; mine: Reg[]; team: Reg[] }>('/shop/attendance/regularizations') });
  const [fix, setFix] = useState<DayRow | null>(null);
  const p = q.data?.person;
  const isMe = !userId;
  const table = (): ReportTable | null => p ? {
    title: `Attendance summary: ${p.name}`, subtitle: `${niceDay(from, { day: 'numeric', month: 'short', year: 'numeric' })} – ${niceDay(to, { day: 'numeric', month: 'short', year: 'numeric' })} · ${shiftText(p.shift)}`, filename: `Attendance_${p.name.replace(/\W+/g, '_')}_${from}`,
    columns: [{ label: 'Date' }, { label: 'First in' }, { label: 'Last out' }, { label: 'Total hours', align: 'right' }, { label: 'Payable hours', align: 'right' }, { label: 'Status' }, { label: 'Regularization' }],
    rows: [
      ...p.rows.map((r) => ({ cells: [niceDay(r.day), r.firstIn ? istTime(r.firstIn) : '—', r.lastOut ? istTime(r.lastOut) : '—', r.minutes ? hoursText(r.minutes) : '—', r.payableMinutes ? hoursText(r.payableMinutes) : '—', `${STATUS_LABEL[r.status]}${r.holiday ? `: ${r.holiday}` : r.leave ? `: ${r.leave.type}` : ''}`, r.regularization ?? ''] })),
      { kind: 'total' as const, cells: ['Totals', '', '', hoursText(p.totals.minutes), hoursText(p.totals.payableMinutes), `Payable ${p.totals.payableDays} · Present ${p.totals.present} · Paid leave ${p.totals.paidLeave} · Holidays ${p.totals.holidays} · Weekend ${p.totals.weekend} · Absent ${p.totals.absent}`, ''] },
    ],
  } : null;
  const today = todayIst();
  return (
    <>
      <div className="row hr-toolbar">
        {(q.data?.people.length ?? 0) > 1 && (
          <select className="select" value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Staff member" style={{ width: 220 }}>
            <option value="">Me</option>
            {q.data!.people.filter((x) => x.id !== p?.id || userId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
        <span className="small muted">{label}: {niceDay(from)} – {niceDay(to)}</span>
        <span style={{ flex: 1 }} />
        <ExportMenu table={table} disabled={!p} />
      </div>
      {!p ? <div className="skeleton" style={{ height: 300 }} /> : (
        <div className="card">
          <div className="hr-sum-head">
            <div className="hr-avatar" aria-hidden="true">{initials(p.name)}</div>
            <div><strong>{p.name}</strong><div className="small muted">{p.role} · {shiftText(p.shift)}{p.shift ? ` · weekly off ${p.shift.weeklyOff.map((w) => WEEKDAYS[w]).join(', ') || 'none'}` : ''}</div></div>
          </div>
          <div className="table-wrap">
            <table className="table hr-sum">
              <thead><tr><th>Date</th><th>First in</th><th>Last out</th><th className="num">Total hours</th><th className="num">Payable hours</th><th>Status</th><th>Regularization</th></tr></thead>
              <tbody>
                {p.rows.map((r) => (
                  <tr key={r.day} className={r.day === today ? 'hr-today' : r.status === 'weekend' || r.status === 'holiday' ? 'hr-off' : ''}>
                    <td className="strong">{niceDay(r.day)}{r.day === today && <span className="small muted"> · today</span>}</td>
                    <td>{r.firstIn ? istTime(r.firstIn) : '—'}{r.lateByMin > 0 && (
                      <div className="small" style={{ color: 'var(--amber-700)' }}>
                        {/* On a split shift the lateness may be a late return, not a late arrival: say so. */}
                        {r.lateFirstMin > 0 ? late(r.lateFirstMin) : null}
                        {r.lateByMin > r.lateFirstMin && (
                          <div>{late(r.lateByMin - r.lateFirstMin)} back after the shop reopened</div>
                        )}
                      </div>
                    )}</td>
                    <td>{r.lastOut ? istTime(r.lastOut) : '—'}{r.open && r.day !== today && <div className="small" style={{ color: 'var(--amber-700)' }}>No check-out</div>}</td>
                    <td className="num">
                      {r.minutes ? hoursText(r.minutes) : '—'}
                      {/* Why the total is what it is: a day of two sittings reads oddly without the break beside it. */}
                      {r.sittings > 1 && (
                        <div className="small muted" style={{ fontWeight: 400 }}>
                          {r.sittings} sittings{r.breakTakenMin > 0 ? ` · ${hoursText(r.breakTakenMin)} break` : ''}
                        </div>
                      )}
                    </td>
                    <td className="num">{r.payableMinutes ? hoursText(r.payableMinutes) : '—'}</td>
                    <td><StatusBadge s={r.status} />{(r.holiday || r.leave) && <div className="small muted">{r.holiday ?? `${r.leave!.type}${r.leave!.half ? ' (half)' : ''}`}</div>}{r.onDuty && <div className="small muted">On duty (away from shop)</div>}</td>
                    <td>
                      {r.regularization ? <Badge tone={REQ_TONE[r.regularization]} plain>{r.regularization[0]!.toUpperCase() + r.regularization.slice(1)}</Badge>
                        : isMe && r.day <= today && r.day >= addDays(today, -45) && (r.status === 'absent' || r.status === 'late' || r.status === 'half' || r.open)
                          ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFix(r)}><Pencil size={13} /> Regularize</button> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TotalsBar t={p.totals} />
        </div>
      )}
      {isMe && regs.data && regs.data.mine.length > 0 && <MyRegs regs={regs.data.mine} />}
      {fix && <RegularizeModal row={fix} onClose={() => setFix(null)} />}
    </>
  );
}

function MyRegs({ regs }: { regs: Reg[] }) {
  const cancel = useMut((id: string) => api.post(`/shop/attendance/regularizations/${id}/cancel`), [['attendance']], { success: 'Request cancelled' });
  return (
    <section className="card" style={{ marginTop: 16 }}>
      <div className="card-header"><h3>My regularization requests</h3></div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Day</th><th>Times asked</th><th>Reason</th><th>Status</th><th /></tr></thead>
          <tbody>{regs.map((r) => (
            <tr key={r.id}>
              <td className="strong">{niceDay(r.day)}</td><td>{[r.inTime && `In ${r.inTime}`, r.outTime && `Out ${r.outTime}`].filter(Boolean).join(' · ')}</td>
              <td>{r.reason}{r.decisionNote && <div className="small muted">{r.decidedBy}: {r.decisionNote}</div>}</td>
              <td><Badge tone={REQ_TONE[r.status]} plain>{r.status}</Badge></td>
              <td>{r.status === 'pending' && <button type="button" className="btn btn-ghost btn-sm" disabled={cancel.isPending} onClick={() => cancel.mutate(r.id)}>Cancel</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}

function RegularizeModal({ row, onClose }: { row: DayRow; onClose: () => void }) {
  const [inTime, setIn] = useState(row.firstIn ? hm(row.firstIn) : '');
  const [outTime, setOut] = useState(row.lastOut && !row.open ? hm(row.lastOut) : '');
  const [reason, setReason] = useState('');
  const save = useMut((b: object) => api.post('/shop/attendance/regularizations', b), [['attendance']], { success: 'Sent for approval' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title={`Regularize ${niceDay(row.day, { weekday: 'long', day: 'numeric', month: 'long' })}`} subtitle="Give the right times; your manager approves them and they are added to your attendance."
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate({ day: row.day, inTime: inTime || null, outTime: outTime || null, reason }, { onSuccess: onClose })}>Send for approval</button></>}>
      <div className="form-grid">
        <Field label="Check-in time" error={err.inTime}><input className="input" type="time" value={inTime} onChange={(e) => setIn(e.target.value)} /></Field>
        <Field label="Check-out time" error={err.outTime}><input className="input" type="time" value={outTime} onChange={(e) => setOut(e.target.value)} /></Field>
        <Field label="What happened?" required error={err.reason} className="span-all"><input className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Forgot to check out, phone battery died…" /></Field>
      </div>
    </Modal>
  );
}

interface EveryoneRow { id: string; name: string; role: string; shift: ShiftLite | null; totals: Totals; statuses: DayStatus[] }
const LETTER: Record<DayStatus, string> = { present: 'P', late: 'L', half: '½', absent: 'A', weekend: 'W', holiday: 'H', leave: 'LV', today: '·', upcoming: '' };

function EveryoneSummary({ from, to, label }: { from: string; to: string; label: string }) {
  const q = useQuery({ queryKey: ['attendance', 'summary-all', from, to], queryFn: () => api.get<{ from: string; to: string; days: string[]; people: EveryoneRow[] }>(`/shop/attendance/summary/all?from=${from}&to=${to}`) });
  const d = q.data;
  const table = (): ReportTable | null => d ? {
    title: 'Attendance register', subtitle: `${label}: ${niceDay(from, { day: 'numeric', month: 'short', year: 'numeric' })} – ${niceDay(to, { day: 'numeric', month: 'short', year: 'numeric' })}`, filename: `Attendance_register_${from}`, landscape: true,
    columns: [{ label: 'Staff' }, { label: 'Shift' }, { label: 'Payable days', align: 'right' }, { label: 'Present', align: 'right' }, { label: 'Late', align: 'right' }, { label: 'On duty', align: 'right' }, { label: 'Paid leave', align: 'right' }, { label: 'Unpaid leave', align: 'right' }, { label: 'Holidays', align: 'right' }, { label: 'Weekend', align: 'right' }, { label: 'Absent', align: 'right' }, { label: 'Hours', align: 'right' }, { label: 'Payable hours', align: 'right' }],
    rows: d.people.map((p) => ({ cells: [p.name, p.shift?.name ?? '—', p.totals.payableDays, p.totals.present, p.totals.late, p.totals.onDuty, p.totals.paidLeave, p.totals.unpaidLeave, p.totals.holidays, p.totals.weekend, p.totals.absent, hoursText(p.totals.minutes), hoursText(p.totals.payableMinutes)] })),
    note: 'Payable days = present + paid leave + holidays + weekly offs (up to today).',
  } : null;
  return (
    <>
      <div className="row hr-toolbar"><span className="small muted">{label}: {niceDay(from)} – {niceDay(to)}</span><span style={{ flex: 1 }} /><ExportMenu table={table} disabled={!d} /></div>
      <div className="card table-wrap">
        <table className="table att-month hr-register">
          <thead><tr><th>Staff</th><th className="num">Payable days</th><th className="num">Present</th><th className="num">Leave</th><th className="num">Absent</th><th className="num">Hours</th>{d?.days.map((x) => <th key={x} className="att-day" title={niceDay(x)}>{Number(x.slice(8))}</th>)}</tr></thead>
          <tbody>
            {(d?.people ?? []).map((p) => (
              <tr key={p.id}>
                <td className="strong">{p.name}<div className="small muted">{p.shift?.name ?? 'No shift'}{p.totals.late ? ` · ${p.totals.late} late` : ''}</div></td>
                <td className="num strong">{p.totals.payableDays}</td><td className="num">{p.totals.present}</td><td className="num">{p.totals.paidLeave + p.totals.unpaidLeave}</td><td className="num">{p.totals.absent}</td><td className="num">{hoursText(p.totals.payableMinutes)}</td>
                {p.statuses.map((s, i) => <td key={i} className={`att-day hr-s-${s}`} title={`${niceDay(d!.days[i]!)}: ${STATUS_LABEL[s]}`}>{LETTER[s]}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {d && d.people.length === 0 && <EmptyState icon={UserRound} title="No staff" text="Add staff in Settings → Users to take their attendance." />}
      </div>
      <p className="small muted">P present · L late · ½ half day · LV leave · H holiday · W weekly off · A absent. Payable days = present + paid leave + holidays + weekly offs, up to today.</p>
    </>
  );
}

/* ---------- Leave tracker ---------- */

interface LeaveType { id: string; name: string; paid: boolean; yearlyDays: number; color: string }
interface Balance extends LeaveType { taken: number; pending: number; left: number | null }
interface LeaveData { year: string; canApprove: boolean; mine: LeaveReq[]; team: LeaveReq[]; balances: Balance[]; types: LeaveType[] }

export function LeaveTracker({ canManage, goTab }: { canManage: boolean; goTab: (t: string) => void }) {
  /*
   * Leave is charged to the year it starts in, so somebody booking January leave in December is spending next
   * year's allowance. Without a way to change the year they could only ever see this year's figures, and the
   * balance beside their booking was not the balance it came out of. The holidays tab already works this way.
   */
  const [year, setYear] = useState(() => todayIst().slice(0, 4));
  const q = useQuery({ queryKey: ['attendance', 'leave', year], queryFn: () => api.get<LeaveData>(`/shop/attendance/leave?year=${year}`) });
  const regs = useQuery({ queryKey: ['attendance', 'regs'], queryFn: () => api.get<{ canApprove: boolean; mine: Reg[]; team: Reg[] }>('/shop/attendance/regularizations') });
  const [apply, setApply] = useState(false);
  const [deciding, setDeciding] = useState<{ kind: 'leave' | 'reg'; id: string; name: string } | null>(null);
  const defaults = useMut(() => api.post('/shop/attendance/leave-types/defaults'), [['attendance']], { success: 'Leave types added' });
  const cancel = useMut((id: string) => api.post(`/shop/attendance/leave/${id}/cancel`), [['attendance']], { success: 'Leave cancelled' });
  const decide = useMut(({ kind, id, approve, note }: { kind: 'leave' | 'reg'; id: string; approve: boolean; note?: string }) =>
    api.post(`/shop/attendance/${kind === 'leave' ? 'leave' : 'regularizations'}/${id}/decision`, { approve, note: note ?? '' }), [['attendance']], { success: (_o, v) => (v.approve ? 'Approved' : 'Rejected') });
  const d = q.data;
  if (!d) return <div className="skeleton" style={{ height: 240 }} />;
  const pendingLeave = d.team.filter((r) => r.status === 'pending');
  const pendingRegs = (regs.data?.team ?? []).filter((r) => r.status === 'pending');
  const today = todayIst();
  const thisYear = Number(today.slice(0, 4));
  const onLeaveToday = d.team.filter((r) => r.status === 'approved' && r.from <= today && r.to >= today);
  return (
    <>
      {d.types.length === 0 ? (
        <div className="card card-body hr-empty">
          <Sparkles size={22} />
          {canManage ? <>
            <div><strong>Set up leave types to start</strong><p className="small muted">Add the usual ones (casual 12, sick 6, earned 15 days a year, and leave without pay) and change them any time in Shifts & setup.</p></div>
            <div className="row" style={{ gap: 8 }}><button className="btn btn-primary" disabled={defaults.isPending} onClick={() => defaults.mutate(undefined)}>Add the usual leave types</button><button className="btn btn-secondary" onClick={() => goTab('shifts')}>Set them up myself</button></div>
          </> : <div><strong>Leave isn’t set up yet</strong><p className="small muted">Ask the owner to add leave types; then you can apply for leave here.</p></div>}
        </div>
      ) : (
        <>
          <div className="row hr-toolbar"><h3 className="hr-h" style={{ margin: 0 }}>My leave {d.year}</h3><span style={{ flex: 1 }} />
            <select className="select" value={year} onChange={(e) => setYear(e.target.value)} style={{ width: 110 }} aria-label="Leave year">
              {[thisYear - 1, thisYear, thisYear + 1].map((v) => <option key={v}>{v}</option>)}
            </select>
            <button className="btn btn-primary" onClick={() => setApply(true)}><CalendarPlus size={16} /> Apply leave</button></div>
          <div className="hr-balances">
            {d.balances.map((b) => (
              <div key={b.id} className={`card hr-bal hr-c-${b.color}`}>
                <span className="hr-bal-name">{b.name}{!b.paid && <span className="small muted"> · unpaid</span>}</span>
                <strong className="stat-value">{b.left === null ? b.taken : b.left}</strong>
                <span className="small muted">{b.left === null ? 'days taken' : `left of ${b.yearlyDays}`} · {b.taken} taken{b.pending ? ` · ${b.pending} waiting` : ''}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {(d.canApprove || regs.data?.canApprove) && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-header"><h3>Requests to decide</h3><p>{pendingLeave.length + pendingRegs.length ? `${pendingLeave.length} leave · ${pendingRegs.length} regularization` : 'Nothing waiting.'}</p></div>
          {pendingLeave.length + pendingRegs.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Staff</th><th>Request</th><th>When</th><th>Reason</th><th /></tr></thead>
                <tbody>
                  {pendingLeave.map((r) => (
                    <tr key={r.id}>
                      <td className="strong">{r.userName}</td><td><Badge tone="blue" plain>{r.typeName}</Badge> {days(r.days)}</td>
                      <td>{niceDay(r.from)}{r.to !== r.from ? ` – ${niceDay(r.to)}` : ''}{r.halfDay ? ' (half day)' : ''}</td><td>{r.reason || <span className="muted">—</span>}</td>
                      <td className="hr-actions"><button className="btn btn-primary btn-sm" disabled={decide.isPending} onClick={() => decide.mutate({ kind: 'leave', id: r.id, approve: true })}><Check size={14} /> Approve</button><button className="btn btn-ghost btn-sm" onClick={() => setDeciding({ kind: 'leave', id: r.id, name: r.userName })}><X size={14} /> Reject</button></td>
                    </tr>
                  ))}
                  {pendingRegs.map((r) => (
                    <tr key={r.id}>
                      <td className="strong">{r.userName}</td><td><Badge tone="amber" plain>Regularization</Badge></td>
                      <td>{niceDay(r.day)} · {[r.inTime && `in ${r.inTime}`, r.outTime && `out ${r.outTime}`].filter(Boolean).join(', ')}</td><td>{r.reason}</td>
                      <td className="hr-actions"><button className="btn btn-primary btn-sm" disabled={decide.isPending} onClick={() => decide.mutate({ kind: 'reg', id: r.id, approve: true })}><Check size={14} /> Approve</button><button className="btn btn-ghost btn-sm" onClick={() => setDeciding({ kind: 'reg', id: r.id, name: r.userName })}><X size={14} /> Reject</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {d.canApprove && onLeaveToday.length > 0 && (
        <section className="card card-body" style={{ marginTop: 16 }}>
          <h4 className="hr-h4"><Plane size={16} /> On leave today</h4>
          <div className="hr-chips">{onLeaveToday.map((r) => <span key={r.id} className="hr-chip"><span className="hr-avatar sm">{initials(r.userName)}</span>{r.userName} · {r.typeName}</span>)}</div>
        </section>
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-header"><h3>My leave requests</h3></div>
        {d.mine.length === 0 ? <div className="card-body"><p className="muted">No leave asked for this year.</p></div> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Type</th><th>When</th><th className="num">Days</th><th>Reason</th><th>Status</th><th /></tr></thead>
              <tbody>{d.mine.map((r) => (
                <tr key={r.id}>
                  <td className="strong">{r.typeName}</td><td>{niceDay(r.from)}{r.to !== r.from ? ` – ${niceDay(r.to)}` : ''}{r.halfDay ? ' (half day)' : ''}</td><td className="num">{r.days}</td>
                  <td>{r.reason || <span className="muted">—</span>}{r.decisionNote && <div className="small muted">{r.decidedBy}: {r.decisionNote}</div>}</td>
                  <td><Badge tone={REQ_TONE[r.status]} plain>{r.status}</Badge>{r.decidedBy && r.status !== 'cancelled' && <div className="small muted">by {r.decidedBy}</div>}</td>
                  <td>{(r.status === 'pending' || (r.status === 'approved' && r.from > today)) && <button className="btn btn-ghost btn-sm" disabled={cancel.isPending} onClick={() => window.confirm('Cancel this leave?') && cancel.mutate(r.id)}>Cancel</button>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      {d.canApprove && d.team.some((r) => r.status !== 'pending') && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-header"><h3>Team leave {d.year}</h3></div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Staff</th><th>Type</th><th>When</th><th className="num">Days</th><th>Status</th>{canManage && <th />}</tr></thead>
              <tbody>{d.team.filter((r) => r.status !== 'pending').map((r) => (
                <tr key={r.id}>
                  <td className="strong">{r.userName}</td><td>{r.typeName}</td><td>{niceDay(r.from)}{r.to !== r.from ? ` – ${niceDay(r.to)}` : ''}</td><td className="num">{r.days}</td>
                  <td><Badge tone={REQ_TONE[r.status]} plain>{r.status}</Badge>{r.decidedBy && <div className="small muted">by {r.decidedBy}</div>}</td>
                  {canManage && <td>{r.status === 'approved' && <button className="btn btn-ghost btn-sm" onClick={() => window.confirm(`Cancel ${r.userName}’s leave?`) && cancel.mutate(r.id)}>Cancel</button>}</td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      )}

      {apply && <ApplyLeave types={d.types} balances={d.balances} onClose={() => setApply(false)} />}
      {deciding && <RejectModal who={deciding.name} busy={decide.isPending} onClose={() => setDeciding(null)} onReject={(note) => decide.mutate({ kind: deciding.kind, id: deciding.id, approve: false, note }, { onSuccess: () => setDeciding(null) })} />}
    </>
  );
}

function RejectModal({ who, busy, onClose, onReject }: { who: string; busy: boolean; onClose: () => void; onReject: (note: string) => void }) {
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  return (
    <Modal open onClose={onClose} title={`Reject ${who}’s request`} subtitle="They will see your reason."
      footer={<><button className="btn btn-secondary" onClick={onClose}>Back</button><button className="btn btn-danger" disabled={busy} onClick={() => { setTried(true); if (note.trim().length >= 3) onReject(note.trim()); }}>Reject</button></>}>
      <Field label="Reason" required error={tried && note.trim().length < 3 ? 'Say why, so they know' : undefined}><input className="input" autoFocus value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Stock-taking that week; please pick other days" /></Field>
    </Modal>
  );
}

function ApplyLeave({ types, balances, onClose }: { types: LeaveType[]; balances: Balance[]; onClose: () => void }) {
  const [typeId, setTypeId] = useState('');
  const [from, setFrom] = useState(todayIst());
  const [to, setTo] = useState(todayIst());
  const [half, setHalf] = useState(false);
  const [reason, setReason] = useState('');
  const save = useMut((b: object) => api.post('/shop/attendance/leave', b), [['attendance']], { success: 'Leave applied: waiting for approval' });
  const err = fieldErrors(save.error);
  const bal = balances.find((b) => b.id === typeId);
  return (
    <Modal open onClose={onClose} title="Apply leave" subtitle="Weekly offs and holidays inside the dates aren’t counted."
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate({ typeId: typeId || undefined, from, to: half ? from : to, halfDay: half, reason }, { onSuccess: onClose })}>Apply</button></>}>
      <div className="form-grid">
        <Field label="Leave type" required error={err.typeId} className="span-all" hint={bal ? (bal.left === null ? `${bal.taken} taken this year` : `${bal.left} of ${bal.yearlyDays} days left this year`) : undefined}>
          <select className="select" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            <option value="">Pick the type of leave</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}{t.paid ? '' : ' (unpaid)'}</option>)}
          </select>
        </Field>
        <Field label={half ? 'Day' : 'From'} required error={err.from}><input className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></Field>
        {!half && <Field label="To" required error={err.to}><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>}
        <label className="row span-all hr-check"><input type="checkbox" className="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} /> Half day</label>
        <Field label="Reason" className="span-all" error={err.reason}><input className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Optional" /></Field>
      </div>
    </Modal>
  );
}

/* ---------- Holidays ---------- */

export function Holidays({ canManage }: { canManage: boolean }) {
  const [year, setYear] = useState(() => todayIst().slice(0, 4));
  const q = useQuery({ queryKey: ['attendance', 'holidays', year], queryFn: () => api.get<Array<{ id: string; day: string; name: string }>>(`/shop/attendance/holidays?year=${year}`) });
  const [day, setDay] = useState('');
  const [name, setName] = useState('');
  const add = useMut((b: object) => api.post('/shop/attendance/holidays', b), [['attendance']], { success: 'Holiday added' });
  const del = useMut((id: string) => api.del(`/shop/attendance/holidays/${id}`), [['attendance']], { success: 'Holiday removed' });
  const err = fieldErrors(add.error);
  const today = todayIst();
  const y = Number(todayIst().slice(0, 4));
  return (
    <div className="hr-two">
      <section className="card">
        <div className="card-header row" style={{ justifyContent: 'space-between' }}>
          <h3>Holidays {year}</h3>
          <select className="select" value={year} onChange={(e) => setYear(e.target.value)} style={{ width: 110 }} aria-label="Year">{[y - 1, y, y + 1].map((v) => <option key={v}>{v}</option>)}</select>
        </div>
        {!q.data ? <div className="skeleton" style={{ height: 160, margin: 16 }} /> : q.data.length === 0 ? <EmptyState icon={CalendarDays} title="No holidays yet" text={canManage ? 'Add your shop’s holidays; they count as paid days off in the attendance summary.' : 'The owner hasn’t added holidays for this year.'} /> : (
          <ul className="hr-holidays">
            {q.data.map((h) => (
              <li key={h.id} className={h.day < today ? 'past' : ''}>
                <span className="hr-hday"><strong>{Number(h.day.slice(8))}</strong><small>{niceDay(h.day, { month: 'short' })}</small></span>
                <span className="hr-hname"><strong>{h.name}</strong><small className="muted">{niceDay(h.day, { weekday: 'long' })}</small></span>
                {canManage && <button className="icon-btn" aria-label={`Remove ${h.name}`} onClick={() => window.confirm(`Remove ${h.name}?`) && del.mutate(h.id)}><Trash2 size={15} /></button>}
              </li>
            ))}
          </ul>
        )}
      </section>
      {canManage && (
        <section className="card card-body">
          <h3 style={{ marginTop: 0 }}>Add a holiday</h3>
          <div className="form-grid">
            <Field label="Date" required error={err.day}><input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
            <Field label="Name" required error={err.name}><input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Diwali, Pongal, Independence Day…" /></Field>
          </div>
          <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={add.isPending} onClick={() => add.mutate({ day, name }, { onSuccess: () => { setName(''); setDay(''); } })}><Plus size={15} /> Add holiday</button>
        </section>
      )}
    </div>
  );
}

/* ---------- Shifts & setup ---------- */

interface ShiftFull extends ShiftLite { graceMin: number; breakMin: number; isDefault: boolean }
interface StaffRow { id: string; name: string; role: string; active: boolean; shiftId: string | null; managerId: string | null; managerName: string | null }

/**
 * How strict check-in is. Staff attendance comes with every business, so the owner picks the method here instead of
 * buying a level. Location-only is the default so nobody is shut out by a phone without a fingerprint reader.
 */
const METHODS: Array<{ key: 'manual' | 'thumb'; name: string; text: string }> = [
  { key: 'thumb', name: 'Fingerprint required', text: 'Every check-in and check-out must be a finger read on the shop’s reader. A punch without one is refused — nobody can check in by tapping a button. Pick this if you have an MFS100. You can still mark someone in by hand from Team today, with a reason, and it is recorded as a manual mark.' },
  { key: 'manual', name: 'Manual attendance allowed', text: 'Staff tap Check in on their own phone; where they were is recorded. No fingerprint is asked for. For staff who work away from the shop.' },
];

/**
 * Duplicate-scan protection. A finger resting on the reader reads several times a second, and a person who
 * thinks the page has not responded taps again; without a window the second read checks them straight back
 * out. 0 is offered for the rare shop that really does punch twice in a row.
 */
const DEBOUNCE: Array<{ s: number; name: string }> = [
  { s: 0, name: 'Off' }, { s: 30, name: '30 seconds' }, { s: 60, name: '1 minute' },
  { s: 120, name: '2 minutes' }, { s: 300, name: '5 minutes' },
];

function CheckinMethod() {
  const me = useQuery({ queryKey: ['attendance', 'me'], queryFn: () => api.get<{ level: string; debounceSeconds: number }>('/shop/attendance/me') });
  const set = useMut((method: string) => api.put('/shop/attendance/method', { method }), [['attendance']], { success: 'Saved' });
  const setGap = useMut((seconds: number) => api.put('/shop/attendance/debounce', { seconds }), [['attendance']], { success: 'Saved' });
  const gap = me.data?.debounceSeconds ?? 60;
  const now = me.data?.level ?? 'manual';
  return (
    <section className="card">
      <div className="card-header"><div><h3>Attendance verification mode</h3><p>Included for every business. Pick whether a fingerprint is required to check in and out.</p></div></div>
      <div className="card-body hr-methods">
        {METHODS.map((m) => (
          <label key={m.key} className={`hr-method ${now === m.key ? 'is-on' : ''}`}>
            <input type="radio" name="attendance-method" checked={now === m.key} disabled={set.isPending} onChange={() => set.mutate(m.key)} />
            <span><b>{m.name}</b><small>{m.text}</small></span>
          </label>
        ))}
      </div>
      <div className="card-body" style={{ borderTop: '1px solid var(--border)' }}>
        <label className="field" style={{ maxWidth: 360 }}>
          <span>Ignore a repeat punch within</span>
          <select value={gap} disabled={setGap.isPending} onChange={(e) => setGap.mutate(Number(e.target.value))}>
            {DEBOUNCE.map((d) => <option key={d.s} value={d.s}>{d.name}</option>)}
          </select>
        </label>
        <p className="small muted" style={{ margin: '6px 0 0', maxWidth: '70ch' }}>
          A second punch inside this window is treated as the same touch and refused, instead of checking the
          person back out. Staff can still check in and out as many times as they like in a day — this only
          catches a finger left on the reader or a double tap.
        </p>
      </div>
    </section>
  );
}

/**
 * "Everyone here runs attendance." Corpus360 Lite is sold to shop owners, and in most shops the whole team is trusted
 * with the register and the scanner, so this is one switch rather than a trip through the roles matrix. It adds
 * attendance.manage to every role in this business and nothing else. Only the owner sees it enabled, because it
 * widens what the shop's own staff can see about each other.
 */
function AllStaffSwitch() {
  const q = useQuery({ queryKey: ['attendance', 'all-staff'], queryFn: () => api.get<{ on: boolean; canChange: boolean }>('/shop/attendance/all-staff') });
  const set = useMut((on: boolean) => api.put('/shop/attendance/all-staff', { on }), [['attendance'], ['me']],
    { success: 'Saved. Everyone reloads the page to see the change.' });
  const d = q.data;
  return (
    <section className="card">
      <div className="card-header"><div><h3>Who runs attendance</h3><p>By default only you and your managers see everyone’s check-ins. Turn this on and every person in this business gets the register, the team board, shifts and the thumb scanner.</p></div></div>
      <div className="card-body">
        <label className={`hr-method ${d?.on ? 'is-on' : ''}`} style={{ maxWidth: 560 }}>
          <input type="checkbox" checked={!!d?.on} disabled={!d?.canChange || set.isPending} onChange={(e) => set.mutate(e.target.checked)} />
          <span><b>Let everyone in this business run attendance</b>
            <small>{d?.canChange
              ? 'Each person still only checks themselves in and out. This is about who can see and manage the rest.'
              : 'Only the owner can change this.'}</small></span>
        </label>
      </div>
    </section>
  );
}

export function ShiftsSetup({ places }: { places: ReactNode }) {
  const shifts = useQuery({ queryKey: ['attendance', 'shifts'], queryFn: () => api.get<ShiftFull[]>('/shop/attendance/shifts') });
  const staff = useQuery({ queryKey: ['attendance', 'staff'], queryFn: () => api.get<StaffRow[]>('/shop/attendance/staff') });
  const types = useQuery({ queryKey: ['attendance', 'leave-types'], queryFn: () => api.get<LeaveType[]>('/shop/attendance/leave-types') });
  const [edit, setEdit] = useState<ShiftFull | 'new' | null>(null);
  const [editType, setEditType] = useState<LeaveType | 'new' | null>(null);
  const delShift = useMut((id: string) => api.del(`/shop/attendance/shifts/${id}`), [['attendance']], { success: 'Shift removed' });
  const delType = useMut((id: string) => api.del(`/shop/attendance/leave-types/${id}`), [['attendance']], { success: 'Leave type removed' });
  const assign = useMut(({ id, shiftId, managerId }: { id: string; shiftId: string | null; managerId: string | null }) => api.put(`/shop/attendance/staff/${id}`, { shiftId, managerId }), [['attendance']], { success: 'Saved' });
  const active = (staff.data ?? []).filter((s) => s.active);
  const def = shifts.data?.find((s) => s.isDefault);
  return (
    <div className="hr-setup">
      <CheckinMethod />
      <AllStaffSwitch />
      <section className="card">
        <div className="card-header row" style={{ justifyContent: 'space-between' }}>
          <div><h3>Shifts</h3><p>Working hours, grace for late arrival, break and weekly offs.</p></div>
          <button className="btn btn-primary btn-sm" onClick={() => setEdit('new')}><Plus size={14} /> New shift</button>
        </div>
        {shifts.data?.length === 0 ? <EmptyState icon={Clock} title="No shifts yet" text="Add your shop’s timing (for example 9:30 to 6:30, Sunday off) so late arrivals, half days and payable hours are worked out." action={<button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={15} /> New shift</button>} /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Shift</th><th>Timing</th><th className="num">Grace</th><th className="num">Break</th><th>Weekly off</th><th className="num">Staff</th><th /></tr></thead>
              <tbody>{(shifts.data ?? []).map((s) => (
                <tr key={s.id}>
                  <td className="strong">{s.name}{s.isDefault && <> <Badge tone="teal" plain>Default</Badge></>}</td>
                  <td>{s.start} – {s.end}{s.secondStart && s.secondEnd && <div className="small muted">then {s.secondStart} – {s.secondEnd}</div>}</td><td className="num">{s.graceMin} min</td><td className="num">{s.breakMin} min</td>
                  <td>{s.weeklyOff.map((w) => WEEKDAYS[w]).join(', ') || 'None'}</td>
                  <td className="num">{active.filter((p) => p.shiftId === s.id || (!p.shiftId && s.isDefault)).length}</td>
                  <td className="hr-actions"><button className="icon-btn" aria-label={`Edit ${s.name}`} onClick={() => setEdit(s)}><Pencil size={15} /></button><button className="icon-btn" aria-label={`Remove ${s.name}`} onClick={() => window.confirm(`Remove the ${s.name} shift?`) && delShift.mutate(s.id)}><Trash2 size={15} /></button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-header"><h3>Staff shifts and reporting</h3><p>Who works which shift, and who approves their leave. Without a shift, the default shift applies.</p></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Staff</th><th>Shift</th><th>Reports to</th></tr></thead>
            <tbody>{active.map((p) => (
              <tr key={p.id}>
                <td className="strong">{p.name}<div className="small muted">{p.role}</div></td>
                <td><select className="select" value={p.shiftId ?? ''} aria-label={`Shift for ${p.name}`} onChange={(e) => assign.mutate({ id: p.id, shiftId: e.target.value || null, managerId: p.managerId })}>
                  <option value="">{def ? `Default (${def.name})` : 'No shift'}</option>
                  {(shifts.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name} · {s.start}–{s.end}</option>)}
                </select></td>
                <td><select className="select" value={p.managerId ?? ''} aria-label={`Manager of ${p.name}`} onChange={(e) => assign.mutate({ id: p.id, shiftId: p.shiftId, managerId: e.target.value || null })}>
                  <option value="">Owner / attendance managers</option>
                  {active.filter((m) => m.id !== p.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-header row" style={{ justifyContent: 'space-between' }}>
          <div><h3>Leave types</h3><p>Paid or unpaid, and how many days a year (0 = no limit).</p></div>
          <button className="btn btn-primary btn-sm" onClick={() => setEditType('new')}><Plus size={14} /> New leave type</button>
        </div>
        {types.data?.length === 0 ? <div className="card-body"><p className="muted">No leave types yet. Add them here, or open Leave and choose “Add the usual leave types”.</p></div> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Leave type</th><th>Paid</th><th className="num">Days a year</th><th /></tr></thead>
              <tbody>{(types.data ?? []).map((t) => (
                <tr key={t.id}>
                  <td className="strong"><span className={`hr-dot hr-c-${t.color}`} /> {t.name}</td><td>{t.paid ? 'Paid' : 'Unpaid'}</td><td className="num">{t.yearlyDays || 'No limit'}</td>
                  <td className="hr-actions"><button className="icon-btn" aria-label={`Edit ${t.name}`} onClick={() => setEditType(t)}><Pencil size={15} /></button><button className="icon-btn" aria-label={`Remove ${t.name}`} onClick={() => window.confirm(`Remove ${t.name}? Past leave stays in the records.`) && delType.mutate(t.id)}><Trash2 size={15} /></button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h3 className="hr-h">Shop locations</h3>
        {places}
      </section>

      {edit && <ShiftModal shift={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {editType && <LeaveTypeModal type={editType === 'new' ? null : editType} onClose={() => setEditType(null)} />}
    </div>
  );
}

function ShiftModal({ shift, onClose }: { shift: ShiftFull | null; onClose: () => void }) {
  const [f, setF] = useState({
    name: shift?.name ?? 'General shift', start: shift?.start ?? '09:30', end: shift?.end ?? '18:30',
    graceMin: shift?.graceMin ?? 10, breakMin: shift?.breakMin ?? 60, weeklyOff: shift?.weeklyOff ?? [0],
    isDefault: shift?.isDefault ?? false,
    secondStart: shift?.secondStart ?? null as string | null, secondEnd: shift?.secondEnd ?? null as string | null,
  });
  // A shop that shuts for the afternoon. Off by default, because most shops run straight through.
  const [split, setSplit] = useState(!!shift?.secondStart);
  const save = useMut((b: typeof f) => (shift ? api.put(`/shop/attendance/shifts/${shift.id}`, b) : api.post('/shop/attendance/shifts', b)), [['attendance']], { success: 'Shift saved' });
  const err = fieldErrors(save.error);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const hours = useMemo(() => {
    const span = (from: string, to: string) => {
      const [a, b] = [from, to].map((t) => { const [h, m] = t.split(':').map(Number); return (h ?? 0) * 60 + (m ?? 0); }) as [number, number];
      let len = b - a; if (len <= 0) len += 1440; return len;
    };
    const total = span(f.start, f.end) + (split && f.secondStart && f.secondEnd ? span(f.secondStart, f.secondEnd) : 0);
    return Math.max(0, total - f.breakMin);
  }, [f.start, f.end, f.breakMin, f.secondStart, f.secondEnd, split]);
  return (
    <Modal open onClose={onClose} title={shift ? `Edit ${shift.name}` : 'New shift'} subtitle={`${hoursText(hours)} of work a day`}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate({ ...f, secondStart: split ? f.secondStart : null, secondEnd: split ? f.secondEnd : null }, { onSuccess: onClose })}>Save shift</button></>}>
      <div className="form-grid">
        <Field label="Shift name" required error={err.name} className="span-all"><input className="input" value={f.name} maxLength={60} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Starts" required error={err.start}><input className="input" type="time" value={f.start} onChange={(e) => set('start', e.target.value)} /></Field>
        <Field label="Ends" required error={err.end}><input className="input" type="time" value={f.end} onChange={(e) => set('end', e.target.value)} /></Field>
        <Field label="Grace for late arrival (minutes)" error={err.graceMin}><input className="input" type="number" min={0} max={240} value={f.graceMin} onChange={(e) => set('graceMin', Number(e.target.value))} /></Field>
        <Field label="Break (minutes)" hint="Only taken off if they did not punch out for it" error={err.breakMin}><input className="input" type="number" min={0} max={480} value={f.breakMin} onChange={(e) => set('breakMin', Number(e.target.value))} /></Field>
        <label className="row span-all hr-check">
          <input type="checkbox" className="checkbox" checked={split}
            onChange={(e) => {
              setSplit(e.target.checked);
              // Turning this on for the first time: the gap between the sittings is the real break, so the
              // hour this form suggests for a straight-through shift would be an hour taken off twice over.
              if (e.target.checked && !f.secondStart) setF((x) => ({ ...x, secondStart: '16:00', secondEnd: '21:00', breakMin: 0 }));
            }} />
          The shop shuts in the middle of the day and opens again
        </label>
        {split && <>
          <Field label="Second sitting starts" required error={err.secondStart}><input className="input" type="time" value={f.secondStart ?? ''} onChange={(e) => set('secondStart', e.target.value)} /></Field>
          <Field label="Second sitting ends" required error={err.secondEnd}><input className="input" type="time" value={f.secondEnd ?? ''} onChange={(e) => set('secondEnd', e.target.value)} /></Field>
          <p className="small muted span-all" style={{ margin: 0 }}>
            The hours in between are the shop being shut, not a break — nothing is deducted for them. Coming back
            late after it reopens is counted as late, the same as arriving late in the morning.
          </p>
        </>}
        <Field label="Weekly off" className="span-all" error={err.weeklyOff}>
          <div className="hr-weekdays">{WEEKDAYS.map((w, i) => (
            <button key={w} type="button" className={f.weeklyOff.includes(i) ? 'on' : ''} aria-pressed={f.weeklyOff.includes(i)} onClick={() => set('weeklyOff', f.weeklyOff.includes(i) ? f.weeklyOff.filter((x) => x !== i) : [...f.weeklyOff, i])}>{w}</button>
          ))}</div>
        </Field>
        <label className="row span-all hr-check"><input type="checkbox" className="checkbox" checked={f.isDefault} onChange={(e) => set('isDefault', e.target.checked)} /> Default shift (for staff who have none)</label>
      </div>
    </Modal>
  );
}

function LeaveTypeModal({ type, onClose }: { type: LeaveType | null; onClose: () => void }) {
  const [f, setF] = useState({ name: type?.name ?? '', paid: type?.paid ?? true, yearlyDays: type?.yearlyDays ?? 12, color: type?.color ?? 'green' });
  const save = useMut((b: typeof f) => (type ? api.put(`/shop/attendance/leave-types/${type.id}`, b) : api.post('/shop/attendance/leave-types', b)), [['attendance']], { success: 'Leave type saved' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title={type ? `Edit ${type.name}` : 'New leave type'}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(f, { onSuccess: onClose })}>Save</button></>}>
      <div className="form-grid">
        <Field label="Name" required error={err.name} className="span-all"><input className="input" value={f.name} maxLength={40} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Casual leave" /></Field>
        <Field label="Days a year" hint="0 = no limit" error={err.yearlyDays}><input className="input" type="number" min={0} max={366} step={0.5} value={f.yearlyDays} onChange={(e) => setF({ ...f, yearlyDays: Number(e.target.value) })} /></Field>
        <Field label="Colour"><select className="select" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })}>{['green', 'blue', 'purple', 'amber', 'red', 'gray'].map((c) => <option key={c} value={c}>{c[0]!.toUpperCase() + c.slice(1)}</option>)}</select></Field>
        <label className="row span-all hr-check"><input type="checkbox" className="checkbox" checked={f.paid} onChange={(e) => setF({ ...f, paid: e.target.checked })} /> Paid leave (counts as a payable day)</label>
      </div>
    </Modal>
  );
}


/* ---------- Dashboard ---------- */

interface DashData {
  from: string; to: string; day: string;
  today: { total: number; in: number; out: number; absent: number; leave: number; off: number; late: number };
  range: { minutes: number; payableMinutes: number; overtimeMinutes: number; present: number; absent: number; payableDays: number; attendancePct: number | null };
  trend: Array<{ day: string; present: number; late: number; absent: number; leave: number; off: number; pending: number }>;
  byShift: Array<{ id: string; name: string; people: number; present: number; absent: number }>;
  noShift: number;
  recent: Array<{ name: string; kind: 'in' | 'out'; at: string; method: string }>;
}
const KIND: Record<string, [string, string]> = { in: ['In', 'green'], out: ['Out', 'gray'] };

function Kpi({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: string }) {
  return (
    <div className="card card-body hr-kpi">
      <div className="small muted">{label}</div>
      <div className="hr-kpi-n" style={tone ? { color: `var(--${tone}-700)` } : undefined}>{value}</div>
      {hint && <div className="small muted">{hint}</div>}
    </div>
  );
}

/**
 * The shop at a glance: where everyone stands today, how the chosen period went, the day-by-day trend and the
 * last few punches. Every number comes from the one dashboard call, which is built on the same summariser as the
 * register and the team board, so nothing here can disagree with those tabs.
 */
export function Dashboard({ goTab }: { goTab: (t: string) => void }) {
  const [period, setPeriod] = useState<PeriodKey>('month');
  const range = periods()[period];
  const q = useQuery({
    queryKey: ['attendance', 'dashboard', range.from, range.to],
    queryFn: () => api.get<DashData>(`/shop/attendance/dashboard?from=${range.from}&to=${range.to}`),
  });
  const d = q.data;
  const peak = Math.max(1, ...(d?.trend ?? []).map((t) => t.present + t.absent + t.leave + t.off));
  return (
    <>
      <div className="row hr-toolbar">
        <span className="small muted">{range.label}: {niceDay(range.from)} – {niceDay(range.to)}</span>
        <span style={{ flex: 1 }} />
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>
      {!d ? <div className="skeleton" style={{ height: 320 }} /> : (
        <>
          <h3 className="hr-h">Today, {niceDay(d.day, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
          <div className="stat-grid hr-kpis">
            <Kpi label="Staff" value={d.today.total} hint="counted in attendance" />
            <Kpi label="Checked in now" value={d.today.in} tone="green" />
            <Kpi label="Checked out" value={d.today.out} />
            <Kpi label="Not in yet" value={d.today.absent} tone={d.today.absent ? 'amber' : undefined} />
            <Kpi label="On leave" value={d.today.leave} />
            <Kpi label="Late today" value={d.today.late} tone={d.today.late ? 'amber' : undefined} />
          </div>

          <h3 className="hr-h" style={{ marginTop: 24 }}>{range.label}</h3>
          <div className="stat-grid hr-kpis">
            <Kpi label="Attendance" value={d.range.attendancePct === null ? '—' : `${d.range.attendancePct}%`} hint="of the days people were expected in" />
            <Kpi label="Days present" value={d.range.present} hint={`${d.range.absent} absent`} />
            <Kpi label="Hours worked" value={hoursText(d.range.minutes)} />
            <Kpi label="Payable hours" value={hoursText(d.range.payableMinutes)} hint="includes paid leave, holidays and offs" />
            <Kpi label="Overtime" value={hoursText(d.range.overtimeMinutes)} hint="past shift length; staff with no shift aren’t counted" />
            <Kpi label="Payable days" value={d.range.payableDays} />
          </div>

          <section className="card" style={{ marginTop: 16 }}>
            <div className="card-header"><div><h3>Day by day</h3><p>Present, absent and on leave across {range.label.toLowerCase()}.</p></div></div>
            <div className="card-body hr-trend" role="img" aria-label={`Attendance from ${niceDay(d.from)} to ${niceDay(d.to)}`}>
              {d.trend.map((t) => (
                <div key={t.day} className="hr-trend-col" title={`${niceDay(t.day)}: ${t.present} present, ${t.absent} absent, ${t.leave} on leave, ${t.off} off`}>
                  <div className="hr-trend-bar">
                    <span className="hr-b-present" style={{ height: `${(t.present / peak) * 100}%` }} />
                    <span className="hr-b-absent" style={{ height: `${(t.absent / peak) * 100}%` }} />
                    <span className="hr-b-leave" style={{ height: `${(t.leave / peak) * 100}%` }} />
                  </div>
                  <small>{Number(t.day.slice(8))}</small>
                </div>
              ))}
            </div>
            <p className="small muted" style={{ padding: '0 16px 12px' }}>
              <span className="hr-key hr-b-present" /> Present <span className="hr-key hr-b-absent" /> Absent <span className="hr-key hr-b-leave" /> On leave
            </p>
          </section>

          <div className="hr-dash-2">
            <section className="card">
              <div className="card-header"><div><h3>By shift</h3><p>Who is on which shift, and how the period went for each.</p></div></div>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Shift</th><th className="num">People</th><th className="num">Days present</th><th className="num">Absent</th></tr></thead>
                  <tbody>
                    {d.byShift.map((s) => (
                      <tr key={s.id}><td className="strong">{s.name}</td><td className="num">{s.people}</td><td className="num">{s.present}</td><td className="num">{s.absent}</td></tr>
                    ))}
                    {d.noShift > 0 && <tr><td className="muted">No shift set</td><td className="num">{d.noShift}</td><td className="num">—</td><td className="num">—</td></tr>}
                  </tbody>
                </table>
                {d.byShift.length === 0 && d.noShift === 0 && <EmptyState icon={Users} title="No staff yet" text="Add staff in Settings → Users to take their attendance." />}
              </div>
              <div className="card-body"><button className="btn btn-ghost btn-sm" onClick={() => goTab('shifts')}>Set up shifts</button></div>
            </section>

            <section className="card">
              <div className="card-header"><div><h3>Recent punches</h3><p>The last check-ins and check-outs, newest first.</p></div></div>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Who</th><th>What</th><th>When</th><th>How</th></tr></thead>
                  <tbody>
                    {d.recent.map((r, i) => (
                      <tr key={i}>
                        <td className="strong">{r.name}</td>
                        <td><Badge tone={KIND[r.kind]?.[1] ?? 'gray'} plain>{KIND[r.kind]?.[0] ?? r.kind}</Badge></td>
                        <td>{niceDay(r.at.slice(0, 10))} {istTime(r.at)}</td>
                        <td className="muted">{r.method}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {d.recent.length === 0 && <EmptyState icon={UserRound} title="No punches yet" text="Check-ins appear here as they happen." />}
              </div>
            </section>
          </div>
        </>
      )}
    </>
  );
}

/* ---------- Reports ---------- */

interface RepRow {
  day: string; status: DayStatus; firstIn: string | null; lastOut: string | null;
  minutes: number; payableMinutes: number; lateByMin: number; earlyByMin: number; overtimeMin: number;
  missingPunch: boolean; onDuty: boolean; leave: { type: string; paid: boolean; half: boolean } | null;
  holiday: string | null; regularization: string | null;
}
interface RepPerson { id: string; name: string; role: string; shift: ShiftLite | null; totals: Totals; rows: RepRow[] }
interface RepData { from: string; to: string; day: string; people: RepPerson[] }

type RepKey = 'daily' | 'late' | 'early' | 'overtime' | 'missing' | 'absent' | 'leave' | 'shift';
const REPORTS: Array<{ key: RepKey; name: string; text: string }> = [
  { key: 'daily', name: 'Daily attendance', text: 'Everyone, day by day: in, out, hours and status.' },
  { key: 'late', name: 'Late arrivals', text: 'Every day someone checked in after their shift started.' },
  { key: 'early', name: 'Early departures', text: 'Every day someone checked out before their shift ended.' },
  { key: 'overtime', name: 'Overtime', text: 'Time worked past the shift length.' },
  { key: 'missing', name: 'Missing punch', text: 'Days with a check-in and no check-out.' },
  { key: 'absent', name: 'Absentees', text: 'Working days nobody checked in for.' },
  { key: 'leave', name: 'Leave taken', text: 'Approved leave days in the period, paid and unpaid.' },
  { key: 'shift', name: 'Shift summary', text: 'Each person against their shift, for payroll.' },
];
const clock = (iso: string | null) => (iso ? istTime(iso) : '—');
const mins = (n: number) => (n > 0 ? hoursText(n) : '—');

/**
 * Every attendance report, from one call. The server hands back each person's day rows once and each report is a
 * different slice of those same rows, so the late report and the register can never tell different stories about
 * the same day. Each one exports to PDF, Excel and CSV through the shared ExportMenu.
 */
export function Reports() {
  const [period, setPeriod] = useState<PeriodKey>('month');
  const [kind, setKind] = useState<RepKey>('daily');
  const range = periods()[period];
  const q = useQuery({
    queryKey: ['attendance', 'reports', range.from, range.to],
    queryFn: () => api.get<RepData>(`/shop/attendance/reports?from=${range.from}&to=${range.to}`),
  });
  const d = q.data;
  const report = REPORTS.find((r) => r.key === kind)!;

  // Each report as [columns, rows]: built once here and used for the screen and every export alike.
  const built = (): { columns: ReportTable['columns']; rows: ReportTable['rows'] } => {
    const people = d?.people ?? [];
    const flat = <T,>(f: (p: RepPerson, r: RepRow) => T | null) =>
      people.flatMap((p) => p.rows.map((r) => f(p, r)).filter((x): x is T => x !== null));
    if (kind === 'shift') {
      return {
        columns: [{ label: 'Staff' }, { label: 'Shift' }, { label: 'Present', align: 'right' }, { label: 'Late', align: 'right' },
          { label: 'Absent', align: 'right' }, { label: 'Paid leave', align: 'right' }, { label: 'Payable days', align: 'right' },
          { label: 'Hours', align: 'right' }, { label: 'Payable hours', align: 'right' }],
        rows: people.map((p) => ({ cells: [p.name, p.shift ? `${p.shift.name} (${p.shift.start}–${p.shift.end})` : 'No shift',
          p.totals.present, p.totals.late, p.totals.absent, p.totals.paidLeave, p.totals.payableDays,
          hoursText(p.totals.minutes), hoursText(p.totals.payableMinutes)] })),
      };
    }
    if (kind === 'leave') {
      return {
        columns: [{ label: 'Staff' }, { label: 'Day' }, { label: 'Leave type' }, { label: 'Paid' }, { label: 'Half day' }],
        rows: flat((p, r) => (r.leave ? { cells: [p.name, niceDay(r.day), r.leave.type, r.leave.paid ? 'Paid' : 'Unpaid', r.leave.half ? 'Half' : 'Full'] } : null)),
      };
    }
    if (kind === 'absent') {
      return {
        columns: [{ label: 'Staff' }, { label: 'Day' }, { label: 'Shift' }, { label: 'Regularization' }],
        rows: flat((p, r) => (r.status === 'absent' ? { cells: [p.name, niceDay(r.day), p.shift?.name ?? 'No shift', r.regularization ?? '—'] } : null)),
      };
    }
    if (kind === 'missing') {
      return {
        columns: [{ label: 'Staff' }, { label: 'Day' }, { label: 'Checked in' }, { label: 'Checked out' }, { label: 'Regularization' }],
        rows: flat((p, r) => (r.missingPunch ? { cells: [p.name, niceDay(r.day), clock(r.firstIn), 'Missing', r.regularization ?? '—'] } : null)),
      };
    }
    if (kind === 'overtime') {
      return {
        columns: [{ label: 'Staff' }, { label: 'Day' }, { label: 'Shift' }, { label: 'Worked', align: 'right' }, { label: 'Overtime', align: 'right' }],
        rows: flat((p, r) => (r.overtimeMin > 0 ? { cells: [p.name, niceDay(r.day), p.shift?.name ?? 'No shift', hoursText(r.minutes), hoursText(r.overtimeMin)] } : null)),
      };
    }
    if (kind === 'early') {
      return {
        columns: [{ label: 'Staff' }, { label: 'Day' }, { label: 'Shift ends' }, { label: 'Checked out' }, { label: 'Early by', align: 'right' }],
        rows: flat((p, r) => (r.earlyByMin > 0 ? { cells: [p.name, niceDay(r.day), p.shift?.end ?? '—', clock(r.lastOut), hoursText(r.earlyByMin)] } : null)),
      };
    }
    if (kind === 'late') {
      return {
        columns: [{ label: 'Staff' }, { label: 'Day' }, { label: 'Shift starts' }, { label: 'Checked in' }, { label: 'Late by', align: 'right' }],
        rows: flat((p, r) => (r.lateByMin > 0 ? { cells: [p.name, niceDay(r.day), p.shift?.start ?? '—', clock(r.firstIn), hoursText(r.lateByMin)] } : null)),
      };
    }
    return {
      columns: [{ label: 'Staff' }, { label: 'Day' }, { label: 'In' }, { label: 'Out' }, { label: 'Hours', align: 'right' },
        { label: 'Status' }, { label: 'Late by', align: 'right' }, { label: 'Overtime', align: 'right' }],
      rows: flat((p, r) => (r.status === 'upcoming' ? null : {
        cells: [p.name, niceDay(r.day), clock(r.firstIn), clock(r.lastOut), r.minutes ? hoursText(r.minutes) : '—',
          `${STATUS_LABEL[r.status]}${r.holiday ? `: ${r.holiday}` : r.leave ? `: ${r.leave.type}` : ''}`,
          mins(r.lateByMin), mins(r.overtimeMin)],
      })),
    };
  };
  const b = built();
  const table = (): ReportTable | null => d ? {
    title: report.name,
    subtitle: `${niceDay(d.from, { day: 'numeric', month: 'short', year: 'numeric' })} – ${niceDay(d.to, { day: 'numeric', month: 'short', year: 'numeric' })}`,
    filename: `${report.name.replace(/\W+/g, '_')}_${d.from}`,
    landscape: kind === 'daily' || kind === 'shift',
    columns: b.columns, rows: b.rows,
    note: kind === 'late' || kind === 'early' || kind === 'overtime'
      ? 'Measured against each person’s shift. Staff with no shift are not counted.' : undefined,
  } : null;

  return (
    <>
      <div className="row hr-toolbar">
        <select className="select" value={kind} onChange={(e) => setKind(e.target.value as RepKey)} aria-label="Report" style={{ width: 220 }}>
          {REPORTS.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
        </select>
        <PeriodPicker value={period} onChange={setPeriod} />
        <span style={{ flex: 1 }} />
        <ExportMenu table={table} disabled={!d || b.rows.length === 0} />
      </div>
      <p className="small muted" style={{ margin: '0 0 12px' }}>{report.text} {range.label}: {niceDay(range.from)} – {niceDay(range.to)}.</p>
      {!d ? <div className="skeleton" style={{ height: 300 }} /> : (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr>{b.columns.map((c, i) => <th key={i} className={c.align === 'right' ? 'num' : ''}>{c.label}</th>)}</tr></thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>{r.cells.map((cell, j) => <td key={j} className={`${b.columns[j]?.align === 'right' ? 'num' : ''} ${j === 0 ? 'strong' : ''}`}>{cell}</td>)}</tr>
              ))}
            </tbody>
          </table>
          {b.rows.length === 0 && <EmptyState icon={UserRound} title={`Nothing in the ${report.name.toLowerCase()} report`} text="Nothing matched for this period. Try a longer one." />}
        </div>
      )}
    </>
  );
}

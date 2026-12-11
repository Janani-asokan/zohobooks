import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, CheckSquare, ChevronLeft, ChevronRight, Clock, Gift, Megaphone, Plane, Receipt, Target, Trash2, UserCheck, UserMinus, UserPlus, Users } from 'lucide-react';
import { api, fieldErrors } from '@/api/client';
import { useMut } from '@/api/hooks';
import { useShopUser } from '@/context/AuthContext';
import { Badge, Field, Segmented, StatCard } from '@/components/ui';
import { addDays, formatMinutes, weekStart } from '../../../../shared/people';
import {
  Avatar, Empty, H, HR_KEY, PersonSelect, Section, niceDay, niceWhen, todayIst, useDepartments, useEmployees, useOverview,
  type Candidate, type Exit, type HrRequest, type Task, type TimeLog,
} from './common';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/* ---------- Overview ---------- */

export function Overview() {
  const { has } = useShopUser();
  const ov = useOverview();
  const d = ov.data;
  if (!d) return <div className="skeleton" style={{ height: 320 }} />;
  const me = d.me;
  return (
    <div className="hrp-grid">
      <div className="hrp-col">
        <section className="card hrp-card hrp-me">
          <div className="card-body row" style={{ gap: 14, alignItems: 'center' }}>
            <Avatar name={me?.name ?? '?'} size={56} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="hrp-me-name">{me?.name}</div>
              <div className="small muted">{[me?.code, me?.designation, me?.department].filter(Boolean).join(' · ') || 'Add your designation and department in your profile'}</div>
              {me?.managerName && <div className="small muted">Reports to {me.managerName}</div>}
            </div>
            {me && <Link className="btn btn-secondary btn-sm" to={`/app/hr/employees/${me.id}`}>My profile</Link>}
          </div>
          <div className="hrp-me-strip">
            <div><span className="small muted">Shift</span><strong>{d.shift ? `${d.shift.name} · ${d.shift.start}–${d.shift.end}` : 'No shift'}</strong></div>
            <div><span className="small muted">Logged this week</span><strong>{formatMinutes(d.weekMinutes)}{d.timerRunning && <Badge tone="green">timer on</Badge>}</strong></div>
            <div><span className="small muted">Waiting for you</span><strong>{d.approvals ? <Link to="/app/hr/approvals">{d.approvals} to approve</Link> : 'Nothing'}</strong></div>
          </div>
          <div className="hrp-quick">
            {has('attendance') && <Link className="btn btn-primary btn-sm" to="/app/attendance">Check in / out</Link>}
            {has('attendance') && <Link className="btn btn-secondary btn-sm" to="/app/attendance?tab=leave">Apply leave</Link>}
            <Link className="btn btn-secondary btn-sm" to="/app/hr/time/logs">Log time</Link>
            <Link className="btn btn-secondary btn-sm" to="/app/hr/claims">Raise a claim</Link>
            <Link className="btn btn-secondary btn-sm" to="/app/hr/travel">Request travel</Link>
          </div>
        </section>

        <Section title="My tasks" actions={<Link className="btn btn-ghost btn-sm" to="/app/hr/tasks">All tasks</Link>}>
          {d.tasks.length ? <TaskMiniList tasks={d.tasks} /> : <Empty>No open tasks. Tasks given to you show here.</Empty>}
        </Section>

        <Section title="Announcements and praise" actions={<Link className="btn btn-ghost btn-sm" to="/app/hr/engagement">Open feed</Link>}>
          {d.posts.length ? (
            <ul className="hrp-feed">
              {d.posts.map((p) => (
                <li key={p.id}>
                  <span className={`hrp-feed-icon ${p.kind}`}>{p.kind === 'announcement' ? <Megaphone size={16} /> : <Gift size={16} />}</span>
                  <div>
                    <div className="small muted">{p.kind === 'announcement' ? `${p.authorName} announced` : `${p.authorName} praised ${p.aboutName}`} · {niceWhen(p.createdAt)}</div>
                    <div className="hrp-feed-body">{p.body}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : <Empty>No announcements yet.</Empty>}
        </Section>
      </div>

      <div className="hrp-col">
        <Section title="Upcoming holidays">
          {d.holidays.length ? <ul className="hrp-list">{d.holidays.map((h) => <li key={h.day}><span>{h.name}</span><span className="small muted">{niceDay(h.day, { weekday: 'short', day: 'numeric', month: 'short' })}</span></li>)}</ul>
            : <Empty>No holidays coming up.{has('attendance') ? ' HR adds them in Attendance → Holidays.' : ''}</Empty>}
        </Section>
        <Section title="Birthdays and work anniversaries">
          {d.celebrations.length ? (
            <ul className="hrp-list">
              {d.celebrations.map((c) => (
                <li key={`${c.userId}${c.kind}`}>
                  <span className="row" style={{ gap: 8 }}><Avatar name={c.name} size={28} />{c.name}</span>
                  <span className="small muted">{c.kind === 'birthday' ? 'Birthday' : `${c.years} yr${c.years === 1 ? '' : 's'} at work`} · {c.day === d.today ? 'today' : niceDay(c.day, { day: 'numeric', month: 'short' })}</span>
                </li>
              ))}
            </ul>
          ) : <Empty>Nothing in the next 30 days.</Empty>}
        </Section>
        {d.reportees.length > 0 && (
          <Section title={`My team (${d.reportees.length})`}>
            <ul className="hrp-list">
              {d.reportees.map((r) => <li key={r.id}><Link to={`/app/hr/employees/${r.id}`} className="row" style={{ gap: 8 }}><Avatar name={r.name} size={28} />{r.name}</Link><span className="small muted">{r.designation}</span></li>)}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
}

function TaskMiniList({ tasks }: { tasks: Task[] }) {
  const done = useMut((t: Task) => api.post(`${H}/tasks/${t.id}/done`, { done: true }), [HR_KEY], { success: 'Task done' });
  return (
    <ul className="hrp-list">
      {tasks.map((t) => (
        <li key={t.id}>
          <label className="checkbox"><input type="checkbox" disabled={done.isPending} onChange={() => done.mutate(t)} /> {t.title}</label>
          <span className={`small ${t.dueOn && t.dueOn < todayIst() ? 'hrp-late' : 'muted'}`}>{t.dueOn ? `Due ${niceDay(t.dueOn, { day: 'numeric', month: 'short' })}` : ''}{t.createdById !== t.assigneeId ? ` · from ${t.createdByName}` : ''}</span>
        </li>
      ))}
    </ul>
  );
}

/* ---------- Dashboard: My data / Team / Organization ---------- */

type View = 'me' | 'team' | 'org';

export function Dashboard() {
  const ov = useOverview();
  const d = ov.data;
  const [view, setView] = useState<View>('me');
  if (!d) return <div className="skeleton" style={{ height: 280 }} />;
  const options: Array<{ value: View; label: string }> = [
    { value: 'me', label: 'My data' },
    ...(d.reportees.length || d.isHr ? [{ value: 'team' as View, label: 'Team' }] : []),
    ...(d.isHr ? [{ value: 'org' as View, label: 'Organization' }] : []),
  ];
  return (
    <div>
      {options.length > 1 && <div style={{ marginBottom: 16 }}><Segmented value={view} onChange={setView} options={options} /></div>}
      {view === 'me' ? <MyData /> : view === 'team' ? <TeamData /> : <OrgData />}
    </div>
  );
}

function MyData() {
  const t = todayIst();
  const ws = weekStart(t);
  const logs = useQuery({ queryKey: ['hr', 'time-logs', ws], queryFn: () => api.get<TimeLog[]>(`${H}/time-logs?from=${ws}&to=${addDays(ws, 6)}`) });
  const objectives = useQuery({ queryKey: ['hr', 'objectives', ''], queryFn: () => api.get<{ quarter: string; objectives: Array<{ ownerId: string; progress: number; title: string }> }>(`${H}/objectives`) });
  const claims = useQuery({ queryKey: ['hr', 'requests', 'claim'], queryFn: () => api.get<{ mine: HrRequest[] }>(`${H}/requests?kind=claim`) });
  const travel = useQuery({ queryKey: ['hr', 'requests', 'travel'], queryFn: () => api.get<{ mine: HrRequest[] }>(`${H}/requests?kind=travel`) });
  const ov = useOverview();
  const me = ov.data?.me?.id;
  const mineObj = (objectives.data?.objectives ?? []).filter((o) => o.ownerId === me);
  const avg = mineObj.length ? Math.round(mineObj.reduce((s, o) => s + o.progress, 0) / mineObj.length) : null;
  const pending = [...(claims.data?.mine ?? []), ...(travel.data?.mine ?? [])].filter((r) => r.status === 'pending').length;
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const perDay = days.map((day) => (logs.data ?? []).filter((l) => l.day === day).reduce((s, l) => s + l.minutes, 0));
  const max = Math.max(60, ...perDay);
  return (
    <>
      <div className="hrp-stats">
        <StatCard label="Logged this week" value={formatMinutes(perDay.reduce((a, b) => a + b, 0))} icon={Clock} />
        <StatCard label="Open tasks" value={ov.data?.tasks.length ?? 0} icon={CheckSquare} tone="amber" />
        <StatCard label="My requests waiting" value={pending} icon={Receipt} tone="teal" />
        <StatCard label={`Objectives ${objectives.data?.quarter ?? ''}`} value={avg === null ? '—' : `${avg}%`} icon={Target} tone="green" foot={`${mineObj.length} objective${mineObj.length === 1 ? '' : 's'}`} />
      </div>
      <Section title="My time this week">
        <div className="hrp-bars" role="img" aria-label="Time logged each day this week">
          {days.map((day, i) => (
            <div key={day} className={`hrp-bar${day === t ? ' today' : ''}`}>
              <span className="hrp-bar-val">{perDay[i] ? formatMinutes(perDay[i]!) : ''}</span>
              <span className="hrp-bar-fill" style={{ height: `${(perDay[i]! / max) * 100}%` }} />
              <span className="small muted">{WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]}</span>
            </div>
          ))}
        </div>
      </Section>
      {mineObj.length > 0 && (
        <Section title="My objectives">
          <ul className="hrp-list">{mineObj.map((o, i) => <li key={i}><span>{o.title}</span><span className="hrp-meter"><span style={{ width: `${o.progress}%` }} /></span><strong>{o.progress}%</strong></li>)}</ul>
        </Section>
      )}
    </>
  );
}

function TeamData() {
  const ov = useOverview();
  const people = useEmployees();
  const approvals = useQuery({ queryKey: ['hr', 'approvals'], queryFn: () => api.get<{ count: number; timesheets: unknown[]; requests: unknown[]; leave: unknown[] }>(`${H}/approvals`) });
  const me = ov.data?.me?.id;
  const team = (people.data ?? []).filter((p) => p.managerId === me);
  const objectives = useQuery({ queryKey: ['hr', 'objectives', ''], queryFn: () => api.get<{ objectives: Array<{ ownerId: string; ownerName: string; title: string; progress: number }> }>(`${H}/objectives`) });
  const teamObj = (objectives.data?.objectives ?? []).filter((o) => team.some((p) => p.id === o.ownerId));
  return (
    <>
      <div className="hrp-stats">
        <StatCard label="Direct reports" value={team.length} icon={Users} />
        <StatCard label="Waiting for you" value={approvals.data?.count ?? 0} icon={UserCheck} tone="amber" foot={<Link to="/app/hr/approvals">Open approvals</Link>} />
        <StatCard label="Timesheets to check" value={approvals.data?.timesheets.length ?? 0} icon={Clock} tone="teal" />
        <StatCard label="Leave to decide" value={approvals.data?.leave.length ?? 0} icon={CalendarDays} tone="green" />
      </div>
      <Section title="My team" pad={false}>
        {team.length ? (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Name</th><th>Designation</th><th>Department</th><th>Joined</th></tr></thead>
            <tbody>{team.map((p) => <tr key={p.id}><td className="strong"><Link to={`/app/hr/employees/${p.id}`}>{p.name}</Link></td><td>{p.designation || '—'}</td><td>{p.department ?? '—'}</td><td>{niceDay(p.joinedOn)}</td></tr>)}</tbody>
          </table></div>
        ) : <div className="card-body"><Empty>Nobody reports to you yet. HR sets reporting managers on each employee’s profile.</Empty></div>}
      </Section>
      {teamObj.length > 0 && (
        <Section title="Team objectives this quarter">
          <ul className="hrp-list">{teamObj.map((o, i) => <li key={i}><span><strong>{o.ownerName}</strong> · {o.title}</span><span className="hrp-meter"><span style={{ width: `${o.progress}%` }} /></span><strong>{o.progress}%</strong></li>)}</ul>
        </Section>
      )}
    </>
  );
}

function OrgData() {
  const people = useEmployees(true);
  const depts = useDepartments();
  const cands = useQuery({ queryKey: ['hr', 'candidates'], queryFn: () => api.get<Candidate[]>(`${H}/candidates`) });
  const exits = useQuery({ queryKey: ['hr', 'exits'], queryFn: () => api.get<Exit[]>(`${H}/exits`) });
  const t = todayIst();
  const all = people.data ?? [];
  const active = all.filter((p) => p.status === 'active' && p.active);
  const joined30 = active.filter((p) => p.joinedOn && p.joinedOn >= addDays(t, -30)).length;
  const noDept = active.filter((p) => !p.departmentId).length;
  const max = Math.max(1, ...(depts.data ?? []).map((d) => d.people), noDept);
  return (
    <>
      <div className="hrp-stats">
        <StatCard label="Active employees" value={active.length} icon={Users} />
        <StatCard label="Joined in 30 days" value={joined30} icon={UserPlus} tone="green" />
        <StatCard label="Offers out" value={(cands.data ?? []).filter((c) => c.status === 'offered').length} icon={Plane} tone="teal" foot={<Link to="/app/hr/onboarding">Onboarding</Link>} />
        <StatCard label="Exits in progress" value={(exits.data ?? []).filter((x) => x.status === 'in_progress').length} icon={UserMinus} tone="amber" foot={<Link to="/app/hr/offboarding">Offboarding</Link>} />
      </div>
      <Section title="Headcount by department">
        <ul className="hrp-hbars">
          {(depts.data ?? []).map((d) => <li key={d.id}><span>{d.name}</span><span className="hrp-meter wide"><span style={{ width: `${(d.people / max) * 100}%` }} /></span><strong>{d.people}</strong></li>)}
          {noDept > 0 && <li><span className="muted">No department</span><span className="hrp-meter wide"><span style={{ width: `${(noDept / max) * 100}%` }} /></span><strong>{noDept}</strong></li>}
        </ul>
        {!depts.data?.length && <Empty>Add departments in Employees → Departments to see headcount by team.</Empty>}
      </Section>
    </>
  );
}

/* ---------- Calendar ---------- */

interface CalEvent { day: string; kind: 'holiday' | 'leave' | 'task' | 'birthday'; title: string }

export function Calendar() {
  const [month, setMonth] = useState(todayIst().slice(0, 7));
  const cal = useQuery({ queryKey: ['hr', 'calendar', month], queryFn: () => api.get<{ from: string; to: string; events: CalEvent[] }>(`${H}/calendar?month=${month}`) });
  const shift = (n: number) => { const [y, m] = month.split('-').map(Number) as [number, number]; const d = new Date(Date.UTC(y, m - 1 + n, 1)); setMonth(d.toISOString().slice(0, 7)); };
  const first = `${month}-01`;
  const lead = new Date(`${first}T00:00:00Z`).getUTCDay();
  const [y, m] = month.split('-').map(Number) as [number, number];
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: Array<string | null> = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => addDays(first, i))];
  while (cells.length % 7) cells.push(null);
  const t = todayIst();
  const events = cal.data?.events ?? [];
  return (
    <section className="card hrp-card">
      <div className="card-header row">
        <button className="icon-btn" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft size={18} /></button>
        <h3 style={{ minWidth: 160, textAlign: 'center' }}>{niceDay(first, { month: 'long', year: 'numeric' })}</h3>
        <button className="icon-btn" onClick={() => shift(1)} aria-label="Next month"><ChevronRight size={18} /></button>
        <span style={{ flex: 1 }} />
        <span className="hrp-legend"><i className="holiday" />Holiday <i className="leave" />Leave <i className="task" />Task due <i className="birthday" />Birthday</span>
      </div>
      <div className="hrp-cal" role="grid">
        {WEEKDAYS.map((w) => <div key={w} className="hrp-cal-wd" role="columnheader">{w}</div>)}
        {cells.map((day, i) => (
          <div key={i} role="gridcell" className={`hrp-cal-cell${!day ? ' blank' : ''}${day === t ? ' today' : ''}`}>
            {day && <span className="hrp-cal-num">{Number(day.slice(8))}</span>}
            {day && events.filter((e) => e.day === day).slice(0, 4).map((e, k) => <span key={k} className={`hrp-ev ${e.kind}`} title={e.title}>{e.title}</span>)}
            {day && events.filter((e) => e.day === day).length > 4 && <span className="small muted">+{events.filter((e) => e.day === day).length - 4} more</span>}
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------- Delegation ---------- */

interface Deleg { id: string; fromId: string; fromName: string; toId: string; toName: string; startsOn: string; endsOn: string; note: string; mine: boolean }

export function Delegation() {
  const ov = useOverview();
  const people = useEmployees();
  const list = useQuery({ queryKey: ['hr', 'delegations'], queryFn: () => api.get<Deleg[]>(`${H}/delegations`) });
  const t = todayIst();
  const [f, setF] = useState({ toUserId: '', startsOn: t, endsOn: addDays(t, 6), note: '' });
  const add = useMut(() => api.post(`${H}/delegations`, f), [HR_KEY], { success: 'Approvals delegated' });
  const del = useMut((id: string) => api.del(`${H}/delegations/${id}`), [HR_KEY], { success: 'Delegation removed' });
  const err = fieldErrors(add.error);
  return (
    <div className="hrp-grid">
      <div className="hrp-col">
        <Section title="Current and upcoming delegations" pad={false}>
          {list.data?.length ? (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>From</th><th>To</th><th>Dates</th><th>Note</th><th /></tr></thead>
              <tbody>{list.data.map((d) => (
                <tr key={d.id}>
                  <td className="strong">{d.fromName}</td><td>{d.toName}</td>
                  <td>{niceDay(d.startsOn, { day: 'numeric', month: 'short' })} – {niceDay(d.endsOn, { day: 'numeric', month: 'short' })}{d.startsOn <= t && d.endsOn >= t && <> <Badge tone="green">active</Badge></>}</td>
                  <td className="small">{d.note || '—'}</td>
                  <td className="num">{(d.mine || ov.data?.isHr) && <button className="icon-btn" aria-label="Remove" disabled={del.isPending} onClick={() => del.mutate(d.id)}><Trash2 size={16} /></button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <div className="card-body"><Empty>No delegations. While you are away, hand your approvals to a colleague.</Empty></div>}
        </Section>
      </div>
      <div className="hrp-col">
        <Section title="Delegate my approvals">
          <p className="small muted" style={{ marginTop: 0 }}>Between these dates the person you pick can approve your team’s timesheets, travel and claims. They can’t approve their own.</p>
          <div className="form-grid">
            <Field label="Delegate to" required error={err.toUserId} className="span-all"><PersonSelect value={f.toUserId} onChange={(v) => setF({ ...f, toUserId: v })} people={people.data} exclude={ov.data?.me?.id} /></Field>
            <Field label="From" required error={err.startsOn}><input className="input" type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></Field>
            <Field label="Until" required error={err.endsOn}><input className="input" type="date" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></Field>
            <Field label="Note" className="span-all"><input className="input" value={f.note} maxLength={200} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. On leave for a family function" /></Field>
          </div>
          <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={add.isPending || !f.toUserId} onClick={() => add.mutate(undefined, { onSuccess: () => setF({ ...f, toUserId: '', note: '' }) })}>Delegate</button>
        </Section>
      </div>
    </div>
  );
}

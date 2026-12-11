import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Pause, Play, Plus, Send, Trash2 } from 'lucide-react';
import { api, fieldErrors } from '@/api/client';
import { useMut } from '@/api/hooks';
import { Badge, Field, Modal } from '@/components/ui';
import { addDays, formatMinutes, weekStart } from '../../../../shared/people';
import {
  Empty, H, HR_KEY, PersonSelect, STATUS_LABEL, STATUS_TONE, Section, niceDay, todayIst, useEmployees, useOverview,
  type Job, type Project, type TimeLog, type Timesheet,
} from './common';

const useMyJobs = () => useQuery({ queryKey: ['hr', 'jobs', 'mine'], queryFn: () => api.get<Job[]>(`${H}/jobs?mine=1`) });
const useJobs = () => useQuery({ queryKey: ['hr', 'jobs', 'all'], queryFn: () => api.get<Job[]>(`${H}/jobs`) });
const useProjects = () => useQuery({ queryKey: ['hr', 'projects'], queryFn: () => api.get<Project[]>(`${H}/projects`) });

function WeekPicker({ week, setWeek }: { week: string; setWeek: (w: string) => void }) {
  const thisWeek = weekStart(todayIst());
  return (
    <div className="row" style={{ gap: 6, alignItems: 'center' }}>
      <button className="icon-btn" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))}><ChevronLeft size={18} /></button>
      <strong style={{ minWidth: 170, textAlign: 'center' }}>{niceDay(week, { day: 'numeric', month: 'short' })} – {niceDay(addDays(week, 6), { day: 'numeric', month: 'short', year: 'numeric' })}</strong>
      <button className="icon-btn" aria-label="Next week" disabled={week >= thisWeek} onClick={() => setWeek(addDays(week, 7))}><ChevronRight size={18} /></button>
      {week !== thisWeek && <button className="btn btn-ghost btn-sm" onClick={() => setWeek(thisWeek)}>This week</button>}
    </div>
  );
}

/* ---------- Time logs ---------- */

export function TimeLogs() {
  const ov = useOverview();
  const people = useEmployees();
  const [week, setWeek] = useState(weekStart(todayIst()));
  const [who, setWho] = useState('');
  const canSeeTeam = !!ov.data && (ov.data.isHr || ov.data.reportees.length > 0);
  const viewing = who || ov.data?.me?.id || '';
  const mine = !who || who === ov.data?.me?.id;
  const logs = useQuery({ queryKey: ['hr', 'time-logs', week, who], queryFn: () => api.get<TimeLog[]>(`${H}/time-logs?from=${week}&to=${addDays(week, 6)}${who ? `&user=${who}` : ''}`), enabled: !!ov.data });
  const sheets = useQuery({ queryKey: ['hr', 'timesheets'], queryFn: () => api.get<{ mine: Timesheet[] }>(`${H}/timesheets`) });
  const [adding, setAdding] = useState(false);
  const del = useMut((id: string) => api.del(`${H}/time-logs/${id}`), [HR_KEY], { success: 'Time log removed' });
  const send = useMut(() => api.post(`${H}/timesheets`, { weekStart: week }), [HR_KEY], { success: 'Timesheet sent for approval' });
  const rows = logs.data ?? [];
  const total = rows.reduce((s, l) => s + l.minutes, 0);
  const sheet = (sheets.data?.mine ?? []).find((t) => t.weekStart === week && t.status !== 'rejected');
  const rejected = (sheets.data?.mine ?? []).find((t) => t.weekStart === week && t.status === 'rejected');
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)).filter((d) => rows.some((l) => l.day === d));
  return (
    <div className="hrp-grid">
      <div className="hrp-col">
        <div className="row hr-toolbar">
          <WeekPicker week={week} setWeek={setWeek} />
          {canSeeTeam && (
            <select className="select" style={{ width: 'auto' }} value={who} onChange={(e) => setWho(e.target.value)} aria-label="Whose time">
              <option value="">My time</option>
              {(people.data ?? []).filter((p) => p.id !== ov.data?.me?.id && p.private).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <span style={{ flex: 1 }} />
          <strong>{formatMinutes(total)}</strong>
        </div>
        {mine && sheet && <div className="att-step"><Badge tone={STATUS_TONE[sheet.status]}>{STATUS_LABEL[sheet.status]}</Badge> This week’s timesheet was sent{sheet.decidedByName ? ` · ${sheet.decidedByName}` : ''}. Its time is locked.</div>}
        {mine && !sheet && rejected && <div className="att-step warn">Your timesheet for this week was sent back{rejected.note ? `: “${rejected.note}”` : ''}. Fix the time and send it again.</div>}
        <Section title={mine ? 'My time logs' : `${people.data?.find((p) => p.id === viewing)?.name ?? ''}’s time logs`} pad={false}
          actions={mine && <>
            <button className="btn btn-secondary btn-sm" disabled={!!sheet || week > todayIst()} onClick={() => setAdding(true)}><Plus size={14} /> Log time</button>
            <button className="btn btn-primary btn-sm" disabled={!!sheet || !total || send.isPending} onClick={() => send.mutate(undefined)}><Send size={14} /> Send timesheet</button>
          </>}>
          {rows.length ? (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Day</th><th>Project / job</th><th>Note</th><th className="num">Time</th>{mine && <th />}</tr></thead>
              <tbody>{days.flatMap((d) => rows.filter((l) => l.day === d).map((l, i) => (
                <tr key={l.id}>
                  <td className="strong">{i === 0 ? niceDay(d, { weekday: 'short', day: 'numeric', month: 'short' }) : ''}</td>
                  <td>{l.project}<div className="small muted">{l.job}</div></td>
                  <td className="small">{l.note || '—'}</td>
                  <td className="num">{l.running ? <Badge tone="green">running</Badge> : formatMinutes(l.minutes)}</td>
                  {mine && <td className="num">{!l.running && (!l.timesheetId || l.timesheetStatus === 'rejected') && <button className="icon-btn" aria-label="Remove" disabled={del.isPending} onClick={() => del.mutate(l.id)}><Trash2 size={16} /></button>}</td>}
                </tr>
              )))}</tbody>
            </table></div>
          ) : <div className="card-body"><Empty>No time logged this week.</Empty></div>}
        </Section>
      </div>
      <div className="hrp-col"><Timer /></div>
      {adding && <LogModal onClose={() => setAdding(false)} week={week} />}
    </div>
  );
}

function Timer() {
  const jobs = useMyJobs();
  const timer = useQuery({ queryKey: ['hr', 'timer'], queryFn: () => api.get<{ running: TimeLog | null }>(`${H}/timer`) });
  const [jobId, setJobId] = useState('');
  const [note, setNote] = useState('');
  const [now, setNow] = useState(Date.now());
  const running = timer.data?.running ?? null;
  useEffect(() => { if (!running) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [running]);
  const start = useMut(() => api.post(`${H}/timer/start`, { jobId, note }), [HR_KEY], { success: 'Timer started' });
  const stop = useMut(() => api.post<{ minutes: number }>(`${H}/timer/stop`), [HR_KEY], { success: (o) => `Logged ${formatMinutes(o.minutes)}` });
  const secs = running?.timerStartedAt ? Math.max(0, Math.floor((now - new Date(running.timerStartedAt).getTime()) / 1000)) : 0;
  const clock = `${String(Math.floor(secs / 3600)).padStart(2, '0')}:${String(Math.floor((secs % 3600) / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
  const err = fieldErrors(start.error);
  return (
    <Section title="Timer">
      {running ? (
        <div className="hrp-timer">
          <div className="hrp-clock" aria-live="off">{clock}</div>
          <div className="small muted">{running.project} · {running.job}{running.note ? ` · ${running.note}` : ''}</div>
          <button className="btn btn-primary" disabled={stop.isPending} onClick={() => { stop.mutate(undefined); setNote(''); }}><Pause size={16} /> Stop and log</button>
        </div>
      ) : (
        <>
          <Field label="Job" error={err.jobId}>
            <select className="select" value={jobId} onChange={(e) => setJobId(e.target.value)}>
              <option value="">Pick a job</option>
              {(jobs.data ?? []).map((j) => <option key={j.id} value={j.id}>{j.project} · {j.name}</option>)}
            </select>
          </Field>
          <Field label="What are you working on?"><input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Field>
          <button className="btn btn-primary" style={{ marginTop: 8 }} disabled={!jobId || start.isPending} onClick={() => start.mutate(undefined)}><Play size={16} /> Start timer</button>
          {jobs.data && !jobs.data.length && <p className="small muted">No open jobs for you yet. Your manager or HR adds projects and jobs.</p>}
        </>
      )}
    </Section>
  );
}

function LogModal({ onClose, week }: { onClose: () => void; week: string }) {
  const jobs = useMyJobs();
  const t = todayIst();
  const [f, setF] = useState({ jobId: '', day: addDays(week, 6) < t ? week : t, duration: '', note: '' });
  const save = useMut(() => api.post(`${H}/time-logs`, f), [HR_KEY], { success: 'Time logged' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title="Log time"
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Log</button></>}>
      <div className="form-grid">
        <Field label="Job" required error={err.jobId} className="span-all">
          <select className="select" value={f.jobId} onChange={(e) => setF({ ...f, jobId: e.target.value })}>
            <option value="">Pick a job</option>{(jobs.data ?? []).map((j) => <option key={j.id} value={j.id}>{j.project} · {j.name}</option>)}
          </select>
        </Field>
        <Field label="Day" required error={err.day}><input className="input" type="date" value={f.day} max={t} onChange={(e) => setF({ ...f, day: e.target.value })} /></Field>
        <Field label="Time spent" required error={err.duration} hint="Like 1:30, 1.5 or 2h 15m"><input className="input" value={f.duration} maxLength={20} onChange={(e) => setF({ ...f, duration: e.target.value })} placeholder="1:30" /></Field>
        <Field label="Note" className="span-all"><input className="input" value={f.note} maxLength={300} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

/* ---------- Timesheets ---------- */

export function Timesheets() {
  const sheets = useQuery({ queryKey: ['hr', 'timesheets'], queryFn: () => api.get<{ mine: Timesheet[]; waiting: Timesheet[] }>(`${H}/timesheets`) });
  const [reject, setReject] = useState<Timesheet | null>(null);
  const decide = useMut((v: { id: string; approve: boolean; note: string }) => api.post(`${H}/timesheets/${v.id}/decision`, v), [HR_KEY], { success: (_o, v) => (v.approve ? 'Timesheet approved' : 'Timesheet sent back') });
  const d = sheets.data;
  return (
    <div>
      {!!d?.waiting.length && (
        <Section title={`Waiting for your approval (${d.waiting.length})`} pad={false}>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Employee</th><th>Week</th><th className="num">Time</th><th /></tr></thead>
            <tbody>{d.waiting.map((t) => (
              <tr key={t.id}>
                <td className="strong">{t.userName}</td><td>{niceDay(t.weekStart, { day: 'numeric', month: 'short' })} – {niceDay(addDays(t.weekStart, 6), { day: 'numeric', month: 'short' })}</td><td className="num">{formatMinutes(t.minutes)}</td>
                <td className="num hr-actions"><button className="btn btn-primary btn-sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: t.id, approve: true, note: '' })}>Approve</button> <button className="btn btn-secondary btn-sm" onClick={() => setReject(t)}>Send back</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        </Section>
      )}
      <Section title="My timesheets" pad={false}>
        {d?.mine.length ? (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Week</th><th className="num">Time</th><th>Status</th><th>Decided by</th></tr></thead>
            <tbody>{d.mine.map((t) => (
              <tr key={t.id}>
                <td className="strong">{niceDay(t.weekStart, { day: 'numeric', month: 'short' })} – {niceDay(addDays(t.weekStart, 6), { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                <td className="num">{formatMinutes(t.minutes)}</td><td><Badge tone={STATUS_TONE[t.status]}>{STATUS_LABEL[t.status]}</Badge></td>
                <td className="small">{t.decidedByName ?? '—'}{t.note && <div className="muted">“{t.note}”</div>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <div className="card-body"><Empty>No timesheets yet. Log time in Time logs, then send the week.</Empty></div>}
      </Section>
      {reject && <RejectModal who={reject.userName} onClose={() => setReject(null)} onReject={(note) => decide.mutate({ id: reject.id, approve: false, note }, { onSuccess: () => setReject(null) })} />}
    </div>
  );
}

export function RejectModal({ who, onClose, onReject }: { who: string; onClose: () => void; onReject: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Modal open onClose={onClose} title={`Send back ${who}’s request`} subtitle="They will see your reason."
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-danger" disabled={note.trim().length < 3} onClick={() => onReject(note.trim())}>Send back</button></>}>
      <Field label="Reason" required><input className="input" autoFocus value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Say what needs changing" /></Field>
    </Modal>
  );
}

/* ---------- Jobs and projects ---------- */

export function Jobs() {
  const ov = useOverview();
  const jobs = useJobs();
  const [adding, setAdding] = useState(false);
  const [show, setShow] = useState<'open' | 'all'>('open');
  const status = useMut((v: { id: string; status: 'open' | 'done' }) => api.post(`${H}/jobs/${v.id}/status`, { status: v.status }), [HR_KEY], { success: 'Job updated' });
  const canPlan = !!ov.data?.canPlan;
  const rows = (jobs.data ?? []).filter((j) => show === 'all' || j.status === 'open');
  return (
    <Section title="Jobs" pad={false} actions={<>
      <select className="select" style={{ width: 'auto' }} value={show} onChange={(e) => setShow(e.target.value as 'open' | 'all')} aria-label="Show"><option value="open">Open jobs</option><option value="all">All jobs</option></select>
      {canPlan && <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={14} /> Add job</button>}
    </>}>
      {rows.length ? (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Job</th><th>Project</th><th>Assigned to</th><th>Dates</th><th className="num">Planned</th><th className="num">Logged</th><th>Status</th>{canPlan && <th />}</tr></thead>
          <tbody>{rows.map((j) => (
            <tr key={j.id}>
              <td className="strong">{j.name}</td><td>{j.project}</td><td>{j.assigneeName ?? 'Anyone'}</td>
              <td className="small">{j.startsOn || j.dueOn ? `${niceDay(j.startsOn, { day: 'numeric', month: 'short' })} – ${niceDay(j.dueOn, { day: 'numeric', month: 'short' })}` : '—'}</td>
              <td className="num">{j.plannedMinutes ? formatMinutes(j.plannedMinutes) : '—'}</td>
              <td className={`num${j.plannedMinutes && j.loggedMinutes > j.plannedMinutes ? ' hrp-late' : ''}`}>{formatMinutes(j.loggedMinutes)}</td>
              <td><Badge tone={STATUS_TONE[j.status]}>{STATUS_LABEL[j.status]}</Badge></td>
              {canPlan && <td className="num"><button className="btn btn-ghost btn-sm" disabled={status.isPending} onClick={() => status.mutate({ id: j.id, status: j.status === 'open' ? 'done' : 'open' })}>{j.status === 'open' ? 'Mark done' : 'Reopen'}</button></td>}
            </tr>
          ))}</tbody>
        </table></div>
      ) : <div className="card-body"><Empty>No jobs yet.{canPlan ? ' Add a project first, then its jobs.' : ' Your manager or HR adds them.'}</Empty></div>}
      {adding && <JobModal onClose={() => setAdding(false)} />}
    </Section>
  );
}

function JobModal({ onClose }: { onClose: () => void }) {
  const projects = useProjects();
  const people = useEmployees();
  const [f, setF] = useState({ projectId: '', name: '', assigneeId: '', planned: '', startsOn: '', dueOn: '' });
  const save = useMut(() => api.post(`${H}/jobs`, f), [HR_KEY], { success: 'Job added' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title="Add job"
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Add</button></>}>
      <div className="form-grid">
        <Field label="Project" required error={err.projectId}>
          <select className="select" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Pick a project</option>{(projects.data ?? []).filter((p) => p.status === 'open').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </Field>
        <Field label="Job name" required error={err.name}><input className="input" value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Stock count" /></Field>
        <Field label="Assigned to" error={err.assigneeId}><PersonSelect value={f.assigneeId} onChange={(v) => setF({ ...f, assigneeId: v })} people={people.data} allowNone="Anyone" /></Field>
        <Field label="Planned hours" error={err.planned} hint="e.g. 8 or 2h 30m"><input className="input" value={f.planned} maxLength={20} onChange={(e) => setF({ ...f, planned: e.target.value })} /></Field>
        <Field label="Starts" error={err.startsOn}><input className="input" type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></Field>
        <Field label="Due" error={err.dueOn}><input className="input" type="date" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export function Projects() {
  const ov = useOverview();
  const projects = useProjects();
  const [edit, setEdit] = useState<Project | 'new' | null>(null);
  const canPlan = !!ov.data?.canPlan;
  return (
    <Section title="Projects" pad={false} actions={canPlan && <button className="btn btn-primary btn-sm" onClick={() => setEdit('new')}><Plus size={14} /> Add project</button>}>
      {projects.data?.length ? (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Project</th><th>Client</th><th className="num">Open jobs</th><th className="num">Time logged</th><th>Status</th>{canPlan && <th />}</tr></thead>
          <tbody>{projects.data.map((p) => (
            <tr key={p.id}>
              <td className="strong">{p.name}</td><td>{p.client || '—'}</td><td className="num">{p.openJobs}</td><td className="num">{formatMinutes(p.minutes)}</td>
              <td><Badge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Badge></td>
              {canPlan && <td className="num"><button className="btn btn-ghost btn-sm" onClick={() => setEdit(p)}>Edit</button></td>}
            </tr>
          ))}</tbody>
        </table></div>
      ) : <div className="card-body"><Empty>No projects yet. A project groups the jobs people log time against, like “Diwali sale” or “Store fit-out”.</Empty></div>}
      {edit && <ProjectModal p={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Section>
  );
}

function ProjectModal({ p, onClose }: { p: Project | null; onClose: () => void }) {
  const [f, setF] = useState({ name: p?.name ?? '', client: p?.client ?? '', status: p?.status ?? 'open' });
  const save = useMut(() => (p ? api.put(`${H}/projects/${p.id}`, f) : api.post(`${H}/projects`, f)), [HR_KEY], { success: p ? 'Project saved' : 'Project added' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title={p ? 'Edit project' : 'Add project'}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Save</button></>}>
      <div className="form-grid">
        <Field label="Name" required error={err.name}><input className="input" autoFocus value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Client" error={err.client}><input className="input" value={f.client} maxLength={80} onChange={(e) => setF({ ...f, client: e.target.value })} placeholder="Optional" /></Field>
        {p && <Field label="Status"><select className="select" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as 'open' | 'closed' })}><option value="open">Open</option><option value="closed">Closed</option></select></Field>}
      </div>
    </Modal>
  );
}

/* ---------- Job schedule: open jobs on a two-week board ---------- */

export function JobSchedule() {
  const jobs = useJobs();
  const [from, setFrom] = useState(weekStart(todayIst()));
  const days = Array.from({ length: 14 }, (_, i) => addDays(from, i));
  const t = todayIst();
  const rows = (jobs.data ?? []).filter((j) => j.status === 'open' && (j.startsOn || j.dueOn));
  const unscheduled = (jobs.data ?? []).filter((j) => j.status === 'open' && !j.startsOn && !j.dueOn);
  return (
    <div>
      <div className="row hr-toolbar">
        <button className="icon-btn" aria-label="Earlier" onClick={() => setFrom(addDays(from, -7))}><ChevronLeft size={18} /></button>
        <strong>{niceDay(from, { day: 'numeric', month: 'short' })} – {niceDay(addDays(from, 13), { day: 'numeric', month: 'short', year: 'numeric' })}</strong>
        <button className="icon-btn" aria-label="Later" onClick={() => setFrom(addDays(from, 7))}><ChevronRight size={18} /></button>
      </div>
      <section className="card hrp-card table-wrap">
        <table className="table hrp-gantt">
          <thead><tr><th>Job</th>{days.map((d) => <th key={d} className={d === t ? 'today' : ''}>{niceDay(d, { weekday: 'narrow' })}<br />{Number(d.slice(8))}</th>)}</tr></thead>
          <tbody>
            {rows.map((j) => {
              const s = j.startsOn ?? j.dueOn!, e = j.dueOn ?? j.startsOn!;
              return (
                <tr key={j.id}>
                  <td className="strong">{j.name}<div className="small muted">{j.project} · {j.assigneeName ?? 'Anyone'}</div></td>
                  {days.map((d) => <td key={d} className={`${d >= s && d <= e ? 'on' : ''}${d === e && e < t ? ' late' : ''}${d === t ? ' today' : ''}`} />)}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <div className="card-body"><Empty>No open jobs have dates. Give jobs a start or due date to see them here.</Empty></div>}
      </section>
      {unscheduled.length > 0 && <p className="small muted">{unscheduled.length} open job{unscheduled.length === 1 ? ' has' : 's have'} no dates.</p>}
    </div>
  );
}

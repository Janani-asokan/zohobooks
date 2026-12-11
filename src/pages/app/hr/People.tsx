import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { api, fieldErrors } from '@/api/client';
import { useMut } from '@/api/hooks';
import { Badge, ConfirmModal, Field, Modal, SearchInput, Toggle } from '@/components/ui';
import {
  Avatar, Checklist, Empty, H, HR_KEY, PersonSelect, STATUS_LABEL, STATUS_TONE, Section, niceDay, niceWhen, rupees, todayIst, useDepartments, useEmployees, useOverview,
  type Candidate, type Department, type EmployeeDetail, type Exit,
} from './common';

/* ---------- Directory ---------- */

export function Directory() {
  const ov = useOverview();
  const isHr = !!ov.data?.isHr;
  const [params, setParams] = useSearchParams();
  const [showExited, setShowExited] = useState(false);
  const people = useEmployees(showExited);
  const depts = useDepartments();
  const q = params.get('q') ?? '';
  const dept = params.get('dept') ?? '';
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };
  const needle = q.trim().toLowerCase();
  const rows = (people.data ?? []).filter((p) => (!dept || (dept === 'none' ? !p.departmentId : p.departmentId === dept))
    && (!needle || [p.name, p.email, p.code, p.designation, p.department, p.managerName].some((v) => v?.toLowerCase().includes(needle))));
  return (
    <div>
      <div className="row hr-toolbar">
        <div style={{ minWidth: 240, flex: '1 1 240px', maxWidth: 360 }}><SearchInput value={q} onChange={(v) => set('q', v)} placeholder="Name, code, designation…" /></div>
        <select className="select" style={{ width: 'auto' }} value={dept} onChange={(e) => set('dept', e.target.value)} aria-label="Department">
          <option value="">All departments</option>
          {(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          <option value="none">No department</option>
        </select>
        {isHr && <Toggle checked={showExited} onChange={setShowExited} label="Show people who left" />}
        <span style={{ flex: 1 }} />
        <span className="small muted">{rows.length} {rows.length === 1 ? 'person' : 'people'}</span>
      </div>
      {!people.data ? <div className="skeleton" style={{ height: 240 }} /> : rows.length ? (
        <div className="hrp-people">
          {rows.map((p) => (
            <Link key={p.id} to={`/app/hr/employees/${p.id}`} className="card hrp-person">
              <Avatar name={p.name} size={48} />
              <div className="hrp-person-main">
                <strong>{p.name}</strong>
                <span className="small muted">{p.designation || 'No designation yet'}</span>
                <span className="small muted">{[p.code, p.department].filter(Boolean).join(' · ')}</span>
              </div>
              {p.status === 'exited' ? <Badge tone="gray">Exited</Badge> : !p.active ? <Badge tone="gray">Login off</Badge> : null}
            </Link>
          ))}
        </div>
      ) : <Empty>No one matches. Staff logins are added in Users &amp; roles; they show here on their own.</Empty>}
    </div>
  );
}

/* ---------- Profile ---------- */

const FIELD_LABEL: Record<string, string> = { designation: 'Designation', department: 'Department', manager: 'Reporting manager', joined: 'Joined', exited: 'Left' };

export function EmployeeProfile() {
  const { id = '' } = useParams();
  const e = useQuery({ queryKey: ['hr', 'employee', id], queryFn: () => api.get<EmployeeDetail>(`${H}/employees/${id}`) });
  const ov = useOverview();
  const [edit, setEdit] = useState<'work' | 'personal' | null>(null);
  const d = e.data;
  if (e.isError) return <Empty>This employee wasn’t found.</Empty>;
  if (!d) return <div className="skeleton" style={{ height: 300 }} />;
  const self = ov.data?.me?.id === d.id;
  const isHr = !!ov.data?.isHr;
  return (
    <div className="hrp-grid">
      <div className="hrp-col">
        <section className="card hrp-card">
          <div className="card-body row" style={{ gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            <Avatar name={d.name} size={64} />
            <div style={{ flex: 1, minWidth: 200 }}>
              <div className="hrp-me-name">{d.name} {d.status === 'exited' && <Badge tone="gray">Exited</Badge>}</div>
              <div className="small muted">{[d.code, d.designation, d.department].filter(Boolean).join(' · ') || 'No designation yet'}</div>
              <div className="small muted">{d.email} · {d.role}</div>
            </div>
            {d.canEdit && <button className="btn btn-secondary btn-sm" onClick={() => setEdit('work')}><Pencil size={14} /> Work details</button>}
            {d.canEditPersonal && <button className="btn btn-secondary btn-sm" onClick={() => setEdit('personal')}><Pencil size={14} /> Personal details</button>}
          </div>
        </section>
        <Section title="Work">
          <dl className="hrp-dl">
            <dt>Employee code</dt><dd>{d.code ?? '—'}</dd>
            <dt>Designation</dt><dd>{d.designation || '—'}</dd>
            <dt>Department</dt><dd>{d.department ?? '—'}</dd>
            <dt>Reporting manager</dt><dd>{d.managerId ? <Link to={`/app/hr/employees/${d.managerId}`}>{d.managerName}</Link> : '—'}</dd>
            <dt>Date of joining</dt><dd>{niceDay(d.joinedOn)}</dd>
          </dl>
        </Section>
        {d.private && (
          <Section title="Personal">
            <dl className="hrp-dl">
              <dt>Phone</dt><dd>{d.phone || '—'}</dd>
              <dt>Personal email</dt><dd>{d.personalEmail || '—'}</dd>
              <dt>Date of birth</dt><dd>{niceDay(d.dob)}</dd>
              <dt>Address</dt><dd style={{ whiteSpace: 'pre-line' }}>{d.address || '—'}</dd>
              <dt>Emergency contact</dt><dd>{d.emergencyName ? `${d.emergencyName} · ${d.emergencyPhone}` : '—'}</dd>
            </dl>
          </Section>
        )}
        {(self || isHr) && <PayCard userId={d.id} isHr={isHr} />}
      </div>
      <div className="hrp-col">
        {d.reportees.length > 0 && (
          <Section title={`Reportees (${d.reportees.length})`}>
            <ul className="hrp-list">{d.reportees.map((r) => <li key={r.id}><Link to={`/app/hr/employees/${r.id}`} className="row" style={{ gap: 8 }}><Avatar name={r.name} size={28} />{r.name}</Link></li>)}</ul>
          </Section>
        )}
        {d.private && (
          <Section title="Career history">
            {d.history.length ? (
              <ul className="hrp-timeline">
                {d.history.map((h, i) => (
                  <li key={i}>
                    <strong>{FIELD_LABEL[h.field] ?? h.field}</strong>{' '}
                    {h.field === 'joined' || h.field === 'exited' ? niceDay(h.to) : <>{h.from ? <><span className="muted">{h.from}</span> → </> : ''}{h.to || '—'}</>}
                    <div className="small muted">{h.by} · {niceWhen(h.at)}</div>
                  </li>
                ))}
              </ul>
            ) : <Empty>Changes to designation, department and manager are kept here.</Empty>}
          </Section>
        )}
        {(self || isHr) && <Link className="btn btn-ghost btn-sm" to={self ? '/app/hr/files' : `/app/hr/files?user=${d.id}`}>Files and documents →</Link>}
      </div>
      {edit === 'work' && <WorkModal e={d} onClose={() => setEdit(null)} />}
      {edit === 'personal' && <PersonalModal e={d} onClose={() => setEdit(null)} />}
    </div>
  );
}

function WorkModal({ e, onClose }: { e: EmployeeDetail; onClose: () => void }) {
  const people = useEmployees();
  const depts = useDepartments();
  const [f, setF] = useState({ code: e.code ?? '', designation: e.designation, departmentId: e.departmentId ?? '', joinedOn: e.joinedOn ?? '', managerId: e.managerId ?? '' });
  const save = useMut(() => api.put(`${H}/employees/${e.id}`, f), [HR_KEY], { success: 'Work details saved' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title={`Work details · ${e.name}`} subtitle="Changes to designation, department, manager and joining date are kept in career history."
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Save</button></>}>
      <div className="form-grid">
        <Field label="Employee code" error={err.code} hint="Given automatically when left blank"><input className="input" value={f.code} maxLength={20} onChange={(x) => setF({ ...f, code: x.target.value })} /></Field>
        <Field label="Designation" error={err.designation}><input className="input" value={f.designation} maxLength={80} onChange={(x) => setF({ ...f, designation: x.target.value })} placeholder="e.g. Sales executive" /></Field>
        <Field label="Department" error={err.departmentId}>
          <select className="select" value={f.departmentId} onChange={(x) => setF({ ...f, departmentId: x.target.value })}>
            <option value="">No department</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Date of joining" error={err.joinedOn}><input className="input" type="date" value={f.joinedOn} onChange={(x) => setF({ ...f, joinedOn: x.target.value })} /></Field>
        <Field label="Reporting manager" error={err.managerId} className="span-all" hint="Their manager approves their leave, timesheets, travel and claims.">
          <PersonSelect value={f.managerId} onChange={(v) => setF({ ...f, managerId: v })} people={people.data} exclude={e.id} allowNone="No manager" />
        </Field>
      </div>
    </Modal>
  );
}

function PersonalModal({ e, onClose }: { e: EmployeeDetail; onClose: () => void }) {
  const [f, setF] = useState({ phone: e.phone ?? '', personalEmail: e.personalEmail ?? '', dob: e.dob ?? '', address: e.address ?? '', emergencyName: e.emergencyName ?? '', emergencyPhone: e.emergencyPhone ?? '' });
  const save = useMut(() => api.put(`${H}/employees/${e.id}`, f), [HR_KEY], { success: 'Personal details saved' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title={`Personal details · ${e.name}`} subtitle="Seen only by them, their manager and HR."
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Save</button></>}>
      <div className="form-grid">
        <Field label="Phone" error={err.phone}><input className="input" inputMode="tel" value={f.phone} maxLength={20} onChange={(x) => setF({ ...f, phone: x.target.value })} /></Field>
        <Field label="Personal email" error={err.personalEmail}><input className="input" type="email" value={f.personalEmail} maxLength={120} onChange={(x) => setF({ ...f, personalEmail: x.target.value })} /></Field>
        <Field label="Date of birth" error={err.dob}><input className="input" type="date" value={f.dob} max={todayIst()} onChange={(x) => setF({ ...f, dob: x.target.value })} /></Field>
        <Field label="Address" error={err.address} className="span-all"><textarea className="input" rows={3} value={f.address} maxLength={400} onChange={(x) => setF({ ...f, address: x.target.value })} /></Field>
        <Field label="Emergency contact name" error={err.emergencyName}><input className="input" value={f.emergencyName} maxLength={80} onChange={(x) => setF({ ...f, emergencyName: x.target.value })} /></Field>
        <Field label="Emergency contact phone" error={err.emergencyPhone}><input className="input" inputMode="tel" value={f.emergencyPhone} maxLength={20} onChange={(x) => setF({ ...f, emergencyPhone: x.target.value })} /></Field>
      </div>
    </Modal>
  );
}

interface PayRow { id: string; userId: string; userName: string; effectiveOn: string; monthly: number; note: string; byName: string }
function PayCard({ userId, isHr }: { userId: string; isHr: boolean }) {
  const pay = useQuery({ queryKey: ['hr', 'pay', userId], queryFn: () => api.get<PayRow[]>(`${H}/pay?user=${userId}`) });
  const rows = pay.data ?? [];
  return (
    <Section title="Pay" actions={isHr ? <Link className="btn btn-ghost btn-sm" to="/app/hr/pay">Record a change</Link> : undefined}>
      {rows.length ? (
        <ul className="hrp-list">{rows.map((r, i) => <li key={r.id}><span><strong>{rupees(r.monthly)}</strong> a month{i === 0 && <> <Badge tone="green">current</Badge></>}{r.note && <span className="small muted"> · {r.note}</span>}</span><span className="small muted">from {niceDay(r.effectiveOn)}</span></li>)}</ul>
      ) : <Empty>No pay recorded yet.</Empty>}
    </Section>
  );
}

/* ---------- Departments ---------- */

export function Departments() {
  const ov = useOverview();
  const isHr = !!ov.data?.isHr;
  const depts = useDepartments();
  const people = useEmployees();
  const [edit, setEdit] = useState<Department | 'new' | null>(null);
  const [drop, setDrop] = useState<Department | null>(null);
  const remove = useMut((id: string) => api.del(`${H}/departments/${id}`), [HR_KEY], { success: 'Department removed' });
  return (
    <Section title="Departments" pad={false} actions={isHr ? <button className="btn btn-primary btn-sm" onClick={() => setEdit('new')}><Plus size={14} /> Add department</button> : undefined}>
      {depts.data?.length ? (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Department</th><th>Head</th><th className="num">People</th>{isHr && <th />}</tr></thead>
          <tbody>{depts.data.map((d) => (
            <tr key={d.id}>
              <td className="strong"><Link to={`/app/hr/employees?dept=${d.id}`}>{d.name}</Link></td><td>{d.headName ?? '—'}</td><td className="num">{d.people}</td>
              {isHr && <td className="num"><button className="icon-btn" aria-label={`Edit ${d.name}`} onClick={() => setEdit(d)}><Pencil size={16} /></button><button className="icon-btn" aria-label={`Remove ${d.name}`} onClick={() => setDrop(d)}><Trash2 size={16} /></button></td>}
            </tr>
          ))}</tbody>
        </table></div>
      ) : <div className="card-body"><Empty>No departments yet.{isHr ? ' Add one to group your people.' : ''}</Empty></div>}
      {edit && <DeptModal dept={edit === 'new' ? null : edit} people={people.data} onClose={() => setEdit(null)} />}
      <ConfirmModal open={!!drop} title={`Remove ${drop?.name}?`} text="Move its people to another department first. Past history keeps the name." confirmLabel="Remove"
        onClose={() => setDrop(null)} onConfirm={() => { remove.mutate(drop!.id); setDrop(null); }} />
    </Section>
  );
}

function DeptModal({ dept, people, onClose }: { dept: Department | null; people: ReturnType<typeof useEmployees>['data']; onClose: () => void }) {
  const [f, setF] = useState({ name: dept?.name ?? '', headId: dept?.headId ?? '' });
  const save = useMut(() => (dept ? api.put(`${H}/departments/${dept.id}`, f) : api.post(`${H}/departments`, f)), [HR_KEY], { success: dept ? 'Department saved' : 'Department added' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title={dept ? 'Edit department' : 'Add department'}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Save</button></>}>
      <div className="form-grid">
        <Field label="Name" required error={err.name} className="span-all"><input className="input" autoFocus value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Sales" /></Field>
        <Field label="Head of department" error={err.headId} className="span-all"><PersonSelect value={f.headId} onChange={(v) => setF({ ...f, headId: v })} people={people} allowNone="No head" /></Field>
      </div>
    </Modal>
  );
}

/* ---------- Onboarding ---------- */

export function Onboarding() {
  const list = useQuery({ queryKey: ['hr', 'candidates'], queryFn: () => api.get<Candidate[]>(`${H}/candidates`) });
  const [adding, setAdding] = useState(false);
  const [joining, setJoining] = useState<Candidate | null>(null);
  const tick = useMut((v: { id: string; index: number; done: boolean }) => api.post(`${H}/candidates/${v.id}/checklist`, { index: v.index, done: v.done }), [HR_KEY]);
  const drop = useMut((id: string) => api.post(`${H}/candidates/${id}/status`, { status: 'dropped' }), [HR_KEY], { success: 'Marked as not joining' });
  const open = (list.data ?? []).filter((c) => c.status === 'offered');
  const past = (list.data ?? []).filter((c) => c.status !== 'offered');
  if (list.isError) return <Empty>Only HR can see onboarding.</Empty>;
  return (
    <div>
      <div className="row hr-toolbar"><span className="small muted">Track each new joiner from offer to their first day.</span><span style={{ flex: 1 }} /><button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><UserPlus size={14} /> Add new joiner</button></div>
      {open.length ? (
        <div className="hrp-board">
          {open.map((c) => (
            <section key={c.id} className="card hrp-card">
              <div className="card-header row"><Avatar name={c.name} size={32} /><div style={{ flex: 1 }}><h3>{c.name}</h3><div className="small muted">{[c.designation, c.department].filter(Boolean).join(' · ')}</div></div><Badge tone="blue">{c.joinsOn ? `Joins ${niceDay(c.joinsOn, { day: 'numeric', month: 'short' })}` : 'Offer made'}</Badge></div>
              <div className="card-body">
                <Checklist items={c.checklist} onToggle={(index, done) => tick.mutate({ id: c.id, index, done })} />
                <div className="row" style={{ gap: 8, marginTop: 12 }}>
                  <button className="btn btn-primary btn-sm" onClick={() => setJoining(c)}>Mark as joined</button>
                  <button className="btn btn-ghost btn-sm" disabled={drop.isPending} onClick={() => drop.mutate(c.id)}>Not joining</button>
                </div>
              </div>
            </section>
          ))}
        </div>
      ) : list.data && <Empty>No one is joining right now.</Empty>}
      {past.length > 0 && (
        <Section title="Earlier" pad={false}>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Name</th><th>Designation</th><th>Joining date</th><th>Status</th></tr></thead>
            <tbody>{past.map((c) => <tr key={c.id}><td className="strong">{c.userId ? <Link to={`/app/hr/employees/${c.userId}`}>{c.name}</Link> : c.name}</td><td>{c.designation || '—'}</td><td>{niceDay(c.joinsOn)}</td><td><Badge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Badge></td></tr>)}</tbody>
          </table></div>
        </Section>
      )}
      {adding && <CandidateModal onClose={() => setAdding(false)} />}
      {joining && <JoinModal c={joining} onClose={() => setJoining(null)} />}
    </div>
  );
}

function CandidateModal({ onClose }: { onClose: () => void }) {
  const depts = useDepartments();
  const [f, setF] = useState({ name: '', email: '', phone: '', designation: '', departmentId: '', joinsOn: '' });
  const save = useMut(() => api.post(`${H}/candidates`, f), [HR_KEY], { success: 'New joiner added' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title="Add new joiner" subtitle="A checklist is started for them: offer letter, documents, bank details, login and training."
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Add</button></>}>
      <div className="form-grid">
        <Field label="Name" required error={err.name}><input className="input" autoFocus value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Joining date" error={err.joinsOn}><input className="input" type="date" value={f.joinsOn} onChange={(e) => setF({ ...f, joinsOn: e.target.value })} /></Field>
        <Field label="Email" error={err.email}><input className="input" type="email" value={f.email} maxLength={120} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Phone" error={err.phone}><input className="input" inputMode="tel" value={f.phone} maxLength={20} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Designation" error={err.designation}><input className="input" value={f.designation} maxLength={80} onChange={(e) => setF({ ...f, designation: e.target.value })} /></Field>
        <Field label="Department" error={err.departmentId}>
          <select className="select" value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}><option value="">No department</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        </Field>
      </div>
    </Modal>
  );
}

function JoinModal({ c, onClose }: { c: Candidate; onClose: () => void }) {
  const people = useEmployees();
  const [userId, setUserId] = useState('');
  const save = useMut(() => api.post(`${H}/candidates/${c.id}/status`, { status: 'joined', userId }), [HR_KEY], { success: `${c.name} has joined` });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title={`${c.name} has joined`} subtitle="Pick their staff login. Their designation, department and joining date are copied to their profile."
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending || !userId} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Mark as joined</button></>}>
      <Field label="Staff login" required error={err.userId} hint={<>No login yet? Add one in <Link to="/app/team">Users &amp; roles</Link> first.</>}>
        <PersonSelect value={userId} onChange={setUserId} people={people.data} />
      </Field>
    </Modal>
  );
}

/* ---------- Offboarding ---------- */

export function Offboarding() {
  const list = useQuery({ queryKey: ['hr', 'exits'], queryFn: () => api.get<Exit[]>(`${H}/exits`) });
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState<Exit | null>(null);
  const tick = useMut((v: { id: string; index: number; done: boolean }) => api.post(`${H}/exits/${v.id}/checklist`, { index: v.index, done: v.done }), [HR_KEY]);
  const act = useMut((v: { id: string; action: 'complete' | 'cancel' }) => api.post(`${H}/exits/${v.id}/${v.action}`), [HR_KEY], { success: (_o, v) => (v.action === 'complete' ? 'Exit completed' : 'Exit cancelled') });
  const open = (list.data ?? []).filter((x) => x.status === 'in_progress');
  const past = (list.data ?? []).filter((x) => x.status === 'done');
  if (list.isError) return <Empty>Only HR can see exits.</Empty>;
  return (
    <div>
      <div className="row hr-toolbar"><span className="small muted">Handover, returns and final settlement for people who are leaving.</span><span style={{ flex: 1 }} /><button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><UserMinus size={14} /> Start an exit</button></div>
      {open.length ? (
        <div className="hrp-board">
          {open.map((x) => (
            <section key={x.id} className="card hrp-card">
              <div className="card-header row"><Avatar name={x.userName} size={32} /><div style={{ flex: 1 }}><h3>{x.userName}</h3><div className="small muted">{x.reason || 'No reason given'}</div></div><Badge tone="amber">Last day {niceDay(x.lastDay, { day: 'numeric', month: 'short' })}</Badge></div>
              <div className="card-body">
                <Checklist items={x.checklist} onToggle={(index, d) => tick.mutate({ id: x.id, index, done: d })} />
                <div className="row" style={{ gap: 8, marginTop: 12 }}>
                  <button className="btn btn-primary btn-sm" onClick={() => setDone(x)}>Complete exit</button>
                  <button className="btn btn-ghost btn-sm" disabled={act.isPending} onClick={() => act.mutate({ id: x.id, action: 'cancel' })}>They’re staying</button>
                </div>
              </div>
            </section>
          ))}
        </div>
      ) : list.data && <Empty>No exits in progress.</Empty>}
      {past.length > 0 && (
        <Section title="Completed exits" pad={false}>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Name</th><th>Last day</th><th>Reason</th></tr></thead>
            <tbody>{past.map((x) => <tr key={x.id}><td className="strong"><Link to={`/app/hr/employees/${x.userId}`}>{x.userName}</Link></td><td>{niceDay(x.lastDay)}</td><td>{x.reason || '—'}</td></tr>)}</tbody>
          </table></div>
        </Section>
      )}
      {adding && <ExitModal onClose={() => setAdding(false)} />}
      <ConfirmModal open={!!done} tone="primary" title={`Complete ${done?.userName}’s exit?`} confirmLabel="Complete exit"
        text={<>They are marked as having left and drop out of the directory. Their records stay. Switch their login off in <Link to="/app/team">Users &amp; roles</Link>.{done && done.checklist.some((i) => !i.done) && <><br /><br /><strong>Some checklist items aren’t ticked.</strong></>}</>}
        onClose={() => setDone(null)} onConfirm={() => { act.mutate({ id: done!.id, action: 'complete' }); setDone(null); }} />
    </div>
  );
}

function ExitModal({ onClose }: { onClose: () => void }) {
  const people = useEmployees();
  const [f, setF] = useState({ userId: '', lastDay: todayIst(), reason: '' });
  const save = useMut(() => api.post(`${H}/exits`, f), [HR_KEY], { success: 'Exit started' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title="Start an exit"
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending || !f.userId} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Start</button></>}>
      <div className="form-grid">
        <Field label="Employee" required error={err.userId} className="span-all"><PersonSelect value={f.userId} onChange={(v) => setF({ ...f, userId: v })} people={(people.data ?? []).filter((p) => p.role !== 'Owner')} /></Field>
        <Field label="Last working day" required error={err.lastDay}><input className="input" type="date" value={f.lastDay} onChange={(e) => setF({ ...f, lastDay: e.target.value })} /></Field>
        <Field label="Reason" error={err.reason} className="span-all"><input className="input" value={f.reason} maxLength={300} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. Moving to another city" /></Field>
      </div>
    </Modal>
  );
}

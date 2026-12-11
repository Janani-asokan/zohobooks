import { useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3, CalendarCheck, CalendarDays, CheckSquare, Clock, Download, FileText, Fingerprint, FolderOpen, Gift, HandCoins, Megaphone, Plane, Plus, Printer,
  Receipt, Repeat, Star, Target, Trash2, Upload, UserCheck, UserMinus, UserPlus, Users, type LucideIcon,
} from 'lucide-react';
import { api, download, fieldErrors } from '@/api/client';
import { useMut } from '@/api/hooks';
import { useShopUser } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Badge, Field, Modal } from '@/components/ui';
import { RejectModal } from './Time';
import { formatMinutes } from '../../../../shared/people';
import {
  Empty, H, HR_KEY, PersonSelect, STATUS_LABEL, STATUS_TONE, Section, niceDay, niceWhen, rupees, todayIst, useEmployees, useOverview,
  type Approvals as ApprovalsData, type HrRequest, type Task,
} from './common';

/* ---------- Operations: every HR service on one grid ---------- */

interface Tile { to: string; label: string; text: string; icon: LucideIcon; show?: boolean }

export function OperationsGrid() {
  const { has } = useShopUser();
  const ov = useOverview();
  const hr = !!ov.data?.isHr;
  const groups: Array<{ title: string; tiles: Tile[] }> = [
    { title: 'People', tiles: [
      { to: '/app/hr/employees', label: 'Employee information', text: 'Directory, profiles and career history', icon: Users },
      { to: '/app/hr/onboarding', label: 'Onboarding', text: 'New joiners and their checklist', icon: UserPlus, show: hr },
      { to: '/app/hr/offboarding', label: 'Offboarding', text: 'Exits, handover and settlement', icon: UserMinus, show: hr },
      { to: '/app/hr/delegation', label: 'Delegation', text: 'Hand over approvals while away', icon: Repeat },
    ] },
    { title: 'Time and attendance', tiles: [
      { to: '/app/attendance?tab=leave', label: 'Leave tracker', text: 'Apply, approve and see balances', icon: CalendarCheck, show: has('attendance') },
      { to: '/app/attendance', label: 'Attendance', text: 'Check in and out, shifts, summary', icon: Fingerprint, show: has('attendance') },
      { to: '/app/hr/time/logs', label: 'Time logs', text: 'Log time and run the timer', icon: Clock },
      { to: '/app/hr/time/timesheets', label: 'Timesheets', text: 'Weekly timesheets and approval', icon: CheckSquare },
      { to: '/app/hr/time/projects', label: 'Projects and jobs', text: 'What time is logged against', icon: FolderOpen },
      { to: '/app/hr/calendar', label: 'Calendar', text: 'Holidays, leave, birthdays, tasks', icon: CalendarDays },
    ] },
    { title: 'Growth and engagement', tiles: [
      { to: '/app/hr/performance', label: 'Objectives', text: 'Quarterly goals and key results', icon: Target },
      { to: '/app/hr/reviews', label: 'Reviews', text: 'Ratings and feedback', icon: Star },
      { to: '/app/hr/tasks', label: 'Tasks', text: 'To-dos for you and your team', icon: CheckSquare },
      { to: '/app/hr/engagement', label: 'Announcements and praise', text: 'Company news and shout-outs', icon: Megaphone },
    ] },
    { title: 'Requests and documents', tiles: [
      { to: '/app/hr/travel', label: 'Travel', text: 'Request and approve trips', icon: Plane },
      { to: '/app/hr/claims', label: 'Expense claims', text: 'Claim back what you spent', icon: Receipt },
      { to: '/app/hr/files', label: 'Files', text: 'Policies and personal documents', icon: FolderOpen },
      { to: '/app/hr/letters', label: 'HR letters', text: 'Employment and experience letters', icon: FileText },
      { to: '/app/hr/pay', label: 'Pay', text: hr ? 'Monthly pay and revisions' : 'Your monthly pay', icon: HandCoins },
      { to: '/app/hr/approvals', label: 'Approvals', text: 'Everything waiting for you', icon: UserCheck },
      { to: '/app/hr/reports', label: 'Reports', text: 'Headcount, time, objectives, claims', icon: BarChart3 },
    ] },
  ];
  return (
    <div>
      {groups.map((g) => (
        <section key={g.title} className="hrp-ops">
          <h2 className="hr-h">{g.title}</h2>
          <div className="hrp-tiles">
            {g.tiles.filter((t) => t.show !== false).map((t) => (
              <Link key={t.to} to={t.to} className="card hrp-tile">
                <span className="hrp-tile-icon"><t.icon size={20} /></span>
                <span><strong>{t.label}</strong><span className="small muted">{t.text}</span></span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ---------- Tasks ---------- */

export function Tasks() {
  const ov = useOverview();
  const tasks = useQuery({ queryKey: ['hr', 'tasks'], queryFn: () => api.get<Task[]>(`${H}/tasks`) });
  const [view, setView] = useState<'mine' | 'given'>('mine');
  const [adding, setAdding] = useState(false);
  const done = useMut((v: { id: string; done: boolean }) => api.post(`${H}/tasks/${v.id}/done`, { done: v.done }), [HR_KEY]);
  const del = useMut((id: string) => api.del(`${H}/tasks/${id}`), [HR_KEY], { success: 'Task removed' });
  const me = ov.data?.me?.id;
  const rows = (tasks.data ?? []).filter((t) => (view === 'mine' ? t.assigneeId === me : t.createdById === me && t.assigneeId !== me));
  const t = todayIst();
  return (
    <Section title="Tasks" pad={false} actions={<>
      <select className="select" style={{ width: 'auto' }} value={view} onChange={(e) => setView(e.target.value as 'mine' | 'given')} aria-label="Show"><option value="mine">Assigned to me</option><option value="given">Given by me</option></select>
      <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={14} /> Add task</button>
    </>}>
      {rows.length ? (
        <ul className="hrp-tasks">
          {rows.map((x) => (
            <li key={x.id} className={x.done ? 'done' : ''}>
              <input type="checkbox" checked={x.done} aria-label={`Done: ${x.title}`} onChange={(e) => done.mutate({ id: x.id, done: e.target.checked })} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="strong">{x.title}</div>
                {x.details && <div className="small muted">{x.details}</div>}
                <div className="small muted">{view === 'mine' ? (x.createdById !== x.assigneeId ? `From ${x.createdByName}` : 'Self') : `For ${x.assigneeName}`}{x.dueOn && <span className={!x.done && x.dueOn < t ? 'hrp-late' : ''}> · due {niceDay(x.dueOn, { day: 'numeric', month: 'short' })}</span>}</div>
              </div>
              {x.createdById === me && <button className="icon-btn" aria-label="Remove task" onClick={() => del.mutate(x.id)}><Trash2 size={16} /></button>}
            </li>
          ))}
        </ul>
      ) : <div className="card-body"><Empty>{view === 'mine' ? 'Nothing assigned to you.' : 'You haven’t given anyone a task.'}</Empty></div>}
      {adding && <TaskModal onClose={() => setAdding(false)} />}
    </Section>
  );
}

function TaskModal({ onClose }: { onClose: () => void }) {
  const people = useEmployees();
  const [f, setF] = useState({ title: '', details: '', assigneeId: '', dueOn: '' });
  const save = useMut(() => api.post(`${H}/tasks`, f), [HR_KEY], { success: 'Task added' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title="Add task"
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Add</button></>}>
      <div className="form-grid">
        <Field label="Task" required error={err.title} className="span-all"><input className="input" autoFocus value={f.title} maxLength={160} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Details" className="span-all"><textarea className="input" rows={2} value={f.details} maxLength={1000} onChange={(e) => setF({ ...f, details: e.target.value })} /></Field>
        <Field label="Assign to" error={err.assigneeId}><PersonSelect value={f.assigneeId} onChange={(v) => setF({ ...f, assigneeId: v })} people={people.data} allowNone="Me" /></Field>
        <Field label="Due" error={err.dueOn}><input className="input" type="date" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

/* ---------- Announcements and praise ---------- */

interface Post { id: string; kind: 'announcement' | 'praise'; authorId: string; authorName: string; aboutId: string | null; aboutName: string | null; body: string; createdAt: string; canDelete: boolean }

export function Engagement() {
  const ov = useOverview();
  const people = useEmployees();
  const posts = useQuery({ queryKey: ['hr', 'posts'], queryFn: () => api.get<Post[]>(`${H}/posts`) });
  const [f, setF] = useState({ kind: 'praise' as 'praise' | 'announcement', body: '', aboutId: '' });
  const add = useMut(() => api.post(`${H}/posts`, f), [HR_KEY], { success: f.kind === 'praise' ? 'Praise posted' : 'Announcement posted' });
  const del = useMut((id: string) => api.del(`${H}/posts/${id}`), [HR_KEY], { success: 'Post removed' });
  const err = fieldErrors(add.error);
  return (
    <div className="hrp-grid">
      <div className="hrp-col">
        <Section title="Feed">
          {posts.data?.length ? (
            <ul className="hrp-feed">
              {posts.data.map((p) => (
                <li key={p.id}>
                  <span className={`hrp-feed-icon ${p.kind}`}>{p.kind === 'announcement' ? <Megaphone size={16} /> : <Gift size={16} />}</span>
                  <div style={{ flex: 1 }}>
                    <div className="small muted">{p.kind === 'announcement' ? `${p.authorName} announced` : <>{p.authorName} praised <strong>{p.aboutName}</strong></>} · {niceWhen(p.createdAt)}</div>
                    <div className="hrp-feed-body">{p.body}</div>
                  </div>
                  {p.canDelete && <button className="icon-btn" aria-label="Remove post" onClick={() => del.mutate(p.id)}><Trash2 size={16} /></button>}
                </li>
              ))}
            </ul>
          ) : <Empty>Nothing posted yet. Start by praising a colleague.</Empty>}
        </Section>
      </div>
      <div className="hrp-col">
        <Section title="Post">
          {ov.data?.isHr && (
            <Field label="Type"><select className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'praise' | 'announcement' })}><option value="praise">Praise a colleague</option><option value="announcement">Announcement to everyone</option></select></Field>
          )}
          {f.kind === 'praise' && <Field label="Colleague" required error={err.aboutId}><PersonSelect value={f.aboutId} onChange={(v) => setF({ ...f, aboutId: v })} people={people.data} exclude={ov.data?.me?.id} /></Field>}
          <Field label={f.kind === 'praise' ? 'What did they do well?' : 'Announcement'} required error={err.body}><textarea className="input" rows={4} value={f.body} maxLength={1000} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
          <button className="btn btn-primary" style={{ marginTop: 8 }} disabled={add.isPending || !f.body.trim()} onClick={() => add.mutate(undefined, { onSuccess: () => setF({ ...f, body: '', aboutId: '' }) })}>Post</button>
        </Section>
      </div>
    </div>
  );
}

/* ---------- Files ---------- */

interface HrFile { id: string; userId: string | null; userName: string | null; name: string; mime: string; size: number; uploadedByName: string; createdAt: string }
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function Files() {
  const ov = useOverview();
  const people = useEmployees();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const user = params.get('user') ?? '';
  const files = useQuery({ queryKey: ['hr', 'files', user], queryFn: () => api.get<HrFile[]>(`${H}/files${user ? `?user=${user}` : ''}`) });
  const [target, setTarget] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const upload = useMut((v: { name: string; mime: string; data: string; userId: string }) => api.post(`${H}/files`, v), [HR_KEY], { success: 'File uploaded' });
  const del = useMut((id: string) => api.del(`${H}/files/${id}`), [HR_KEY], { success: 'File removed' });
  const isHr = !!ov.data?.isHr;
  const pick = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('error', 'Files can be up to 5 MB'); return; }
    const r = new FileReader();
    r.onload = () => { const s = String(r.result); upload.mutate({ name: file.name, mime: file.type || 'application/octet-stream', data: s.slice(s.indexOf(',') + 1), userId: target }); };
    r.readAsDataURL(file);
    if (input.current) input.current.value = '';
  };
  const rows = files.data ?? [];
  return (
    <Section title="Files" pad={false} actions={isHr && <>
      <select className="select" style={{ width: 'auto' }} value={user} onChange={(e) => setParams(e.target.value ? { user: e.target.value } : {}, { replace: true })} aria-label="Whose files">
        <option value="">All files</option>{(people.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </>}>
      {isHr && (
        <div className="card-body row" style={{ gap: 8, flexWrap: 'wrap', borderBottom: '1px solid var(--border)' }}>
          <span className="small muted">Upload for</span>
          <div style={{ minWidth: 200 }}><PersonSelect value={target} onChange={setTarget} people={people.data} allowNone="Everyone (company policy)" /></div>
          <input ref={input} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.docx" onChange={(e) => pick(e.target.files?.[0])} />
          <button className="btn btn-primary btn-sm" disabled={upload.isPending} onClick={() => input.current?.click()}><Upload size={14} /> {upload.isPending ? 'Uploading…' : 'Upload a file'}</button>
          <span className="small muted">PDF, picture, text or Word · up to 5 MB</span>
        </div>
      )}
      {rows.length ? (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>File</th><th>For</th><th>Size</th><th>Added</th><th /></tr></thead>
          <tbody>{rows.map((f) => (
            <tr key={f.id}>
              <td className="strong">{f.name}</td><td>{f.userName ?? 'Everyone'}</td><td className="small">{kb(f.size)}</td><td className="small">{f.uploadedByName} · {niceDay(f.createdAt)}</td>
              <td className="num">
                <button className="icon-btn" aria-label={`Download ${f.name}`} onClick={() => download(`${H}/files/${f.id}/download`, f.name).catch((e) => toast('error', e.message))}><Download size={16} /></button>
                {isHr && <button className="icon-btn" aria-label={`Remove ${f.name}`} onClick={() => del.mutate(f.id)}><Trash2 size={16} /></button>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <div className="card-body"><Empty>No files yet.{isHr ? ' Upload policies for everyone, or documents for one person.' : ' HR shares policies and your documents here.'}</Empty></div>}
    </Section>
  );
}

/* ---------- Letters ---------- */

interface Letter { id: string; userId: string; userName: string; title: string; issuedByName: string; createdAt: string }
interface LetterFull extends Letter { body: string; shopName: string; shopCity: string }

/** Prints the letter from a hidden frame built with DOM calls (the text is set as text, never as HTML). */
function printLetter(l: LetterFull) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.title = `${l.title} · ${l.userName}`;
  const style = doc.createElement('style');
  style.textContent = 'body{font:15px/1.6 Inter,system-ui,sans-serif;color:#111;max-width:720px;margin:40px auto;padding:0 24px}h1{font-size:20px;margin:0}header{border-bottom:2px solid #142d4e;padding-bottom:12px;margin-bottom:28px}.muted{color:#555;font-size:13px}.body{white-space:pre-wrap}';
  doc.head.appendChild(style);
  const el = (tag: string, text: string, cls?: string) => { const n = doc.createElement(tag); n.textContent = text; if (cls) n.className = cls; return n; };
  const header = doc.createElement('header');
  header.append(el('h1', l.shopName), ...(l.shopCity ? [el('div', l.shopCity, 'muted')] : []));
  doc.body.append(header, el('h2', l.title), el('p', l.body, 'body'), el('p', `Issued by ${l.issuedByName} on ${niceDay(l.createdAt)}`, 'muted'));
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
  setTimeout(() => frame.remove(), 1000);
}

export function Letters() {
  const ov = useOverview();
  const people = useEmployees();
  const toast = useToast();
  const isHr = !!ov.data?.isHr;
  const letters = useQuery({ queryKey: ['hr', 'letters'], queryFn: () => api.get<Letter[]>(`${H}/letters`) });
  const templates = useQuery({ queryKey: ['hr', 'letter-templates'], queryFn: () => api.get<Array<{ id: string; name: string }>>(`${H}/letter-templates`), enabled: isHr });
  const [f, setF] = useState({ templateId: '', userId: '' });
  const [open, setOpen] = useState<LetterFull | null>(null);
  const issue = useMut(() => api.post<{ id: string }>(`${H}/letters`, f), [HR_KEY], { success: 'Letter issued' });
  const view = async (id: string) => { try { setOpen(await api.get<LetterFull>(`${H}/letters/${id}`)); } catch (e) { toast('error', (e as Error).message); } };
  const err = fieldErrors(issue.error);
  return (
    <div className="hrp-grid">
      <div className="hrp-col">
        <Section title={isHr ? 'Letters issued' : 'My letters'} pad={false}>
          {letters.data?.length ? (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Letter</th>{isHr && <th>For</th>}<th>Issued</th><th /></tr></thead>
              <tbody>{letters.data.map((l) => (
                <tr key={l.id}><td className="strong">{l.title}</td>{isHr && <td>{l.userName}</td>}<td className="small">{l.issuedByName} · {niceDay(l.createdAt)}</td>
                  <td className="num"><button className="btn btn-ghost btn-sm" onClick={() => view(l.id)}>Open</button></td></tr>
              ))}</tbody>
            </table></div>
          ) : <div className="card-body"><Empty>No letters yet.{isHr ? '' : ' Ask HR for an employment or experience letter.'}</Empty></div>}
        </Section>
      </div>
      {isHr && (
        <div className="hrp-col">
          <Section title="Issue a letter" actions={<Link className="btn btn-ghost btn-sm" to="/app/hr/settings">Templates</Link>}>
            <Field label="Template" required error={err.templateId}>
              <select className="select" value={f.templateId} onChange={(e) => setF({ ...f, templateId: e.target.value })}><option value="">Pick a template</option>{(templates.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            </Field>
            <Field label="Employee" required error={err.userId}><PersonSelect value={f.userId} onChange={(v) => setF({ ...f, userId: v })} people={people.data} /></Field>
            <button className="btn btn-primary" style={{ marginTop: 8 }} disabled={!f.templateId || !f.userId || issue.isPending} onClick={() => issue.mutate(undefined, { onSuccess: (o) => { void view(o.id); setF({ templateId: '', userId: '' }); } })}><FileText size={16} /> Issue</button>
          </Section>
        </div>
      )}
      {open && (
        <Modal open onClose={() => setOpen(null)} title={open.title} subtitle={`${open.userName} · issued by ${open.issuedByName} on ${niceDay(open.createdAt)}`} size="lg"
          footer={<><button className="btn btn-secondary" onClick={() => setOpen(null)}>Close</button><button className="btn btn-primary" onClick={() => printLetter(open)}><Printer size={16} /> Print / save as PDF</button></>}>
          <div className="hrp-letter">{open.body}</div>
        </Modal>
      )}
    </div>
  );
}

/* ---------- Travel and claims ---------- */

export const Travel = () => <RequestsPage kind="travel" />;
export const Claims = () => <RequestsPage kind="claim" />;

const CLAIM_CATEGORIES = ['Travel', 'Food', 'Fuel', 'Phone and internet', 'Stationery', 'Customer visit', 'Other'];

function RequestsPage({ kind }: { kind: 'travel' | 'claim' }) {
  const reqs = useQuery({ queryKey: ['hr', 'requests', kind], queryFn: () => api.get<{ mine: HrRequest[]; waiting: HrRequest[] }>(`${H}/requests?kind=${kind}`) });
  const [adding, setAdding] = useState(false);
  const [reject, setReject] = useState<HrRequest | null>(null);
  const decide = useMut((v: { id: string; approve: boolean; note: string }) => api.post(`${H}/requests/${v.id}/decision`, v), [HR_KEY], { success: (_o, v) => (v.approve ? 'Approved' : 'Sent back') });
  const cancel = useMut((id: string) => api.post(`${H}/requests/${id}/cancel`), [HR_KEY], { success: 'Request withdrawn' });
  const d = reqs.data;
  const noun = kind === 'travel' ? 'travel request' : 'claim';
  return (
    <div>
      {!!d?.waiting.length && (
        <Section title={`Waiting for your approval (${d.waiting.length})`} pad={false}>
          <RequestTable rows={d.waiting} showWho actions={(r) => <><button className="btn btn-primary btn-sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: true, note: '' })}>Approve</button> <button className="btn btn-secondary btn-sm" onClick={() => setReject(r)}>Send back</button></>} />
        </Section>
      )}
      <Section title={kind === 'travel' ? 'My travel requests' : 'My expense claims'} pad={false} actions={<button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={14} /> New {noun}</button>}>
        {d?.mine.length ? <RequestTable rows={d.mine} actions={(r) => r.status === 'pending' && <button className="btn btn-ghost btn-sm" disabled={cancel.isPending} onClick={() => cancel.mutate(r.id)}>Withdraw</button>} />
          : <div className="card-body"><Empty>No {noun}s yet. Your manager approves them.</Empty></div>}
      </Section>
      {adding && <RequestModal kind={kind} onClose={() => setAdding(false)} />}
      {reject && <RejectModal who={reject.userName} onClose={() => setReject(null)} onReject={(note) => decide.mutate({ id: reject.id, approve: false, note }, { onSuccess: () => setReject(null) })} />}
    </div>
  );
}

function RequestTable({ rows, showWho, actions }: { rows: HrRequest[]; showWho?: boolean; actions: (r: HrRequest) => ReactNode }) {
  return (
    <div className="table-wrap"><table className="table">
      <thead><tr>{showWho && <th>Employee</th>}<th>Title</th><th>Details</th><th className="num">Amount</th><th>Status</th><th /></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id}>
          {showWho && <td className="strong">{r.userName}</td>}
          <td className={showWho ? '' : 'strong'}>{r.title}<div className="small muted">{niceDay(r.createdAt)}</div></td>
          <td className="small">{Object.entries(r.details).map(([k, v]) => <div key={k}><span className="muted">{k}:</span> {/^\d{4}-\d{2}-\d{2}$/.test(v) ? niceDay(v) : v}</div>)}</td>
          <td className="num">{rupees(r.amount)}</td>
          <td><Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>{r.decidedByName && <div className="small muted">{r.decidedByName}{r.note ? `: “${r.note}”` : ''}</div>}</td>
          <td className="num hr-actions">{actions(r)}</td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}

function RequestModal({ kind, onClose }: { kind: 'travel' | 'claim'; onClose: () => void }) {
  const t = todayIst();
  const [f, setF] = useState({ title: '', from: '', to: '', departOn: t, returnOn: t, category: CLAIM_CATEGORIES[0]!, billDate: t, amount: '' });
  const body = kind === 'travel'
    ? { kind, title: f.title, from: f.from, to: f.to, departOn: f.departOn, returnOn: f.returnOn, ...(f.amount ? { amount: f.amount } : {}) }
    : { kind, title: f.title, category: f.category, billDate: f.billDate, amount: f.amount };
  const save = useMut(() => api.post(`${H}/requests`, body), [HR_KEY], { success: kind === 'travel' ? 'Travel request sent' : 'Claim sent' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title={kind === 'travel' ? 'New travel request' : 'New expense claim'} subtitle="Your reporting manager approves it."
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Send</button></>}>
      <div className="form-grid">
        <Field label={kind === 'travel' ? 'Purpose' : 'What is it for?'} required error={err.title} className="span-all"><input className="input" autoFocus value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={kind === 'travel' ? 'e.g. Supplier visit' : 'e.g. Auto fare to customer'} /></Field>
        {kind === 'travel' ? <>
          <Field label="From" required error={err.from}><input className="input" value={f.from} maxLength={80} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="To" required error={err.to}><input className="input" value={f.to} maxLength={80} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <Field label="Departure" required error={err.departOn}><input className="input" type="date" value={f.departOn} onChange={(e) => setF({ ...f, departOn: e.target.value })} /></Field>
          <Field label="Return" required error={err.returnOn}><input className="input" type="date" value={f.returnOn} onChange={(e) => setF({ ...f, returnOn: e.target.value })} /></Field>
          <Field label="Estimated cost (₹)" error={err.amount}><input className="input" type="number" min={0} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="Optional" /></Field>
        </> : <>
          <Field label="Category" required error={err.category}><select className="select" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CLAIM_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Bill date" required error={err.billDate}><input className="input" type="date" value={f.billDate} max={t} onChange={(e) => setF({ ...f, billDate: e.target.value })} /></Field>
          <Field label="Amount (₹)" required error={err.amount}><input className="input" type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        </>}
      </div>
    </Modal>
  );
}

/* ---------- Pay ---------- */

interface PayRow { id: string; userId: string; userName: string; effectiveOn: string; monthly: number; note: string; byName: string }

export function Pay() {
  const ov = useOverview();
  const people = useEmployees();
  const isHr = !!ov.data?.isHr;
  const pay = useQuery({ queryKey: ['hr', 'pay', 'all'], queryFn: () => api.get<PayRow[]>(`${H}/pay`) });
  const [f, setF] = useState({ userId: '', effectiveOn: todayIst(), monthly: '', note: '' });
  const save = useMut(() => api.post(`${H}/pay`, f), [HR_KEY], { success: 'Pay recorded' });
  const err = fieldErrors(save.error);
  const rows = pay.data ?? [];
  // Rows come per person, newest first: the first one per person is their current pay.
  const current = rows.filter((r, i) => rows.findIndex((x) => x.userId === r.userId) === i);
  const total = current.reduce((s, r) => s + r.monthly, 0);
  return (
    <div className="hrp-grid">
      <div className="hrp-col">
        <Section title={isHr ? `Current monthly pay · ${rupees(total)} a month in all` : 'My pay'} pad={false}>
          {(isHr ? current : rows).length ? (
            <div className="table-wrap"><table className="table">
              <thead><tr>{isHr && <th>Employee</th>}<th className="num">Monthly (₹)</th><th>From</th><th>Note</th>{isHr && <th className="num">Revisions</th>}</tr></thead>
              <tbody>{(isHr ? current : rows).map((r) => (
                <tr key={r.id}>{isHr && <td className="strong"><Link to={`/app/hr/employees/${r.userId}`}>{r.userName}</Link></td>}<td className="num">{rupees(r.monthly)}</td><td>{niceDay(r.effectiveOn)}</td><td className="small">{r.note || '—'}</td>
                  {isHr && <td className="num">{rows.filter((x) => x.userId === r.userId).length}</td>}</tr>
              ))}</tbody>
            </table></div>
          ) : <div className="card-body"><Empty>No pay recorded yet.</Empty></div>}
        </Section>
      </div>
      {isHr && (
        <div className="hrp-col">
          <Section title="Record pay or a revision">
            <p className="small muted" style={{ marginTop: 0 }}>Each person sees only their own pay. Payroll and payslips aren’t run here.</p>
            <Field label="Employee" required error={err.userId}><PersonSelect value={f.userId} onChange={(v) => setF({ ...f, userId: v })} people={people.data} /></Field>
            <Field label="Monthly pay (₹)" required error={err.monthly}><input className="input" type="number" min={0} value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value })} /></Field>
            <Field label="Effective from" required error={err.effectiveOn}><input className="input" type="date" value={f.effectiveOn} onChange={(e) => setF({ ...f, effectiveOn: e.target.value })} /></Field>
            <Field label="Note" error={err.note}><input className="input" value={f.note} maxLength={200} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. Annual revision" /></Field>
            <button className="btn btn-primary" style={{ marginTop: 8 }} disabled={save.isPending || !f.userId || !f.monthly} onClick={() => save.mutate(undefined, { onSuccess: () => setF({ ...f, userId: '', monthly: '', note: '' }) })}>Save</button>
          </Section>
        </div>
      )}
    </div>
  );
}

/* ---------- Approvals inbox ---------- */

export function Approvals() {
  const a = useQuery({ queryKey: ['hr', 'approvals'], queryFn: () => api.get<ApprovalsData>(`${H}/approvals`) });
  const [reject, setReject] = useState<{ url: string; who: string } | null>(null);
  const decide = useMut((v: { url: string; approve: boolean; note: string }) => api.post(v.url, { approve: v.approve, note: v.note }), [HR_KEY, ['attendance']], { success: (_o, v) => (v.approve ? 'Approved' : 'Sent back') });
  const d = a.data;
  if (!d) return <div className="skeleton" style={{ height: 200 }} />;
  const buttons = (url: string, who: string) => <><button className="btn btn-primary btn-sm" disabled={decide.isPending} onClick={() => decide.mutate({ url, approve: true, note: '' })}>Approve</button> <button className="btn btn-secondary btn-sm" onClick={() => setReject({ url, who })}>Reject</button></>;
  return (
    <div>
      {!d.count && <Empty>Nothing is waiting for you.</Empty>}
      {d.leave.length > 0 && (
        <Section title={`Leave (${d.leave.length})`} pad={false}>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Employee</th><th>Type</th><th>Dates</th><th className="num">Days</th><th>Reason</th><th /></tr></thead>
            <tbody>{d.leave.map((l) => <tr key={l.id}><td className="strong">{l.userName}</td><td>{l.type}</td><td>{niceDay(l.from, { day: 'numeric', month: 'short' })}{l.to !== l.from && ` – ${niceDay(l.to, { day: 'numeric', month: 'short' })}`}</td><td className="num">{l.days}</td><td className="small">{l.reason || '—'}</td><td className="num hr-actions">{buttons(`/shop/attendance/leave/${l.id}/decision`, l.userName)}</td></tr>)}</tbody>
          </table></div>
        </Section>
      )}
      {d.regularizations.length > 0 && (
        <Section title={`Attendance regularization (${d.regularizations.length})`} pad={false}>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Employee</th><th>Day</th><th>Reason</th><th /></tr></thead>
            <tbody>{d.regularizations.map((r) => <tr key={r.id}><td className="strong">{r.userName}</td><td>{niceDay(r.day)}</td><td className="small">{r.reason}</td><td className="num hr-actions">{buttons(`/shop/attendance/regularizations/${r.id}/decision`, r.userName)}</td></tr>)}</tbody>
          </table></div>
        </Section>
      )}
      {d.timesheets.length > 0 && (
        <Section title={`Timesheets (${d.timesheets.length})`} pad={false}>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Employee</th><th>Week of</th><th className="num">Time</th><th /></tr></thead>
            <tbody>{d.timesheets.map((t) => <tr key={t.id}><td className="strong">{t.userName}</td><td>{niceDay(t.weekStart)}</td><td className="num">{formatMinutes(t.minutes)}</td><td className="num hr-actions">{buttons(`${H}/timesheets/${t.id}/decision`, t.userName)}</td></tr>)}</tbody>
          </table></div>
        </Section>
      )}
      {d.requests.length > 0 && (
        <Section title={`Travel and claims (${d.requests.length})`} pad={false}>
          <RequestTable rows={d.requests} showWho actions={(r) => buttons(`${H}/requests/${r.id}/decision`, r.userName)} />
        </Section>
      )}
      {reject && <RejectModal who={reject.who} onClose={() => setReject(null)} onReject={(note) => decide.mutate({ url: reject.url, approve: false, note }, { onSuccess: () => setReject(null) })} />}
    </div>
  );
}


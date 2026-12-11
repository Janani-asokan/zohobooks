import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { api } from '@/api/client';
import { istDate } from '../../../../shared/support';
import type { ChecklistItem } from '../../../../shared/people';

/* Shapes returned by /api/shop/hr/... (server/src/routes/shop/people.ts). */

export interface Employee {
  id: string; name: string; email: string; role: string; active: boolean; code: string | null; designation: string;
  departmentId: string | null; department: string | null; joinedOn: string | null; status: 'active' | 'exited';
  managerId: string | null; managerName: string | null; private: boolean;
  phone?: string; dob?: string | null; personalEmail?: string; address?: string; emergencyName?: string; emergencyPhone?: string;
}
export interface EmployeeDetail extends Employee {
  history: Array<{ field: string; from: string; to: string; by: string; at: string }>;
  reportees: Array<{ id: string; name: string }>;
  canEdit: boolean; canEditPersonal: boolean;
}
export interface Department { id: string; name: string; headId: string | null; headName: string | null; people: number }
export interface Task { id: string; title: string; details: string; assigneeId: string; assigneeName: string; createdById: string; createdByName: string; dueOn: string | null; done: boolean }
export interface Overview {
  today: string; isHr: boolean; canPlan: boolean; me: Employee | null;
  shift: { name: string; start: string; end: string; weeklyOff: number[] } | null;
  reportees: Array<{ id: string; name: string; designation: string }>;
  tasks: Task[];
  posts: Array<{ id: string; kind: 'announcement' | 'praise'; authorName: string; aboutName: string | null; body: string; createdAt: string }>;
  holidays: Array<{ day: string; name: string }>;
  celebrations: Array<{ userId: string; name: string; kind: 'birthday' | 'anniversary'; day: string; years?: number }>;
  approvals: number; weekMinutes: number; timerRunning: boolean;
}
export interface Project { id: string; name: string; client: string; status: 'open' | 'closed'; openJobs: number; minutes: number }
export interface Job { id: string; name: string; projectId: string; project: string; assigneeId: string | null; assigneeName: string | null; plannedMinutes: number; startsOn: string | null; dueOn: string | null; status: 'open' | 'done'; loggedMinutes: number }
export interface TimeLog { id: string; userId: string; userName: string; jobId: string; job: string; project: string; day: string; minutes: number; note: string; running: boolean; timerStartedAt: string | null; timesheetId: string | null; timesheetStatus: string | null }
export interface Timesheet { id: string; userId: string; userName: string; weekStart: string; minutes: number; status: 'pending' | 'approved' | 'rejected'; decidedByName: string | null; decidedAt: string | null; note: string; createdAt: string }
export interface HrRequest { id: string; kind: 'travel' | 'claim'; userId: string; userName: string; title: string; details: Record<string, string>; amount: number | null; status: 'pending' | 'approved' | 'rejected' | 'cancelled'; decidedByName: string | null; note: string; createdAt: string }
export interface Candidate { id: string; name: string; email: string; phone: string; designation: string; departmentId: string | null; department: string | null; joinsOn: string | null; status: 'offered' | 'joined' | 'dropped'; checklist: ChecklistItem[]; userId: string | null }
export interface Exit { id: string; userId: string; userName: string; lastDay: string; reason: string; checklist: ChecklistItem[]; status: 'in_progress' | 'done' }
export interface Approvals {
  timesheets: Timesheet[]; requests: HrRequest[];
  leave: Array<{ id: string; userId: string; userName: string; type: string; from: string; to: string; days: number; reason: string }>;
  regularizations: Array<{ id: string; userId: string; userName: string; day: string; reason: string }>;
  count: number;
}

export const H = '/shop/hr';
export const todayIst = () => istDate(new Date());

export const useOverview = () => useQuery({ queryKey: ['hr', 'overview'], queryFn: () => api.get<Overview>(`${H}/overview`) });
export const useEmployees = (all = false) => useQuery({ queryKey: ['hr', 'employees', all], queryFn: () => api.get<Employee[]>(`${H}/employees${all ? '?all=1' : ''}`) });
export const useDepartments = () => useQuery({ queryKey: ['hr', 'departments'], queryFn: () => api.get<Department[]>(`${H}/departments`) });

/** Every HR query starts with 'hr', so one key refreshes the whole module after a change. */
export const HR_KEY = ['hr'];

export function niceDay(d: string | null | undefined, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!d) return '—';
  return new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { ...opts, timeZone: 'UTC' });
}
export const niceWhen = (t: string) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
export const rupees = (n: number | null | undefined) => (n == null ? '—' : `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

export const STATUS_TONE: Record<string, string> = { pending: 'amber', approved: 'green', rejected: 'red', cancelled: 'gray', open: 'blue', done: 'green', closed: 'gray', offered: 'blue', joined: 'green', dropped: 'gray', in_progress: 'amber', active: 'green', exited: 'gray' };
export const STATUS_LABEL: Record<string, string> = { in_progress: 'In progress', pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', open: 'Open', done: 'Done', closed: 'Closed', offered: 'Offer made', joined: 'Joined', dropped: 'Dropped', active: 'Active', exited: 'Exited' };

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  return <span className="hrp-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }} aria-hidden>{initials(name)}</span>;
}

/** A pick-a-person select fed by the directory. */
export function PersonSelect({ value, onChange, people, placeholder = 'Pick a person', exclude, allowNone }: {
  value: string; onChange: (v: string) => void; people: Employee[] | undefined; placeholder?: string; exclude?: string; allowNone?: string;
}) {
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{allowNone ?? placeholder}</option>
      {(people ?? []).filter((p) => p.active && p.id !== exclude).map((p) => <option key={p.id} value={p.id}>{p.name}{p.designation ? ` · ${p.designation}` : ''}</option>)}
    </select>
  );
}

export function Section({ title, actions, children, pad = true }: { title: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <section className="card hrp-card">
      <div className="card-header row"><h3>{title}</h3><span style={{ flex: 1 }} />{actions}</div>
      {pad ? <div className="card-body">{children}</div> : children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="hrp-empty">{children}</p>;
}

export function Checklist({ items, onToggle, disabled }: { items: ChecklistItem[]; onToggle: (index: number, done: boolean) => void; disabled?: boolean }) {
  const done = items.filter((i) => i.done).length;
  return (
    <div>
      <div className="hrp-progress" aria-label={`${done} of ${items.length} done`}><span style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} /></div>
      <ul className="hrp-checklist">
        {items.map((it, i) => (
          <li key={i}>
            <label className="checkbox"><input type="checkbox" checked={it.done} disabled={disabled} onChange={(e) => onToggle(i, e.target.checked)} /> <span className={it.done ? 'muted' : ''}>{it.label}</span></label>
          </li>
        ))}
      </ul>
    </div>
  );
}

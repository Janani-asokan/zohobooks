import { Router } from 'express';
import { z } from 'zod';
import type { UserCtx } from '../../auth';
import { audit } from '../../audit';
import { many, one, type Db } from '../../db';
import { badRequest, conflict, forbidden, notFound, parse } from '../../http';
import { istDate } from '../../../../shared/support';
import {
  DEFAULT_LETTERS, EXIT_CHECKLIST, ONBOARDING_CHECKLIST, addDays, checklist, isDay, nextEmployeeCode, objectiveProgress,
  parseDuration, quarterOf, renderTemplate, weekStart, type ChecklistItem,
} from '../../../../shared/people';
import { T, allowed } from './ctx';

/*
 * HR & people (add-on "hr"), on top of the attendance add-on's shifts, holidays and leave.
 *
 * Who may do what (checked here, never only in the screens):
 *   - HR (permission hr.manage; owners and managers by default): everything, for everyone.
 *   - A person's reporting manager (attendance_staff.manager_id), or someone that manager delegated to for today:
 *     sees and decides that person's timesheets and requests, reviews them, sees their records.
 *   - Everyone: their own profile, time, requests, tasks, objectives, letters, files and pay.
 *   Nobody approves their own request.
 */
export const peopleRouter = Router();

const today = () => istDate(new Date());
const isHr = (c: UserCtx) => allowed(c, 'hr.manage');
const uuid = z.string().uuid();
const day = z.string().refine(isDay, 'Pick a date');
const optDay = z.union([day, z.literal(''), z.null()]).transform((v) => v || null);
const optId = z.union([uuid, z.literal(''), z.null()]).transform((v) => v || null);
const text = (max: number) => z.string().trim().max(max).default('');
const dayStr = (d: unknown) => (d == null ? null : typeof d === 'string' ? d.slice(0, 10) : istDate(d as Date));
const num = (v: unknown) => (v == null ? null : Number(v));

/* ---------- Access ---------- */

/** People whose manager is this person, or whose manager delegated to this person for today. */
async function approvableIds(db: Db, c: UserCtx): Promise<string[]> {
  return (await many(db, `SELECT s.user_id FROM attendance_staff s WHERE s.shop_id = $1 AND s.user_id <> $2 AND (s.manager_id = $2 OR s.manager_id IN (
      SELECT d.from_user_id FROM hr_delegations d WHERE d.shop_id = $1 AND d.to_user_id = $2 AND d.removed_at IS NULL AND $3::date BETWEEN d.starts_on AND d.ends_on))`,
  [c.shopId, c.id, today()])).map((r) => r.user_id as string);
}
/** Whose records this person can see and decide: 'all' for HR, else their (delegated) reportees. */
async function scopeOf(db: Db, c: UserCtx): Promise<'all' | string[]> { return isHr(c) ? 'all' : approvableIds(db, c); }
const inScope = (scope: 'all' | string[], userId: string) => scope === 'all' || scope.includes(userId);
async function canDecideFor(db: Db, c: UserCtx, userId: string) {
  if (userId === c.id) return false;
  return inScope(await scopeOf(db, c), userId);
}
const mustHr = (c: UserCtx, what = 'do this') => { if (!isHr(c)) throw forbidden(`Only HR can ${what}`); };

async function userRow(db: Db, shopId: string, id: string) {
  return one(db, 'SELECT id, name, email, role, active FROM users WHERE shop_id = $1 AND id = $2 AND deleted_at IS NULL', [shopId, id]);
}
async function mustUser(db: Db, shopId: string, id: string) {
  const u = await userRow(db, shopId, id);
  if (!u) throw notFound('Employee');
  return u as { id: string; name: string; email: string; role: string; active: boolean };
}

/* ---------- Employees ---------- */

const EMPLOYEE_SQL = `SELECT u.id, u.name, u.email, u.role, u.active, u.phone AS login_phone,
    p.code, p.designation, p.department_id, d.name AS department, to_char(p.joined_on, 'YYYY-MM-DD') AS joined_on,
    to_char(p.dob, 'YYYY-MM-DD') AS dob, p.phone, p.personal_email, p.address, p.emergency_name, p.emergency_phone, coalesce(p.status, 'active') AS status,
    s.manager_id, m.name AS manager_name, s.shift_id
  FROM users u
  LEFT JOIN hr_profiles p ON p.shop_id = u.shop_id AND p.user_id = u.id
  LEFT JOIN hr_departments d ON d.shop_id = u.shop_id AND d.id = p.department_id
  LEFT JOIN attendance_staff s ON s.shop_id = u.shop_id AND s.user_id = u.id
  LEFT JOIN users m ON m.shop_id = u.shop_id AND m.id = s.manager_id
  WHERE u.shop_id = $1 AND u.deleted_at IS NULL`;

/** Everyone sees the directory; contact and personal details only for themselves, their manager and HR. */
function employeeOut(r: any, full: boolean) {
  const base = {
    id: r.id, name: r.name, email: r.email, role: r.role, active: r.active, code: r.code ?? null, designation: r.designation ?? '',
    departmentId: r.department_id ?? null, department: r.department ?? null, joinedOn: r.joined_on ?? null, status: r.status,
    managerId: r.manager_id ?? null, managerName: r.manager_name ?? null,
  };
  if (!full) return { ...base, private: false as const };
  return {
    ...base, private: true as const, phone: r.phone || r.login_phone || '', dob: r.dob ?? null, personalEmail: r.personal_email ?? '', address: r.address ?? '',
    emergencyName: r.emergency_name ?? '', emergencyPhone: r.emergency_phone ?? '',
  };
}

async function ensureProfile(db: Db, shopId: string, userId: string) {
  const codes = (await many(db, 'SELECT code FROM hr_profiles WHERE shop_id = $1', [shopId])).map((r) => r.code as string);
  await db.query('INSERT INTO hr_profiles (shop_id, user_id, code) VALUES ($1, $2, $3) ON CONFLICT (shop_id, user_id) DO NOTHING', [shopId, userId, nextEmployeeCode(codes)]);
}

peopleRouter.get('/hr/employees', T(async (db, req, c) => {
  const rows = await many(db, `${EMPLOYEE_SQL} ORDER BY u.active DESC, u.name`, [c.shopId]);
  const scope = await scopeOf(db, c);
  const all = req.query.all === '1';
  return rows.filter((r) => all || r.status !== 'exited').map((r) => employeeOut(r, r.id === c.id || inScope(scope, r.id)));
}));

peopleRouter.get('/hr/employees/:id', T(async (db, req, c) => {
  const id = uuid.parse(req.params.id);
  const r = await one(db, `${EMPLOYEE_SQL} AND u.id = $2`, [c.shopId, id]);
  if (!r) throw notFound('Employee');
  const full = id === c.id || inScope(await scopeOf(db, c), id);
  const history = full ? (await many(db, `SELECT field, old_value, new_value, changed_by_name, at FROM hr_career_history WHERE shop_id = $1 AND user_id = $2 ORDER BY at DESC LIMIT 100`, [c.shopId, id]))
    .map((h) => ({ field: h.field, from: h.old_value, to: h.new_value, by: h.changed_by_name, at: h.at })) : [];
  const reportees = (await many(db, `SELECT u.id, u.name FROM attendance_staff s JOIN users u ON u.shop_id = s.shop_id AND u.id = s.user_id WHERE s.shop_id = $1 AND s.manager_id = $2 AND u.deleted_at IS NULL AND u.active ORDER BY u.name`, [c.shopId, id]));
  return { ...employeeOut(r, full), history, reportees, canEdit: isHr(c), canEditPersonal: isHr(c) || id === c.id };
}));

const personalBody = z.object({
  phone: text(20), personalEmail: z.union([z.string().trim().email('Enter a valid email').max(120), z.literal('')]).default(''),
  address: text(400), emergencyName: text(80), emergencyPhone: text(20), dob: optDay.optional(),
});
const workBody = z.object({
  code: z.string().trim().max(20).optional(), // blank keeps the current code
  designation: text(80).optional(), departmentId: optId.optional(), joinedOn: optDay.optional(), managerId: optId.optional(),
});

peopleRouter.put('/hr/employees/:id', T(async (db, req, c) => {
  const id = uuid.parse(req.params.id);
  const hr = isHr(c);
  if (!hr && id !== c.id) throw forbidden('You can only change your own details');
  const u = await mustUser(db, c.shopId, id);
  await ensureProfile(db, c.shopId, id);
  const before = await one(db, `${EMPLOYEE_SQL} AND u.id = $2`, [c.shopId, id]);
  const p = parse(personalBody.partial(), req.body);
  const w = hr ? parse(workBody, req.body) : {};
  const history: Array<[string, string, string]> = [];

  if (w.departmentId && !(await one(db, 'SELECT 1 FROM hr_departments WHERE shop_id = $1 AND id = $2 AND archived_at IS NULL', [c.shopId, w.departmentId]))) throw badRequest('That department no longer exists.', { departmentId: 'Pick a department' });
  if (w.managerId !== undefined && w.managerId !== (before.manager_id ?? null)) {
    if (w.managerId) {
      if (w.managerId === id) throw badRequest('Someone can’t report to themselves.', { managerId: 'Pick someone else' });
      const m = await one(db, 'SELECT name FROM users WHERE shop_id = $1 AND id = $2 AND active AND deleted_at IS NULL', [c.shopId, w.managerId]);
      if (!m) throw badRequest('Pick an active staff member as the manager.', { managerId: 'Pick a manager' });
      const loop = await one(db, `WITH RECURSIVE up(id, depth) AS (SELECT $2::uuid, 0 UNION ALL SELECT s.manager_id, up.depth + 1 FROM attendance_staff s JOIN up ON s.user_id = up.id
          WHERE s.shop_id = $1 AND s.manager_id IS NOT NULL AND up.depth < 50) SELECT 1 FROM up WHERE id = $3`, [c.shopId, w.managerId, id]);
      if (loop) throw badRequest(`That would make ${u.name} their own manager’s manager.`, { managerId: 'Pick someone else' });
    }
    await db.query(`INSERT INTO attendance_staff (shop_id, user_id, manager_id) VALUES ($1,$2,$3)
        ON CONFLICT (shop_id, user_id) DO UPDATE SET manager_id = EXCLUDED.manager_id, updated_at = now()`, [c.shopId, id, w.managerId]);
    const newName = w.managerId ? (await one(db, 'SELECT name FROM users WHERE shop_id = $1 AND id = $2', [c.shopId, w.managerId]))!.name : '';
    history.push(['manager', before.manager_name ?? '', newName]);
  }

  const sets: string[] = []; const vals: unknown[] = [c.shopId, id];
  const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if (p.phone !== undefined) set('phone', p.phone);
  if (p.personalEmail !== undefined) set('personal_email', p.personalEmail);
  if (p.address !== undefined) set('address', p.address);
  if (p.emergencyName !== undefined) set('emergency_name', p.emergencyName);
  if (p.emergencyPhone !== undefined) set('emergency_phone', p.emergencyPhone);
  if (p.dob !== undefined) set('dob', p.dob);
  if (w.code && w.code !== before.code) {
    if (await one(db, 'SELECT 1 FROM hr_profiles WHERE shop_id = $1 AND lower(code) = lower($2) AND user_id <> $3', [c.shopId, w.code, id])) throw conflict(`Employee code ${w.code} is already in use`);
    set('code', w.code);
  }
  if (w.designation !== undefined && w.designation !== (before.designation ?? '')) { set('designation', w.designation); history.push(['designation', before.designation ?? '', w.designation]); }
  if (w.departmentId !== undefined && w.departmentId !== (before.department_id ?? null)) {
    set('department_id', w.departmentId);
    const dn = w.departmentId ? (await one(db, 'SELECT name FROM hr_departments WHERE id = $1', [w.departmentId]))!.name : '';
    history.push(['department', before.department ?? '', dn]);
  }
  if (w.joinedOn !== undefined && w.joinedOn !== (before.joined_on ?? null)) { set('joined_on', w.joinedOn); history.push(['joined', before.joined_on ?? '', w.joinedOn ?? '']); }
  if (sets.length) await db.query(`UPDATE hr_profiles SET ${sets.join(', ')}, updated_at = now() WHERE shop_id = $1 AND user_id = $2`, vals);
  for (const [field, from, to] of history) {
    await db.query('INSERT INTO hr_career_history (shop_id, user_id, field, old_value, new_value, changed_by_name) VALUES ($1,$2,$3,$4,$5,$6)', [c.shopId, id, field, from, to, c.name]);
  }
  await audit(db, req, c.shopId, 'update', 'hr_profile', id, { for: u.name });
  const r = await one(db, `${EMPLOYEE_SQL} AND u.id = $2`, [c.shopId, id]);
  return employeeOut(r, true);
}));

/* ---------- Departments ---------- */

peopleRouter.get('/hr/departments', T(async (db, _req, c) => (await many(db, `SELECT d.id, d.name, d.head_id, h.name AS head_name,
    (SELECT count(*)::int FROM hr_profiles p JOIN users u ON u.shop_id = p.shop_id AND u.id = p.user_id WHERE p.shop_id = d.shop_id AND p.department_id = d.id AND p.status = 'active' AND u.deleted_at IS NULL) AS people
  FROM hr_departments d LEFT JOIN users h ON h.shop_id = d.shop_id AND h.id = d.head_id WHERE d.shop_id = $1 AND d.archived_at IS NULL ORDER BY d.name`, [c.shopId]))
  .map((d) => ({ id: d.id, name: d.name, headId: d.head_id, headName: d.head_name, people: d.people }))));

const deptBody = z.object({ name: z.string().trim().min(1, 'Name the department').max(60), headId: optId.default(null) });
peopleRouter.post('/hr/departments', T(async (db, req, c) => {
  mustHr(c, 'add departments');
  const b = parse(deptBody, req.body);
  if (b.headId) await mustUser(db, c.shopId, b.headId);
  if (await one(db, 'SELECT 1 FROM hr_departments WHERE shop_id = $1 AND lower(name) = lower($2) AND archived_at IS NULL', [c.shopId, b.name])) throw conflict('A department with this name already exists');
  return one(db, 'INSERT INTO hr_departments (shop_id, name, head_id) VALUES ($1,$2,$3) RETURNING id, name', [c.shopId, b.name, b.headId]);
}));
peopleRouter.put('/hr/departments/:id', T(async (db, req, c) => {
  mustHr(c, 'change departments');
  const b = parse(deptBody, req.body);
  if (b.headId) await mustUser(db, c.shopId, b.headId);
  const r = await one(db, 'UPDATE hr_departments SET name = $3, head_id = $4 WHERE shop_id = $1 AND id = $2 AND archived_at IS NULL RETURNING id, name', [c.shopId, uuid.parse(req.params.id), b.name, b.headId]);
  if (!r) throw notFound('Department');
  return r;
}));
peopleRouter.delete('/hr/departments/:id', T(async (db, req, c) => {
  mustHr(c, 'remove departments');
  const id = uuid.parse(req.params.id);
  if (await one(db, "SELECT 1 FROM hr_profiles WHERE shop_id = $1 AND department_id = $2 AND status = 'active'", [c.shopId, id])) throw conflict('Move the people in this department first');
  const r = await one(db, 'UPDATE hr_departments SET archived_at = now() WHERE shop_id = $1 AND id = $2 AND archived_at IS NULL RETURNING id', [c.shopId, id]);
  if (!r) throw notFound('Department');
  return { ok: true };
}));

/* ---------- Delegation ---------- */

peopleRouter.get('/hr/delegations', T(async (db, _req, c) => (await many(db, `SELECT d.id, d.from_user_id, f.name AS from_name, d.to_user_id, t.name AS to_name,
    to_char(d.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(d.ends_on, 'YYYY-MM-DD') AS ends_on, d.note
  FROM hr_delegations d JOIN users f ON f.shop_id = d.shop_id AND f.id = d.from_user_id JOIN users t ON t.shop_id = d.shop_id AND t.id = d.to_user_id
  WHERE d.shop_id = $1 AND d.removed_at IS NULL AND d.ends_on >= $3 AND ($2::boolean OR d.from_user_id = $4 OR d.to_user_id = $4) ORDER BY d.starts_on`, [c.shopId, isHr(c), today(), c.id]))
  .map((d) => ({ id: d.id, fromId: d.from_user_id, fromName: d.from_name, toId: d.to_user_id, toName: d.to_name, startsOn: d.starts_on, endsOn: d.ends_on, note: d.note, mine: d.from_user_id === c.id }))));

peopleRouter.post('/hr/delegations', T(async (db, req, c) => {
  const b = parse(z.object({ toUserId: uuid, startsOn: day, endsOn: day, note: text(200) }).refine((x) => x.endsOn >= x.startsOn, { path: ['endsOn'], message: 'The end can’t be before the start' }), req.body);
  if (b.toUserId === c.id) throw badRequest('Pick someone else.', { toUserId: 'Pick someone else' });
  const to = await mustUser(db, c.shopId, b.toUserId);
  if (!to.active) throw badRequest('Pick an active staff member.', { toUserId: 'Pick someone else' });
  const r = await one(db, 'INSERT INTO hr_delegations (shop_id, from_user_id, to_user_id, starts_on, ends_on, note) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [c.shopId, c.id, b.toUserId, b.startsOn, b.endsOn, b.note]);
  await audit(db, req, c.shopId, 'create', 'hr_delegation', r!.id, { to: to.name, from: b.startsOn, until: b.endsOn });
  return r;
}));
peopleRouter.delete('/hr/delegations/:id', T(async (db, req, c) => {
  const r = await one(db, 'UPDATE hr_delegations SET removed_at = now() WHERE shop_id = $1 AND id = $2 AND removed_at IS NULL AND (from_user_id = $3 OR $4::boolean) RETURNING id', [c.shopId, uuid.parse(req.params.id), c.id, isHr(c)]);
  if (!r) throw notFound('Delegation');
  return { ok: true };
}));

/* ---------- Time tracker ---------- */

const canPlan = async (db: Db, c: UserCtx) => isHr(c) || (await approvableIds(db, c)).length > 0;

peopleRouter.get('/hr/projects', T(async (db, _req, c) => (await many(db, `SELECT p.id, p.name, p.client, p.status,
    (SELECT count(*)::int FROM hr_jobs j WHERE j.shop_id = p.shop_id AND j.project_id = p.id AND j.status = 'open') AS open_jobs,
    (SELECT coalesce(sum(l.minutes), 0)::int FROM hr_time_logs l JOIN hr_jobs j ON j.shop_id = l.shop_id AND j.id = l.job_id WHERE l.shop_id = p.shop_id AND j.project_id = p.id) AS minutes
  FROM hr_projects p WHERE p.shop_id = $1 ORDER BY p.status, p.name`, [c.shopId]))
  .map((p) => ({ id: p.id, name: p.name, client: p.client, status: p.status, openJobs: p.open_jobs, minutes: p.minutes }))));

peopleRouter.post('/hr/projects', T(async (db, req, c) => {
  if (!(await canPlan(db, c))) throw forbidden('Only HR and managers can add projects');
  const b = parse(z.object({ name: z.string().trim().min(1, 'Name the project').max(80), client: text(80) }), req.body);
  return one(db, 'INSERT INTO hr_projects (shop_id, name, client) VALUES ($1,$2,$3) RETURNING id, name', [c.shopId, b.name, b.client]);
}));
peopleRouter.put('/hr/projects/:id', T(async (db, req, c) => {
  if (!(await canPlan(db, c))) throw forbidden('Only HR and managers can change projects');
  const b = parse(z.object({ name: z.string().trim().min(1).max(80), client: text(80), status: z.enum(['open', 'closed']) }), req.body);
  const r = await one(db, 'UPDATE hr_projects SET name = $3, client = $4, status = $5 WHERE shop_id = $1 AND id = $2 RETURNING id', [c.shopId, uuid.parse(req.params.id), b.name, b.client, b.status]);
  if (!r) throw notFound('Project');
  return r;
}));

const jobOut = (j: any) => ({
  id: j.id, name: j.name, projectId: j.project_id, project: j.project, assigneeId: j.assignee_id, assigneeName: j.assignee_name, plannedMinutes: j.planned_minutes,
  startsOn: dayStr(j.starts_on), dueOn: dayStr(j.due_on), status: j.status, loggedMinutes: Number(j.logged ?? 0),
});
peopleRouter.get('/hr/jobs', T(async (db, req, c) => {
  const mine = req.query.mine === '1';
  return (await many(db, `SELECT j.*, p.name AS project, u.name AS assignee_name,
      (SELECT coalesce(sum(l.minutes), 0) FROM hr_time_logs l WHERE l.shop_id = j.shop_id AND l.job_id = j.id) AS logged
    FROM hr_jobs j JOIN hr_projects p ON p.shop_id = j.shop_id AND p.id = j.project_id LEFT JOIN users u ON u.shop_id = j.shop_id AND u.id = j.assignee_id
    WHERE j.shop_id = $1 AND ($2::boolean IS FALSE OR (j.status = 'open' AND p.status = 'open' AND (j.assignee_id IS NULL OR j.assignee_id = $3)))
    ORDER BY j.status, j.due_on NULLS LAST, j.name`, [c.shopId, mine, c.id])).map(jobOut);
}));
const jobBody = z.object({
  projectId: uuid, name: z.string().trim().min(1, 'Name the job').max(80), assigneeId: optId.default(null),
  planned: z.string().trim().max(20).default(''), startsOn: optDay.default(null), dueOn: optDay.default(null),
}).refine((b) => !b.startsOn || !b.dueOn || b.dueOn >= b.startsOn, { path: ['dueOn'], message: 'The due date can’t be before the start' });
peopleRouter.post('/hr/jobs', T(async (db, req, c) => {
  if (!(await canPlan(db, c))) throw forbidden('Only HR and managers can add jobs');
  const b = parse(jobBody, req.body);
  if (!(await one(db, "SELECT 1 FROM hr_projects WHERE shop_id = $1 AND id = $2 AND status = 'open'", [c.shopId, b.projectId]))) throw badRequest('Pick an open project.', { projectId: 'Pick a project' });
  if (b.assigneeId) await mustUser(db, c.shopId, b.assigneeId);
  let planned = 0;
  if (b.planned) { const m = parseDuration(b.planned); if (m === null && !/^\d+$/.test(b.planned)) throw badRequest('Enter planned hours like 8 or 2h 30m.', { planned: 'Like 8 or 2h 30m' }); planned = /^\d+$/.test(b.planned) ? Number(b.planned) * 60 : m!; }
  return one(db, 'INSERT INTO hr_jobs (shop_id, project_id, name, assignee_id, planned_minutes, starts_on, due_on) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name',
    [c.shopId, b.projectId, b.name, b.assigneeId, planned, b.startsOn, b.dueOn]);
}));
peopleRouter.post('/hr/jobs/:id/status', T(async (db, req, c) => {
  if (!(await canPlan(db, c))) throw forbidden('Only HR and managers can close jobs');
  const b = parse(z.object({ status: z.enum(['open', 'done']) }), req.body);
  const r = await one(db, 'UPDATE hr_jobs SET status = $3 WHERE shop_id = $1 AND id = $2 RETURNING id', [c.shopId, uuid.parse(req.params.id), b.status]);
  if (!r) throw notFound('Job');
  return r;
}));

const logOut = (l: any) => ({
  id: l.id, userId: l.user_id, userName: l.user_name, jobId: l.job_id, job: l.job, project: l.project, day: dayStr(l.day), minutes: l.minutes, note: l.note,
  running: !!l.timer_started_at, timerStartedAt: l.timer_started_at, timesheetId: l.timesheet_id, timesheetStatus: l.timesheet_status ?? null,
});
const LOG_SQL = `SELECT l.*, j.name AS job, p.name AS project, t.status AS timesheet_status FROM hr_time_logs l
  JOIN hr_jobs j ON j.shop_id = l.shop_id AND j.id = l.job_id JOIN hr_projects p ON p.shop_id = j.shop_id AND p.id = j.project_id
  LEFT JOIN hr_timesheets t ON t.shop_id = l.shop_id AND t.id = l.timesheet_id WHERE l.shop_id = $1`;

peopleRouter.get('/hr/time-logs', T(async (db, req, c) => {
  const q = parse(z.object({ from: day.optional(), to: day.optional(), user: uuid.optional() }), req.query);
  const userId = q.user ?? c.id;
  if (userId !== c.id && !inScope(await scopeOf(db, c), userId)) throw forbidden('You can only see your own time and your team’s');
  const from = q.from ?? weekStart(today()), to = q.to ?? addDays(from, 6);
  return (await many(db, `${LOG_SQL} AND l.user_id = $2 AND l.day BETWEEN $3 AND $4 ORDER BY l.day, l.created_at`, [c.shopId, userId, from, to])).map(logOut);
}));

async function mustLoggableJob(db: Db, c: UserCtx, jobId: string) {
  const j = await one(db, `SELECT j.id FROM hr_jobs j JOIN hr_projects p ON p.shop_id = j.shop_id AND p.id = j.project_id WHERE j.shop_id = $1 AND j.id = $2 AND j.status = 'open' AND p.status = 'open' AND (j.assignee_id IS NULL OR j.assignee_id = $3)`, [c.shopId, jobId, c.id]);
  if (!j) throw badRequest('Pick an open job that is yours or open to everyone.', { jobId: 'Pick a job' });
}
async function mustOpenWeek(db: Db, c: UserCtx, d: string) {
  if (await one(db, "SELECT 1 FROM hr_timesheets WHERE shop_id = $1 AND user_id = $2 AND week_start = $3 AND status <> 'rejected'", [c.shopId, c.id, weekStart(d)])) {
    throw conflict('That week’s timesheet is already sent. Ask your manager to reject it if something needs changing.');
  }
}

peopleRouter.post('/hr/time-logs', T(async (db, req, c) => {
  const b = parse(z.object({ jobId: uuid, day, duration: z.string().trim().min(1, 'Enter the time spent').max(20), note: text(300) }), req.body);
  const minutes = parseDuration(b.duration);
  if (minutes === null) throw badRequest('Enter time like 1:30, 1.5 or 2h 15m.', { duration: 'Like 1:30, 1.5 or 2h 15m' });
  if (b.day > today()) throw badRequest('You can’t log time for a future day.', { day: 'Pick today or earlier' });
  await mustLoggableJob(db, c, b.jobId);
  await mustOpenWeek(db, c, b.day);
  const total = await one(db, 'SELECT coalesce(sum(minutes), 0)::int AS m FROM hr_time_logs WHERE shop_id = $1 AND user_id = $2 AND day = $3', [c.shopId, c.id, b.day]);
  if (total!.m + minutes > 1440) throw badRequest('That’s more than 24 hours on one day.', { duration: 'Too much for one day' });
  const r = await one(db, 'INSERT INTO hr_time_logs (shop_id, user_id, user_name, job_id, day, minutes, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [c.shopId, c.id, c.name, b.jobId, b.day, minutes, b.note]);
  return { id: r!.id, minutes };
}));
peopleRouter.delete('/hr/time-logs/:id', T(async (db, req, c) => {
  const l = await one(db, `${LOG_SQL} AND l.id = $2 AND l.user_id = $3`, [c.shopId, uuid.parse(req.params.id), c.id]);
  if (!l) throw notFound('Time log');
  if (l.timesheet_id && l.timesheet_status !== 'rejected') throw conflict('This time is on a sent timesheet');
  await db.query('DELETE FROM hr_time_logs WHERE shop_id = $1 AND id = $2', [c.shopId, l.id]);
  return { ok: true };
}));

peopleRouter.get('/hr/timer', T(async (db, _req, c) => {
  const l = await one(db, `${LOG_SQL} AND l.user_id = $2 AND l.timer_started_at IS NOT NULL`, [c.shopId, c.id]);
  return { running: l ? logOut(l) : null };
}));
peopleRouter.post('/hr/timer/start', T(async (db, req, c) => {
  const b = parse(z.object({ jobId: uuid, note: text(300) }), req.body);
  await mustLoggableJob(db, c, b.jobId);
  await mustOpenWeek(db, c, today());
  if (await one(db, 'SELECT 1 FROM hr_time_logs WHERE shop_id = $1 AND user_id = $2 AND timer_started_at IS NOT NULL', [c.shopId, c.id])) throw conflict('A timer is already running. Stop it first.');
  return one(db, 'INSERT INTO hr_time_logs (shop_id, user_id, user_name, job_id, day, minutes, note, timer_started_at) VALUES ($1,$2,$3,$4,$5,0,$6,now()) RETURNING id', [c.shopId, c.id, c.name, b.jobId, today(), b.note]);
}));
peopleRouter.post('/hr/timer/stop', T(async (db, _req, c) => {
  const l = await one(db, 'SELECT id, timer_started_at FROM hr_time_logs WHERE shop_id = $1 AND user_id = $2 AND timer_started_at IS NOT NULL', [c.shopId, c.id]);
  if (!l) throw notFound('Running timer');
  const minutes = Math.min(1440, Math.max(1, Math.round((Date.now() - new Date(l.timer_started_at).getTime()) / 60_000)));
  await db.query('UPDATE hr_time_logs SET minutes = $3, timer_started_at = NULL WHERE shop_id = $1 AND id = $2', [c.shopId, l.id, minutes]);
  return { id: l.id, minutes };
}));

const sheetOut = (t: any) => ({
  id: t.id, userId: t.user_id, userName: t.user_name, weekStart: dayStr(t.week_start), minutes: t.minutes, status: t.status,
  decidedByName: t.decided_by_name, decidedAt: t.decided_at, note: t.decision_note, createdAt: t.created_at,
});
peopleRouter.get('/hr/timesheets', T(async (db, _req, c) => {
  const mine = (await many(db, 'SELECT * FROM hr_timesheets WHERE shop_id = $1 AND user_id = $2 ORDER BY week_start DESC LIMIT 26', [c.shopId, c.id])).map(sheetOut);
  const scope = await scopeOf(db, c);
  const waiting = (await many(db, "SELECT * FROM hr_timesheets WHERE shop_id = $1 AND status = 'pending' AND user_id <> $2 ORDER BY week_start", [c.shopId, c.id]))
    .filter((t) => inScope(scope, t.user_id)).map(sheetOut);
  return { mine, waiting };
}));
peopleRouter.post('/hr/timesheets', T(async (db, req, c) => {
  const b = parse(z.object({ weekStart: day }), req.body);
  if (weekStart(b.weekStart) !== b.weekStart) throw badRequest('Pick the Monday of the week.', { weekStart: 'Pick a Monday' });
  if (b.weekStart > today()) throw badRequest('That week hasn’t started yet.');
  if (await one(db, 'SELECT 1 FROM hr_time_logs WHERE shop_id = $1 AND user_id = $2 AND timer_started_at IS NOT NULL AND day BETWEEN $3 AND $4', [c.shopId, c.id, b.weekStart, addDays(b.weekStart, 6)])) throw conflict('Stop the running timer first.');
  await mustOpenWeek(db, c, b.weekStart);
  const logs = await many(db, 'SELECT id, minutes FROM hr_time_logs WHERE shop_id = $1 AND user_id = $2 AND day BETWEEN $3 AND $4 AND timer_started_at IS NULL FOR UPDATE', [c.shopId, c.id, b.weekStart, addDays(b.weekStart, 6)]);
  const minutes = logs.reduce((s, l) => s + l.minutes, 0);
  if (!minutes) throw badRequest('Log some time in that week first.');
  const t = await one(db, 'INSERT INTO hr_timesheets (shop_id, user_id, user_name, week_start, minutes) VALUES ($1,$2,$3,$4,$5) RETURNING *', [c.shopId, c.id, c.name, b.weekStart, minutes]);
  await db.query('UPDATE hr_time_logs SET timesheet_id = $3 WHERE shop_id = $1 AND id = ANY($2::uuid[])', [c.shopId, logs.map((l) => l.id), t!.id]);
  return sheetOut(t);
}));

const decisionBody = z.object({ approve: z.boolean(), note: text(300) });
peopleRouter.post('/hr/timesheets/:id/decision', T(async (db, req, c) => {
  const b = parse(decisionBody, req.body);
  const t = await one(db, "SELECT * FROM hr_timesheets WHERE shop_id = $1 AND id = $2 AND status = 'pending' FOR UPDATE", [c.shopId, uuid.parse(req.params.id)]);
  if (!t) throw notFound('Pending timesheet');
  if (!(await canDecideFor(db, c, t.user_id))) throw forbidden(t.user_id === c.id ? 'You can’t approve your own timesheet' : 'Only their manager or HR can decide this');
  const r = await one(db, 'UPDATE hr_timesheets SET status = $3, decided_by = $4, decided_by_name = $5, decided_at = now(), decision_note = $6 WHERE shop_id = $1 AND id = $2 RETURNING *',
    [c.shopId, t.id, b.approve ? 'approved' : 'rejected', c.id, c.name, b.note]);
  // A rejected week opens again: its logs can be changed and the week sent again.
  if (!b.approve) await db.query('UPDATE hr_time_logs SET timesheet_id = NULL WHERE shop_id = $1 AND timesheet_id = $2', [c.shopId, t.id]);
  await audit(db, req, c.shopId, b.approve ? 'approve' : 'reject', 'hr_timesheet', t.id, { for: t.user_name, week: dayStr(t.week_start) });
  return sheetOut(r);
}));

/* ---------- Onboarding ---------- */

const candOut = (r: any) => ({
  id: r.id, name: r.name, email: r.email, phone: r.phone, designation: r.designation, departmentId: r.department_id, department: r.department ?? null,
  joinsOn: dayStr(r.joins_on), status: r.status, checklist: r.checklist as ChecklistItem[], userId: r.user_id, createdAt: r.created_at,
});
peopleRouter.get('/hr/candidates', T(async (db, _req, c) => {
  mustHr(c, 'see onboarding');
  return (await many(db, `SELECT k.*, d.name AS department FROM hr_candidates k LEFT JOIN hr_departments d ON d.shop_id = k.shop_id AND d.id = k.department_id
    WHERE k.shop_id = $1 ORDER BY (k.status = 'offered') DESC, k.joins_on NULLS LAST, k.created_at DESC`, [c.shopId])).map(candOut);
}));
peopleRouter.post('/hr/candidates', T(async (db, req, c) => {
  mustHr(c, 'add candidates');
  const b = parse(z.object({
    name: z.string().trim().min(1, 'Enter the name').max(80), email: z.union([z.string().trim().email('Enter a valid email').max(120), z.literal('')]).default(''),
    phone: text(20), designation: text(80), departmentId: optId.default(null), joinsOn: optDay.default(null),
  }), req.body);
  const r = await one(db, 'INSERT INTO hr_candidates (shop_id, name, email, phone, designation, department_id, joins_on, checklist) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
    [c.shopId, b.name, b.email, b.phone, b.designation, b.departmentId, b.joinsOn, JSON.stringify(checklist(ONBOARDING_CHECKLIST))]);
  return candOut(r);
}));

const checkBody = z.object({ index: z.number().int().min(0).max(50), done: z.boolean() });
async function toggle(db: Db, table: 'hr_candidates' | 'hr_exits', shopId: string, id: string, b: z.infer<typeof checkBody>) {
  const r = await one(db, `SELECT checklist FROM ${table} WHERE shop_id = $1 AND id = $2 FOR UPDATE`, [shopId, id]);
  if (!r) throw notFound('Record');
  const list = r.checklist as ChecklistItem[];
  if (!list[b.index]) throw badRequest('That item doesn’t exist');
  list[b.index] = { ...list[b.index]!, done: b.done };
  await db.query(`UPDATE ${table} SET checklist = $3 WHERE shop_id = $1 AND id = $2`, [shopId, id, JSON.stringify(list)]);
  return list;
}
peopleRouter.post('/hr/candidates/:id/checklist', T(async (db, req, c) => {
  mustHr(c, 'change onboarding');
  return toggle(db, 'hr_candidates', c.shopId, uuid.parse(req.params.id), parse(checkBody, req.body));
}));
/** Joined: link the candidate to their staff login (added in Users & roles) and start their profile; or dropped. */
peopleRouter.post('/hr/candidates/:id/status', T(async (db, req, c) => {
  mustHr(c, 'change onboarding');
  const b = parse(z.object({ status: z.enum(['joined', 'dropped']), userId: optId.default(null) }), req.body);
  const k = await one(db, "SELECT * FROM hr_candidates WHERE shop_id = $1 AND id = $2 AND status = 'offered' FOR UPDATE", [c.shopId, uuid.parse(req.params.id)]);
  if (!k) throw notFound('Candidate');
  if (b.status === 'joined') {
    if (!b.userId) throw badRequest('Pick their staff login. Add it in Users & roles first.', { userId: 'Pick their login' });
    await mustUser(db, c.shopId, b.userId);
    await ensureProfile(db, c.shopId, b.userId);
    const joined = dayStr(k.joins_on) ?? today();
    await db.query(`UPDATE hr_profiles SET designation = CASE WHEN designation = '' THEN $3 ELSE designation END, department_id = coalesce(department_id, $4),
        joined_on = coalesce(joined_on, $5), phone = CASE WHEN phone = '' THEN $6 ELSE phone END, status = 'active', updated_at = now() WHERE shop_id = $1 AND user_id = $2`,
    [c.shopId, b.userId, k.designation, k.department_id, joined, k.phone]);
    await db.query("INSERT INTO hr_career_history (shop_id, user_id, field, old_value, new_value, changed_by_name) VALUES ($1,$2,'joined','',$3,$4)", [c.shopId, b.userId, joined, c.name]);
  }
  await db.query('UPDATE hr_candidates SET status = $3, user_id = $4 WHERE shop_id = $1 AND id = $2', [c.shopId, k.id, b.status, b.status === 'joined' ? b.userId : null]);
  await audit(db, req, c.shopId, 'update', 'hr_candidate', k.id, { name: k.name, status: b.status });
  return { ok: true };
}));

/* ---------- Exits ---------- */

const exitOut = (r: any) => ({ id: r.id, userId: r.user_id, userName: r.user_name, lastDay: dayStr(r.last_day), reason: r.reason, checklist: r.checklist as ChecklistItem[], status: r.status, createdAt: r.created_at });
peopleRouter.get('/hr/exits', T(async (db, _req, c) => {
  mustHr(c, 'see exits');
  return (await many(db, "SELECT * FROM hr_exits WHERE shop_id = $1 AND status <> 'cancelled' ORDER BY (status = 'in_progress') DESC, last_day DESC", [c.shopId])).map(exitOut);
}));
peopleRouter.post('/hr/exits', T(async (db, req, c) => {
  mustHr(c, 'start exits');
  const b = parse(z.object({ userId: uuid, lastDay: day, reason: text(300) }), req.body);
  const u = await mustUser(db, c.shopId, b.userId);
  if (u.role === 'Owner') throw badRequest('The owner can’t be taken through an exit.');
  if (await one(db, "SELECT 1 FROM hr_exits WHERE shop_id = $1 AND user_id = $2 AND status = 'in_progress'", [c.shopId, b.userId])) throw conflict(`${u.name} already has an exit in progress`);
  return exitOut(await one(db, 'INSERT INTO hr_exits (shop_id, user_id, user_name, last_day, reason, checklist) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [c.shopId, b.userId, u.name, b.lastDay, b.reason, JSON.stringify(checklist(EXIT_CHECKLIST))]));
}));
peopleRouter.post('/hr/exits/:id/checklist', T(async (db, req, c) => {
  mustHr(c, 'change exits');
  return toggle(db, 'hr_exits', c.shopId, uuid.parse(req.params.id), parse(checkBody, req.body));
}));
/** Completing an exit marks the person as exited (kept in history and reports). Their login is switched off in Users & roles. */
peopleRouter.post('/hr/exits/:id/:action(complete|cancel)', T(async (db, req, c) => {
  mustHr(c, 'change exits');
  const x = await one(db, "SELECT * FROM hr_exits WHERE shop_id = $1 AND id = $2 AND status = 'in_progress' FOR UPDATE", [c.shopId, uuid.parse(req.params.id)]);
  if (!x) throw notFound('Exit in progress');
  if (req.params.action === 'complete') {
    await ensureProfile(db, c.shopId, x.user_id);
    await db.query("UPDATE hr_profiles SET status = 'exited', updated_at = now() WHERE shop_id = $1 AND user_id = $2", [c.shopId, x.user_id]);
    await db.query("INSERT INTO hr_career_history (shop_id, user_id, field, old_value, new_value, changed_by_name) VALUES ($1,$2,'exited','',$3,$4)", [c.shopId, x.user_id, dayStr(x.last_day), c.name]);
  }
  await db.query('UPDATE hr_exits SET status = $3 WHERE shop_id = $1 AND id = $2', [c.shopId, x.id, req.params.action === 'complete' ? 'done' : 'cancelled']);
  await audit(db, req, c.shopId, 'update', 'hr_exit', x.id, { for: x.user_name, action: req.params.action });
  return { ok: true };
}));

/* ---------- Objectives and reviews ---------- */

peopleRouter.get('/hr/objectives', T(async (db, req, c) => {
  const quarter = typeof req.query.quarter === 'string' && /^\d{4}-Q[1-4]$/.test(req.query.quarter) ? req.query.quarter : quarterOf(today());
  const objs = await many(db, 'SELECT * FROM hr_objectives WHERE shop_id = $1 AND quarter = $2 ORDER BY owner_name, created_at', [c.shopId, quarter]);
  const krs = await many(db, 'SELECT * FROM hr_key_results WHERE shop_id = $1 AND objective_id = ANY($2::uuid[]) ORDER BY created_at', [c.shopId, objs.map((o) => o.id)]);
  const scope = await scopeOf(db, c);
  return {
    quarter,
    objectives: objs.map((o) => {
      const mine = krs.filter((k) => k.objective_id === o.id).map((k) => ({ id: k.id, title: k.title, target: Number(k.target), current: Number(k.current), unit: k.unit }));
      return { id: o.id, title: o.title, ownerId: o.owner_id, ownerName: o.owner_name, quarter: o.quarter, keyResults: mine, progress: objectiveProgress(mine), canEdit: o.owner_id === c.id || inScope(scope, o.owner_id) };
    }),
  };
}));
peopleRouter.post('/hr/objectives', T(async (db, req, c) => {
  const b = parse(z.object({ title: z.string().trim().min(1, 'Describe the objective').max(160), ownerId: optId.default(null), quarter: z.string().regex(/^\d{4}-Q[1-4]$/).optional() }), req.body);
  const ownerId = b.ownerId ?? c.id;
  if (ownerId !== c.id && !inScope(await scopeOf(db, c), ownerId)) throw forbidden('You can set objectives for yourself and your team');
  const owner = await mustUser(db, c.shopId, ownerId);
  return one(db, 'INSERT INTO hr_objectives (shop_id, owner_id, owner_name, title, quarter) VALUES ($1,$2,$3,$4,$5) RETURNING id', [c.shopId, ownerId, owner.name, b.title, b.quarter ?? quarterOf(today())]);
}));
async function mustEditObjective(db: Db, c: UserCtx, objectiveId: string) {
  const o = await one(db, 'SELECT owner_id FROM hr_objectives WHERE shop_id = $1 AND id = $2', [c.shopId, objectiveId]);
  if (!o) throw notFound('Objective');
  if (o.owner_id !== c.id && !inScope(await scopeOf(db, c), o.owner_id)) throw forbidden('Only the owner, their manager or HR can change this');
}
peopleRouter.post('/hr/objectives/:id/key-results', T(async (db, req, c) => {
  const id = uuid.parse(req.params.id);
  await mustEditObjective(db, c, id);
  const b = parse(z.object({ title: z.string().trim().min(1, 'Describe the key result').max(160), target: z.coerce.number().positive('Enter a target above 0'), unit: text(20) }), req.body);
  return one(db, 'INSERT INTO hr_key_results (shop_id, objective_id, title, target, unit) VALUES ($1,$2,$3,$4,$5) RETURNING id', [c.shopId, id, b.title, b.target, b.unit]);
}));
peopleRouter.put('/hr/key-results/:id', T(async (db, req, c) => {
  const k = await one(db, 'SELECT objective_id FROM hr_key_results WHERE shop_id = $1 AND id = $2', [c.shopId, uuid.parse(req.params.id)]);
  if (!k) throw notFound('Key result');
  await mustEditObjective(db, c, k.objective_id);
  const b = parse(z.object({ current: z.coerce.number().min(0, 'Can’t be below 0') }), req.body);
  await db.query('UPDATE hr_key_results SET current = $3 WHERE shop_id = $1 AND id = $2', [c.shopId, req.params.id, b.current]);
  return { ok: true };
}));

peopleRouter.get('/hr/reviews', T(async (db, _req, c) => {
  const scope = await scopeOf(db, c);
  return (await many(db, `SELECT r.*, u.name AS user_name FROM hr_reviews r JOIN users u ON u.shop_id = r.shop_id AND u.id = r.user_id WHERE r.shop_id = $1 ORDER BY r.created_at DESC LIMIT 200`, [c.shopId]))
    .filter((r) => r.user_id === c.id || r.reviewer_id === c.id || inScope(scope, r.user_id))
    .map((r) => ({ id: r.id, userId: r.user_id, userName: r.user_name, reviewerName: r.reviewer_name, period: r.period, rating: r.rating, strengths: r.strengths, improve: r.improve, createdAt: r.created_at }));
}));
peopleRouter.post('/hr/reviews', T(async (db, req, c) => {
  const b = parse(z.object({ userId: uuid, period: z.string().trim().min(1, 'Name the period').max(40), rating: z.coerce.number().int().min(1).max(5), strengths: text(2000), improve: text(2000) }), req.body);
  if (!(await canDecideFor(db, c, b.userId))) throw forbidden('Only their manager or HR can review them');
  await mustUser(db, c.shopId, b.userId);
  return one(db, 'INSERT INTO hr_reviews (shop_id, user_id, reviewer_id, reviewer_name, period, rating, strengths, improve) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
    [c.shopId, b.userId, c.id, c.name, b.period, b.rating, b.strengths, b.improve]);
}));

/* ---------- Tasks ---------- */

const taskOut = (t: any) => ({ id: t.id, title: t.title, details: t.details, assigneeId: t.assignee_id, assigneeName: t.assignee_name, createdById: t.created_by, createdByName: t.created_by_name, dueOn: dayStr(t.due_on), done: !!t.done_at, doneAt: t.done_at });
peopleRouter.get('/hr/tasks', T(async (db, _req, c) => (await many(db, `SELECT * FROM hr_tasks WHERE shop_id = $1 AND (assignee_id = $2 OR created_by = $2)
  ORDER BY (done_at IS NULL) DESC, due_on NULLS LAST, created_at DESC LIMIT 300`, [c.shopId, c.id])).map(taskOut)));
peopleRouter.post('/hr/tasks', T(async (db, req, c) => {
  const b = parse(z.object({ title: z.string().trim().min(1, 'Describe the task').max(160), details: text(1000), assigneeId: optId.default(null), dueOn: optDay.default(null) }), req.body);
  const a = await mustUser(db, c.shopId, b.assigneeId ?? c.id);
  return taskOut(await one(db, 'INSERT INTO hr_tasks (shop_id, title, details, assignee_id, assignee_name, created_by, created_by_name, due_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
    [c.shopId, b.title, b.details, a.id, a.name, c.id, c.name, b.dueOn]));
}));
peopleRouter.post('/hr/tasks/:id/done', T(async (db, req, c) => {
  const b = parse(z.object({ done: z.boolean() }), req.body);
  const r = await one(db, 'UPDATE hr_tasks SET done_at = CASE WHEN $4 THEN now() ELSE NULL END WHERE shop_id = $1 AND id = $2 AND (assignee_id = $3 OR created_by = $3) RETURNING *', [c.shopId, uuid.parse(req.params.id), c.id, b.done]);
  if (!r) throw notFound('Task');
  return taskOut(r);
}));
peopleRouter.delete('/hr/tasks/:id', T(async (db, req, c) => {
  const r = await one(db, 'DELETE FROM hr_tasks WHERE shop_id = $1 AND id = $2 AND created_by = $3 RETURNING id', [c.shopId, uuid.parse(req.params.id), c.id]);
  if (!r) throw notFound('Task');
  return { ok: true };
}));

/* ---------- Announcements and praise ---------- */

peopleRouter.get('/hr/posts', T(async (db, _req, c) => (await many(db, 'SELECT * FROM hr_posts WHERE shop_id = $1 ORDER BY created_at DESC LIMIT 100', [c.shopId]))
  .map((p) => ({ id: p.id, kind: p.kind, authorId: p.author_id, authorName: p.author_name, aboutId: p.about_id, aboutName: p.about_name, body: p.body, createdAt: p.created_at, canDelete: p.author_id === c.id || isHr(c) }))));
peopleRouter.post('/hr/posts', T(async (db, req, c) => {
  const b = parse(z.object({ kind: z.enum(['announcement', 'praise']), body: z.string().trim().min(1, 'Write something').max(1000), aboutId: optId.default(null) }), req.body);
  if (b.kind === 'announcement') mustHr(c, 'post announcements');
  let about: { id: string; name: string } | null = null;
  if (b.kind === 'praise') {
    if (!b.aboutId) throw badRequest('Pick who you are praising.', { aboutId: 'Pick a colleague' });
    if (b.aboutId === c.id) throw badRequest('Praise someone else.', { aboutId: 'Pick a colleague' });
    about = await mustUser(db, c.shopId, b.aboutId);
  }
  return one(db, 'INSERT INTO hr_posts (shop_id, kind, author_id, author_name, about_id, about_name, body) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [c.shopId, b.kind, c.id, c.name, about?.id ?? null, about?.name ?? null, b.body]);
}));
peopleRouter.delete('/hr/posts/:id', T(async (db, req, c) => {
  const r = await one(db, 'DELETE FROM hr_posts WHERE shop_id = $1 AND id = $2 AND (author_id = $3 OR $4::boolean) RETURNING id', [c.shopId, uuid.parse(req.params.id), c.id, isHr(c)]);
  if (!r) throw notFound('Post');
  return { ok: true };
}));

/* ---------- Files ---------- */

const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
peopleRouter.get('/hr/files', T(async (db, req, c) => {
  const user = typeof req.query.user === 'string' ? uuid.parse(req.query.user) : null;
  if (user && user !== c.id && !isHr(c)) throw forbidden('Only HR can see someone else’s files');
  const rows = await many(db, `SELECT f.id, f.user_id, u.name AS user_name, f.name, f.mime, f.size, f.uploaded_by_name, f.created_at FROM hr_files f LEFT JOIN users u ON u.shop_id = f.shop_id AND u.id = f.user_id
    WHERE f.shop_id = $1 AND f.removed_at IS NULL AND ${user ? 'f.user_id = $2' : '(f.user_id IS NULL OR f.user_id = $2 OR $3::boolean)'} ORDER BY f.created_at DESC LIMIT 300`, user ? [c.shopId, user] : [c.shopId, c.id, isHr(c)]);
  return rows.map((f) => ({ id: f.id, userId: f.user_id, userName: f.user_name, name: f.name, mime: f.mime, size: f.size, uploadedByName: f.uploaded_by_name, createdAt: f.created_at }));
}));
peopleRouter.post('/hr/files', T(async (db, req, c) => {
  mustHr(c, 'upload HR files');
  const b = parse(z.object({ name: z.string().trim().min(1).max(160), mime: z.string().refine((m) => FILE_TYPES.includes(m), 'Upload a PDF, picture, text or Word file'), data: z.string().max(7_100_000), userId: optId.default(null) }), req.body);
  const buf = Buffer.from(b.data, 'base64');
  if (!buf.length) throw badRequest('The file is empty');
  if (buf.length > 5 * 1024 * 1024) throw badRequest('Files can be up to 5 MB');
  if (b.userId) await mustUser(db, c.shopId, b.userId);
  return one(db, 'INSERT INTO hr_files (shop_id, user_id, name, mime, size, data, uploaded_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [c.shopId, b.userId, b.name, b.mime, buf.length, buf, c.name]);
}));
peopleRouter.get('/hr/files/:id/download', T(async (db, req, c, res) => {
  const f = await one(db, 'SELECT * FROM hr_files WHERE shop_id = $1 AND id = $2 AND removed_at IS NULL', [c.shopId, uuid.parse(req.params.id)]);
  if (!f || (f.user_id && f.user_id !== c.id && !isHr(c))) throw notFound('File');
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${String(f.name).replace(/[^\w.\- ]+/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(f.data);
}));
peopleRouter.delete('/hr/files/:id', T(async (db, req, c) => {
  mustHr(c, 'remove HR files');
  const r = await one(db, 'UPDATE hr_files SET removed_at = now() WHERE shop_id = $1 AND id = $2 AND removed_at IS NULL RETURNING id', [c.shopId, uuid.parse(req.params.id)]);
  if (!r) throw notFound('File');
  return { ok: true };
}));

/* ---------- Letters ---------- */

peopleRouter.get('/hr/letter-templates', T(async (db, _req, c) => {
  mustHr(c, 'see letter templates');
  let rows = await many(db, 'SELECT id, name, body FROM hr_letter_templates WHERE shop_id = $1 AND archived_at IS NULL ORDER BY name', [c.shopId]);
  if (!rows.length && !(await one(db, 'SELECT 1 FROM hr_letter_templates WHERE shop_id = $1', [c.shopId]))) {
    for (const t of DEFAULT_LETTERS) await db.query('INSERT INTO hr_letter_templates (shop_id, name, body) VALUES ($1,$2,$3)', [c.shopId, t.name, t.body]);
    rows = await many(db, 'SELECT id, name, body FROM hr_letter_templates WHERE shop_id = $1 AND archived_at IS NULL ORDER BY name', [c.shopId]);
  }
  return rows;
}));
const templateBody = z.object({ name: z.string().trim().min(1, 'Name the template').max(80), body: z.string().trim().min(1, 'Write the letter').max(10000) });
peopleRouter.post('/hr/letter-templates', T(async (db, req, c) => {
  mustHr(c, 'add letter templates');
  const b = parse(templateBody, req.body);
  return one(db, 'INSERT INTO hr_letter_templates (shop_id, name, body) VALUES ($1,$2,$3) RETURNING id', [c.shopId, b.name, b.body]);
}));
peopleRouter.put('/hr/letter-templates/:id', T(async (db, req, c) => {
  mustHr(c, 'change letter templates');
  const b = parse(templateBody, req.body);
  const r = await one(db, 'UPDATE hr_letter_templates SET name = $3, body = $4 WHERE shop_id = $1 AND id = $2 AND archived_at IS NULL RETURNING id', [c.shopId, uuid.parse(req.params.id), b.name, b.body]);
  if (!r) throw notFound('Template');
  return r;
}));
peopleRouter.delete('/hr/letter-templates/:id', T(async (db, req, c) => {
  mustHr(c, 'remove letter templates');
  const r = await one(db, 'UPDATE hr_letter_templates SET archived_at = now() WHERE shop_id = $1 AND id = $2 AND archived_at IS NULL RETURNING id', [c.shopId, uuid.parse(req.params.id)]);
  if (!r) throw notFound('Template');
  return { ok: true };
}));
peopleRouter.get('/hr/letters', T(async (db, _req, c) => (await many(db, 'SELECT id, user_id, user_name, title, issued_by_name, created_at FROM hr_letters WHERE shop_id = $1 AND (user_id = $2 OR $3::boolean) ORDER BY created_at DESC LIMIT 300', [c.shopId, c.id, isHr(c)]))
  .map((l) => ({ id: l.id, userId: l.user_id, userName: l.user_name, title: l.title, issuedByName: l.issued_by_name, createdAt: l.created_at }))));
peopleRouter.get('/hr/letters/:id', T(async (db, req, c) => {
  const l = await one(db, 'SELECT * FROM hr_letters WHERE shop_id = $1 AND id = $2', [c.shopId, uuid.parse(req.params.id)]);
  if (!l || (l.user_id !== c.id && !isHr(c))) throw notFound('Letter');
  const shop = await one(db, 'SELECT name, city FROM shops WHERE id = $1', [c.shopId]);
  return { id: l.id, userId: l.user_id, userName: l.user_name, title: l.title, body: l.body, issuedByName: l.issued_by_name, createdAt: l.created_at, shopName: shop?.name ?? '', shopCity: shop?.city ?? '' };
}));
peopleRouter.post('/hr/letters', T(async (db, req, c) => {
  mustHr(c, 'issue letters');
  const b = parse(z.object({ templateId: uuid, userId: uuid }), req.body);
  const t = await one(db, 'SELECT name, body FROM hr_letter_templates WHERE shop_id = $1 AND id = $2 AND archived_at IS NULL', [c.shopId, b.templateId]);
  if (!t) throw badRequest('Pick a template.', { templateId: 'Pick a template' });
  const e = await one(db, `${EMPLOYEE_SQL} AND u.id = $2`, [c.shopId, b.userId]);
  if (!e) throw notFound('Employee');
  const shop = await one(db, 'SELECT name FROM shops WHERE id = $1', [c.shopId]);
  const fmt = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
  const body = renderTemplate(t.body, { name: e.name, code: e.code ?? '', designation: e.designation ?? '', department: e.department ?? '', joined_on: fmt(e.joined_on), today: fmt(today()), shop: shop?.name ?? '' });
  const r = await one(db, 'INSERT INTO hr_letters (shop_id, user_id, user_name, title, body, issued_by_name) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [c.shopId, e.id, e.name, t.name, body, c.name]);
  await audit(db, req, c.shopId, 'create', 'hr_letter', r!.id, { for: e.name, title: t.name });
  return r;
}));

/* ---------- Travel and claims ---------- */

const reqOut = (r: any) => ({
  id: r.id, kind: r.kind, userId: r.user_id, userName: r.user_name, title: r.title, details: r.details as Record<string, string>, amount: num(r.amount),
  status: r.status, decidedByName: r.decided_by_name, decidedAt: r.decided_at, note: r.decision_note, createdAt: r.created_at,
});
peopleRouter.get('/hr/requests', T(async (db, req, c) => {
  const kind = z.enum(['travel', 'claim']).parse(req.query.kind);
  const mine = (await many(db, 'SELECT * FROM hr_requests WHERE shop_id = $1 AND kind = $2 AND user_id = $3 ORDER BY created_at DESC LIMIT 100', [c.shopId, kind, c.id])).map(reqOut);
  const scope = await scopeOf(db, c);
  const waiting = (await many(db, "SELECT * FROM hr_requests WHERE shop_id = $1 AND kind = $2 AND status = 'pending' AND user_id <> $3 ORDER BY created_at", [c.shopId, kind, c.id]))
    .filter((r) => inScope(scope, r.user_id)).map(reqOut);
  return { mine, waiting };
}));
const travelBody = z.object({ kind: z.literal('travel'), title: z.string().trim().min(1, 'Give the purpose').max(120), from: z.string().trim().min(1, 'Where from?').max(80), to: z.string().trim().min(1, 'Where to?').max(80), departOn: day, returnOn: day, amount: z.coerce.number().min(0).max(10_000_000).optional() })
  .refine((b) => b.returnOn >= b.departOn, { path: ['returnOn'], message: 'Return can’t be before departure' });
const claimBody = z.object({ kind: z.literal('claim'), title: z.string().trim().min(1, 'What is it for?').max(120), category: z.string().trim().min(1, 'Pick a category').max(40), billDate: day, amount: z.coerce.number().positive('Enter the amount').max(10_000_000) });
peopleRouter.post('/hr/requests', T(async (db, req, c) => {
  const b = parse(z.union([travelBody, claimBody]), req.body);
  if (b.kind === 'claim' && b.billDate > today()) throw badRequest('The bill date can’t be in the future.', { billDate: 'Pick today or earlier' });
  const details = b.kind === 'travel' ? { From: b.from, To: b.to, Departure: b.departOn, Return: b.returnOn } : { Category: b.category, 'Bill date': b.billDate };
  const r = await one(db, 'INSERT INTO hr_requests (shop_id, kind, user_id, user_name, title, details, amount) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [c.shopId, b.kind, c.id, c.name, b.title, JSON.stringify(details), b.amount ?? null]);
  return reqOut(r);
}));
peopleRouter.post('/hr/requests/:id/decision', T(async (db, req, c) => {
  const b = parse(decisionBody, req.body);
  const r = await one(db, "SELECT * FROM hr_requests WHERE shop_id = $1 AND id = $2 AND status = 'pending' FOR UPDATE", [c.shopId, uuid.parse(req.params.id)]);
  if (!r) throw notFound('Pending request');
  if (!(await canDecideFor(db, c, r.user_id))) throw forbidden(r.user_id === c.id ? 'You can’t approve your own request' : 'Only their manager or HR can decide this');
  const out = await one(db, 'UPDATE hr_requests SET status = $3, decided_by = $4, decided_by_name = $5, decided_at = now(), decision_note = $6 WHERE shop_id = $1 AND id = $2 RETURNING *',
    [c.shopId, r.id, b.approve ? 'approved' : 'rejected', c.id, c.name, b.note]);
  await audit(db, req, c.shopId, b.approve ? 'approve' : 'reject', 'hr_request', r.id, { for: r.user_name, title: r.title });
  return reqOut(out);
}));
peopleRouter.post('/hr/requests/:id/cancel', T(async (db, req, c) => {
  const r = await one(db, "UPDATE hr_requests SET status = 'cancelled' WHERE shop_id = $1 AND id = $2 AND user_id = $3 AND status = 'pending' RETURNING *", [c.shopId, uuid.parse(req.params.id), c.id]);
  if (!r) throw notFound('Pending request');
  return reqOut(r);
}));

/* ---------- Pay ---------- */

peopleRouter.get('/hr/pay', T(async (db, req, c) => {
  const user = typeof req.query.user === 'string' ? uuid.parse(req.query.user) : null;
  if (user && user !== c.id && !isHr(c)) throw forbidden('Only HR can see someone else’s pay');
  const rows = await many(db, `SELECT k.id, k.user_id, u.name AS user_name, to_char(k.effective_on, 'YYYY-MM-DD') AS effective_on, k.monthly_ctc, k.note, k.created_by_name
    FROM hr_compensation k JOIN users u ON u.shop_id = k.shop_id AND u.id = k.user_id
    WHERE k.shop_id = $1 AND ${user ? 'k.user_id = $2' : isHr(c) ? 'TRUE' : 'k.user_id = $2'} ORDER BY u.name, k.effective_on DESC`, user || !isHr(c) ? [c.shopId, user ?? c.id] : [c.shopId]);
  return rows.map((k) => ({ id: k.id, userId: k.user_id, userName: k.user_name, effectiveOn: k.effective_on, monthly: Number(k.monthly_ctc), note: k.note, byName: k.created_by_name }));
}));
peopleRouter.post('/hr/pay', T(async (db, req, c) => {
  mustHr(c, 'record pay');
  const b = parse(z.object({ userId: uuid, effectiveOn: day, monthly: z.coerce.number().min(0, 'Can’t be negative').max(100_000_000), note: text(200) }), req.body);
  const u = await mustUser(db, c.shopId, b.userId);
  const r = await one(db, 'INSERT INTO hr_compensation (shop_id, user_id, effective_on, monthly_ctc, note, created_by_name) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [c.shopId, b.userId, b.effectiveOn, b.monthly, b.note, c.name]);
  await audit(db, req, c.shopId, 'create', 'hr_pay', r!.id, { for: u.name, effectiveOn: b.effectiveOn });
  return r;
}));

/* ---------- My space, approvals, calendar ---------- */

/** What waits for this person's decision across HR (and leave / regularization when the attendance add-on is on). */
async function waitingFor(db: Db, c: UserCtx) {
  const scope = await scopeOf(db, c);
  const pick = <T extends { user_id: string }>(rows: T[]) => rows.filter((r) => r.user_id !== c.id && inScope(scope, r.user_id));
  const [sheets, requests, leave, regs] = await Promise.all([
    many(db, "SELECT * FROM hr_timesheets WHERE shop_id = $1 AND status = 'pending' ORDER BY week_start", [c.shopId]),
    many(db, "SELECT * FROM hr_requests WHERE shop_id = $1 AND status = 'pending' ORDER BY created_at", [c.shopId]),
    // Leave and regularization keep the attendance add-on's own rule: attendance managers and the direct manager.
    many(db, `SELECT r.id, r.user_id, r.user_name, t.name AS type, to_char(r.from_day, 'YYYY-MM-DD') AS from_day, to_char(r.to_day, 'YYYY-MM-DD') AS to_day, r.days, r.reason
      FROM leave_requests r JOIN leave_types t ON t.shop_id = r.shop_id AND t.id = r.leave_type_id LEFT JOIN attendance_staff s ON s.shop_id = r.shop_id AND s.user_id = r.user_id
      WHERE r.shop_id = $1 AND r.status = 'pending' AND r.user_id <> $2 AND ($3::boolean OR s.manager_id = $2) ORDER BY r.from_day`, [c.shopId, c.id, allowed(c, 'attendance.manage')]),
    many(db, `SELECT r.id, r.user_id, r.user_name, to_char(r.day, 'YYYY-MM-DD') AS day, r.reason FROM attendance_regularizations r LEFT JOIN attendance_staff s ON s.shop_id = r.shop_id AND s.user_id = r.user_id
      WHERE r.shop_id = $1 AND r.status = 'pending' AND r.user_id <> $2 AND ($3::boolean OR s.manager_id = $2) ORDER BY r.day`, [c.shopId, c.id, allowed(c, 'attendance.manage')]),
  ]);
  return {
    timesheets: pick(sheets).map(sheetOut),
    requests: pick(requests).map(reqOut),
    leave: leave.map((l) => ({ id: l.id, userId: l.user_id, userName: l.user_name, type: l.type, from: l.from_day, to: l.to_day, days: Number(l.days), reason: l.reason })),
    regularizations: regs.map((r) => ({ id: r.id, userId: r.user_id, userName: r.user_name, day: r.day, reason: r.reason })),
  };
}
peopleRouter.get('/hr/approvals', T(async (db, _req, c) => {
  const w = await waitingFor(db, c);
  return { ...w, count: w.timesheets.length + w.requests.length + w.leave.length + w.regularizations.length };
}));

peopleRouter.get('/hr/overview', T(async (db, _req, c) => {
  const t = today();
  const me = await one(db, `${EMPLOYEE_SQL} AND u.id = $2`, [c.shopId, c.id]);
  const shift = await one(db, `SELECT s.name, to_char(s.start_time, 'HH24:MI') AS start, to_char(s.end_time, 'HH24:MI') AS "end", s.weekly_off FROM attendance_shifts s
    WHERE s.shop_id = $1 AND s.archived_at IS NULL AND (s.id = (SELECT shift_id FROM attendance_staff WHERE shop_id = $1 AND user_id = $2) OR (s.is_default AND NOT EXISTS (
      SELECT 1 FROM attendance_staff WHERE shop_id = $1 AND user_id = $2 AND shift_id IS NOT NULL))) LIMIT 1`, [c.shopId, c.id]);
  const [reportees, tasks, posts, holidays, celebrations, approvals, week, timer] = await Promise.all([
    many(db, `SELECT u.id, u.name, p.designation FROM attendance_staff s JOIN users u ON u.shop_id = s.shop_id AND u.id = s.user_id LEFT JOIN hr_profiles p ON p.shop_id = u.shop_id AND p.user_id = u.id
      WHERE s.shop_id = $1 AND s.manager_id = $2 AND u.active AND u.deleted_at IS NULL ORDER BY u.name`, [c.shopId, c.id]),
    many(db, 'SELECT * FROM hr_tasks WHERE shop_id = $1 AND assignee_id = $2 AND done_at IS NULL ORDER BY due_on NULLS LAST LIMIT 5', [c.shopId, c.id]),
    many(db, 'SELECT * FROM hr_posts WHERE shop_id = $1 ORDER BY created_at DESC LIMIT 5', [c.shopId]),
    many(db, "SELECT to_char(day, 'YYYY-MM-DD') AS day, name FROM holidays WHERE shop_id = $1 AND day >= $2 ORDER BY day LIMIT 4", [c.shopId, t]),
    // Birthdays and work anniversaries in the next 30 days.
    many(db, `SELECT u.id, u.name, to_char(p.dob, 'MM-DD') AS dob, to_char(p.joined_on, 'MM-DD') AS joined, extract(year FROM p.joined_on)::int AS joined_year FROM hr_profiles p JOIN users u ON u.shop_id = p.shop_id AND u.id = p.user_id
      WHERE p.shop_id = $1 AND p.status = 'active' AND u.active AND u.deleted_at IS NULL AND (p.dob IS NOT NULL OR p.joined_on IS NOT NULL)`, [c.shopId]),
    waitingFor(db, c),
    one(db, 'SELECT coalesce(sum(minutes), 0)::int AS m FROM hr_time_logs WHERE shop_id = $1 AND user_id = $2 AND day BETWEEN $3 AND $4', [c.shopId, c.id, weekStart(t), addDays(weekStart(t), 6)]),
    one(db, 'SELECT 1 FROM hr_time_logs WHERE shop_id = $1 AND user_id = $2 AND timer_started_at IS NOT NULL', [c.shopId, c.id]),
  ]);
  const year = Number(t.slice(0, 4));
  const upcoming: Array<{ userId: string; name: string; kind: 'birthday' | 'anniversary'; day: string; years?: number }> = [];
  for (const p of celebrations) {
    for (const [kind, md] of [['birthday', p.dob], ['anniversary', p.joined]] as const) {
      if (!md) continue;
      let d = `${year}-${md}`; if (!isDay(d)) continue; if (d < t) d = `${year + 1}-${md}`;
      if (!isDay(d) || d > addDays(t, 30)) continue;
      const years = kind === 'anniversary' ? Number(d.slice(0, 4)) - p.joined_year : undefined;
      if (kind === 'anniversary' && !years) continue;
      upcoming.push({ userId: p.id, name: p.name, kind, day: d, years });
    }
  }
  upcoming.sort((a, b) => a.day.localeCompare(b.day));
  return {
    today: t, isHr: isHr(c), canPlan: isHr(c) || reportees.length > 0,
    me: me ? employeeOut(me, true) : null,
    shift: shift ? { name: shift.name, start: shift.start, end: shift.end, weeklyOff: (shift.weekly_off ?? []).map(Number) } : null,
    reportees: reportees.map((r) => ({ id: r.id, name: r.name, designation: r.designation ?? '' })),
    tasks: tasks.map(taskOut),
    posts: posts.map((p) => ({ id: p.id, kind: p.kind, authorName: p.author_name, aboutName: p.about_name, body: p.body, createdAt: p.created_at })),
    holidays, celebrations: upcoming.slice(0, 6),
    approvals: approvals.timesheets.length + approvals.requests.length + approvals.leave.length + approvals.regularizations.length,
    weekMinutes: week!.m, timerRunning: !!timer,
  };
}));

peopleRouter.get('/hr/calendar', T(async (db, req, c) => {
  const month = typeof req.query.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month) ? req.query.month : today().slice(0, 7);
  const from = `${month}-01`;
  const [y, mo] = month.split('-').map(Number) as [number, number];
  const to = addDays(mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`, -1);
  const scope = await scopeOf(db, c);
  const events: Array<{ day: string; kind: string; title: string }> = [];
  for (const h of await many(db, "SELECT to_char(day, 'YYYY-MM-DD') AS day, name FROM holidays WHERE shop_id = $1 AND day BETWEEN $2 AND $3", [c.shopId, from, to])) events.push({ day: h.day, kind: 'holiday', title: h.name });
  for (const l of await many(db, `SELECT r.user_id, r.user_name, to_char(greatest(r.from_day, $2::date), 'YYYY-MM-DD') AS f, to_char(least(r.to_day, $3::date), 'YYYY-MM-DD') AS t, t.name AS type
      FROM leave_requests r JOIN leave_types t ON t.shop_id = r.shop_id AND t.id = r.leave_type_id WHERE r.shop_id = $1 AND r.status = 'approved' AND r.from_day <= $3 AND r.to_day >= $2`, [c.shopId, from, to])) {
    if (l.user_id !== c.id && !inScope(scope, l.user_id)) continue;
    for (let d = l.f; d <= l.t; d = addDays(d, 1)) events.push({ day: d, kind: 'leave', title: `${l.user_name} · ${l.type}` });
  }
  for (const t of await many(db, "SELECT title, to_char(due_on, 'YYYY-MM-DD') AS d FROM hr_tasks WHERE shop_id = $1 AND assignee_id = $2 AND done_at IS NULL AND due_on BETWEEN $3 AND $4", [c.shopId, c.id, from, to])) events.push({ day: t.d, kind: 'task', title: t.title });
  for (const p of await many(db, `SELECT u.name, to_char(p.dob, 'MM-DD') AS dob FROM hr_profiles p JOIN users u ON u.shop_id = p.shop_id AND u.id = p.user_id WHERE p.shop_id = $1 AND p.status = 'active' AND u.active AND p.dob IS NOT NULL`, [c.shopId])) {
    const d = `${month.slice(0, 4)}-${p.dob}`; if (isDay(d) && d >= from && d <= to) events.push({ day: d, kind: 'birthday', title: `${p.name}’s birthday` });
  }
  return { month, from, to, events: events.sort((a, b) => a.day.localeCompare(b.day)) };
}));

/* ---------- Reports ---------- */

export const HR_REPORTS = [
  { key: 'headcount', title: 'Headcount by department', group: 'Employee information', description: 'Active people in each department.' },
  { key: 'career-history', title: 'Career history', group: 'Employee information', description: 'Designation, department and manager changes.' },
  { key: 'time-logs', title: 'Time logs', group: 'Time tracker', description: 'Logged time per person, project and job.' },
  { key: 'timesheets', title: 'Timesheets', group: 'Time tracker', description: 'Weekly timesheets and their status.' },
  { key: 'jobs', title: 'Planned vs logged', group: 'Time tracker', description: 'Planned hours against time logged per job.' },
  { key: 'objectives', title: 'Objectives', group: 'Performance', description: 'Progress of every objective this quarter.' },
  { key: 'claims', title: 'Travel and claims', group: 'Requests', description: 'Every travel request and expense claim.' },
] as const;

peopleRouter.get('/hr/reports', T(async (db, _req, c) => ({ reports: HR_REPORTS, scope: isHr(c) ? 'everyone' : 'your team' })));
peopleRouter.get('/hr/reports/:key', T(async (db, req, c) => {
  const key = req.params.key;
  const scope = await scopeOf(db, c);
  if (scope !== 'all' && !scope.length) throw forbidden('Reports are for HR and managers');
  const ids = scope === 'all' ? null : scope;
  const t = today();
  const from = isDay(req.query.from) ? req.query.from : addDays(t, -30);
  const to = isDay(req.query.to) ? req.query.to : t;
  const filt = (col: string, n: number) => (ids ? ` AND ${col} = ANY($${n}::uuid[])` : '');
  const p = (base: unknown[]) => (ids ? [...base, ids] : base);
  const m = (v: number) => `${Math.floor(v / 60)}h ${String(v % 60).padStart(2, '0')}m`;
  let columns: string[] = []; let rows: Array<Array<string | number>> = [];
  switch (key) {
    case 'headcount': {
      columns = ['Department', 'Active people'];
      rows = (await many(db, `SELECT coalesce(d.name, 'No department') AS dept, count(*)::int AS n FROM users u LEFT JOIN hr_profiles p ON p.shop_id = u.shop_id AND p.user_id = u.id
        LEFT JOIN hr_departments d ON d.shop_id = u.shop_id AND d.id = p.department_id WHERE u.shop_id = $1 AND u.active AND u.deleted_at IS NULL AND coalesce(p.status, 'active') = 'active'${filt('u.id', 2)} GROUP BY 1 ORDER BY 1`, p([c.shopId]))).map((r) => [r.dept, r.n]);
      break;
    }
    case 'career-history': {
      columns = ['When', 'Employee', 'Change', 'From', 'To', 'By'];
      rows = (await many(db, `SELECT to_char(h.at, 'YYYY-MM-DD') AS d, u.name, h.field, h.old_value, h.new_value, h.changed_by_name FROM hr_career_history h JOIN users u ON u.shop_id = h.shop_id AND u.id = h.user_id
        WHERE h.shop_id = $1 AND h.at::date BETWEEN $2 AND $3${filt('h.user_id', 4)} ORDER BY h.at DESC`, p([c.shopId, from, to]))).map((r) => [r.d, r.name, r.field, r.old_value || '—', r.new_value || '—', r.changed_by_name]);
      break;
    }
    case 'time-logs': {
      columns = ['Employee', 'Project', 'Job', 'Time'];
      rows = (await many(db, `SELECT l.user_name, pr.name AS project, j.name AS job, sum(l.minutes)::int AS mins FROM hr_time_logs l JOIN hr_jobs j ON j.shop_id = l.shop_id AND j.id = l.job_id JOIN hr_projects pr ON pr.shop_id = j.shop_id AND pr.id = j.project_id
        WHERE l.shop_id = $1 AND l.day BETWEEN $2 AND $3${filt('l.user_id', 4)} GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, p([c.shopId, from, to]))).map((r) => [r.user_name, r.project, r.job, m(r.mins)]);
      break;
    }
    case 'timesheets': {
      columns = ['Week of', 'Employee', 'Time', 'Status', 'Decided by'];
      rows = (await many(db, `SELECT to_char(week_start, 'YYYY-MM-DD') AS w, user_name, minutes, status, coalesce(decided_by_name, '') AS by FROM hr_timesheets WHERE shop_id = $1 AND week_start BETWEEN $2 AND $3${filt('user_id', 4)} ORDER BY week_start DESC, user_name`, p([c.shopId, addDays(from, -6), to])))
        .map((r) => [r.w, r.user_name, m(r.minutes), r.status, r.by || '—']);
      break;
    }
    case 'jobs': {
      columns = ['Project', 'Job', 'Assigned to', 'Planned', 'Logged', 'Status'];
      rows = (await many(db, `SELECT pr.name AS project, j.name, coalesce(u.name, 'Anyone') AS who, j.planned_minutes, j.status, (SELECT coalesce(sum(l.minutes), 0)::int FROM hr_time_logs l WHERE l.shop_id = j.shop_id AND l.job_id = j.id${ids ? ' AND l.user_id = ANY($2::uuid[])' : ''}) AS logged
        FROM hr_jobs j JOIN hr_projects pr ON pr.shop_id = j.shop_id AND pr.id = j.project_id LEFT JOIN users u ON u.shop_id = j.shop_id AND u.id = j.assignee_id WHERE j.shop_id = $1 ORDER BY pr.name, j.name`, p([c.shopId])))
        .map((r) => [r.project, r.name, r.who, r.planned_minutes ? m(r.planned_minutes) : '—', m(r.logged), r.status]);
      break;
    }
    case 'objectives': {
      columns = ['Owner', 'Objective', 'Key results', 'Progress'];
      const objs = await many(db, `SELECT o.id, o.owner_name, o.title FROM hr_objectives o WHERE o.shop_id = $1 AND o.quarter = $2${filt('o.owner_id', 3)} ORDER BY o.owner_name`, p([c.shopId, quarterOf(t)]));
      const krs = await many(db, 'SELECT objective_id, current, target FROM hr_key_results WHERE shop_id = $1 AND objective_id = ANY($2::uuid[])', [c.shopId, objs.map((o) => o.id)]);
      rows = objs.map((o) => { const k = krs.filter((x) => x.objective_id === o.id).map((x) => ({ current: Number(x.current), target: Number(x.target) })); return [o.owner_name, o.title, k.length, `${objectiveProgress(k)}%`]; });
      break;
    }
    case 'claims': {
      columns = ['Raised on', 'Employee', 'Type', 'Title', 'Amount (₹)', 'Status'];
      rows = (await many(db, `SELECT to_char(created_at, 'YYYY-MM-DD') AS d, user_name, kind, title, amount, status FROM hr_requests WHERE shop_id = $1 AND created_at::date BETWEEN $2 AND $3${filt('user_id', 4)} ORDER BY created_at DESC`, p([c.shopId, from, to])))
        .map((r) => [r.d, r.user_name, r.kind === 'travel' ? 'Travel' : 'Claim', r.title, r.amount == null ? '—' : Number(r.amount).toFixed(2), r.status]);
      break;
    }
    default: throw notFound('Report');
  }
  const meta = HR_REPORTS.find((r) => r.key === key)!;
  return { key, title: meta.title, description: meta.description, from, to, scope: ids ? 'your team' : 'everyone', columns, rows };
}));

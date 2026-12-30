import { Router } from 'express';
import { z } from 'zod';
import type { UserCtx } from '../../auth';
import { audit } from '../../audit';
import { many, one, type Db } from '../../db';
import { badRequest, conflict, forbidden, notFound, parse } from '../../http';
import { istDate } from '../../../../shared/support';
import { attendanceSummary, type Mark } from '../../../../shared/attendance';
import { daysBetween, istMinuteOfDay, leaveDays, NO_SHIFT_WEEKLY_OFF, shiftMinutes, summarise, type LeaveDay, type Shift } from '../../../../shared/hr';
import { T, allowed } from './ctx';

/*
 * HR on top of staff attendance (same add-on): shifts, holidays, leave, regularization, the attendance summary and
 * the team board. People with attendance.manage set everything up and approve for everyone; a person's reporting
 * manager approves for their reportees; everyone sees their own summary, asks for leave and regularizes their days.
 */
export const hrRouter = Router();

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const today = () => istDate(new Date());
const canManage = (c: UserCtx) => allowed(c, 'attendance.manage');
const hhmm = (t: string | null) => (t ? String(t).slice(0, 5) : null);
const dayStr = (d: unknown) => (typeof d === 'string' ? d.slice(0, 10) : istDate(d as Date));

const shiftOut = (s: any): Shift & { isDefault: boolean } => ({
  id: s.id, name: s.name, start: hhmm(s.start_time)!, end: hhmm(s.end_time)!, graceMin: s.grace_min, breakMin: s.break_min,
  weeklyOff: (s.weekly_off ?? []).map(Number), isDefault: s.is_default,
  secondStart: hhmm(s.second_start), secondEnd: hhmm(s.second_end),
});
const shifts = async (db: Db, shopId: string) => (await many(db, 'SELECT * FROM attendance_shifts WHERE shop_id = $1 AND archived_at IS NULL ORDER BY is_default DESC, name', [shopId])).map(shiftOut);

/** Everyone (or one person) with their shift and reporting manager. */
async function people(db: Db, shopId: string, userId?: string) {
  return (await many(db, `SELECT u.id, u.name, u.role, u.active, s.shift_id, s.manager_id, m.name AS manager_name
      FROM users u LEFT JOIN attendance_staff s ON s.shop_id = u.shop_id AND s.user_id = u.id LEFT JOIN users m ON m.shop_id = u.shop_id AND m.id = s.manager_id
      WHERE u.shop_id = $1 ${userId ? 'AND u.id = $2' : ''} ORDER BY u.active DESC, u.name`, userId ? [shopId, userId] : [shopId]))
    .map((u) => ({ id: u.id as string, name: u.name as string, role: u.role as string, active: u.active as boolean, shiftId: u.shift_id as string | null, managerId: u.manager_id as string | null, managerName: u.manager_name as string | null }));
}
const reporteeIds = async (db: Db, c: UserCtx) => (await many(db, 'SELECT user_id FROM attendance_staff WHERE shop_id = $1 AND manager_id = $2', [c.shopId, c.id])).map((r) => r.user_id as string);
/** Whose attendance and requests this person may see and decide: everyone (managers), their reportees, or none. */
async function scopeOf(db: Db, c: UserCtx): Promise<'all' | string[]> { return canManage(c) ? 'all' : reporteeIds(db, c); }
const inScope = (scope: 'all' | string[], userId: string) => scope === 'all' || scope.includes(userId);

const shiftFor = (all: Array<Shift & { isDefault: boolean }>, shiftId: string | null) => all.find((s) => s.id === shiftId) ?? all.find((s) => s.isDefault) ?? null;
const holidayMap = async (db: Db, shopId: string, from: string, to: string) =>
  new Map((await many(db, "SELECT to_char(day, 'YYYY-MM-DD') AS day, name FROM holidays WHERE shop_id = $1 AND day BETWEEN $2 AND $3", [shopId, from, to])).map((h) => [h.day as string, h.name as string]));

/* ---------- Shifts ---------- */

const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

const shiftBody = z.object({
  name: z.string().trim().min(1, 'Give the shift a name').max(60),
  start: z.string().regex(HHMM, 'Pick a start time'), end: z.string().regex(HHMM, 'Pick an end time'),
  graceMin: z.coerce.number().int().min(0).max(240).default(10), breakMin: z.coerce.number().int().min(0).max(480).default(0),
  weeklyOff: z.array(z.number().int().min(0).max(6)).max(6, 'At least one working day is needed').default([0]),
  isDefault: z.boolean().default(false),
  // The optional afternoon-off shape: a shop that shuts after lunch and opens again in the evening.
  secondStart: z.string().regex(HHMM, 'Pick a time').nullish(),
  secondEnd: z.string().regex(HHMM, 'Pick a time').nullish(),
}).refine((b) => b.start !== b.end, { path: ['end'], message: 'The shift must end at a different time' })
  .refine((b) => !b.secondStart === !b.secondEnd, { path: ['secondEnd'], message: 'Give both the start and the end of the second sitting' })
  .refine((b) => !b.secondStart || !b.secondEnd || b.secondStart !== b.secondEnd, { path: ['secondEnd'], message: 'The second sitting must end at a different time' })
  // The evening has to come after the morning, or the two sittings are the same hours twice over.
  .refine((b) => !b.secondStart || toMinutes(b.secondStart) >= toMinutes(b.end), { path: ['secondStart'], message: 'The second sitting has to start after the first one ends' });

hrRouter.get('/attendance/shifts', T(async (db, _req, c) => shifts(db, c.shopId)));

async function saveShift(db: Db, c: UserCtx, b: z.infer<typeof shiftBody>, id?: string) {
  if (b.isDefault) await db.query('UPDATE attendance_shifts SET is_default = false WHERE shop_id = $1 AND is_default AND ($2::uuid IS NULL OR id <> $2)', [c.shopId, id ?? null]);
  const vals = [c.shopId, b.name, b.start, b.end, b.graceMin, b.breakMin, [...new Set(b.weeklyOff)].sort(), b.isDefault,
    b.secondStart ?? null, b.secondEnd ?? null];
  const row = id
    ? await one(db, `UPDATE attendance_shifts SET name=$2, start_time=$3, end_time=$4, grace_min=$5, break_min=$6, weekly_off=$7, is_default=$8, second_start=$9, second_end=$10 WHERE shop_id=$1 AND id=$11 AND archived_at IS NULL RETURNING *`, [...vals, id])
    : await one(db, `INSERT INTO attendance_shifts (shop_id, name, start_time, end_time, grace_min, break_min, weekly_off, is_default, second_start, second_end) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, vals);
  if (!row) throw notFound('Shift');
  return shiftOut(row);
}
hrRouter.post('/attendance/shifts', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t set shifts');
  const b = parse(shiftBody, req.body);
  const first = !(await one(db, 'SELECT 1 FROM attendance_shifts WHERE shop_id = $1 AND archived_at IS NULL', [c.shopId]));
  const s = await saveShift(db, c, { ...b, isDefault: b.isDefault || first });
  await audit(db, req, c.shopId, 'create', 'attendance_shift', s.id, { name: s.name });
  return s;
}));
hrRouter.put('/attendance/shifts/:id', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t set shifts');
  const s = await saveShift(db, c, parse(shiftBody, req.body), z.string().uuid().parse(req.params.id));
  await audit(db, req, c.shopId, 'update', 'attendance_shift', s.id, { name: s.name });
  return s;
}));
hrRouter.delete('/attendance/shifts/:id', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t set shifts');
  const id = z.string().uuid().parse(req.params.id);
  const used = await one(db, 'SELECT count(*)::int AS n FROM attendance_staff WHERE shop_id = $1 AND shift_id = $2', [c.shopId, id]);
  if (used!.n > 0) throw conflict(`${used!.n} staff ${used!.n === 1 ? 'is' : 'are'} on this shift. Move them to another shift first.`);
  const row = await one(db, 'UPDATE attendance_shifts SET archived_at = now(), is_default = false WHERE shop_id = $1 AND id = $2 AND archived_at IS NULL RETURNING id, name', [c.shopId, id]);
  if (!row) throw notFound('Shift');
  await audit(db, req, c.shopId, 'delete', 'attendance_shift', id, { name: row.name });
  return { ok: true };
}));

/* ---------- Staff: shift and reporting manager ---------- */

hrRouter.get('/attendance/staff', T(async (db, _req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t see everyone’s shifts');
  return people(db, c.shopId);
}));
hrRouter.put('/attendance/staff/:userId', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t assign shifts');
  const userId = z.string().uuid().parse(req.params.userId);
  const b = parse(z.object({ shiftId: z.string().uuid().nullable(), managerId: z.string().uuid().nullable() }), req.body);
  if (b.managerId === userId) throw badRequest('Someone can’t report to themselves.', { managerId: 'Pick someone else' });
  const [u] = await people(db, c.shopId, userId);
  if (!u) throw notFound('Staff member');
  if (b.shiftId && !(await one(db, 'SELECT 1 FROM attendance_shifts WHERE shop_id = $1 AND id = $2 AND archived_at IS NULL', [c.shopId, b.shiftId]))) throw badRequest('That shift no longer exists.', { shiftId: 'Pick a shift' });
  if (b.managerId) {
    if (!(await one(db, 'SELECT 1 FROM users WHERE shop_id = $1 AND id = $2 AND active', [c.shopId, b.managerId]))) throw badRequest('Pick an active staff member as the manager.', { managerId: 'Pick a manager' });
    // No loops: the new manager must not (in)directly report to this person.
    const loop = await one(db, `WITH RECURSIVE up(id, depth) AS (SELECT $2::uuid, 0 UNION ALL SELECT s.manager_id, up.depth + 1 FROM attendance_staff s JOIN up ON s.user_id = up.id
        WHERE s.shop_id = $1 AND s.manager_id IS NOT NULL AND up.depth < 50) SELECT 1 FROM up WHERE id = $3`, [c.shopId, b.managerId, userId]);
    if (loop) throw badRequest(`That would make ${u.name} their own manager’s manager.`, { managerId: 'Pick someone else' });
  }
  await db.query(`INSERT INTO attendance_staff (shop_id, user_id, shift_id, manager_id) VALUES ($1,$2,$3,$4)
      ON CONFLICT (shop_id, user_id) DO UPDATE SET shift_id = EXCLUDED.shift_id, manager_id = EXCLUDED.manager_id, updated_at = now()`, [c.shopId, userId, b.shiftId, b.managerId]);
  await audit(db, req, c.shopId, 'update', 'attendance_staff', userId, { for: u.name, shiftId: b.shiftId, managerId: b.managerId });
  return (await people(db, c.shopId, userId))[0];
}));

/* ---------- Holidays ---------- */

hrRouter.get('/attendance/holidays', T(async (db, req, c) => {
  const year = /^\d{4}$/.test(String(req.query.year)) ? String(req.query.year) : today().slice(0, 4);
  return (await many(db, "SELECT id, to_char(day, 'YYYY-MM-DD') AS day, name FROM holidays WHERE shop_id = $1 AND day BETWEEN $2 AND $3 ORDER BY day", [c.shopId, `${year}-01-01`, `${year}-12-31`]));
}));
hrRouter.post('/attendance/holidays', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change holidays');
  const b = parse(z.object({ day: z.string().regex(ISO, 'Pick the date'), name: z.string().trim().min(1, 'Name the holiday').max(80) }), req.body);
  if (await one(db, 'SELECT 1 FROM holidays WHERE shop_id = $1 AND day = $2', [c.shopId, b.day])) throw conflict('There is already a holiday on that date.');
  const row = await one(db, "INSERT INTO holidays (shop_id, day, name) VALUES ($1,$2,$3) RETURNING id, to_char(day, 'YYYY-MM-DD') AS day, name", [c.shopId, b.day, b.name]);
  await audit(db, req, c.shopId, 'create', 'holiday', row!.id, b);
  return row;
}));
hrRouter.delete('/attendance/holidays/:id', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change holidays');
  const row = await one(db, 'DELETE FROM holidays WHERE shop_id = $1 AND id = $2 RETURNING id, name', [c.shopId, z.string().uuid().parse(req.params.id)]);
  if (!row) throw notFound('Holiday');
  await audit(db, req, c.shopId, 'delete', 'holiday', row.id, { name: row.name });
  return { ok: true };
}));

/* ---------- Leave types ---------- */

const typeOut = (t: any) => ({ id: t.id, name: t.name, paid: t.paid, yearlyDays: Number(t.yearly_days), color: t.color });
const leaveTypes = async (db: Db, shopId: string) => (await many(db, 'SELECT * FROM leave_types WHERE shop_id = $1 AND archived_at IS NULL ORDER BY paid DESC, name', [shopId])).map(typeOut);
const typeBody = z.object({
  name: z.string().trim().min(1, 'Name the leave type').max(40), paid: z.boolean().default(true),
  yearlyDays: z.coerce.number().min(0).max(366).multipleOf(0.5, 'Use whole or half days').default(0),
  color: z.enum(['green', 'blue', 'amber', 'red', 'purple', 'gray']).default('green'),
});
hrRouter.get('/attendance/leave-types', T(async (db, _req, c) => leaveTypes(db, c.shopId)));
hrRouter.post('/attendance/leave-types', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change leave types');
  const b = parse(typeBody, req.body);
  const row = await one(db, 'INSERT INTO leave_types (shop_id, name, paid, yearly_days, color) VALUES ($1,$2,$3,$4,$5) RETURNING *', [c.shopId, b.name, b.paid, b.yearlyDays, b.color]);
  await audit(db, req, c.shopId, 'create', 'leave_type', row!.id, b);
  return typeOut(row);
}));
hrRouter.put('/attendance/leave-types/:id', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change leave types');
  const b = parse(typeBody, req.body);
  const row = await one(db, 'UPDATE leave_types SET name=$3, paid=$4, yearly_days=$5, color=$6 WHERE shop_id=$1 AND id=$2 AND archived_at IS NULL RETURNING *', [c.shopId, z.string().uuid().parse(req.params.id), b.name, b.paid, b.yearlyDays, b.color]);
  if (!row) throw notFound('Leave type');
  await audit(db, req, c.shopId, 'update', 'leave_type', row.id, b);
  return typeOut(row);
}));
hrRouter.delete('/attendance/leave-types/:id', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change leave types');
  const row = await one(db, 'UPDATE leave_types SET archived_at = now() WHERE shop_id = $1 AND id = $2 AND archived_at IS NULL RETURNING id, name', [c.shopId, z.string().uuid().parse(req.params.id)]);
  if (!row) throw notFound('Leave type');
  await audit(db, req, c.shopId, 'delete', 'leave_type', row.id, { name: row.name });
  return { ok: true };
}));
/** A shop that has never set up leave gets the usual Indian shop types, once, so staff can ask for leave straight away. */
hrRouter.post('/attendance/leave-types/defaults', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change leave types');
  if (await one(db, 'SELECT 1 FROM leave_types WHERE shop_id = $1', [c.shopId])) throw conflict('Leave types are already set up.');
  for (const [name, paid, days, color] of [['Casual leave', true, 12, 'green'], ['Sick leave', true, 6, 'blue'], ['Earned leave', true, 15, 'purple'], ['Leave without pay', false, 0, 'gray']] as const)
    await db.query('INSERT INTO leave_types (shop_id, name, paid, yearly_days, color) VALUES ($1,$2,$3,$4,$5)', [c.shopId, name, paid, days, color]);
  await audit(db, req, c.shopId, 'create', 'leave_type', '', { defaults: true });
  return leaveTypes(db, c.shopId);
}));

/* ---------- Leave requests ---------- */

const reqOut = (r: any) => ({
  id: r.id, userId: r.user_id, userName: r.user_name, typeId: r.leave_type_id, typeName: r.type_name, paid: r.paid, color: r.color,
  from: dayStr(r.from_day), to: dayStr(r.to_day), halfDay: r.half_day, days: Number(r.days), reason: r.reason, status: r.status,
  decidedBy: r.decided_by_name, decidedAt: r.decided_at, decisionNote: r.decision_note, createdAt: r.created_at,
});
const REQ_SQL = `SELECT r.*, t.name AS type_name, t.paid, t.color FROM leave_requests r JOIN leave_types t ON t.shop_id = r.shop_id AND t.id = r.leave_type_id`;

/** Days used (approved) and asked for (pending) per leave type in a year. */
async function balances(db: Db, shopId: string, userId: string, year: string) {
  const used = await many(db, `SELECT leave_type_id, status, sum(days)::float AS days FROM leave_requests
      WHERE shop_id = $1 AND user_id = $2 AND status IN ('approved', 'pending') AND from_day BETWEEN $3 AND $4 GROUP BY 1, 2`, [shopId, userId, `${year}-01-01`, `${year}-12-31`]);
  return (await leaveTypes(db, shopId)).map((t) => {
    const taken = used.filter((u) => u.leave_type_id === t.id && u.status === 'approved').reduce((s, u) => s + u.days, 0);
    const pending = used.filter((u) => u.leave_type_id === t.id && u.status === 'pending').reduce((s, u) => s + u.days, 0);
    return { ...t, taken, pending, left: t.yearlyDays ? Math.max(0, t.yearlyDays - taken - pending) : null };
  });
}

hrRouter.get('/attendance/leave', T(async (db, req, c) => {
  const scope = await scopeOf(db, c);
  const year = /^\d{4}$/.test(String(req.query.year)) ? String(req.query.year) : today().slice(0, 4);
  /*
   * Leave is charged to the year it starts in, so a person asking in December for days in January is counted
   * against next year's allowance -- which is right, and meant that the leave then showed on no screen at all.
   * Their own list was the year they were looking at, and the manager's team list kept a request only while it
   * was pending, so an approved January booking vanished from both. Anything still to come is now always shown
   * alongside the year in view, however the years fall.
   */
  const upcoming = year >= today().slice(0, 4);
  const mine = (await many(db, `${REQ_SQL} WHERE r.shop_id = $1 AND r.user_id = $2
      AND ((r.to_day >= $3 AND r.from_day <= $4) OR ($5 AND r.to_day >= $6)) ORDER BY r.from_day DESC`,
  [c.shopId, c.id, `${year}-01-01`, `${year}-12-31`, upcoming, today()])).map(reqOut);
  const team = scope === 'all' || scope.length
    ? (await many(db, `${REQ_SQL} WHERE r.shop_id = $1 AND r.user_id <> $2 ${scope === 'all' ? '' : 'AND r.user_id = ANY($7)'}
        AND (r.status = 'pending' OR (r.to_day >= $3 AND r.from_day <= $4) OR ($5 AND r.to_day >= $6))
        ORDER BY (r.status = 'pending') DESC, r.from_day DESC LIMIT 300`,
    scope === 'all' ? [c.shopId, c.id, `${year}-01-01`, `${year}-12-31`, upcoming, today()] : [c.shopId, c.id, `${year}-01-01`, `${year}-12-31`, upcoming, today(), scope])).map(reqOut)
    : [];
  return { year, canApprove: scope === 'all' || scope.length > 0, mine, team, balances: await balances(db, c.shopId, c.id, year), types: await leaveTypes(db, c.shopId) };
}));

hrRouter.post('/attendance/leave', T(async (db, req, c) => {
  const b = parse(z.object({
    typeId: z.string({ required_error: 'Pick the type of leave' }).uuid('Pick the type of leave'),
    from: z.string().regex(ISO, 'Pick the first day'), to: z.string().regex(ISO, 'Pick the last day'),
    halfDay: z.boolean().default(false), reason: z.string().trim().max(300).default(''),
  }).refine((x) => x.to >= x.from, { path: ['to'], message: 'The last day can’t be before the first day' })
    .refine((x) => !x.halfDay || x.from === x.to, { path: ['halfDay'], message: 'A half day is one day: pick the same first and last day' })
    .refine((x) => daysBetween(x.from, x.to).length <= 90, { path: ['to'], message: 'Ask for at most 90 days at a time' }), req.body);
  const t = (await leaveTypes(db, c.shopId)).find((x) => x.id === b.typeId);
  if (!t) throw badRequest('That leave type no longer exists.', { typeId: 'Pick the type of leave' });
  const [me] = await people(db, c.shopId, c.id);
  const sh = shiftFor(await shifts(db, c.shopId), me?.shiftId ?? null);
  const days = leaveDays(b.from, b.to, b.halfDay, sh?.weeklyOff ?? NO_SHIFT_WEEKLY_OFF, new Set((await holidayMap(db, c.shopId, b.from, b.to)).keys()));
  if (!days) throw badRequest('Those days are all weekly offs or holidays: no leave is needed.', { to: 'No working days in this range' });
  const clash = await one(db, "SELECT 1 FROM leave_requests WHERE shop_id = $1 AND user_id = $2 AND status IN ('pending', 'approved') AND from_day <= $4 AND to_day >= $3", [c.shopId, c.id, b.from, b.to]);
  if (clash) throw conflict('You already have leave on some of these days.');
  if (t.yearlyDays) {
    const bal = (await balances(db, c.shopId, c.id, b.from.slice(0, 4))).find((x) => x.id === t.id)!;
    if (days > bal.left!) throw badRequest(`Only ${bal.left} day${bal.left === 1 ? '' : 's'} of ${t.name} left this year.`, { typeId: `${bal.left} left` });
  }
  const row = await one(db, `INSERT INTO leave_requests (shop_id, user_id, user_name, leave_type_id, from_day, to_day, half_day, days, reason)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [c.shopId, c.id, c.name, t.id, b.from, b.to, b.halfDay, days, b.reason]);
  await audit(db, req, c.shopId, 'create', 'leave_request', row!.id, { type: t.name, from: b.from, to: b.to, days });
  return reqOut(await one(db, `${REQ_SQL} WHERE r.id = $1`, [row!.id]));
}));

hrRouter.post('/attendance/leave/:id/decision', T(async (db, req, c) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = parse(z.object({ approve: z.boolean(), note: z.string().trim().max(300).default('') }), req.body);
  const r = await one(db, 'SELECT * FROM leave_requests WHERE shop_id = $1 AND id = $2 FOR UPDATE', [c.shopId, id]);
  if (!r) throw notFound('Leave request');
  if (r.user_id === c.id && !allowed(c, 'admin')) throw forbidden('Someone else has to approve your own leave.');
  if (!inScope(await scopeOf(db, c), r.user_id) && r.user_id !== c.id) throw forbidden('Only their manager or someone who manages attendance can decide this.');
  if (r.status !== 'pending') throw conflict(`This request was already ${r.status}.`);
  if (!b.approve && b.note.length < 3) throw badRequest('Say why, so they know.', { note: 'Give a reason' });
  await db.query('UPDATE leave_requests SET status = $3, decided_by = $4, decided_by_name = $5, decided_at = now(), decision_note = $6 WHERE shop_id = $1 AND id = $2',
    [c.shopId, id, b.approve ? 'approved' : 'rejected', c.id, c.name, b.note]);
  await audit(db, req, c.shopId, 'update', 'leave_request', id, { status: b.approve ? 'approved' : 'rejected', for: r.user_name });
  return reqOut(await one(db, `${REQ_SQL} WHERE r.id = $1`, [id]));
}));

hrRouter.post('/attendance/leave/:id/cancel', T(async (db, req, c) => {
  const id = z.string().uuid().parse(req.params.id);
  const r = await one(db, 'SELECT * FROM leave_requests WHERE shop_id = $1 AND id = $2 FOR UPDATE', [c.shopId, id]);
  if (!r) throw notFound('Leave request');
  const own = r.user_id === c.id;
  if (!own && !canManage(c)) throw forbidden('You can cancel only your own leave.');
  if (r.status === 'cancelled' || r.status === 'rejected') throw conflict(`This request was already ${r.status}.`);
  if (r.status === 'approved' && own && !canManage(c) && dayStr(r.from_day) <= today()) throw conflict('This leave has started. Ask your manager to change it.');
  await db.query("UPDATE leave_requests SET status = 'cancelled' WHERE shop_id = $1 AND id = $2", [c.shopId, id]);
  await audit(db, req, c.shopId, 'update', 'leave_request', id, { status: 'cancelled', for: r.user_name });
  return { ok: true };
}));

/* ---------- Regularization ---------- */

const regOut = (r: any) => ({
  id: r.id, userId: r.user_id, userName: r.user_name, day: dayStr(r.day), inTime: hhmm(r.in_time), outTime: hhmm(r.out_time), reason: r.reason,
  status: r.status, decidedBy: r.decided_by_name, decidedAt: r.decided_at, decisionNote: r.decision_note, createdAt: r.created_at,
});

hrRouter.get('/attendance/regularizations', T(async (db, _req, c) => {
  const scope = await scopeOf(db, c);
  const mine = (await many(db, 'SELECT * FROM attendance_regularizations WHERE shop_id = $1 AND user_id = $2 ORDER BY day DESC LIMIT 60', [c.shopId, c.id])).map(regOut);
  const team = scope === 'all' || scope.length
    ? (await many(db, `SELECT * FROM attendance_regularizations WHERE shop_id = $1 AND user_id <> $2 ${scope === 'all' ? '' : 'AND user_id = ANY($3)'}
        ORDER BY (status = 'pending') DESC, day DESC LIMIT 200`, scope === 'all' ? [c.shopId, c.id] : [c.shopId, c.id, scope])).map(regOut)
    : [];
  return { canApprove: scope === 'all' || scope.length > 0, mine, team };
}));

hrRouter.post('/attendance/regularizations', T(async (db, req, c) => {
  const b = parse(z.object({
    day: z.string().regex(ISO, 'Pick the day'),
    inTime: z.string().regex(HHMM, 'Pick the check-in time').nullable().default(null), outTime: z.string().regex(HHMM, 'Pick the check-out time').nullable().default(null),
    reason: z.string().trim().min(3, 'Say what happened').max(300),
  }).refine((x) => x.inTime || x.outTime, { path: ['inTime'], message: 'Give the check-in or check-out time' })
    .refine((x) => !x.inTime || !x.outTime || x.outTime > x.inTime, { path: ['outTime'], message: 'Check-out must be after check-in' }), req.body);
  if (b.day > today()) throw badRequest('You can regularize only a day that has passed.', { day: 'Pick today or an earlier day' });
  if (b.day < istDate(new Date(Date.now() - 45 * 86_400_000))) throw badRequest('Regularize within 45 days.', { day: 'Too long ago' });
  if (await one(db, "SELECT 1 FROM attendance_regularizations WHERE shop_id = $1 AND user_id = $2 AND day = $3 AND status = 'pending'", [c.shopId, c.id, b.day]))
    throw conflict('You already asked to regularize this day; wait for it to be decided.',);
  const row = await one(db, 'INSERT INTO attendance_regularizations (shop_id, user_id, user_name, day, in_time, out_time, reason) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [c.shopId, c.id, c.name, b.day, b.inTime, b.outTime, b.reason]);
  await audit(db, req, c.shopId, 'create', 'attendance_regularization', row!.id, { day: b.day });
  return regOut(row);
}));

hrRouter.post('/attendance/regularizations/:id/decision', T(async (db, req, c) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = parse(z.object({ approve: z.boolean(), note: z.string().trim().max(300).default('') }), req.body);
  const r = await one(db, 'SELECT * FROM attendance_regularizations WHERE shop_id = $1 AND id = $2 FOR UPDATE', [c.shopId, id]);
  if (!r) throw notFound('Regularization');
  if (r.user_id === c.id && !allowed(c, 'admin')) throw forbidden('Someone else has to approve your own regularization.');
  if (!inScope(await scopeOf(db, c), r.user_id) && r.user_id !== c.id) throw forbidden('Only their manager or someone who manages attendance can decide this.');
  if (r.status !== 'pending') throw conflict(`This request was already ${r.status}.`);
  if (!b.approve && b.note.length < 3) throw badRequest('Say why, so they know.', { note: 'Give a reason' });
  if (b.approve) {
    const day = dayStr(r.day);
    const br = await one(db, `SELECT coalesce((SELECT branch_id FROM users WHERE shop_id = $1 AND id = $2), (SELECT id FROM branches WHERE shop_id = $1 AND is_primary LIMIT 1)) AS id`, [c.shopId, r.user_id]);
    for (const [kind, t] of [['in', r.in_time], ['out', r.out_time]] as const) {
      if (!t) continue;
      await db.query(`INSERT INTO attendance_marks (shop_id, user_id, user_name, branch_id, kind, day, at, method, marked_by, note)
          VALUES ($1,$2,$3,$4,$5,$6,$7,'manual',$8,$9)`, [c.shopId, r.user_id, r.user_name, br?.id ?? null, kind, day, `${day}T${hhmm(t)}:00+05:30`, c.id, `Regularized: ${r.reason} (approved by ${c.name})`]);
    }
  }
  await db.query('UPDATE attendance_regularizations SET status = $3, decided_by = $4, decided_by_name = $5, decided_at = now(), decision_note = $6 WHERE shop_id = $1 AND id = $2',
    [c.shopId, id, b.approve ? 'approved' : 'rejected', c.id, c.name, b.note]);
  await audit(db, req, c.shopId, 'update', 'attendance_regularization', id, { status: b.approve ? 'approved' : 'rejected', for: r.user_name });
  return regOut(await one(db, 'SELECT * FROM attendance_regularizations WHERE id = $1', [id]));
}));

hrRouter.post('/attendance/regularizations/:id/cancel', T(async (db, req, c) => {
  const id = z.string().uuid().parse(req.params.id);
  const r = await one(db, "UPDATE attendance_regularizations SET status = 'cancelled' WHERE shop_id = $1 AND id = $2 AND user_id = $3 AND status = 'pending' RETURNING id", [c.shopId, id, c.id]);
  if (!r) throw conflict('Only your own pending request can be cancelled.');
  await audit(db, req, c.shopId, 'update', 'attendance_regularization', id, { status: 'cancelled' });
  return { ok: true };
}));

/* ---------- Attendance summary (one person, a week or a month) ---------- */

const MARK_SQL = `SELECT user_id, kind, to_char(day, 'YYYY-MM-DD') AS day, at, outside, method, marked_by, note FROM attendance_marks`;

/** Per person: each day's status, first in, last out, hours and payable hours against their shift, and the totals. */
async function summaryFor(db: Db, shopId: string, userIds: string[], from: string, to: string) {
  const all = await people(db, shopId);
  const list = all.filter((p) => userIds.includes(p.id));
  const shiftList = await shifts(db, shopId);
  const holidays = await holidayMap(db, shopId, from, to);
  const marks = (await many(db, `${MARK_SQL} WHERE shop_id = $1 AND user_id = ANY($2) AND day BETWEEN $3 AND $4 ORDER BY at`, [shopId, userIds, from, to]))
    .map((m): Mark => ({ userId: m.user_id, kind: m.kind, day: m.day, at: new Date(m.at).toISOString(), outside: m.outside, method: m.method, manual: !!m.marked_by, note: m.note }));
  const att = attendanceSummary(marks, from, to, new Date());
  const leaves = await many(db, `${REQ_SQL} WHERE r.shop_id = $1 AND r.user_id = ANY($2) AND r.status = 'approved' AND r.from_day <= $4 AND r.to_day >= $3`, [shopId, userIds, from, to]);
  const regs = await many(db, "SELECT user_id, to_char(day, 'YYYY-MM-DD') AS day, status FROM attendance_regularizations WHERE shop_id = $1 AND user_id = ANY($2) AND day BETWEEN $3 AND $4 AND status <> 'cancelled' ORDER BY created_at", [shopId, userIds, from, to]);
  const days = daysBetween(from, to);
  const now = today();
  return list.map((p) => {
    const shift = shiftFor(shiftList, p.shiftId);
    const off = shift?.weeklyOff ?? NO_SHIFT_WEEKLY_OFF;
    const leaveDayList: LeaveDay[] = leaves.filter((l) => l.user_id === p.id).flatMap((l) =>
      daysBetween(dayStr(l.from_day), dayStr(l.to_day)).filter((d) => d >= from && d <= to && !off.includes(new Date(`${d}T00:00:00Z`).getUTCDay()) && !holidays.has(d))
        .map((d) => ({ day: d, type: l.type_name, paid: l.paid, half: l.half_day })));
    const onDutyDays = new Set(marks.filter((m) => m.userId === p.id && m.outside).map((m) => m.day));
    const r = summarise({ days, today: now, shift, holidays, leaves: leaveDayList, att: att[p.id]?.days ?? {}, onDutyDays, regularizations: new Map(regs.filter((x) => x.user_id === p.id).map((x) => [x.day, x.status])) });
    return { id: p.id, name: p.name, role: p.role, active: p.active, managerName: p.managerName, shift: shift && { id: shift.id, name: shift.name, start: shift.start, end: shift.end, weeklyOff: shift.weeklyOff, secondStart: shift.secondStart ?? null, secondEnd: shift.secondEnd ?? null }, ...r };
  });
}

const rangeOf = (q: any) => {
  const from = ISO.test(String(q.from)) ? String(q.from) : `${today().slice(0, 7)}-01`;
  const to = ISO.test(String(q.to)) ? String(q.to) : today();
  if (to < from) throw badRequest('The end date is before the start date.');
  if (daysBetween(from, to).length > 62) throw badRequest('Pick at most two months at a time.');
  return { from, to };
};

hrRouter.get('/attendance/summary', T(async (db, req, c) => {
  const { from, to } = rangeOf(req.query);
  const scope = await scopeOf(db, c);
  const userId = req.query.userId ? z.string().uuid().parse(req.query.userId) : c.id;
  if (userId !== c.id && !inScope(scope, userId)) throw forbidden('You can see only your own attendance and your team’s.');
  const [p] = await summaryFor(db, c.shopId, [userId], from, to);
  if (!p) throw notFound('Staff member');
  const choose = scope === 'all' ? (await people(db, c.shopId)).filter((x) => x.active || x.id === userId) : scope.length ? (await people(db, c.shopId)).filter((x) => x.id === c.id || scope.includes(x.id)) : [];
  return { from, to, person: p, people: choose.map((x) => ({ id: x.id, name: x.name })) };
}));

/** Everyone in scope, totals only: the register for salaries. */
hrRouter.get('/attendance/summary/all', T(async (db, req, c) => {
  const { from, to } = rangeOf(req.query);
  const scope = await scopeOf(db, c);
  if (scope !== 'all' && !scope.length) throw forbidden('Your role can’t see everyone’s attendance');
  const ids = scope === 'all' ? (await people(db, c.shopId)).filter((p) => p.active).map((p) => p.id) : scope;
  return { from, to, days: daysBetween(from, to), people: (await summaryFor(db, c.shopId, ids, from, to)).map(({ rows, ...p }) => ({ ...p, statuses: rows.map((r) => r.status) })) };
}));

/* ---------- Reports ---------- */

/** "18:00" as minutes past midnight; shift times are stored as HH:MM, not as timestamps (hhmm above trims them). */
const minOfClock = (t: string) => { const [h, m] = t.split(':').map(Number) as [number, number]; return h * 60 + m; };

/**
 * One call behind every attendance report. It hands back each person's day rows for the period, with the three
 * figures the reports need that the register does not carry: how late they were, how early they left, and how
 * long they worked past their shift. The client slices the same rows into the daily, late, early, overtime,
 * missing-punch, absentee and leave reports, so every report is the same arithmetic seen from a different angle
 * and none of them can drift from the register.
 *
 * Late, early and overtime are measured against the person's shift. Someone with no shift has no agreed hours to
 * be late for or to work past, so those read 0 for them rather than a number invented from a default.
 */
hrRouter.get('/attendance/reports', T(async (db, req, c) => {
  const { from, to } = rangeOf(req.query);
  const scope = await scopeOf(db, c);
  if (scope !== 'all' && !scope.length) throw forbidden('Your role can’t see everyone’s attendance');
  const everyone = await people(db, c.shopId);
  const ids = (scope === 'all' ? everyone.filter((p) => p.active) : everyone.filter((p) => p.active && scope.includes(p.id))).map((p) => p.id);
  const shiftList = await shifts(db, c.shopId);
  const rows = ids.length ? await summaryFor(db, c.shopId, ids, from, to) : [];
  const day = today();

  return {
    from, to, day,
    people: rows.map((p) => {
      const sh = p.shift ? shiftList.find((x) => x.id === p.shift!.id) ?? null : null;
      const len = sh ? shiftMinutes(sh) : 0;
      const endMin = sh ? minOfClock(sh.end) : null;
      return {
        id: p.id, name: p.name, role: p.role,
        shift: p.shift && { id: p.shift.id, name: p.shift.name, start: p.shift.start, end: p.shift.end, secondStart: p.shift.secondStart ?? null, secondEnd: p.shift.secondEnd ?? null },
        totals: p.totals,
        rows: p.rows.map((r) => {
          // Left early: only meaningful once they have actually checked out, and only against a shift end.
          const outMin = r.lastOut && !r.open ? istMinuteOfDay(new Date(r.lastOut).toISOString()) : null;
          let early = 0;
          if (endMin !== null && outMin !== null && (r.status === 'present' || r.status === 'late' || r.status === 'half')) {
            let d = endMin - outMin;
            if (d < -720) d += 1440;        // a shift that ends past midnight
            if (d > 0) early = d;
          }
          return {
            day: r.day, status: r.status, firstIn: r.firstIn, lastOut: r.lastOut,
            minutes: r.minutes, payableMinutes: r.payableMinutes,
            lateByMin: r.lateByMin, earlyByMin: early,
            overtimeMin: len > 0 && r.minutes > len ? r.minutes - len : 0,
            // A day with a check-in and no check-out, once the day itself is over: the punch that never came.
            missingPunch: !!r.firstIn && r.open && r.day < day,
            onDuty: r.onDuty, leave: r.leave, holiday: r.holiday, regularization: r.regularization,
          };
        }),
      };
    }),
  };
}));

/* ---------- Attendance dashboard: the shop at a glance ---------- */

/**
 * One call behind the Dashboard tab: where the shop stands today, how the chosen period went, the day-by-day
 * trend and the last few punches. It is built from the same summariser as the register and the team board, so a
 * number here can never disagree with the same number on those tabs.
 *
 * Overtime is counted only for people who have a shift, as minutes worked past that shift's length less its
 * break. Someone with no shift has no agreed length to be over, so they contribute nothing rather than a guess.
 */
hrRouter.get('/attendance/dashboard', T(async (db, req, c) => {
  const { from, to } = rangeOf(req.query);
  const scope = await scopeOf(db, c);
  if (scope !== 'all' && !scope.length) throw forbidden('Your role can’t see everyone’s attendance');
  const everyone = await people(db, c.shopId);
  const ids = (scope === 'all' ? everyone.filter((p) => p.active) : everyone.filter((p) => p.active && scope.includes(p.id))).map((p) => p.id);
  const day = today();
  const shiftList = await shifts(db, c.shopId);

  const rangeRows = ids.length ? await summaryFor(db, c.shopId, ids, from, to) : [];
  const todayRows = ids.length ? await summaryFor(db, c.shopId, ids, day, day) : [];

  // Today, person by person: the same state the team board shows.
  // A punch always wins: someone who came in on their weekly off or a holiday is in, not off. Only when there is
  // no punch at all does the day's status decide whether they are on leave, off, or simply not here.
  const state = todayRows.map((p) => {
    const r = p.rows[0]!;
    if (r.firstIn) return r.open ? 'in' : 'out';
    return r.status === 'leave' ? 'leave' : r.status === 'holiday' || r.status === 'weekend' ? 'off' : 'absent';
  });
  const count = (k: string) => state.filter((x) => x === k).length;
  const lateToday = todayRows.filter((p) => (p.rows[0]!.lateByMin ?? 0) > 0).length;

  let minutes = 0, payableMinutes = 0, overtime = 0, present = 0, payableDays = 0, absent = 0;
  // 'pending' is the day that has not finished deciding: today, before someone has punched, and days still to
  // come. They are nobody's absence yet, but they are people, so they are counted rather than quietly dropped --
  // otherwise today's bar is shorter than the shop and the chart lies about how many staff there are.
  const trend = new Map(daysBetween(from, to).map((d) => [d, { day: d, present: 0, late: 0, absent: 0, leave: 0, off: 0, pending: 0 }]));
  for (const p of rangeRows) {
    const len = p.shift ? shiftMinutes(shiftList.find((x) => x.id === p.shift!.id) ?? { start: p.shift.start, end: p.shift.end, breakMin: 0 }) : 0;
    minutes += p.totals.minutes; payableMinutes += p.totals.payableMinutes;
    present += p.totals.present; payableDays += p.totals.payableDays; absent += p.totals.absent;
    for (const r of p.rows) {
      if (len > 0 && r.minutes > len) overtime += r.minutes - len;
      const t = trend.get(r.day);
      if (!t) continue;
      if (r.status === 'present' || r.status === 'late' || r.status === 'half') { t.present++; if (r.status === 'late') t.late++; }
      else if (r.status === 'absent') t.absent++;
      else if (r.status === 'leave') t.leave++;
      else if (r.status === 'weekend' || r.status === 'holiday') t.off++;
      else t.pending++; // 'today' (no punch yet) and 'upcoming'
    }
  }

  const recent = (await many(db, `SELECT m.user_name, m.kind, m.at, m.method FROM attendance_marks m
      WHERE m.shop_id = $1 AND m.user_id = ANY($2) ORDER BY m.at DESC LIMIT 12`, [c.shopId, ids.length ? ids : [c.id]]))
    .map((m) => ({ name: m.user_name, kind: m.kind, at: m.at, method: m.method }));

  return {
    from, to, day,
    today: { total: ids.length, in: count('in'), out: count('out'), absent: count('absent'), leave: count('leave'), off: count('off'), late: lateToday },
    range: {
      minutes, payableMinutes, overtimeMinutes: overtime, present, absent, payableDays,
      // Of the days people were expected in, how many they were there for. No expected days means nothing to show.
      attendancePct: present + absent > 0 ? Math.round((present / (present + absent)) * 100) : null,
    },
    trend: [...trend.values()],
    byShift: shiftList.map((sh) => {
      const mine = rangeRows.filter((p) => p.shift?.id === sh.id);
      return { id: sh.id, name: sh.name, people: mine.length, present: mine.reduce((n, p) => n + p.totals.present, 0), absent: mine.reduce((n, p) => n + p.totals.absent, 0) };
    }).filter((x) => x.people > 0),
    noShift: rangeRows.filter((p) => !p.shift).length,
    recent,
  };
}));

/* ---------- Team board: who is in, out, on leave, today ---------- */

hrRouter.get('/attendance/team', T(async (db, _req, c) => {
  const scope = await scopeOf(db, c);
  if (scope !== 'all' && !scope.length) throw forbidden('You have no reportees.');
  const day = today();
  const ids = (await people(db, c.shopId)).filter((p) => p.active && (scope === 'all' || scope.includes(p.id))).map((p) => p.id);
  const list = await summaryFor(db, c.shopId, ids, day, day);
  const pending = {
    leave: Number((await one(db, `SELECT count(*)::int AS n FROM leave_requests WHERE shop_id = $1 AND status = 'pending' AND user_id <> $2 ${scope === 'all' ? '' : 'AND user_id = ANY($3)'}`, scope === 'all' ? [c.shopId, c.id] : [c.shopId, c.id, scope]))!.n),
    regularization: Number((await one(db, `SELECT count(*)::int AS n FROM attendance_regularizations WHERE shop_id = $1 AND status = 'pending' AND user_id <> $2 ${scope === 'all' ? '' : 'AND user_id = ANY($3)'}`, scope === 'all' ? [c.shopId, c.id] : [c.shopId, c.id, scope]))!.n),
  };
  const upcoming = await many(db, `${REQ_SQL} WHERE r.shop_id = $1 AND r.status = 'approved' AND r.to_day >= $2 AND r.from_day <= ($2::date + 14) ${scope === 'all' ? '' : 'AND r.user_id = ANY($3)'} ORDER BY r.from_day LIMIT 20`, scope === 'all' ? [c.shopId, day] : [c.shopId, day, scope]);
  const nextHolidays = await many(db, "SELECT to_char(day, 'YYYY-MM-DD') AS day, name FROM holidays WHERE shop_id = $1 AND day >= $2 ORDER BY day LIMIT 3", [c.shopId, day]);
  return {
    day, scope: scope === 'all' ? 'all' : 'reportees', pending, holidays: nextHolidays, upcomingLeave: upcoming.map(reqOut),
    people: list.map((p) => {
      const r = p.rows[0]!;
      const att = r.status === 'leave' || r.status === 'holiday' || r.status === 'weekend' ? r.status : r.firstIn ? (r.open ? 'in' : 'out') : 'not-in';
      return { id: p.id, name: p.name, role: p.role, managerName: p.managerName, shift: p.shift, state: att, firstIn: r.firstIn, lastOut: r.lastOut, minutes: r.minutes, lateByMin: r.lateByMin, onDuty: r.onDuty, leave: r.leave, holiday: r.holiday };
    }),
  };
}));

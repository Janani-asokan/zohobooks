import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { istDate } from '../../shared/support';
import { addDays, weekStart } from '../../shared/people';

type Client = Awaited<ReturnType<typeof login>>;
let shopId = '';
let owner: Client, sales: Client, accounts: Client, warehouse: Client;
const ids: Record<string, string> = {};
const today = () => istDate(new Date());

const setHr = async (on: boolean) => {
  await query("DELETE FROM shop_features WHERE shop_id = $1 AND feature_key = 'hr'", [shopId]);
  if (on) await query(`INSERT INTO shop_features (shop_id, feature_key, level, status, source, starts_on, monthly_price, decided_by)
    VALUES ($1, 'hr', 'standard', 'active', 'paid', current_date, 0, 'test')`, [shopId]);
};

beforeAll(async () => {
  await freshDb();
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  for (const r of await query("SELECT id, email FROM users WHERE shop_id = $1", [shopId])) ids[r.email.split('@')[0]] = r.id;
  await setHr(true);
  [owner, sales, accounts, warehouse] = await Promise.all([
    login('owner@shop.com', 'owner123'), login('sales@shop.com', 'sales123'), login('accounts@shop.com', 'accounts123'), login('warehouse@shop.com', 'warehouse123'),
  ]);
});

describe('HR & people add-on', () => {
  it('is only open when the shop has it', async () => {
    await setHr(false);
    const off = await sales.get('/api/shop/hr/overview');
    expect(off.status).toBe(403);
    expect(off.body.code).toBe('feature_off');
    await setHr(true);
    expect((await sales.get('/api/shop/hr/overview')).status).toBe(200);
  });

  it('keeps employee records: HR edits, history is kept, loops are refused', async () => {
    const dept = await owner.post('/api/shop/hr/departments').send({ name: 'Sales floor' });
    expect(dept.status).toBe(200);
    expect((await sales.post('/api/shop/hr/departments').send({ name: 'Mine' })).status).toBe(403);

    const r = await owner.put(`/api/shop/hr/employees/${ids.sales}`).send({ designation: 'Sales executive', departmentId: dept.body.id, managerId: ids.accounts, joinedOn: '2025-04-01' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ designation: 'Sales executive', department: 'Sales floor', managerName: expect.any(String), code: 'EMP-001' });
    const loop = await owner.put(`/api/shop/hr/employees/${ids.accounts}`).send({ managerId: ids.sales });
    expect(loop.status).toBe(400);

    const mine = await sales.get(`/api/shop/hr/employees/${ids.sales}`);
    expect(mine.body.history.map((h: any) => h.field).sort()).toEqual(['department', 'designation', 'joined', 'manager']);
    // Personal details: self, manager and HR only.
    await sales.put(`/api/shop/hr/employees/${ids.sales}`).send({ phone: '9876543210', address: 'Velachery' });
    expect((await accounts.get(`/api/shop/hr/employees/${ids.sales}`)).body).toMatchObject({ private: true, phone: '9876543210' });
    const other = await warehouse.get(`/api/shop/hr/employees/${ids.sales}`);
    expect(other.body.private).toBe(false);
    expect(other.body.phone).toBeUndefined();
    // Staff change only their own personal details, never their designation.
    expect((await sales.put(`/api/shop/hr/employees/${ids.warehouse}`).send({ phone: '1' })).status).toBe(403);
    await sales.put(`/api/shop/hr/employees/${ids.sales}`).send({ designation: 'CEO' });
    expect((await owner.get(`/api/shop/hr/employees/${ids.sales}`)).body.designation).toBe('Sales executive');
    // The edit form sends the code back blank for someone without one yet: the given code is kept, and codes are unique.
    const blank = await owner.put(`/api/shop/hr/employees/${ids.warehouse}`).send({ code: '', phone: '9000000001' });
    expect(blank.status).toBe(200);
    expect(blank.body.code).toMatch(/^EMP-\d{3}$/);
    expect((await owner.put(`/api/shop/hr/employees/${ids.warehouse}`).send({ code: 'emp-001' })).status).toBe(409);
    expect((await owner.put(`/api/shop/hr/employees/${ids.warehouse}`).send({ code: 'WH-1' })).body.code).toBe('WH-1');
  });

  it('tracks time: logs, a timer, weekly timesheets that lock and are approved by the manager', async () => {
    const proj = await owner.post('/api/shop/hr/projects').send({ name: 'Store revamp', client: 'Internal' });
    expect((await sales.post('/api/shop/hr/projects').send({ name: 'X' })).status).toBe(403);
    const job = await owner.post('/api/shop/hr/jobs').send({ projectId: proj.body.id, name: 'Shelf layout', planned: '8' });
    const lastWeek = addDays(weekStart(today()), -7);

    expect((await sales.post('/api/shop/hr/time-logs').send({ jobId: job.body.id, day: lastWeek, duration: 'abc' })).status).toBe(400);
    expect((await sales.post('/api/shop/hr/time-logs').send({ jobId: job.body.id, day: addDays(today(), 1), duration: '1h' })).status).toBe(400);
    const log = await sales.post('/api/shop/hr/time-logs').send({ jobId: job.body.id, day: lastWeek, duration: '1:30', note: 'Measured shelves' });
    expect(log.body.minutes).toBe(90);

    expect((await sales.post('/api/shop/hr/timer/start').send({ jobId: job.body.id })).status).toBe(200);
    expect((await sales.post('/api/shop/hr/timer/start').send({ jobId: job.body.id })).status).toBe(409);
    expect((await sales.get('/api/shop/hr/timer')).body.running).toMatchObject({ running: true, jobId: job.body.id });
    const stopped = await sales.post('/api/shop/hr/timer/stop');
    expect((await sales.get('/api/shop/hr/timer')).body).toEqual({ running: null });
    expect(stopped.body.minutes).toBeGreaterThanOrEqual(1);

    const sheet = await sales.post('/api/shop/hr/timesheets').send({ weekStart: lastWeek });
    expect(sheet.status).toBe(200);
    expect(sheet.body).toMatchObject({ minutes: 90, status: 'pending' });
    // The sent week is locked.
    expect((await sales.post('/api/shop/hr/time-logs').send({ jobId: job.body.id, day: lastWeek, duration: '1h' })).status).toBe(409);
    expect((await sales.del(`/api/shop/hr/time-logs/${log.body.id}`)).status).toBe(409);

    // Not their own, not someone outside the team; the manager can.
    expect((await sales.post(`/api/shop/hr/timesheets/${sheet.body.id}/decision`).send({ approve: true })).status).toBe(403);
    expect((await warehouse.post(`/api/shop/hr/timesheets/${sheet.body.id}/decision`).send({ approve: true })).status).toBe(403);
    expect((await accounts.get('/api/shop/hr/approvals')).body.timesheets).toHaveLength(1);
    const rejected = await accounts.post(`/api/shop/hr/timesheets/${sheet.body.id}/decision`).send({ approve: false, note: 'Add the job notes' });
    expect(rejected.body.status).toBe('rejected');
    // A rejected week opens again.
    expect((await sales.post('/api/shop/hr/time-logs').send({ jobId: job.body.id, day: lastWeek, duration: '30m' })).status).toBe(200);
    const again = await sales.post('/api/shop/hr/timesheets').send({ weekStart: lastWeek });
    expect(again.body.minutes).toBe(120);
    expect((await accounts.post(`/api/shop/hr/timesheets/${again.body.id}/decision`).send({ approve: true })).body.status).toBe('approved');
  });

  it('lets a manager delegate approvals for a period', async () => {
    const claim = await sales.post('/api/shop/hr/requests').send({ kind: 'claim', title: 'Client lunch', category: 'Meals', billDate: today(), amount: 850 });
    expect(claim.status).toBe(200);
    expect((await sales.post('/api/shop/hr/requests').send({ kind: 'claim', title: 'Later', category: 'Meals', billDate: addDays(today(), 2), amount: 1 })).status).toBe(400);

    expect((await warehouse.post(`/api/shop/hr/requests/${claim.body.id}/decision`).send({ approve: true })).status).toBe(403);
    const d = await accounts.post('/api/shop/hr/delegations').send({ toUserId: ids.warehouse, startsOn: today(), endsOn: addDays(today(), 3) });
    expect(d.status).toBe(200);
    expect((await warehouse.get('/api/shop/hr/requests?kind=claim')).body.waiting).toHaveLength(1);
    expect((await warehouse.post(`/api/shop/hr/requests/${claim.body.id}/decision`).send({ approve: true })).body.status).toBe('approved');
    await accounts.del(`/api/shop/hr/delegations/${d.body.id}`);
    const next = await sales.post('/api/shop/hr/requests').send({ kind: 'travel', title: 'Supplier visit', from: 'Chennai', to: 'Bengaluru', departOn: today(), returnOn: today() });
    expect((await warehouse.post(`/api/shop/hr/requests/${next.body.id}/decision`).send({ approve: true })).status).toBe(403);
  });

  it('keeps pay, personal files and letters private', async () => {
    expect((await owner.post('/api/shop/hr/pay').send({ userId: ids.sales, effectiveOn: '2025-04-01', monthly: 25000 })).status).toBe(200);
    expect((await sales.post('/api/shop/hr/pay').send({ userId: ids.sales, effectiveOn: '2025-04-01', monthly: 99999 })).status).toBe(403);
    expect((await sales.get('/api/shop/hr/pay')).body).toEqual([expect.objectContaining({ monthly: 25000 })]);
    expect((await warehouse.get(`/api/shop/hr/pay?user=${ids.sales}`)).status).toBe(403);
    expect((await warehouse.get('/api/shop/hr/pay')).body).toEqual([]);

    const file = await owner.post('/api/shop/hr/files').send({ name: 'offer.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4 test').toString('base64'), userId: ids.sales });
    expect(file.status).toBe(200);
    expect((await sales.get(`/api/shop/hr/files/${file.body.id}/download`)).status).toBe(200);
    expect((await warehouse.get(`/api/shop/hr/files/${file.body.id}/download`)).status).toBe(404);
    expect((await warehouse.get('/api/shop/hr/files')).body).toHaveLength(0);
    expect((await owner.post('/api/shop/hr/files').send({ name: 'x.exe', mime: 'application/x-msdownload', data: 'AAAA' })).status).toBe(400);

    const templates = (await owner.get('/api/shop/hr/letter-templates')).body;
    expect(templates.length).toBeGreaterThanOrEqual(2);
    const letter = await owner.post('/api/shop/hr/letters').send({ templateId: templates[0].id, userId: ids.sales });
    const read = await sales.get(`/api/shop/hr/letters/${letter.body.id}`);
    expect(read.body.body).toContain('Sales executive');
    expect(read.body.body).not.toContain('{{name}}');
    expect((await warehouse.get(`/api/shop/hr/letters/${letter.body.id}`)).status).toBe(404);
  });

  it('runs objectives, reviews, tasks and posts with the right people', async () => {
    const o = await sales.post('/api/shop/hr/objectives').send({ title: 'Grow accessory sales' });
    await sales.post(`/api/shop/hr/objectives/${o.body.id}/key-results`).send({ title: 'Accessory revenue', target: 100000, unit: '₹' });
    expect((await warehouse.post(`/api/shop/hr/objectives/${o.body.id}/key-results`).send({ title: 'Mine', target: 1 })).status).toBe(403);
    const list = (await accounts.get('/api/shop/hr/objectives')).body.objectives;
    const kr = list.find((x: any) => x.id === o.body.id).keyResults[0];
    expect((await accounts.put(`/api/shop/hr/key-results/${kr.id}`).send({ current: 40000 })).status).toBe(200);
    expect((await sales.get('/api/shop/hr/objectives')).body.objectives.find((x: any) => x.id === o.body.id).progress).toBe(40);

    expect((await warehouse.post('/api/shop/hr/reviews').send({ userId: ids.sales, period: '2026 H2', rating: 4 })).status).toBe(403);
    expect((await accounts.post('/api/shop/hr/reviews').send({ userId: ids.sales, period: '2026 H2', rating: 4, strengths: 'Customer care' })).status).toBe(200);
    expect((await warehouse.get('/api/shop/hr/reviews')).body).toHaveLength(0);
    expect((await sales.get('/api/shop/hr/reviews')).body).toHaveLength(1);

    const task = await accounts.post('/api/shop/hr/tasks').send({ title: 'Count the till', assigneeId: ids.sales, dueOn: today() });
    expect((await warehouse.post(`/api/shop/hr/tasks/${task.body.id}/done`).send({ done: true })).status).toBe(404);
    expect((await sales.post(`/api/shop/hr/tasks/${task.body.id}/done`).send({ done: true })).body.done).toBe(true);

    expect((await sales.post('/api/shop/hr/posts').send({ kind: 'announcement', body: 'Holiday!' })).status).toBe(403);
    expect((await sales.post('/api/shop/hr/posts').send({ kind: 'praise', body: 'Me!', aboutId: ids.sales })).status).toBe(400);
    expect((await sales.post('/api/shop/hr/posts').send({ kind: 'praise', body: 'Thanks for the stock count', aboutId: ids.warehouse })).status).toBe(200);
    expect((await owner.post('/api/shop/hr/posts').send({ kind: 'announcement', body: 'Diwali sale starts Monday' })).status).toBe(200);
    expect((await warehouse.get('/api/shop/hr/overview')).body.posts).toHaveLength(2);
  });

  it('onboards and takes people through exits', async () => {
    expect((await sales.get('/api/shop/hr/candidates')).status).toBe(403);
    const k = await owner.post('/api/shop/hr/candidates').send({ name: 'Priya Raman', designation: 'Cashier', joinsOn: today() });
    expect(k.body.checklist).toHaveLength(5);
    const list = await owner.post(`/api/shop/hr/candidates/${k.body.id}/checklist`).send({ index: 0, done: true });
    expect(list.body[0].done).toBe(true);
    expect((await owner.post(`/api/shop/hr/candidates/${k.body.id}/status`).send({ status: 'joined' })).status).toBe(400);
    expect((await owner.post(`/api/shop/hr/candidates/${k.body.id}/status`).send({ status: 'joined', userId: ids.warehouse })).status).toBe(200);
    expect((await owner.get(`/api/shop/hr/employees/${ids.warehouse}`)).body).toMatchObject({ designation: 'Cashier', joinedOn: today() });

    expect((await owner.post('/api/shop/hr/exits').send({ userId: ids.owner, lastDay: today() })).status).toBe(400);
    const x = await owner.post('/api/shop/hr/exits').send({ userId: ids.warehouse, lastDay: today(), reason: 'Moving city' });
    expect((await owner.post('/api/shop/hr/exits').send({ userId: ids.warehouse, lastDay: today() })).status).toBe(409);
    expect((await owner.post(`/api/shop/hr/exits/${x.body.id}/complete`)).status).toBe(200);
    const dir = (await sales.get('/api/shop/hr/employees')).body;
    expect(dir.find((e: any) => e.id === ids.warehouse)).toBeUndefined();
    expect((await owner.get('/api/shop/hr/employees?all=1')).body.find((e: any) => e.id === ids.warehouse).status).toBe('exited');
  });

  it('gives HR and managers their reports, and no one else', async () => {
    expect((await sales.get('/api/shop/hr/reports/headcount')).status).toBe(403);
    const team = await accounts.get('/api/shop/hr/reports/time-logs');
    expect(team.body.scope).toBe('your team');
    expect(team.body.rows.every((r: any[]) => r[0] !== 'Arjun')).toBe(true);
    for (const key of ['headcount', 'career-history', 'time-logs', 'timesheets', 'jobs', 'objectives', 'claims']) {
      const r = await owner.get(`/api/shop/hr/reports/${key}`);
      expect(r.status, key).toBe(200);
      expect(r.body.columns.length, key).toBeGreaterThan(1);
    }
    expect((await owner.get('/api/shop/hr/reports/nope')).status).toBe(404);
    const cal = await sales.get(`/api/shop/hr/calendar?month=${today().slice(0, 7)}`);
    expect(cal.body.events.some((e: any) => e.kind === 'task')).toBe(false); // their task is done
  });
});

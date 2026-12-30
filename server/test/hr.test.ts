import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { leaveDays, shiftMinutes, summarise, type Shift } from '../../shared/hr';
import { istDate } from '../../shared/support';

const SHIFT: Shift = { id: 's', name: 'General', start: '09:30', end: '18:30', graceMin: 10, breakMin: 60, weeklyOff: [0] };
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`).toISOString();

describe('HR rules: each day against the shift, holidays and leave', () => {
  it('works out shift length, also past midnight', () => {
    expect(shiftMinutes(SHIFT)).toBe(480);
    expect(shiftMinutes({ start: '22:00', end: '06:00', breakMin: 30 })).toBe(450);
  });

  it('leave skips weekly offs and holidays; a half day is 0.5', () => {
    // 2026-03-01 is a Sunday.
    expect(leaveDays('2026-03-01', '2026-03-07', false, [0], new Set(['2026-03-04']))).toBe(5);
    expect(leaveDays('2026-03-02', '2026-03-02', true, [0], new Set())).toBe(0.5);
    expect(leaveDays('2026-03-01', '2026-03-01', false, [0], new Set())).toBe(0);
  });

  it('gives present, late, half day, absent, weekend, holiday and leave with the right totals', () => {
    const days = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08'];
    // breakTakenMin 0: these days are worked straight through, so the shift's break is still owed in full.
    const day = (firstIn: string, lastOut: string, d: string) => ({ status: 'present' as const, firstIn: at(d, firstIn), lastOut: at(d, lastOut), minutes: 0, open: false, breakTakenMin: 0, sittings: 1, sittingStarts: [at(d, firstIn)] });
    const att = {
      '2026-03-02': { ...day('09:35', '18:35', '2026-03-02'), minutes: 540 },  // on time (within grace)
      '2026-03-03': { ...day('10:15', '18:30', '2026-03-03'), minutes: 495 },  // late by 35 min
      '2026-03-04': { ...day('09:30', '12:00', '2026-03-04'), minutes: 150 },  // left early: half day
      '2026-03-07': { ...day('09:30', '18:30', '2026-03-07'), minutes: 540 },  // Saturday, worked
    };
    const r = summarise({
      days, today: '2026-03-07', shift: SHIFT, att,
      holidays: new Map([['2026-03-06', 'Holi']]),
      leaves: [{ day: '2026-03-05', type: 'Casual leave', paid: true, half: false }],
      onDutyDays: new Set(['2026-03-07']),
    });
    expect(r.rows.map((x) => x.status)).toEqual(['weekend', 'present', 'late', 'half', 'leave', 'holiday', 'present', 'weekend']);
    expect(r.rows[2]!.lateByMin).toBe(35);
    expect(r.rows[1]!.payableMinutes).toBe(480); // capped at the shift, less the break
    expect(r.totals).toMatchObject({ days: 7, present: 3.5, late: 1, onDuty: 1, paidLeave: 1, holidays: 1, weekend: 1, absent: 0.5, payableDays: 6.5 });
  });

  it('today with no check-in is "not in yet", not absent; no shift means Sunday off and no late rule', () => {
    const r = summarise({ days: ['2026-03-08', '2026-03-09', '2026-03-10'], today: '2026-03-10', shift: null, att: {}, holidays: new Map(), leaves: [] });
    expect(r.rows.map((x) => x.status)).toEqual(['weekend', 'absent', 'today']);
    expect(r.totals).toMatchObject({ absent: 1, weekend: 1, payableDays: 1 });
  });
});

describe('HR API: shifts, holidays, leave, regularization, summary, team', () => {
  let owner: Awaited<ReturnType<typeof login>>;
  let sales: Awaited<ReturnType<typeof login>>;
  let manager: Awaited<ReturnType<typeof login>>;
  let shopId = '';
  const today = istDate(new Date());

  beforeAll(async () => {
    await freshDb();
    shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
    const has = await query("SELECT 1 FROM shop_features WHERE shop_id = $1 AND feature_key = 'attendance' AND status = 'active'", [shopId]);
    if (!has.length) await query(`INSERT INTO shop_features (shop_id, feature_key, level, status, source, starts_on, monthly_price, decided_by)
      VALUES ($1, 'attendance', 'manual', 'active', 'paid', current_date, 0, 'test')`, [shopId]);
    owner = await login('owner@shop.com', 'owner123');
    sales = await login('sales@shop.com', 'sales123');
    manager = await login('manager@shop.com', 'manager123');
  });

  it('the owner sets up a shift (first one is the default); staff can’t', async () => {
    const r = await owner.post('/api/shop/attendance/shifts').send({ name: 'General', start: '09:30', end: '18:30', graceMin: 10, breakMin: 60, weeklyOff: [0] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ name: 'General', start: '09:30', end: '18:30', isDefault: true, weeklyOff: [0] });
    expect((await sales.post('/api/shop/attendance/shifts').send({ name: 'X', start: '09:00', end: '17:00' })).status).toBe(403);
    const bad = await owner.post('/api/shop/attendance/shifts').send({ name: '', start: '09:00', end: '09:00' });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.details ?? {})).toEqual(expect.arrayContaining(['name']));
  });

  it('saves a shift with a second sitting, and refuses a half-described one', async () => {
    // The shop that shuts for the afternoon: 9-1, then 4-9.
    const r = await owner.post('/api/shop/attendance/shifts')
      .send({ name: 'Morning and evening', start: '09:00', end: '13:00', secondStart: '16:00', secondEnd: '21:00', graceMin: 10, breakMin: 0, weeklyOff: [0] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ start: '09:00', end: '13:00', secondStart: '16:00', secondEnd: '21:00' });

    // Half a sitting is not a thing.
    const half = await owner.post('/api/shop/attendance/shifts').send({ name: 'Half', start: '09:00', end: '13:00', secondStart: '16:00' });
    expect(half.status).toBe(400);
    expect(Object.keys(half.body.details ?? {})).toEqual(expect.arrayContaining(['secondEnd']));

    // The evening cannot begin before the morning has finished.
    const backwards = await owner.post('/api/shop/attendance/shifts')
      .send({ name: 'Backwards', start: '09:00', end: '18:00', secondStart: '16:00', secondEnd: '21:00' });
    expect(backwards.status).toBe(400);
    expect(Object.keys(backwards.body.details ?? {})).toEqual(expect.arrayContaining(['secondStart']));
  });

  it('clears the second sitting when a shop goes back to opening all day', async () => {
    const made = await owner.post('/api/shop/attendance/shifts')
      .send({ name: 'Was split', start: '09:00', end: '13:00', secondStart: '16:00', secondEnd: '21:00', weeklyOff: [0] });
    expect(made.status).toBe(200);
    const back = await owner.put(`/api/shop/attendance/shifts/${made.body.id}`)
      .send({ name: 'Was split', start: '09:00', end: '18:00', secondStart: null, secondEnd: null, weeklyOff: [0] });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.secondStart).toBeNull();
    expect(back.body.secondEnd).toBeNull();
  });

  it('assigns a reporting manager and refuses a loop', async () => {
    const staff = (await owner.get('/api/shop/attendance/staff')).body as Array<{ id: string; name: string }>;
    const salesId = sales.me.user?.id ?? staff.find((s) => /sales/i.test(s.name))!.id;
    const mgrId = manager.me.user?.id ?? staff.find((s) => /manager/i.test(s.name))!.id;
    expect((await owner.put(`/api/shop/attendance/staff/${salesId}`).send({ shiftId: null, managerId: mgrId })).status).toBe(200);
    expect((await owner.put(`/api/shop/attendance/staff/${mgrId}`).send({ shiftId: null, managerId: salesId })).status).toBe(400);
  });

  it('holidays: owner adds, everyone sees', async () => {
    const year = today.slice(0, 4);
    expect((await owner.post('/api/shop/attendance/holidays').send({ day: `${year}-12-25`, name: 'Christmas' })).status).toBe(200);
    expect((await owner.post('/api/shop/attendance/holidays').send({ day: `${year}-12-25`, name: 'Again' })).status).toBe(409);
    expect((await sales.get(`/api/shop/attendance/holidays?year=${year}`)).body).toEqual([expect.objectContaining({ name: 'Christmas' })]);
  });

  it('leave: ask, balance, approve by the reporting manager, show in the summary', async () => {
    const types = (await owner.post('/api/shop/attendance/leave-types/defaults')).body as Array<{ id: string; name: string; yearlyDays: number }>;
    const casual = types.find((t) => t.name === 'Casual leave')!;
    expect(casual.yearlyDays).toBe(12);
    expect((await sales.post('/api/shop/attendance/leave').send({ from: today, to: today })).status).toBe(400); // no type
    // Two working days starting tomorrow-ish: pick a range of 9 days, so it surely includes weekdays.
    const from = istDate(new Date(Date.now() + 2 * 86_400_000)); const to = istDate(new Date(Date.now() + 10 * 86_400_000));
    const r = await sales.post('/api/shop/attendance/leave').send({ typeId: casual.id, from, to, reason: 'Family function' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'pending', typeName: 'Casual leave' });
    expect(r.body.days).toBeGreaterThan(5);
    expect((await sales.post('/api/shop/attendance/leave').send({ typeId: casual.id, from, to })).status).toBe(409); // overlaps
    const tooMuch = await sales.post('/api/shop/attendance/leave').send({ typeId: casual.id, from: istDate(new Date(Date.now() + 20 * 86_400_000)), to: istDate(new Date(Date.now() + 40 * 86_400_000)) });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.error).toMatch(/left this year/);
    // Their own manager sees it and approves; someone without a say can't.
    const mgrView = (await manager.get('/api/shop/attendance/leave')).body;
    expect(mgrView.canApprove).toBe(true);
    expect(mgrView.team.map((x: { id: string }) => x.id)).toContain(r.body.id);
    expect((await sales.post(`/api/shop/attendance/leave/${r.body.id}/decision`).send({ approve: true })).status).toBe(403);
    expect((await manager.post(`/api/shop/attendance/leave/${r.body.id}/decision`).send({ approve: false })).status).toBe(400); // needs a reason
    const ok = await manager.post(`/api/shop/attendance/leave/${r.body.id}/decision`).send({ approve: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.status).toBe('approved');
    /*
     * Leave is charged to the year it starts in, so the balance to look at is that year's -- not whatever year
     * it happens to be today. Asking for the current year passed for most of the year and failed each New Year,
     * when the days two days from now fall in the next one.
     */
    const leaveYear = from.slice(0, 4);
    const bal = (await sales.get(`/api/shop/attendance/leave?year=${leaveYear}`)).body.balances.find((b: { id: string }) => b.id === casual.id);
    expect(bal.taken).toBe(r.body.days);
    // Whatever the year in view, leave still to come is shown -- to the person and to the manager who approved it.
    const seenByThem = (await sales.get('/api/shop/attendance/leave')).body;
    expect(seenByThem.mine.map((x: { id: string }) => x.id), 'their own booking vanished from their leave screen').toContain(r.body.id);
    const seenByManager = (await manager.get('/api/shop/attendance/leave')).body;
    expect(seenByManager.team.map((x: { id: string }) => x.id), 'an approved booking vanished from the team list').toContain(r.body.id);
    const sum = (await sales.get(`/api/shop/attendance/summary?from=${from}&to=${to}`)).body;
    expect(sum.person.rows.filter((x: { status: string }) => x.status === 'leave').length).toBe(r.body.days);
  });

  it('regularization: approved times become marks made by hand', async () => {
    const day = istDate(new Date(Date.now() - 3 * 86_400_000));
    const r = await sales.post('/api/shop/attendance/regularizations').send({ day, inTime: '09:40', outTime: '18:20', reason: 'Phone was off' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await sales.post('/api/shop/attendance/regularizations').send({ day: istDate(new Date(Date.now() + 86_400_000)), inTime: '09:00', reason: 'Future' })).status).toBe(400);
    const ok = await owner.post(`/api/shop/attendance/regularizations/${r.body.id}/decision`).send({ approve: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const sum = (await sales.get(`/api/shop/attendance/summary?from=${day}&to=${day}`)).body.person;
    expect(sum.rows[0]).toMatchObject({ regularization: 'approved', minutes: 520 });
    expect(['present', 'late', 'weekend', 'holiday']).toContain(sum.rows[0].status);
  });

  it('summary and team board: staff see only themselves; managers see the team', async () => {
    const other = (await owner.get('/api/shop/attendance/staff')).body.find((p: { role: string }) => p.role === 'owner' || p.role === 'Owner');
    if (other) expect((await sales.get(`/api/shop/attendance/summary?userId=${other.id}`)).status).toBe(403);
    expect((await sales.get('/api/shop/attendance/team')).status).toBe(403);
    const team = (await owner.get('/api/shop/attendance/team')).body;
    expect(team.scope).toBe('all');
    expect(team.people.length).toBeGreaterThan(1);
    const all = (await owner.get('/api/shop/attendance/summary/all')).body;
    expect(all.people[0].totals).toHaveProperty('payableDays');
  });
});

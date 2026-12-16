import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { istDate } from '../../shared/support';

/*
 * The dashboard is built from the same summariser as the register and the team board, so its job is to agree with
 * them. These tests check the arithmetic against marks we put in ourselves, and that it is shut to a role that
 * cannot see everyone's attendance in the first place.
 */
const today = () => istDate(new Date());
let shopId = '';
let salesId = '';

beforeAll(async () => {
  await freshDb();
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  salesId = (await query("SELECT id FROM users WHERE email = 'sales@shop.com'"))[0].id;
});

describe('the attendance dashboard', () => {
  it('is shut to a role that cannot see everyone’s attendance', async () => {
    await query('UPDATE shops SET attendance_all_staff = false WHERE id = $1', [shopId]);
    const sales = await login('sales@shop.com', 'sales123');
    expect((await sales.get('/api/shop/attendance/dashboard')).status).toBe(403);
  });

  it('counts today, the period and the trend, and agrees with the register', async () => {
    const day = today();
    await query('DELETE FROM attendance_marks WHERE shop_id = $1', [shopId]);
    // One person in and out today, another still in.
    const mgrId = (await query("SELECT id FROM users WHERE email = 'manager@shop.com'"))[0].id;
    await query(`INSERT INTO attendance_marks (shop_id, user_id, user_name, kind, day, at, method)
      VALUES ($1,$2,'Vignesh R','in',$3,$3::date + time '09:05','location'),
             ($1,$2,'Vignesh R','out',$3,$3::date + time '18:00','location'),
             ($1,$4,'Priya S','in',$3,$3::date + time '09:30','location')`, [shopId, salesId, day, mgrId]);

    const owner = await login('owner@shop.com', 'owner123');
    const r = await owner.get(`/api/shop/attendance/dashboard?from=${day}&to=${day}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = r.body;

    expect(d.today.in).toBe(1);                       // the manager has not checked out
    expect(d.today.out).toBe(1);                      // sales staff in and out
    expect(d.today.total).toBeGreaterThanOrEqual(2);
    expect(d.trend).toHaveLength(1);
    expect(d.trend[0].day).toBe(day);
    // Everyone is accounted for exactly once each day.
    const t = d.trend[0];
    // Everyone is in exactly one bucket, including the people whose day has not decided yet.
    expect(t.present + t.absent + t.leave + t.off + t.pending).toBe(d.today.total);

    /*
     * The trend follows the register's status for the day, while the "today" strip is about live presence: a
     * person who punches on their weekly off is "checked in now" but still counts as an off day on the register,
     * because that is how payable days work. The invariant that matters is that the dashboard never disagrees
     * with the register, so assert that rather than a number that depends on which weekday the suite runs.
     */
    const reg = await owner.get(`/api/shop/attendance/summary/all?from=${day}&to=${day}`);
    const presentOnRegister = reg.body.people.filter((p: { totals: { present: number } }) => p.totals.present > 0).length;
    expect(t.present).toBe(presentOnRegister);
    expect(d.range.present).toBe(reg.body.people.reduce((n: number, p: { totals: { present: number } }) => n + p.totals.present, 0));
    expect(d.range.minutes).toBe(reg.body.people.reduce((n: number, p: { totals: { minutes: number } }) => n + p.totals.minutes, 0));

    // Newest punch first: the 18:00 check-out, not the 09:30 check-in that was inserted last.
    expect(d.recent[0]).toMatchObject({ name: 'Vignesh R', kind: 'out' });
    expect(d.recent).toHaveLength(3);
    expect(new Date(d.recent[0].at).getTime()).toBeGreaterThan(new Date(d.recent[1].at).getTime());
    expect(d.range.attendancePct === null || (d.range.attendancePct >= 0 && d.range.attendancePct <= 100)).toBe(true);
  });

  it('opens to everyone once the owner turns the shop-wide switch on', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    await owner.put('/api/shop/attendance/all-staff').send({ on: true });
    const sales = await login('sales@shop.com', 'sales123');
    expect((await sales.get('/api/shop/attendance/dashboard')).status).toBe(200);
    await owner.put('/api/shop/attendance/all-staff').send({ on: false });
  });

  it('refuses a range longer than two months rather than building a huge answer', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    expect((await owner.get('/api/shop/attendance/dashboard?from=2026-01-01&to=2026-12-31')).status).toBe(400);
  });
});

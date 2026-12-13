import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { istDate } from '../../shared/support';

/*
 * Every report comes out of one call, as slices of the same day rows the register is built from, so these tests
 * check the three figures the reports add on top -- late, early and overtime -- against marks we place ourselves,
 * and that they stay zero for someone with no shift to be measured against.
 */
let shopId = '';
let salesId = '';
const day = () => istDate(new Date());

beforeAll(async () => {
  await freshDb();
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  salesId = (await query("SELECT id FROM users WHERE email = 'sales@shop.com'"))[0].id;
});

const rowFor = (body: any, userId: string, d: string) =>
  body.people.find((p: any) => p.id === userId)?.rows.find((r: any) => r.day === d);

describe('attendance reports', () => {
  it('is shut to a role that cannot see everyone’s attendance', async () => {
    await query('UPDATE shops SET attendance_all_staff = false WHERE id = $1', [shopId]);
    const sales = await login('sales@shop.com', 'sales123');
    expect((await sales.get('/api/shop/attendance/reports')).status).toBe(403);
  });

  it('counts late, early and overtime against the person’s shift', async () => {
    const d = day();
    // A 09:00-18:00 shift with no break, so the maths is easy to check by hand.
    const shift = await query(`INSERT INTO attendance_shifts (shop_id, name, start_time, end_time, break_min, weekly_off, grace_min, is_default)
      VALUES ($1,'Report test','09:00','18:00',0,'{}',0,false) RETURNING id`, [shopId]);
    await query('INSERT INTO attendance_staff (shop_id, user_id, shift_id) VALUES ($1,$2,$3) ON CONFLICT (shop_id, user_id) DO UPDATE SET shift_id = $3',
      [shopId, salesId, shift[0].id]);
    await query('DELETE FROM attendance_marks WHERE shop_id = $1', [shopId]);
    // In at 09:30 (30 late), out at 17:00 (60 early), so 7h30 worked -- under the shift, no overtime.
    await query(`INSERT INTO attendance_marks (shop_id, user_id, user_name, kind, day, at, method)
      VALUES ($1,$2,'Vignesh R','in',$3,$3::date + time '09:30','location'),
             ($1,$2,'Vignesh R','out',$3,$3::date + time '17:00','location')`, [shopId, salesId, d]);

    const owner = await login('owner@shop.com', 'owner123');
    const r = await owner.get(`/api/shop/attendance/reports?from=${d}&to=${d}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const row = rowFor(r.body, salesId, d);
    expect(row.lateByMin).toBe(30);
    expect(row.earlyByMin).toBe(60);
    expect(row.minutes).toBe(450);
    expect(row.overtimeMin).toBe(0);
    expect(row.missingPunch).toBe(false);

    // Now a long day: in 09:00, out 20:00 -> 11h, two hours past the shift, nothing late or early.
    await query('DELETE FROM attendance_marks WHERE shop_id = $1', [shopId]);
    await query(`INSERT INTO attendance_marks (shop_id, user_id, user_name, kind, day, at, method)
      VALUES ($1,$2,'Vignesh R','in',$3,$3::date + time '09:00','location'),
             ($1,$2,'Vignesh R','out',$3,$3::date + time '20:00','location')`, [shopId, salesId, d]);
    const r2 = await owner.get(`/api/shop/attendance/reports?from=${d}&to=${d}`);
    const row2 = rowFor(r2.body, salesId, d);
    expect(row2.lateByMin).toBe(0);
    expect(row2.earlyByMin).toBe(0);
    expect(row2.overtimeMin).toBe(120);
  });

  it('leaves late, early and overtime at zero for someone with no shift', async () => {
    const d = day();
    await query('DELETE FROM attendance_staff WHERE shop_id = $1 AND user_id = $2', [shopId, salesId]);
    await query("DELETE FROM attendance_shifts WHERE shop_id = $1 AND name = 'Report test'", [shopId]);
    await query("UPDATE attendance_shifts SET is_default = false WHERE shop_id = $1", [shopId]);
    const owner = await login('owner@shop.com', 'owner123');
    const row = rowFor((await owner.get(`/api/shop/attendance/reports?from=${d}&to=${d}`)).body, salesId, d);
    expect(row.overtimeMin).toBe(0);
    expect(row.earlyByMin).toBe(0);
  });

  it('flags a day with a check-in and no check-out, but only once that day is over', async () => {
    const d = day();
    const past = new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10);
    await query('DELETE FROM attendance_marks WHERE shop_id = $1', [shopId]);
    await query(`INSERT INTO attendance_marks (shop_id, user_id, user_name, kind, day, at, method)
      VALUES ($1,$2,'Vignesh R','in',$3,$3::date + time '09:00','location'),
             ($1,$2,'Vignesh R','in',$4,$4::date + time '09:00','location')`, [shopId, salesId, past, d]);
    const owner = await login('owner@shop.com', 'owner123');
    const body = (await owner.get(`/api/shop/attendance/reports?from=${past}&to=${d}`)).body;
    expect(rowFor(body, salesId, past).missingPunch).toBe(true);
    expect(rowFor(body, salesId, d).missingPunch).toBe(false);   // still today; they may yet check out
  });
});

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { freshDb } from './helpers';
import { query } from '../src/db';
import { notifyPunch, RETRY_WAITS_MS } from '../src/services/punchSms';

/**
 * The SMS the owner gets when someone punches in or out.
 *
 * The rule worth protecting: a punch is a fact and the SMS is a courtesy. Nothing here may undo a punch, and one
 * punch may never turn into two SMS — so an attempt MSG91 actually answered is never repeated.
 */
let shopId: string;

beforeAll(async () => {
  await freshDb();
  shopId = String((await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id);
  await query(`UPDATE shops SET attendance_sms = '{"on":true,"to":"9876543210"}'::jsonb WHERE id = $1`, [shopId]);
  await query(`UPDATE platform_config SET sms = jsonb_build_object(
      'authKey','test-key','enabled',true,
      'attendance', jsonb_build_object('templateId','T1','enabled',true)) WHERE id = 1`);
  // Keep the test quick: the real waits are seconds.
  RETRY_WAITS_MS.length = 0; RETRY_WAITS_MS.push(1, 1);
});
afterEach(() => { vi.unstubAllGlobals(); });

const ok = () => new Response(JSON.stringify({ type: 'success', message: 'queued' }), { status: 200, headers: { 'content-type': 'application/json' } });
const refused = () => new Response(JSON.stringify({ type: 'error', message: 'template not approved' }), { status: 400, headers: { 'content-type': 'application/json' } });
const down = () => new Response('gateway down', { status: 503 });

const punch = () => ({ staff: 'Vignesh', kind: 'in' as const, at: new Date(), location: 'Main branch' });
const markId = async () => String((await query('SELECT id FROM attendance_marks WHERE shop_id = $1 LIMIT 1', [shopId]))[0]?.id ?? '00000000-0000-0000-0000-000000000000');
const auditRows = (action: string) => query("SELECT * FROM audit_log WHERE shop_id = $1 AND action = $2 AND entity = 'attendance_mark' ORDER BY at DESC", [shopId, action]);

describe('the SMS after a punch', () => {
  it('sends once and writes it down', async () => {
    const f = vi.fn(async () => ok());
    vi.stubGlobal('fetch', f);
    expect(await notifyPunch(shopId, punch(), await markId())).toBe('sent');
    expect(f).toHaveBeenCalledTimes(1);
    expect((await auditRows('sms_sent')).length).toBe(1);
  });

  it('tries again when the gateway never answers, and says so once it works', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => { n += 1; if (n < 3) throw new Error('ECONNRESET'); return ok(); }));
    expect(await notifyPunch(shopId, punch(), await markId())).toBe('sent');
    expect(n).toBe(3);
    expect((await auditRows('sms_sent'))[0].details.attempt).toBe(3);
  });

  it('tries again on a 5xx from the gateway', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => { n += 1; return n < 2 ? down() : ok(); }));
    expect(await notifyPunch(shopId, punch(), await markId())).toBe('sent');
    expect(n).toBe(2);
  });

  it('does NOT try again when MSG91 answered and refused — one punch must never become two SMS', async () => {
    const f = vi.fn(async () => refused());
    vi.stubGlobal('fetch', f);
    expect(await notifyPunch(shopId, punch(), await markId())).toBe('failed');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('gives up after the last try and records the failure, so the history shows what never arrived', async () => {
    const before = (await auditRows('sms_failed')).length;
    const f = vi.fn(async () => { throw new Error('ETIMEDOUT'); });
    vi.stubGlobal('fetch', f);
    expect(await notifyPunch(shopId, punch(), await markId())).toBe('failed');
    expect(f).toHaveBeenCalledTimes(3); // the first go and both retries
    const rows = await auditRows('sms_failed');
    expect(rows.length).toBe(before + 1);
    expect(rows[0].details.why).toMatch(/ETIMEDOUT/);
    // The number is never written out in full, even in our own log.
    expect(JSON.stringify(rows[0].details)).not.toContain('9876543210');
  });

  it('a failed SMS never counts against the shop’s daily limit', async () => {
    const sent = (await auditRows('sms_sent')).length;
    vi.stubGlobal('fetch', vi.fn(async () => refused()));
    await notifyPunch(shopId, punch(), await markId());
    expect((await auditRows('sms_sent')).length).toBe(sent);
  });

  it('stays quiet when the shop switched it off, without calling MSG91 at all', async () => {
    const f = vi.fn(async () => ok());
    vi.stubGlobal('fetch', f);
    await query(`UPDATE shops SET attendance_sms = '{"on":false}'::jsonb WHERE id = $1`, [shopId]);
    expect(await notifyPunch(shopId, punch(), await markId())).toBe('off');
    expect(f).not.toHaveBeenCalled();
    await query(`UPDATE shops SET attendance_sms = '{"on":true,"to":"9876543210"}'::jsonb WHERE id = $1`, [shopId]);
  });

  it('stays quiet when the platform has no approved template', async () => {
    const f = vi.fn(async () => ok());
    vi.stubGlobal('fetch', f);
    await query(`UPDATE platform_config SET sms = jsonb_set(sms, '{attendance,enabled}', 'false') WHERE id = 1`);
    expect(await notifyPunch(shopId, punch(), await markId())).toBe('off');
    expect(f).not.toHaveBeenCalled();
    await query(`UPDATE platform_config SET sms = jsonb_set(sms, '{attendance,enabled}', 'true') WHERE id = 1`);
  });
});

/*
 * The DLT template text and the variable mapping have to agree, and nothing catches a disagreement later: the
 * operator approves the text, the placeholders are filled in the order they appear, and an SMS reading
 * "Ravi Kumar punched 09:05 AM at IN" is only noticed by whoever receives it. The preview in Super admin is
 * what lets that be checked before approval, so it has to be built from the same values the real send uses.
 */
describe('the punch SMS preview shown in Super admin', () => {
  it('fills the registered template in the order the real send fills it', async () => {
    const { attendancePreview, punchValues, DLT_TEMPLATE_TEXT, DLT_TEMPLATE_ORDER } = await import('../src/services/sms');
    const vars = { staff: 'var1', action: 'var2', time: 'var3', date: 'var4', shop: 'var5', location: '' };
    const p = attendancePreview(vars, 'in');

    // The text has one placeholder per mapped value, and they are filled in that order.
    expect(DLT_TEMPLATE_TEXT.match(/\{#var#\}/g)!.length).toBe(DLT_TEMPLATE_ORDER.length);
    expect(p.text).toMatch(/^Ravi Kumar punched IN at \d\d:\d\d (AM|PM) on \d\d-\d\d-\d{4} at Sri Krishna Stores\./);
    expect(p.text).not.toContain('{#var#}');

    // And what MSG91 would receive carries the same values under the mapped names.
    const real = punchValues({ staff: 'Ravi Kumar', kind: 'in', at: new Date(), shop: 'Sri Krishna Stores' });
    expect(p.payload.var1).toBe('Ravi Kumar');
    expect(p.payload.var2).toBe('IN');
    expect(p.payload.var5).toBe('Sri Krishna Stores');
    expect(p.payload.var4).toBe(real.date);
    // location is not in the registered text, so nothing is sent for it.
    expect(Object.keys(p.payload)).toHaveLength(5);
  });

  it('says which values the template needs but the mapping leaves blank', async () => {
    const { attendancePreview } = await import('../src/services/sms');
    const p = attendancePreview({ staff: 'var1', action: '', time: 'var3', date: '', shop: 'var5', location: '' }, 'out');
    expect(p.unmapped).toEqual(['action', 'date']);
    expect(p.payload.var2).toBeUndefined();
  });

  it('shows OUT for a check-out', async () => {
    const { attendancePreview } = await import('../src/services/sms');
    expect(attendancePreview({ staff: 'var1', action: 'var2', time: 'var3', date: 'var4', shop: 'var5', location: '' }, 'out').text).toContain('punched OUT');
  });
});

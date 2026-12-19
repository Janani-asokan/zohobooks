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

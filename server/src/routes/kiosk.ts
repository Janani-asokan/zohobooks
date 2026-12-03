/**
 * The attendance kiosk: the shop's tablet or PC with a USB / Type-C thumb scanner. It is not signed in as anyone;
 * it sends its kiosk key (X-Kiosk-Key), which can only punch staff in and out at its branch and enrol a finger with a
 * code the owner made. Each punch flips the person's state (in → out → in), is saved as a "thumb" mark, and the
 * owner gets an SMS when that is switched on.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { query, withTenant, one } from '../db';
import { rateLimit, sha256 } from '../auth';
import { audit } from '../audit';
import { badRequest, conflict, h, HttpError, notFound, parse } from '../http';
import { loadEntitlements } from '../services/features';
import { notifyPunch } from '../services/punchSms';
import { istDate } from '../../../shared/support';

export const kioskRouter = Router();

/* Enrol codes: made by the owner in the app, typed on the kiosk; one use, 15 minutes. */
const codes = new Map<string, { shopId: string; userId: string; finger: string; until: number }>();
export function newEnrolCode(shopId: string, userId: string, finger: string) {
  for (const [k, v] of codes) if (v.until < Date.now()) codes.delete(k);
  let code: string;
  do code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'); while (codes.has(code));
  codes.set(code, { shopId, userId, finger, until: Date.now() + 15 * 60_000 });
  return code;
}

interface Kiosk { id: string; shop_id: string; branch_id: string | null; label: string; shop: string; branch: string | null }

async function kioskOf(req: Request): Promise<Kiosk> {
  const key = String(req.headers['x-kiosk-key'] ?? '');
  if (!/^ak_[A-Za-z0-9_-]{20,}$/.test(key)) throw new HttpError(401, 'This kiosk isn’t set up. Open the kiosk link from Attendance → Thumb scanner.', 'kiosk_unknown');
  const [k] = await query<Kiosk>(`SELECT k.id, k.shop_id, k.branch_id, k.label, s.name AS shop, b.name AS branch FROM attendance_kiosks k
      JOIN shops s ON s.id = k.shop_id LEFT JOIN branches b ON b.id = k.branch_id
      WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND s.active`, [sha256(key)]);
  if (!k) throw new HttpError(401, 'This kiosk was removed or its shop is closed. Ask the owner for a new kiosk link.', 'kiosk_unknown');
  if (!(await loadEntitlements(k.shop_id)).attendance) throw new HttpError(402, 'Staff attendance isn’t active for this shop. The owner can turn it on in Settings → Features.', 'feature_off');
  await query('UPDATE attendance_kiosks SET last_seen_at = now() WHERE id = $1', [k.id]);
  return k;
}

/** Who the kiosk is, and (for scanners that match on the kiosk) the enrolled templates to match against. */
kioskRouter.get('/me', h(async (req, res) => {
  const k = await kioskOf(req);
  const thumbs = await withTenant(k.shop_id, (db) => db.query(`SELECT t.id, t.scanner_id, t.template, u.name FROM attendance_thumbs t JOIN users u ON u.id = t.user_id
      WHERE t.shop_id = $1 AND t.removed_at IS NULL AND u.active`, [k.shop_id]));
  res.json({
    label: k.label, shop: k.shop, branch: k.branch, enrolled: thumbs.rows.length,
    templates: thumbs.rows.filter((t) => t.template).map((t) => ({ thumbId: t.id, template: Buffer.from(t.template).toString('base64') })),
  });
}));

/** A finger on the scanner: punch that person in, or out if they are in. */
kioskRouter.post('/punch', rateLimit('kiosk-punch', 120, 60_000), h(async (req, res) => {
  const k = await kioskOf(req);
  const b = parse(z.object({ scannerId: z.string().trim().max(40).optional(), thumbId: z.string().uuid().optional() }), req.body);
  if (!b.scannerId && !b.thumbId) throw badRequest('No finger was read. Try again.');
  const out = await withTenant(k.shop_id, async (db) => {
    const t = await one(db, `SELECT t.id, u.id AS user_id, u.name, u.active FROM attendance_thumbs t JOIN users u ON u.id = t.user_id
        WHERE t.shop_id = $1 AND t.removed_at IS NULL AND ${b.thumbId ? 't.id = $2' : 't.scanner_id = $2'}`, [k.shop_id, b.thumbId ?? b.scannerId]);
    if (!t) throw new HttpError(404, 'This finger isn’t registered. Ask the owner to add it in Attendance → Thumb scanner.', 'thumb_unknown');
    if (!t.active) throw new HttpError(403, `${t.name}’s login is switched off.`, 'user_inactive');
    const day = istDate(new Date());
    const last = await one(db, 'SELECT kind, at FROM attendance_marks WHERE shop_id = $1 AND user_id = $2 AND day = $3 ORDER BY at DESC LIMIT 1', [k.shop_id, t.user_id, day]);
    // A second touch within a minute is the same punch, not a check-out.
    if (last && Date.now() - new Date(last.at).getTime() < 60_000) throw conflict(`${t.name}, you’re already punched ${last.kind === 'in' ? 'in' : 'out'}.`);
    const kind: 'in' | 'out' = last?.kind === 'in' ? 'out' : 'in';
    const row = await one(db, `INSERT INTO attendance_marks (shop_id, user_id, user_name, branch_id, kind, day, method, kiosk_id, note)
        VALUES ($1,$2,$3,$4,$5,$6,'thumb',$7,$8) RETURNING id, at`, [k.shop_id, t.user_id, t.name, k.branch_id, kind, day, k.id, `Thumb scanner: ${k.label}`]);
    await audit(db, null, k.shop_id, 'create', 'attendance_mark', row!.id, { kind, method: 'thumb', kiosk: k.label, for: t.name });
    return { markId: row!.id as string, name: t.name as string, kind, at: row!.at as Date };
  });
  setTimeout(() => { void notifyPunch(k.shop_id, { staff: out.name, kind: out.kind, at: new Date(out.at), location: k.branch ?? undefined }, out.markId); }, 0);
  res.json({ name: out.name, kind: out.kind, at: out.at });
}));

/** Enrol a finger on the kiosk with the owner's code: the scanner's ID for it, or its template. */
kioskRouter.post('/enrol', rateLimit('kiosk-enrol', 20, 15 * 60_000), h(async (req, res) => {
  const k = await kioskOf(req);
  const b = parse(z.object({
    code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the owner'),
    scannerId: z.string().trim().regex(/^[A-Za-z0-9_-]{1,40}$/).optional(),
    template: z.string().max(20_000).optional(),
  }), req.body);
  const c = codes.get(b.code);
  if (!c || c.until < Date.now() || c.shopId !== k.shop_id) throw new HttpError(400, 'That code isn’t right or has expired. Ask the owner for a new one.', 'code_wrong');
  if (!b.scannerId && !b.template) throw badRequest('No finger was read. Try again.');
  const template = b.template ? Buffer.from(b.template, 'base64') : null;
  if (template && (template.length < 50 || template.length > 10_000)) throw badRequest('The scanner didn’t read the finger well. Try again.');
  codes.delete(b.code);
  const out = await withTenant(k.shop_id, async (db) => {
    const u = await one(db, 'SELECT id, name FROM users WHERE shop_id = $1 AND id = $2 AND active', [k.shop_id, c.userId]);
    if (!u) throw notFound('Staff member');
    const scannerId = b.scannerId ?? `T${crypto.randomInt(100000, 999999)}`;
    if (await one(db, 'SELECT 1 FROM attendance_thumbs WHERE shop_id = $1 AND scanner_id = $2 AND removed_at IS NULL', [k.shop_id, scannerId])) throw conflict('That finger is already registered to someone.');
    const row = await one(db, 'INSERT INTO attendance_thumbs (shop_id, user_id, scanner_id, finger, template) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [k.shop_id, u.id, scannerId, c.finger, template]);
    await audit(db, null, k.shop_id, 'create', 'attendance_thumb', row!.id, { for: u.name, kiosk: k.label });
    return { name: u.name as string };
  });
  res.json(out);
}));

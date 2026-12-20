/**
 * The attendance kiosk: the shop's tablet or PC with a USB / Type-C thumb scanner. It is not signed in as anyone;
 * it sends its kiosk key (X-Kiosk-Key), which can only punch staff in and out at its branch and enrol a finger with a
 * code the owner made. Each punch flips the person's state (in → out → in), is saved as a "thumb" mark, and the
 * owner gets an SMS when that is switched on.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { query, withTenant, one, many, type Db } from '../db';
import { rateLimit, sha256 } from '../auth';
import { audit } from '../audit';
import { badRequest, conflict, h, HttpError, notFound, parse } from '../http';
import { notifyPunch } from '../services/punchSms';
import { istDate } from '../../../shared/support';
import { openTemplate, sealTemplate } from '../services/biometric';
import { punchTime, lateNote, debounceSeconds } from '../services/punchTime';
import { pairConnector } from '../services/connector';

export const kioskRouter = Router();

/* Enrol codes: made by the owner in the app, typed on the kiosk; one use, 15 minutes. They are kept in the
 * database, not in memory, so a restart or a deploy between making the code and typing it does not lose it. */
export async function newEnrolCode(db: Db, shopId: string, userId: string, finger: string) {
  await db.query('DELETE FROM attendance_enrol_codes WHERE shop_id = $1 AND (expires_at < now() OR user_id = $2)', [shopId, userId]);
  for (let tries = 0; tries < 20; tries++) {
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const r = await db.query(`INSERT INTO attendance_enrol_codes (code, shop_id, user_id, finger, expires_at)
        VALUES ($1,$2,$3,$4, now() + interval '15 minutes') ON CONFLICT (code) DO NOTHING RETURNING code`, [code, shopId, userId, finger]);
    if (r.rowCount) return code;
  }
  throw new HttpError(503, 'Could not make a code just now. Try again.', 'code_busy');
}

/** Minutes worked today: each "in" paired with the "out" after it, an open "in" counted up to now. */
function workedMinutes(marks: Array<{ kind: string; at: Date }>) {
  let total = 0;
  let since: Date | null = null;
  for (const m of marks) {
    if (m.kind === 'in') since ??= new Date(m.at);
    else if (since) { total += (new Date(m.at).getTime() - since.getTime()) / 60_000; since = null; }
  }
  if (since) total += (Date.now() - since.getTime()) / 60_000;
  return Math.max(0, Math.round(total));
}

interface Kiosk { id: string; shop_id: string; branch_id: string | null; label: string; shop: string; branch: string | null }

async function kioskOf(req: Request): Promise<Kiosk> {
  const key = String(req.headers['x-kiosk-key'] ?? '');
  if (!/^ak_[A-Za-z0-9_-]{20,}$/.test(key)) throw new HttpError(401, 'This kiosk isn’t set up. Open the kiosk link from Attendance → Thumb scanner.', 'kiosk_unknown');
  const [k] = await query<Kiosk>(`SELECT k.id, k.shop_id, k.branch_id, k.label, s.name AS shop, b.name AS branch FROM attendance_kiosks k
      JOIN shops s ON s.id = k.shop_id LEFT JOIN branches b ON b.id = k.branch_id
      WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND s.active`, [sha256(key)]);
  if (!k) throw new HttpError(401, 'This kiosk was removed or its shop is closed. Ask the owner for a new kiosk link.', 'kiosk_unknown');
  await query('UPDATE attendance_kiosks SET last_seen_at = now() WHERE id = $1', [k.id]);
  return k;
}

/**
 * Pairing a scanner computer. The Corpus360 connector on that computer posts the six-digit code the owner made
 * and is handed its connector id and signing secret, once. It lives on the kiosk router because, like a kiosk,
 * the caller is a machine in the shop rather than a signed-in person — but it needs no kiosk key, because the
 * code IS the proof, is good for one use and expires in fifteen minutes.
 *
 * The browser must never call this. The secret is what tells a real reading from an invented one, so it stays
 * on the computer with the scanner, in %PROGRAMDATA%, readable only by the service.
 */
kioskRouter.post('/pair', rateLimit('kiosk-pair', 20, 15 * 60_000), h(async (req, res) => {
  const b = parse(z.object({ code: z.string().trim().regex(/^[0-9]{6}$/, 'The pairing code is six digits.') }), req.body);
  const paired = await pairConnector(b.code);
  res.json({ connectorId: paired.connectorId, secret: paired.secret, label: paired.label });
}));

/** Who the kiosk is, and (for scanners that match on the kiosk) the enrolled templates to match against. */
kioskRouter.get('/me', h(async (req, res) => {
  const k = await kioskOf(req);
  // Most-recently-seen first: the same few people punch all day, so the kiosk usually matches on its first try
  // instead of asking the scanner about every enrolled finger in the shop.
  const thumbs = await withTenant(k.shop_id, (db) => db.query(`SELECT t.id, t.scanner_id, t.template, t.template_v, u.name FROM attendance_thumbs t JOIN users u ON u.id = t.user_id
      WHERE t.shop_id = $1 AND t.removed_at IS NULL AND u.active
      ORDER BY (SELECT max(m.at) FROM attendance_marks m WHERE m.shop_id = t.shop_id AND m.user_id = t.user_id) DESC NULLS LAST, u.name`, [k.shop_id]));
  res.json({
    label: k.label, shop: k.shop, branch: k.branch, enrolled: thumbs.rows.length,
    // Unsealed only on the way out to a kiosk that has proved its key, never stored or logged in the clear.
    // A row that will not open (wrong key, altered bytes) is left out rather than breaking everyone else's match.
    // The name rides along so the kiosk can still greet the person by name when the broadband is down and the
    // punch has to be held on the tablet. It shows that name on every punch anyway.
    templates: thumbs.rows
      .map((t) => ({ thumbId: t.id as string, name: t.name as string, template: openTemplate(t.template && Buffer.from(t.template), t.template_v) }))
      .filter((t): t is { thumbId: string; name: string; template: Buffer } => t.template !== null)
      .map((t) => ({ thumbId: t.thumbId, name: t.name, template: t.template.toString('base64') })),
  });
}));

/** A finger on the scanner: punch that person in, or out if they are in. */
kioskRouter.post('/punch', rateLimit('kiosk-punch', 120, 60_000), h(async (req, res) => {
  const k = await kioskOf(req);
  const b = parse(z.object({
    scannerId: z.string().trim().max(40).optional(), thumbId: z.string().uuid().optional(),
    /** This kiosk's own id for the punch, so sending it twice punches the person once. */
    clientRef: z.string().trim().min(8).max(64).optional(),
    /** When the finger was read, for a punch the kiosk held while the broadband was down. */
    madeAt: z.string().datetime().optional(),
  }), req.body);
  if (!b.scannerId && !b.thumbId) throw badRequest('No finger was read. Try again.');
  const when = punchTime(b.madeAt);
  const out = await withTenant(k.shop_id, async (db) => {
    // Already here: the reply was lost, or the kiosk is sending its queue again. Give back the punch we have.
    if (b.clientRef) {
      const had = await one(db, `SELECT m.id, m.user_name, m.kind, m.at, m.day FROM attendance_marks m WHERE m.shop_id = $1 AND m.client_ref = $2`, [k.shop_id, b.clientRef]);
      if (had) {
        const seen = await many(db, 'SELECT kind, at FROM attendance_marks WHERE shop_id = $1 AND user_name = $2 AND day = $3 ORDER BY at', [k.shop_id, had.user_name, had.day]);
        return {
          markId: had.id as string, name: had.user_name as string, kind: had.kind as 'in' | 'out', at: had.at as Date, repeat: true,
          designation: '', department: '', firstIn: seen.find((m) => m.kind === 'in')?.at ?? null,
          workedMin: workedMinutes(seen as Array<{ kind: string; at: Date }>), punches: seen.length,
        };
      }
    }
    const t = await one(db, `SELECT t.id, u.id AS user_id, u.name, u.active FROM attendance_thumbs t JOIN users u ON u.id = t.user_id
        WHERE t.shop_id = $1 AND t.removed_at IS NULL AND ${b.thumbId ? 't.id = $2' : 't.scanner_id = $2'}`, [k.shop_id, b.thumbId ?? b.scannerId]);
    if (!t) throw new HttpError(404, 'This finger isn’t registered. Ask the owner to add it in Attendance → Thumb scanner.', 'thumb_unknown');
    if (!t.active) throw new HttpError(403, `${t.name}’s login is switched off.`, 'user_inactive');
    // A held punch belongs to the day the finger was read on, and follows that day's earlier punches, so a queue
    // sent in order still reads in order.
    const day = istDate(when.at);
    const last = await one(db, 'SELECT kind, at FROM attendance_marks WHERE shop_id = $1 AND user_id = $2 AND day = $3 AND at <= $4 ORDER BY at DESC LIMIT 1', [k.shop_id, t.user_id, day, when.at]);
    // A second touch inside the shop's own window is the same punch, not a check-out. A finger left on the
    // glass reads several times a second, so without this the first person to linger punches straight out again.
    const gap = await debounceSeconds(db, k.shop_id);
    if (last && gap > 0 && when.at.getTime() - new Date(last.at).getTime() < gap * 1000) {
      throw conflict(`${t.name}, you’re already punched ${last.kind === 'in' ? 'in' : 'out'}.`);
    }
    const kind: 'in' | 'out' = last?.kind === 'in' ? 'out' : 'in';
    const note = [`Thumb scanner: ${k.label}`, lateNote(when)].filter(Boolean).join(' · ');
    const row = await one(db, `INSERT INTO attendance_marks (shop_id, user_id, user_name, branch_id, kind, day, at, method, kiosk_id, note, client_ref, late_sync, sent_at, rd_verified)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'thumb',$8,$9,$10,$11, CASE WHEN $11 THEN now() END, true) RETURNING id, at`,
    [k.shop_id, t.user_id, t.name, k.branch_id, kind, day, when.at, k.id, note, b.clientRef ?? null, when.late]);
    await audit(db, null, k.shop_id, 'create', 'attendance_mark', row!.id, { kind, method: 'thumb', kiosk: k.label, for: t.name, late: when.late });
    // What the kiosk shows the person: who they are, and where their day stands.
    const who = await one(db, `SELECT p.designation, d.name AS department FROM hr_profiles p
        LEFT JOIN hr_departments d ON d.id = p.department_id WHERE p.shop_id = $1 AND p.user_id = $2`, [k.shop_id, t.user_id]);
    const marks = await many(db, 'SELECT kind, at FROM attendance_marks WHERE shop_id = $1 AND user_id = $2 AND day = $3 ORDER BY at',
      [k.shop_id, t.user_id, day]);
    return {
      markId: row!.id as string, name: t.name as string, kind, at: row!.at as Date, repeat: false,
      designation: (who?.designation as string) || '', department: (who?.department as string) || '',
      firstIn: marks.find((m) => m.kind === 'in')?.at ?? null,
      workedMin: workedMinutes(marks as Array<{ kind: string; at: Date }>),
      punches: marks.length,
    };
  });
  // A punch we had already saved sends no second SMS to the owner.
  if (!out.repeat) setTimeout(() => { void notifyPunch(k.shop_id, { staff: out.name, kind: out.kind, at: new Date(out.at), location: k.branch ?? undefined }, out.markId); }, 0);
  res.json({
    name: out.name, kind: out.kind, at: out.at, designation: out.designation, department: out.department,
    firstIn: out.firstIn, workedMin: out.workedMin, punches: out.punches, late: when.late,
  });
}));

/** Enrol a finger on the kiosk with the owner's code: the scanner's ID for it, or its template. */
kioskRouter.post('/enrol', rateLimit('kiosk-enrol', 20, 15 * 60_000), h(async (req, res) => {
  const k = await kioskOf(req);
  const b = parse(z.object({
    code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the owner'),
    scannerId: z.string().trim().regex(/^[A-Za-z0-9_-]{1,40}$/).optional(),
    template: z.string().max(20_000).optional(),
  }), req.body);
  if (!b.scannerId && !b.template) throw badRequest('No finger was read. Try again.');
  const template = b.template ? Buffer.from(b.template, 'base64') : null;
  if (template && (template.length < 50 || template.length > 10_000)) throw badRequest('The scanner didn’t read the finger well. Try again.');
  const out = await withTenant(k.shop_id, async (db) => {
    // Claimed in one step so the same code can never enrol two fingers, even from two kiosks at once.
    const c = await one(db, `DELETE FROM attendance_enrol_codes WHERE shop_id = $1 AND code = $2 AND expires_at > now()
        RETURNING user_id, finger`, [k.shop_id, b.code]);
    if (!c) throw new HttpError(400, 'That code isn’t right or has expired. Ask the owner for a new one.', 'code_wrong');
    const u = await one(db, 'SELECT id, name FROM users WHERE shop_id = $1 AND id = $2 AND active', [k.shop_id, c.user_id]);
    if (!u) throw notFound('Staff member');
    const scannerId = b.scannerId ?? `T${crypto.randomInt(100000, 999999)}`;
    if (await one(db, 'SELECT 1 FROM attendance_thumbs WHERE shop_id = $1 AND scanner_id = $2 AND removed_at IS NULL', [k.shop_id, scannerId])) throw conflict('That finger is already registered to someone.');
    // Sealed before it ever reaches Postgres. With no key configured sealTemplate throws, and the enrolment fails
    // loudly, rather than a fingerprint being written in the clear.
    const sealed = template ? sealTemplate(template) : null;
    // enrol_group defaults to a fresh uuid: a finger enrolled at the kiosk is one impression, and groups the
    // same way as one registered from the owner's screen.
    const row = await one(db, 'INSERT INTO attendance_thumbs (shop_id, user_id, scanner_id, finger, template, template_v) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [k.shop_id, u.id, scannerId, c.finger, sealed?.blob ?? null, sealed?.version ?? 0]);
    await audit(db, null, k.shop_id, 'create', 'attendance_thumb', row!.id, { for: u.name, kiosk: k.label });
    return { name: u.name as string };
  });
  res.json(out);
}));

import { Router } from 'express';
import { THUMB_CONSENT_STATEMENT, THUMB_NOTICE, THUMB_NOTICE_VERSION } from '../../../../shared/thumbConsent';
import { consentList, purgeDepartedThumbs, recordConsent, requireConsent, withdrawConsent } from '../../services/thumbConsent';
import { z } from 'zod';
import { rateLimit, type UserCtx } from '../../auth';
import { audit } from '../../audit';
import { many, one, type Db } from '../../db';
import { HttpError, badRequest, conflict, forbidden, notFound, parse } from '../../http';
import { istDate } from '../../../../shared/support';
import { attendanceSummary, type Mark } from '../../../../shared/attendance';
import { km } from './field';
import { T, allowed } from './ctx';
import { notifyPunch, attendanceSmsSetting, punchSmsTo } from '../../services/punchSms';
import { attendanceSmsTemplate } from '../../services/sms';
import { randomToken, sha256 } from '../../auth';
import { randomInt, randomUUID } from 'node:crypto';
import { newEnrolCode } from '../kiosk';
import { biometricKeyMalformed, biometricKeyReady, sealTemplate } from '../../services/biometric';
import { punchTime, lateNote, debounceSeconds, workedMinutes } from '../../services/punchTime';
import { checkSignature, newPairCode } from '../../services/connector';
import { openTemplate } from '../../services/biometric';

/*
 * Staff attendance (add-on). Each person checks in and out from their own phone or laptop. What a check-in must
 * carry depends on the shop's level: location always; a selfie from "Selfie + location" up; and at the
 * the finger read on the shop's own scanner when one is used.
 * People with attendance.manage see everyone, mark by hand (recorded as such) and set each branch's location.
 */
export const attendanceRouter = Router();

const today = () => istDate(new Date());
/** Runs after the request's transaction has committed (the SMS must not hold up or roll back a mark). */
export const afterCommit = (fn: () => Promise<unknown>) => { setTimeout(() => { void fn(); }, 0); };
const canManage = (c: UserCtx) => allowed(c, 'attendance.manage');
/**
 * What a check-in must prove in this shop. Attendance comes with every business, so this is the owner's choice in
 * Shifts & setup, not a purchased level: 'manual' asks for location only, 'biometric' adds the person's own
 * fingerprint. The thumb-scanner kiosk works whatever this says.
 */
const level = async (db: Db, shopId: string) =>
  String((await one(db, 'SELECT attendance_method FROM shops WHERE id = $1', [shopId]))?.attendance_method ?? 'manual');
/**
 * Nothing is demanded at the gate but the finger. No level asks for a selfie, and none asks the person to
 * confirm with their device's passkey either: both were steps people got stuck on, and neither proved anything
 * the shop's own fingerprint reader doesn't prove better. 'thumb' means the shop punches on that reader, and
 * then a punch must carry a finger read on it — that is what the owner is turning on.
 * Location is recorded when the device offers it, as it is at every level.
 */
const needs = (lvl: string) => ({ selfie: false, biometric: false, fingerprint: lvl === 'thumb' });
/** The shop punches on a fingerprint reader, so the finger is the proof and nothing else is demanded. */
const thumbOnly = (lvl: string) => lvl === 'thumb';
/** Has this person registered a finger? Without one they cannot punch where the finger is required. */
const hasThumb = async (db: Db, shopId: string, userId: string) =>
  !!(await one(db, 'SELECT 1 FROM attendance_thumbs WHERE shop_id = $1 AND user_id = $2 LIMIT 1', [shopId, userId]));

const markOut = (m: any) => ({
  id: m.id, userId: m.user_id, userName: m.user_name, kind: m.kind, day: typeof m.day === 'string' ? m.day : istDate(m.day), at: m.at,
  lat: m.lat, lng: m.lng, accuracy: m.accuracy_m, distanceM: m.distance_m === null ? null : Math.round(m.distance_m), outside: m.outside,
  hasSelfie: !!m.has_selfie, method: m.method, manual: !!m.marked_by, note: m.note, deviceLabel: m.device_label ?? null,
  /** The device had been holding this punch and sent it when the internet came back. */
  late: !!m.late_sync,
  /*
   * Was the fingerprint actually proved? True only for a punch on the shop's own punch screen or one signed by
   * a paired connector. A 'thumb' or 'rd' method on its own means a scanner was *claimed*, which is not the
   * same thing, so the register and the reports show the badge from this and never from the method alone.
   */
  verified: !!m.rd_verified,
});
const MARK_SQL = `SELECT m.id, m.user_id, m.user_name, m.kind, to_char(m.day, 'YYYY-MM-DD') AS day, m.at, m.lat, m.lng, m.accuracy_m, m.distance_m, m.outside,
    m.selfie IS NOT NULL AS has_selfie, m.method, m.marked_by, m.note, m.late_sync, m.rd_verified, d.label AS device_label
  FROM attendance_marks m LEFT JOIN attendance_devices d ON d.id = m.device_id`;

/** The branch a person works at (their own, else the main one) with its location, when set. */
async function homeBranch(db: Db, shopId: string, userId: string) {
  return one(db, `SELECT b.id, b.name, b.geo_lat, b.geo_lng, b.geo_radius_m FROM branches b
      WHERE b.shop_id = $1 AND b.id = coalesce((SELECT branch_id FROM users WHERE id = $2), (SELECT id FROM branches WHERE shop_id = $1 AND is_primary LIMIT 1))`, [shopId, userId]);
}
const myMarks = (db: Db, c: UserCtx, day: string) => many(db, `${MARK_SQL} WHERE m.shop_id = $1 AND m.user_id = $2 AND m.day = $3 ORDER BY m.at`, [c.shopId, c.id, day]);
const devicesOf = (db: Db, shopId: string, userId: string) =>
  many(db, 'SELECT id, credential_id, label, created_at, last_used_at FROM attendance_devices WHERE shop_id = $1 AND user_id = $2 AND removed_at IS NULL ORDER BY created_at', [shopId, userId]);

/** My attendance today: am I in, my marks, what a check-in needs, and my devices. */
attendanceRouter.get('/attendance/me', T(async (db, req, c) => {
  const lvl = await level(db, c.shopId);
  const marks = (await myMarks(db, c, today())).map(markOut);
  const b = await homeBranch(db, c.shopId, c.id);
  return {
    level: lvl, needs: needs(lvl), canManage: canManage(c), day: today(),
    /*
     * Has anyone actually chosen how this shop marks attendance? A shop reading 'manual' because nobody has
     * been asked is not the same as a shop that chose it, and only the first should be interrupted with the
     * question. Asked once, on the Check in tab, then never again.
     */
    methodChosen: !!(await one(db, 'SELECT attendance_method_set FROM shops WHERE id = $1', [c.shopId]))?.attendance_method_set,
    /** How many people already have a finger on file, so the question can be asked with the shop's own numbers. */
    fingersOf: Number((await one(db, 'SELECT count(DISTINCT user_id)::int AS n FROM attendance_thumbs WHERE shop_id = $1', [c.shopId]))!.n),
    staffCount: Number((await one(db, 'SELECT count(*)::int AS n FROM users WHERE shop_id = $1 AND active', [c.shopId]))!.n),
    /** Duplicate-scan protection, in seconds: a second punch inside this window is the same touch. */
    debounceSeconds: await debounceSeconds(db, c.shopId),
    /** Whether this person has a finger registered: where the finger is required, they cannot punch without one. */
    enrolled: await hasThumb(db, c.shopId, c.id),
    // Said out loud so a manager who cannot see the register and the team board is told why, and in which
    // business: the permission comes from the role held in the business being worked in, not the home one.
    role: c.role, business: (await one(db, 'SELECT name FROM shops WHERE id = $1', [c.shopId]))?.name ?? '',
    reportees: Number((await one(db, 'SELECT count(*)::int AS n FROM attendance_staff WHERE shop_id = $1 AND manager_id = $2', [c.shopId, c.id]))!.n),
    state: marks.length && marks[marks.length - 1]!.kind === 'in' ? 'in' : 'out', marks,
    branch: b && { id: b.id, name: b.name, located: b.geo_lat !== null, radiusM: b.geo_radius_m },
    devices: (await devicesOf(db, c.shopId, c.id)).map((d) => ({ id: d.id, credentialId: d.credential_id, label: d.label, createdAt: d.created_at, lastUsedAt: d.last_used_at })),
  };
}));

/* ---------- Check in / out ---------- */

const selfieBytes = (s: string) => {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(s);
  if (!m) throw badRequest('The selfie must be a JPEG photo.');
  const buf = Buffer.from(m[1]!, 'base64');
  if (buf.length < 1000 || buf[0] !== 0xff || buf[1] !== 0xd8) throw badRequest('The selfie didn’t come through. Please take it again.');
  if (buf.length > 200_000) throw badRequest('The selfie is too large.');
  return buf;
};

attendanceRouter.post('/attendance/mark', rateLimit('att-mark', 30, 60 * 60_000), T(async (db, req, c) => {
  const b = parse(z.object({
    /**
     * Left out, the server works it out from the person's last punch of that day — which is what the brief
     * asked for, and what the scanner screens do: nobody should have to tell the machine whether they are
     * arriving or leaving. Sent, it still has to agree with where the day stands.
     */
    kind: z.enum(['in', 'out']).optional(),
    lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(), accuracy: z.number().min(0).max(100000).default(0),
    /** The device couldn't give a location (switched off, refused, no signal); the reason is kept on the mark. */
    noLocation: z.string().trim().max(120).optional(),
    selfie: z.string().max(300_000).optional(),
    /** A finger read on a UIDAI registered scanner wired to this computer (src/lib/rdService.ts). */
    rd: z.object({
      serial: z.string().trim().max(64), model: z.string().trim().max(64),
      quality: z.number().min(0).max(100).default(0), hash: z.string().regex(/^[0-9a-f]{64}$/),
      /*
       * Signed by the paired connector on this computer (server/src/services/connector.ts). Without these
       * three the reading is recorded but proves nothing, because the page could have written it itself.
       */
      connectorId: z.string().uuid().optional(), ts: z.number().int().optional(), sig: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    }).optional(),
    assertion: z.object({ token: z.string().max(500), credentialId: z.string().max(1400), clientDataJSON: z.string().max(4000), authenticatorData: z.string().max(4000), signature: z.string().max(2000) }).optional(),
    /** The device can't do fingerprint / face unlock (for example the phone app); the mark is flagged for the owner. */
    noBiometric: z.enum(['unsupported']).optional(),
    note: z.string().trim().max(300).default(''),
    /** This device's own id for the punch, so sending it twice saves it once (src/lib/attendanceQueue.ts). */
    clientRef: z.string().trim().min(8).max(64).optional(),
    /** When it was made, for a punch the device had been holding because there was no internet. */
    madeAt: z.string().datetime().optional(),
  }), req.body);
  // Already here: the reply was lost on the way back, or the device is sending its queue again. Give back the
  // same mark rather than punching the person in twice.
  if (b.clientRef) {
    const had = await one(db, `${MARK_SQL} WHERE m.shop_id = $1 AND m.client_ref = $2`, [c.shopId, b.clientRef]);
    if (had) return markOut(had);
  }
  const when = punchTime(b.madeAt);
  const lvl = await level(db, c.shopId);
  const need = needs(lvl);
  const day = istDate(when.at);
  // A held punch belongs to the day it was made on, and follows whatever that day's punches were before it, so a
  // queue that arrives out of order still reads in the right order.
  const marks = (await myMarks(db, c, day)).filter((m) => new Date(m.at).getTime() <= when.at.getTime());
  const last = marks[marks.length - 1];
  const state = last && last.kind === 'in' ? 'in' : 'out';
  const kind: 'in' | 'out' = b.kind ?? (state === 'in' ? 'out' : 'in');
  if (kind === 'in' && state === 'in') throw conflict('You are already checked in. Check out first.');
  if (kind === 'out' && state === 'out') throw conflict('You haven’t checked in today.');
  const selfie = b.selfie ? selfieBytes(b.selfie) : null;
  if (need.selfie && !selfie) throw badRequest('Take a selfie to check in.');
  // The owner has turned the fingerprint on for this business, so a punch from a browser has to carry a finger
  // read on the shop's own scanner. Without one it is refused outright — turning the setting on and still letting
  // people tap "Check in" would be worse than not having the setting. Someone who genuinely cannot scan (reader
  // broken, finger injured) is marked in by hand by the owner on /attendance/manual, which is recorded as a
  // manual mark with a reason against the manager's name.
  if (need.fingerprint && !b.rd) {
    throw new HttpError(400, (await hasThumb(db, c.shopId, c.id))
      ? 'This business needs a fingerprint to check in. Place your finger on the shop’s scanner.'
      : 'This business needs a fingerprint to check in, and you haven’t registered one yet. Open “My fingerprint” to register, or ask the owner to mark you by hand.',
    'fingerprint_required');
  }
  /*
   * Is the reading proof, or just something the page said? A reading signed by a connector this shop paired
   * is proof; anything else is not, because the page could have written it. Where the owner has turned the
   * fingerprint on, only proof will do — otherwise the setting is walked around by anyone who can open the
   * developer tools, which is the hole this closes.
   */
  const checked = b.rd ? await checkSignature(c.shopId, b.rd, { held: when.late }) : null;
  if (need.fingerprint && !checked?.verified) {
    throw new HttpError(400,
      `${checked?.reason ?? 'That reading cannot be checked.'} Check in on the shop’s punch screen, or ask the owner to pair this computer in Attendance → Thumb scanner.`,
      'reading_unverified');
  }
  // The same touch, read again: a finger left on the glass, or a second tap because the page looked slow.
  // Refused as a repeat rather than saved as the opposite punch, which is what made a check-in a check-out.
  const gap = await debounceSeconds(db, c.shopId);
  if (last && gap > 0 && when.at.getTime() - new Date(last.at).getTime() < gap * 1000) {
    throw new HttpError(409, `You are already punched ${last.kind === 'in' ? 'in' : 'out'}. Wait a moment before punching again.`, 'punch_too_soon');
  }
  if (b.lat === undefined || b.lng === undefined) {
    // A shop on the fingerprint reader has already proved who it is; a missing location is noted, not refused.
    if (!b.noLocation && !thumbOnly(lvl)) throw badRequest('Your location is needed to check in.');
  }

  let method: 'biometric' | 'selfie' | 'location' | 'rd' = selfie ? 'selfie' : 'location';
  const deviceId: string | null = null;
  let note = [b.note, lateNote(when)].filter(Boolean).join(' · ');
  if (b.lat === undefined) note = [`No location: ${b.noLocation}`, note].filter(Boolean).join(' · ');
  // A reading from the shop's own scanner proves a live finger was on the glass, which is the whole proof this
  // product rests on. Nothing else is demanded at the gate.
  if (b.rd) {
    if (await one(db, 'SELECT 1 FROM attendance_marks WHERE shop_id = $1 AND rd_hash = $2', [c.shopId, b.rd.hash])) {
      throw conflict('That fingerprint reading has already been used. Please scan again.');
    }
    method = 'rd';
    // Said on the mark itself, so a register or a report never shows an unproved reading as a verified one.
    note = [`Scanner ${b.rd.model}${b.rd.serial ? ` (${b.rd.serial})` : ''}${checked?.verified ? '' : ' · reading not signed'}`, note].filter(Boolean).join(' · ');
  }

  const br = await homeBranch(db, c.shopId, c.id);
  let distance: number | null = null; let outside = false;
  if (br && br.geo_lat !== null && b.lat !== undefined && b.lng !== undefined) {
    distance = km({ lat: b.lat, lng: b.lng }, { lat: br.geo_lat, lng: br.geo_lng }) * 1000;
    outside = distance > br.geo_radius_m + Math.min(b.accuracy, 100);
  }
  const row = await one(db, `INSERT INTO attendance_marks (shop_id, user_id, user_name, branch_id, kind, day, at, lat, lng, accuracy_m, distance_m, outside, selfie, method, device_id, note, rd_serial, rd_hash, client_ref, late_sync, sent_at, rd_verified, connector_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20, CASE WHEN $20 THEN now() END, $21, $22) RETURNING id`,
  [c.shopId, c.id, c.name, br?.id ?? null, kind, day, when.at, b.lat ?? null, b.lng ?? null, b.accuracy, distance, outside, selfie, method, deviceId, note,
    b.rd?.serial ?? null, b.rd?.hash ?? null, b.clientRef ?? null, when.late, !!checked?.verified, checked?.connectorId ?? null]);
  await audit(db, req, c.shopId, 'create', 'attendance_mark', row!.id, { kind, method, outside, scanner: b.rd?.serial ?? '', verified: !!checked?.verified, late: when.late });
  afterCommit(() => notifyPunch(c.shopId, { staff: c.name, kind, at: when.at, location: br?.name ?? undefined }, row!.id));
  return markOut((await one(db, `${MARK_SQL} WHERE m.id = $1`, [row!.id]))!);
}));

/** A mark's selfie: its owner, or someone who manages attendance. */
attendanceRouter.get('/attendance/marks/:id/selfie', T(async (db, req, c, res) => {
  const m = await one(db, 'SELECT user_id, selfie FROM attendance_marks WHERE shop_id = $1 AND id = $2', [c.shopId, req.params.id]);
  if (!m?.selfie) throw notFound('Selfie');
  if (m.user_id !== c.id && !canManage(c)) throw forbidden('This is someone else’s selfie');
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(m.selfie);
  return undefined;
}));

/* ---------- The register (attendance.manage) ---------- */

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const staff = (db: Db, shopId: string) => many(db, "SELECT id, name, role, active FROM users WHERE shop_id = $1 ORDER BY active DESC, name", [shopId]);

/** Everyone's marks for a range of days, summarised per person and day (hours from paired in/out). */
async function register(db: Db, shopId: string, from: string, to: string) {
  const marks = (await many(db, `${MARK_SQL} WHERE m.shop_id = $1 AND m.day BETWEEN $2 AND $3 ORDER BY m.at`, [shopId, from, to])).map(markOut);
  const people = await staff(db, shopId);
  return { people: people.filter((p) => p.active || marks.some((m) => m.userId === p.id)).map((p) => ({ id: p.id, name: p.name, role: p.role, active: p.active })), marks };
}

attendanceRouter.get('/attendance/day', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t see everyone’s attendance');
  const day = ISO.test(String(req.query.date)) ? String(req.query.date) : today();
  const r = await register(db, c.shopId, day, day);
  const sum = attendanceSummary(r.marks as Mark[], day, day, new Date());
  return { day, people: r.people.map((p) => ({ ...p, ...(sum[p.id]?.days[day] ?? { status: 'absent', firstIn: null, lastOut: null, minutes: 0, open: false }), marks: r.marks.filter((m) => m.userId === p.id) })) };
}));

attendanceRouter.get('/attendance/month', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t see everyone’s attendance');
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month)) ? String(req.query.month) : today().slice(0, 7);
  const [y, m] = month.split('-').map(Number) as [number, number];
  const from = `${month}-01`; const to = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  const r = await register(db, c.shopId, from, to);
  const sum = attendanceSummary(r.marks as Mark[], from, to, new Date());
  return { month, from, to, people: r.people.map((p) => ({ ...p, ...(sum[p.id] ?? { daysPresent: 0, minutes: 0, days: {}, outsideMarks: 0, noBiometricMarks: 0, manualMarks: 0 }) })) };
}));

/** The owner or a manager marks someone in or out by hand (forgot the phone, phone broken): kept as a manual mark. */
attendanceRouter.post('/attendance/manual', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t mark attendance for others');
  const b = parse(z.object({ userId: z.string().uuid(), kind: z.enum(['in', 'out']), at: z.string().datetime({ offset: true }), note: z.string().trim().min(3, 'Say why it was marked by hand').max(300) }), req.body);
  const u = await one(db, 'SELECT id, name, branch_id FROM users WHERE shop_id = $1 AND id = $2', [c.shopId, b.userId]);
  if (!u) throw notFound('Staff member');
  const at = new Date(b.at);
  if (at.getTime() > Date.now() + 5 * 60_000) throw badRequest('That time is in the future.');
  const day = istDate(at);
  const prev = await one(db, 'SELECT kind FROM attendance_marks WHERE shop_id = $1 AND user_id = $2 AND day = $3 AND at <= $4 ORDER BY at DESC LIMIT 1', [c.shopId, u.id, day, at]);
  if (b.kind === 'in' && prev?.kind === 'in') throw conflict(`${u.name} is already checked in at that time.`);
  if (b.kind === 'out' && prev?.kind !== 'in') throw conflict(`${u.name} wasn’t checked in at that time.`);
  const br = await homeBranch(db, c.shopId, u.id);
  const row = await one(db, `INSERT INTO attendance_marks (shop_id, user_id, user_name, branch_id, kind, day, at, method, marked_by, note)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'manual',$8,$9) RETURNING id`, [c.shopId, u.id, u.name, br?.id ?? null, b.kind, day, at, c.id, `${b.note} (marked by ${c.name})`]);
  await audit(db, req, c.shopId, 'create', 'attendance_mark', row!.id, { kind: b.kind, manual: true, for: u.name });
  afterCommit(() => notifyPunch(c.shopId, { staff: u.name, kind: b.kind, at, location: br?.name ?? undefined }, row!.id));
  return markOut((await one(db, `${MARK_SQL} WHERE m.id = $1`, [row!.id]))!);
}));

/** Branch locations: check-ins further than the radius are flagged "outside". */
attendanceRouter.get('/attendance/branches', T(async (db, _req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  return (await many(db, 'SELECT id, name, is_primary, geo_lat, geo_lng, geo_radius_m FROM branches WHERE shop_id = $1 ORDER BY is_primary DESC, name', [c.shopId]))
    .map((b) => ({ id: b.id, name: b.name, primary: b.is_primary, lat: b.geo_lat, lng: b.geo_lng, radiusM: b.geo_radius_m }));
}));

attendanceRouter.put('/attendance/branches/:id', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  const b = parse(z.object({ lat: z.number().min(-90).max(90).nullable(), lng: z.number().min(-180).max(180).nullable(), radiusM: z.number().int().min(20).max(5000) }), req.body);
  if ((b.lat === null) !== (b.lng === null)) throw badRequest('Give both latitude and longitude, or neither.');
  const r = await db.query('UPDATE branches SET geo_lat = $3, geo_lng = $4, geo_radius_m = $5 WHERE shop_id = $1 AND id = $2', [c.shopId, req.params.id, b.lat, b.lng, b.radiusM]);
  if (!r.rowCount) throw notFound('Branch');
  await audit(db, req, c.shopId, 'update', 'branch_location', req.params.id, b);
  return { ok: true };
}));


/* ---------- Punch SMS to the owner ---------- */

attendanceRouter.get('/attendance/sms', T(async (_db, _req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  const set = await attendanceSmsSetting(c.shopId);
  return { ...set, available: !!(await attendanceSmsTemplate()), sendsTo: await punchSmsTo(c.shopId, set) };
}));
attendanceRouter.put('/attendance/sms', T(async (db, req, c) => {
  if (c.role !== 'Owner') throw forbidden('Only the owner can change where punch SMS go');
  const b = parse(z.object({ on: z.boolean(), to: z.string().trim().max(20).default('') }), req.body);
  let to = '';
  if (b.to) {
    const d = b.to.replace(/\D/g, '');
    to = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
    if (!/^[6-9]\d{9}$/.test(to)) throw badRequest('Enter a 10-digit mobile number', { to: 'Enter a 10-digit mobile number' });
  }
  await db.query('UPDATE shops SET attendance_sms = $2 WHERE id = $1', [c.shopId, JSON.stringify({ on: b.on, to })]);
  await audit(db, req, c.shopId, 'update', 'attendance_sms', c.shopId, { on: b.on, to: to ? `••••••${to.slice(6)}` : 'owner' });
  const set = { on: b.on, to };
  return { ...set, available: !!(await attendanceSmsTemplate()), sendsTo: await punchSmsTo(c.shopId, set) };
}));

/* ---------- What a check-in must prove ---------- */

/** The owner picks how strict check-in is. Attendance itself is on for every business; this is only the method. */
/**
 * "Everyone here runs attendance." The owner's switch: with it on, every role in this business gets
 * attendance.manage, so the register, the team board, shifts and the scanner are there for all of them. Only the
 * owner may change it, because it widens what the shop's own staff can see about each other.
 */
attendanceRouter.get('/attendance/all-staff', T(async (db, _req, c) => ({
  on: !!(await one(db, 'SELECT attendance_all_staff FROM shops WHERE id = $1', [c.shopId]))?.attendance_all_staff,
  canChange: c.role === 'Owner',
})));

attendanceRouter.put('/attendance/all-staff', T(async (db, req, c) => {
  if (c.role !== 'Owner') throw forbidden('Only the owner can change who runs attendance');
  const b = parse(z.object({ on: z.boolean() }), req.body);
  await db.query('UPDATE shops SET attendance_all_staff = $2 WHERE id = $1', [c.shopId, b.on]);
  await audit(db, req, c.shopId, 'update', 'attendance_all_staff', c.shopId, { on: b.on });
  return { on: b.on };
}));

attendanceRouter.put('/attendance/method', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  const b = parse(z.object({ method: z.enum(['manual', 'thumb']) }), req.body);
  // Choosing either way answers the question, so the shop is not asked again.
  await db.query('UPDATE shops SET attendance_method = $2, attendance_method_set = true WHERE id = $1', [c.shopId, b.method]);
  await audit(db, req, c.shopId, 'update', 'attendance_method', c.shopId, { method: b.method });
  return { level: b.method, needs: needs(b.method) };
}));

/** Duplicate-scan protection, in seconds. 0 turns it off. */
attendanceRouter.put('/attendance/debounce', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  const b = parse(z.object({ seconds: z.number().int().min(0).max(600) }), req.body);
  await db.query('UPDATE shops SET punch_debounce_seconds = $2 WHERE id = $1', [c.shopId, b.seconds]);
  await audit(db, req, c.shopId, 'update', 'punch_debounce', c.shopId, { seconds: b.seconds });
  return { seconds: b.seconds };
}));

/* ---------- Thumb scanner kiosks ---------- */

attendanceRouter.get('/attendance/kiosks', T(async (db, _req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  const rows = await many(db, `SELECT k.id, k.label, k.branch_id, b.name AS branch, k.created_at, k.last_seen_at FROM attendance_kiosks k
      LEFT JOIN branches b ON b.id = k.branch_id WHERE k.shop_id = $1 AND k.revoked_at IS NULL ORDER BY k.created_at`, [c.shopId]);
  return rows.map((k) => ({ id: k.id, label: k.label, branchId: k.branch_id, branch: k.branch, createdAt: k.created_at, lastSeenAt: k.last_seen_at }));
}));

/** A new kiosk: the key is shown once, as a link to open on the tablet or PC with the scanner. */
attendanceRouter.post('/attendance/kiosks', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  const b = parse(z.object({ label: z.string().trim().min(1, 'Name it, e.g. “Front door tablet”').max(60), branchId: z.string().uuid().nullable().default(null) }), req.body);
  if (b.branchId && !(await one(db, 'SELECT 1 FROM branches WHERE shop_id = $1 AND id = $2', [c.shopId, b.branchId]))) throw notFound('Branch');
  const n = await one(db, 'SELECT count(*)::int AS n FROM attendance_kiosks WHERE shop_id = $1 AND revoked_at IS NULL', [c.shopId]);
  if (n!.n >= 10) throw badRequest('You already have 10 kiosks. Remove one first.');
  const key = `ak_${randomToken()}`;
  const row = await one(db, 'INSERT INTO attendance_kiosks (shop_id, branch_id, label, key_hash, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [c.shopId, b.branchId, b.label, sha256(key), c.id]);
  await audit(db, req, c.shopId, 'create', 'attendance_kiosk', row!.id, { label: b.label });
  return { id: row!.id, key };
}));

attendanceRouter.delete('/attendance/kiosks/:id', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  const r = await db.query('UPDATE attendance_kiosks SET revoked_at = now() WHERE shop_id = $1 AND id = $2 AND revoked_at IS NULL', [c.shopId, req.params.id]);
  if (!r.rowCount) throw notFound('Kiosk');
  await audit(db, req, c.shopId, 'delete', 'attendance_kiosk', req.params.id, {});
  return { ok: true };
}));

/* ---------- Paired scanner connectors ---------- */

/*
 * A connector is the Corpus360 service running on a computer that has a scanner plugged into it. Pairing it
 * is what makes its readings count as proof: see server/src/services/connector.ts. The owner only ever sees
 * the six-digit code and the list — the signing secret is collected by the connector itself and never
 * passes through a browser.
 */

attendanceRouter.get('/attendance/connectors', T(async (db, _req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  const rows = await many(db, `SELECT id, label, created_at, last_seen_at, last_serial FROM attendance_connectors
      WHERE shop_id = $1 AND revoked_at IS NULL ORDER BY created_at`, [c.shopId]);
  return rows.map((r) => ({ id: r.id, label: r.label, createdAt: r.created_at, lastSeenAt: r.last_seen_at, serial: r.last_serial }));
}));

attendanceRouter.post('/attendance/connectors/code', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  const b = parse(z.object({ label: z.string().trim().min(1, 'Name the computer, e.g. “Front desk PC”').max(60) }), req.body);
  const n = await one(db, 'SELECT count(*)::int AS n FROM attendance_connectors WHERE shop_id = $1 AND revoked_at IS NULL', [c.shopId]);
  if (n!.n >= 20) throw badRequest('You already have 20 paired computers. Remove one first.');
  const code = await newPairCode(db, c.shopId, b.label, c.id);
  await audit(db, req, c.shopId, 'create', 'attendance_pair_code', c.shopId, { label: b.label });
  return { code, label: b.label, expiresInMinutes: 15 };
}));

attendanceRouter.delete('/attendance/connectors/:id', T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t change attendance settings');
  const r = await db.query('UPDATE attendance_connectors SET revoked_at = now() WHERE shop_id = $1 AND id = $2 AND revoked_at IS NULL', [c.shopId, req.params.id]);
  if (!r.rowCount) throw notFound('Connector');
  await audit(db, req, c.shopId, 'delete', 'attendance_connector', req.params.id, {});
  return { ok: true };
}));

/* ---------- The scan desk ---------- */

/*
 * One computer with a scanner, a queue of staff, and nobody signing in.
 *
 * A check-in screen built around the person looking at it was the wrong shape for a shop: seven people come
 * through the door in two minutes and share one reader. Each would have had to sign in, tap a button and sign
 * out again. Here the finger IS the identity — the reader is asked who this is, the server alternates that
 * person in or out, and the next person steps up. The screen belongs to the shop, not to whoever opened it.
 *
 * The matching happens in the connector on this computer, because only it can compare two ISO templates; the
 * server hands over the shop's enrolled fingers to do it. That is why the gallery needs attendance.manage and
 * why the punch itself is taken only with a signed reading: without the signature, a page could name anyone.
 */

/** The shop's enrolled fingers, for the connector on this desk to match against. */
attendanceRouter.get('/attendance/desk', T(async (db, _req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t run the shop’s scan desk');
  // Most-recently-seen first: the same few people punch all day, so a match is usually found in the first few.
  const rows = await many(db, `SELECT t.id, t.template, t.template_v, u.name FROM attendance_thumbs t JOIN users u ON u.id = t.user_id
      WHERE t.shop_id = $1 AND t.removed_at IS NULL AND u.active AND t.template IS NOT NULL
      ORDER BY (SELECT max(m.at) FROM attendance_marks m WHERE m.shop_id = t.shop_id AND m.user_id = t.user_id) DESC NULLS LAST, u.name`, [c.shopId]);
  const templates = rows
    // A row that will not open (wrong key, altered bytes) is left out rather than stopping everyone else matching.
    .map((t) => ({ thumbId: t.id as string, name: t.name as string, template: openTemplate(t.template && Buffer.from(t.template), Number(t.template_v)) }))
    .filter((t): t is { thumbId: string; name: string; template: Buffer } => t.template !== null)
    .map((t) => ({ thumbId: t.thumbId, name: t.name, template: t.template.toString('base64') }));
  const enrolled = await one(db, `SELECT count(DISTINCT t.user_id)::int AS people FROM attendance_thumbs t JOIN users u ON u.id = t.user_id
      WHERE t.shop_id = $1 AND t.removed_at IS NULL AND u.active`, [c.shopId]);
  const total = await one(db, 'SELECT count(*)::int AS n FROM users WHERE shop_id = $1 AND active', [c.shopId]);
  return { templates, people: enrolled!.people as number, staff: total!.n as number };
}));

/** A finger on the desk's scanner: punch that person in, or out if they are already in. */
attendanceRouter.post('/attendance/desk/punch', rateLimit('att-desk', 240, 60 * 60_000), T(async (db, req, c) => {
  if (!canManage(c)) throw forbidden('Your role can’t run the shop’s scan desk');
  const b = parse(z.object({
    thumbId: z.string().uuid(),
    rd: z.object({
      serial: z.string().trim().max(64), model: z.string().trim().max(64).default(''),
      quality: z.number().min(0).max(100).default(0), hash: z.string().regex(/^[0-9a-f]{64}$/),
      connectorId: z.string().uuid().optional(), ts: z.number().int().optional(), sig: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    }),
    clientRef: z.string().trim().min(8).max(64).optional(),
  }), req.body);

  // The desk punches other people, so there is no room at all for an unsigned reading: without the signature
  // this endpoint would be "tell me a name and I will mark them in".
  const checked = await checkSignature(c.shopId, b.rd);
  if (!checked.verified) throw new HttpError(400, `${checked.reason} Pair this computer in Attendance → Thumb scanner.`, 'reading_unverified');

  if (b.clientRef) {
    const had = await one(db, `${MARK_SQL} WHERE m.shop_id = $1 AND m.client_ref = $2`, [c.shopId, b.clientRef]);
    if (had) return deskReply(db, c.shopId, had.user_id as string, markOut(had));
  }
  const used = await one(db, 'SELECT 1 FROM attendance_marks WHERE shop_id = $1 AND rd_hash = $2', [c.shopId, b.rd.hash]);
  if (used) throw conflict('That reading has already been used. Place the finger again.');

  const t = await one(db, `SELECT t.id, u.id AS user_id, u.name, u.active, u.branch_id FROM attendance_thumbs t JOIN users u ON u.id = t.user_id
      WHERE t.shop_id = $1 AND t.id = $2 AND t.removed_at IS NULL`, [c.shopId, b.thumbId]);
  if (!t) throw new HttpError(404, 'This finger isn’t registered yet.', 'thumb_unknown');
  if (!t.active) throw new HttpError(403, `${t.name}’s login is switched off.`, 'user_inactive');

  const when = punchTime(undefined);
  const day = istDate(when.at);
  const last = await one(db, 'SELECT kind, at FROM attendance_marks WHERE shop_id = $1 AND user_id = $2 AND day = $3 ORDER BY at DESC LIMIT 1', [c.shopId, t.user_id, day]);
  // A finger resting on the glass reads several times a second: inside the shop's own window that is the same
  // touch, not a check-out.
  const gap = await debounceSeconds(db, c.shopId);
  if (last && gap > 0 && when.at.getTime() - new Date(last.at).getTime() < gap * 1000) {
    throw conflict(`${t.name}, you’re already punched ${last.kind === 'in' ? 'in' : 'out'}.`);
  }
  const kind: 'in' | 'out' = last?.kind === 'in' ? 'out' : 'in';
  const br = await homeBranch(db, c.shopId, t.user_id as string);
  const note = `Scan desk${b.rd.model ? `: ${b.rd.model}` : ''}${b.rd.serial ? ` (${b.rd.serial})` : ''}`;
  const row = await one(db, `INSERT INTO attendance_marks (shop_id, user_id, user_name, branch_id, kind, day, at, method, note, rd_serial, rd_hash, client_ref, rd_verified, connector_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'thumb',$8,$9,$10,$11,true,$12) RETURNING id, at`,
  [c.shopId, t.user_id, t.name, br?.id ?? null, kind, day, when.at, note, b.rd.serial, b.rd.hash, b.clientRef ?? null, checked.connectorId]);
  await audit(db, req, c.shopId, 'create', 'attendance_mark', row!.id, { kind, method: 'thumb', desk: true, for: t.name });
  afterCommit(() => notifyPunch(c.shopId, { staff: t.name as string, kind, at: row!.at as Date, location: br?.name ?? undefined }, row!.id));
  return deskReply(db, c.shopId, t.user_id as string, { id: row!.id, kind, at: row!.at, userName: t.name });
}));

/** What the desk shows the person who just scanned: who they are, and where their day stands. */
async function deskReply(db: Db, shopId: string, userId: string, mark: { id: string; kind: string; at: unknown; userName: string }) {
  const day = istDate(new Date(mark.at as string));
  const who = await one(db, `SELECT p.designation, d.name AS department FROM hr_profiles p
      LEFT JOIN hr_departments d ON d.id = p.department_id WHERE p.shop_id = $1 AND p.user_id = $2`, [shopId, userId]);
  const marks = await many(db, 'SELECT kind, at FROM attendance_marks WHERE shop_id = $1 AND user_id = $2 AND day = $3 ORDER BY at', [shopId, userId, day]);
  return {
    markId: mark.id, name: mark.userName, kind: mark.kind, at: mark.at,
    designation: (who?.designation as string) || '', department: (who?.department as string) || '',
    firstIn: marks.find((m) => m.kind === 'in')?.at ?? null,
    workedMin: workedMinutes(marks as Array<{ kind: string; at: Date }>),
    punches: marks.length,
  };
}

/* ---------- Staff thumbs (links between a person and the scanner) ---------- */

/**
 * Registering a finger is something everyone does for themselves, so none of these endpoints asks for a
 * permission to act on your own record: anyone signed in can see, add and remove their own fingers. Touching
 * somebody else's — or seeing the whole shop's list — still needs attendance.manage, so nobody can enrol a
 * finger in another person's name or read who else has registered.
 */
const selfOnly = (c: UserCtx, userId: string) => {
  if (!canManage(c) && userId !== c.id) throw forbidden('You can register only your own finger. Ask the owner to register someone else’s.');
};

attendanceRouter.get('/attendance/thumbs', T(async (db, _req, c) => {
  const mine = !canManage(c);
  // One row per finger, not per impression: a finger registered from three reads is three rows that share an
  // enrol_group, and the shop should see "Right thumb", not "Right thumb, Right thumb, Right thumb".
  return (await many(db, `SELECT min(t.id::text) AS id, t.enrol_group, t.user_id, u.name, min(t.scanner_id) AS scanner_id, min(t.finger) AS finger,
        bool_or(t.template IS NOT NULL) AS has_template, count(*)::int AS samples, min(t.created_at) AS created_at
      FROM attendance_thumbs t JOIN users u ON u.id = t.user_id
      WHERE t.shop_id = $1 AND t.removed_at IS NULL AND ($2::uuid IS NULL OR t.user_id = $2)
      GROUP BY t.enrol_group, t.user_id, u.name ORDER BY u.name, min(t.created_at)`, [c.shopId, mine ? c.id : null]))
    .map((t) => ({ id: t.id, userId: t.user_id, name: t.name, scannerId: t.scanner_id, finger: t.finger, hasTemplate: t.has_template, samples: t.samples, createdAt: t.created_at }));
}));

/** Links a staff member to the ID their finger has in the scanner (scanners that recognise the finger themselves). */
attendanceRouter.post('/attendance/thumbs', T(async (db, req, c) => {
  const b = parse(z.object({ userId: z.string().uuid(), scannerId: z.string().trim().regex(/^[A-Za-z0-9_-]{1,40}$/, 'The scanner ID is letters and numbers, as the scanner shows it'), finger: z.string().trim().max(30).default('') }), req.body);
  selfOnly(c, b.userId);
  const u = await one(db, 'SELECT id, name FROM users WHERE shop_id = $1 AND id = $2 AND active', [c.shopId, b.userId]);
  if (!u) throw notFound('Staff member');
  await requireConsent(db, c.shopId, b.userId);
  const taken = await one(db, 'SELECT u.name FROM attendance_thumbs t JOIN users u ON u.id = t.user_id WHERE t.shop_id = $1 AND t.scanner_id = $2 AND t.removed_at IS NULL', [c.shopId, b.scannerId]);
  if (taken) throw conflict(`Scanner ID ${b.scannerId} is already ${taken.name}’s.`);
  const row = await one(db, 'INSERT INTO attendance_thumbs (shop_id, user_id, scanner_id, finger) VALUES ($1,$2,$3,$4) RETURNING id', [c.shopId, u.id, b.scannerId, b.finger]);
  await audit(db, req, c.shopId, 'create', 'attendance_thumb', row!.id, { for: u.name, scannerId: b.scannerId });
  return { id: row!.id };
}));

attendanceRouter.delete('/attendance/thumbs/:id', T(async (db, req, c) => {
  // Removing a finger removes every impression of it, or the leftovers would still match at the door.
  const r = await db.query(`UPDATE attendance_thumbs SET removed_at = now(), template = NULL
      WHERE shop_id = $1 AND removed_at IS NULL AND ($3::uuid IS NULL OR user_id = $3)
        AND enrol_group = (SELECT enrol_group FROM attendance_thumbs WHERE shop_id = $1 AND id = $2)`,
  [c.shopId, req.params.id, canManage(c) ? null : c.id]);
  if (!r.rowCount) throw notFound('Thumb');
  await audit(db, req, c.shopId, 'delete', 'attendance_thumb', req.params.id, {});
  return { ok: true };
}));

/** A 6-digit code, valid 15 minutes, to enrol this person's finger on the kiosk itself (scanners that need it). */
/**
 * Registers a finger straight from the screen the owner is already on, with the reader plugged into that same
 * computer (the bridge in bridge/windows, or Mantra's own service). No code to copy, no second tab, no kiosk: the
 * owner picks the person, the person puts a finger on the glass, and it is done.
 *
 * The enrolment code and the kiosk route stay for shops whose reader lives on a tablet by the door rather than on
 * the owner's desk.
 */
attendanceRouter.post('/attendance/thumbs/scan', T(async (db, req, c) => {
  const b = parse(z.object({
    userId: z.string().uuid(),
    finger: z.string().trim().max(30).default(''),
    /** The ISO template the reader produced, base64. Sealed before it is written, never stored in the clear. */
    template: z.string().min(40).max(40_000).optional(),
    /** Several impressions of the same finger, which is what registering does now. */
    templates: z.array(z.string().min(40).max(40_000)).min(1).max(6).optional(),
    quality: z.number().min(0).max(100).optional(),
  }), req.body);
  selfOnly(c, b.userId);
  const u = await one(db, 'SELECT id, name FROM users WHERE shop_id = $1 AND id = $2 AND active', [c.shopId, b.userId]);
  if (!u) throw notFound('Staff member');
  // Checked before a single impression is read: a fingerprint nobody agreed to must not reach the server's
  // memory, let alone its disk.
  await requireConsent(db, c.shopId, b.userId);
  const given = b.templates ?? (b.template ? [b.template] : []);
  if (!given.length) throw badRequest('That fingerprint didn’t come through. Scan again.');
  let raws: Buffer[];
  try { raws = given.map((t) => Buffer.from(t, 'base64')); } catch { throw badRequest('That fingerprint didn’t come through. Scan again.'); }
  if (raws.some((r) => r.length < 20)) throw badRequest('That fingerprint didn’t come through. Scan again.');
  // Without the key a fingerprint cannot be stored safely, so say that plainly rather than failing as "something
  // went wrong": the owner is standing at the scanner and needs to know it is a setting, not their finger.
  if (!biometricKeyReady()) {
    throw badRequest(biometricKeyMalformed()
      ? 'This shop’s fingerprint key is not a valid key, so fingerprints cannot be saved. Ask support to check BIOMETRIC_KEY on the server.'
      : 'Fingerprints cannot be saved until the fingerprint key is set up on the server. Ask support to set BIOMETRIC_KEY, then register again.');
  }
  // Every impression is its own row so that matching at the door runs against all of them; they share a group
  // so the shop sees, and removes, one finger.
  const group = randomUUID();
  let first = '';
  for (const raw of raws) {
    const sealed = sealTemplate(raw);
    // A reader that hands over a template has no ID of its own for the finger, so the row gets one of ours, the
    // same way the kiosk's enrolment does. Nothing reads it; it only keeps each row apart.
    const scannerId = `T${randomInt(100000, 999999)}`;
    const row = await one(db, `INSERT INTO attendance_thumbs (shop_id, user_id, scanner_id, finger, template, template_v, enrol_group)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [c.shopId, u.id, scannerId, b.finger, sealed.blob, sealed.version, group]);
    first ||= row!.id as string;
  }
  await audit(db, req, c.shopId, 'create', 'attendance_thumb', first, { for: u.name, how: 'scanner', quality: b.quality ?? null, samples: raws.length });
  return { id: first, name: u.name, samples: raws.length };
}));

/* ---------- Fingerprint consent (DPDP: the staff member's own agreement) ---------- */

/** Everyone who can punch in, and where their agreement stands. */
attendanceRouter.get('/attendance/consents', T(async (db, _req, c) => {
  if (!canManage(c)) throw notFound('Not found');
  // Anyone who has left is cleared out whenever this is read, which is the promise the notice makes.
  const purged = await purgeDepartedThumbs(db, c.shopId);
  return { noticeVersion: THUMB_NOTICE_VERSION, notice: THUMB_NOTICE, statement: THUMB_CONSENT_STATEMENT, purged, rows: await consentList(db, c.shopId) };
}));

/** Records that the person read the notice and agreed. The owner is the witness. */
attendanceRouter.post('/attendance/consents', T(async (db, req, c) => {
  if (!canManage(c)) throw notFound('Not found');
  const b = parse(z.object({ userId: z.string().uuid() }), req.body);
  const out = await recordConsent(db, c.shopId, b.userId, { id: c.id, name: c.name });
  await audit(db, req, c.shopId, 'create', 'thumb_consent', out.id ?? b.userId, { for: out.name, noticeVersion: THUMB_NOTICE_VERSION });
  return out;
}));

/**
 * Takes the agreement back and deletes the stored fingerprints in the same transaction.
 *
 * A POST rather than a DELETE because the reason is kept on the record, and a DELETE carries no body.
 */
attendanceRouter.post('/attendance/consents/:userId/withdraw', T(async (db, req, c) => {
  if (!canManage(c) && c.id !== req.params.userId) throw notFound('Not found');
  const b = parse(z.object({ note: z.string().trim().max(300).default('') }), req.body);
  const out = await withdrawConsent(db, c.shopId, req.params.userId!, b.note);
  await audit(db, req, c.shopId, 'delete', 'thumb_consent', req.params.userId!, out);
  return out;
}));

attendanceRouter.post('/attendance/thumbs/enrol-code', T(async (db, req, c) => {
  const b = parse(z.object({ userId: z.string().uuid(), finger: z.string().trim().max(30).default('') }), req.body);
  selfOnly(c, b.userId);
  const u = await one(db, 'SELECT id, name FROM users WHERE shop_id = $1 AND id = $2 AND active', [c.shopId, b.userId]);
  if (!u) throw notFound('Staff member');
  // The code is what lets a kiosk store a fingerprint, so the agreement is needed before the code exists --
  // otherwise the gate could be walked around simply by enrolling at the kiosk instead.
  await requireConsent(db, c.shopId, b.userId);
  return { code: await newEnrolCode(db, c.shopId, u.id, b.finger), name: u.name, minutes: 15 };
}));

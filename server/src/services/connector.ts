/**
 * The paired local fingerprint connector: the Corpus360 service on a shop's own computer, and the one thing
 * on that computer the server is willing to believe.
 *
 * The problem this solves. A check-in from a browser used to carry a reading the PAGE had worked out from the
 * scanner's answer: a serial, a quality score and a SHA-256 of the capture. All of it crossed the network as
 * ordinary JSON, so the server could not tell a real reading from sixty-four characters somebody typed into
 * the developer tools. With "fingerprint required" switched on, that meant the setting could be walked around
 * by anyone willing to open a console — which is worse than not having the setting at all.
 *
 * What happens now. Each computer with a scanner is paired once: the owner makes a six-digit code in the app,
 * types it on that computer, and the connector collects a secret from the server. The secret never passes
 * through the browser. From then on the connector signs every reading:
 *
 *     sig = HMAC-SHA256(secret, connectorId | serial | hash | ts)
 *
 * The page carries the signature from the connector to us and can neither read the secret nor make a
 * signature up. The server checks the signature, that the connector belongs to this shop and has not been
 * revoked, and that the reading is no more than two minutes old. Replay of a real reading is already stopped
 * by the capture hash being unique across the shop's marks.
 *
 * What this deliberately does NOT claim: the signature proves the reading came from this shop's paired
 * connector and has not been altered. It does not prove whose finger it was — the vendor's capture is sealed
 * for UIDAI and nobody but them can read it. Identifying a person by their finger is the kiosk's job, where
 * the template is matched against the shop's enrolled fingers.
 */
import crypto from 'node:crypto';
import { query, type Db } from '../db';
import { HttpError } from '../http';
import { openTemplate, sealTemplate } from './biometric';

/** How stale a signed reading may be. Long enough for a slow page, far too short to collect and reuse. */
export const SIGNATURE_WINDOW_MS = 2 * 60_000;
/*
 * A punch a phone or tablet held while the broadband was down arrives hours after the finger was read, so the
 * live window would throw away a real reading. The signature is still checked in full — only its age is allowed
 * to match how long the device waited, bounded by the same week that punchTime allows a held punch to reach
 * back. Sending the same reading twice is stopped by the capture hash being unique across the shop's marks,
 * not by this window.
 */
export const SIGNATURE_HELD_WINDOW_MS = 7 * 24 * 60 * 60_000;

export interface SignedRead { connectorId: string; serial: string; hash: string; ts: number; sig: string }

export const signingPayload = (r: { connectorId: string; serial: string; hash: string; ts: number }) =>
  `${r.connectorId}|${r.serial}|${r.hash}|${r.ts}`;

/** The signature a connector holding `secret` would put on this reading. */
export function sign(secret: Buffer, r: { connectorId: string; serial: string; hash: string; ts: number }) {
  return crypto.createHmac('sha256', secret).update(signingPayload(r)).digest('hex');
}

/** A six-digit pairing code, one use, fifteen minutes — the same shape as the kiosk's enrolment code. */
export async function newPairCode(db: Db, shopId: string, label: string, by: string) {
  await db.query('DELETE FROM attendance_pair_codes WHERE shop_id = $1 AND (expires_at < now() OR used_at IS NOT NULL)', [shopId]);
  for (let tries = 0; tries < 20; tries++) {
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const r = await db.query(`INSERT INTO attendance_pair_codes (code, shop_id, label, created_by, expires_at)
        VALUES ($1,$2,$3,$4, now() + interval '15 minutes') ON CONFLICT (code) DO NOTHING RETURNING code`,
    [code, shopId, label, by]);
    if (r.rowCount) return code;
  }
  throw new HttpError(503, 'Could not make a code just now. Try again.', 'code_busy');
}

/**
 * The connector spends a code and is given its secret. Called by the connector itself, from the shop's own
 * computer — never by the page, so the secret is never in a browser.
 */
export async function pairConnector(code: string) {
  const [row] = await query(`UPDATE attendance_pair_codes SET used_at = now()
      WHERE code = $1 AND used_at IS NULL AND expires_at > now() RETURNING shop_id, label`, [code]);
  if (!row) throw new HttpError(404, 'That pairing code is wrong, already used, or more than 15 minutes old. Make a new one in Attendance → Thumb scanner.', 'pair_code_unknown');
  const secret = crypto.randomBytes(32);
  const sealed = sealTemplate(secret);
  const [c] = await query('INSERT INTO attendance_connectors (shop_id, label, secret, secret_v, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [row.shop_id, row.label, sealed.blob, sealed.version, null]);
  return { connectorId: c.id as string, secret: secret.toString('hex'), shopId: row.shop_id as string, label: row.label as string };
}

export interface CheckedRead { verified: boolean; connectorId: string | null; reason: string }

/**
 * Is this reading signed by a connector this shop paired? Returns why not, in words the page can show,
 * rather than throwing: an unsigned reading is still recorded, just not treated as proof.
 */
export async function checkSignature(shopId: string, r: Partial<SignedRead> & { serial: string; hash: string }, opts: { held?: boolean } = {}): Promise<CheckedRead> {
  if (!r.connectorId || !r.sig || !r.ts) {
    return { verified: false, connectorId: null, reason: 'This reading was not signed by a paired scanner connector.' };
  }
  if (!/^[0-9a-f]{64}$/.test(r.sig)) return { verified: false, connectorId: null, reason: 'The signature on that reading is malformed.' };
  const window = opts.held ? SIGNATURE_HELD_WINDOW_MS : SIGNATURE_WINDOW_MS;
  // Ahead of our clock is always the live window: a reading cannot have been held before it was taken.
  if (Date.now() - r.ts > window || r.ts - Date.now() > SIGNATURE_WINDOW_MS) {
    return { verified: false, connectorId: null, reason: 'That reading is too old to use. Scan again.' };
  }
  const [c] = await query('SELECT id, secret, secret_v FROM attendance_connectors WHERE id = $1 AND shop_id = $2 AND revoked_at IS NULL',
    [r.connectorId, shopId]);
  if (!c) return { verified: false, connectorId: null, reason: 'That scanner connector is not paired with this business, or has been removed.' };
  const secret = openTemplate(c.secret as Buffer, Number(c.secret_v));
  if (!secret) return { verified: false, connectorId: null, reason: 'This connector’s key cannot be read on the server.' };
  const want = sign(secret, { connectorId: String(c.id), serial: r.serial, hash: r.hash, ts: r.ts });
  // Constant time, so the comparison itself gives nothing away.
  const ok = want.length === r.sig.length && crypto.timingSafeEqual(Buffer.from(want, 'hex'), Buffer.from(r.sig, 'hex'));
  if (!ok) return { verified: false, connectorId: null, reason: 'That reading’s signature does not match.' };
  await query('UPDATE attendance_connectors SET last_seen_at = now(), last_serial = $2 WHERE id = $1', [c.id, r.serial.slice(0, 64)]);
  return { verified: true, connectorId: String(c.id), reason: '' };
}

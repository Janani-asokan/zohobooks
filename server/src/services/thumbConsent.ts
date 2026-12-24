/**
 * Whether a staff member has agreed to their fingerprint being stored, and the record of it.
 *
 * The gate is on the server, not on the screen. A consent step the front end can be talked out of is not a
 * consent step: the enrolment endpoints refuse without a live record, whatever asked them.
 */
import { many, one, type Db } from '../db';
import { badRequest, notFound } from '../http';
import { THUMB_CONSENT_REQUIRED, THUMB_NOTICE_UNRECORDED, THUMB_NOTICE_VERSION } from '../../../shared/thumbConsent';

export interface ConsentRow {
  userId: string;
  name: string;
  /** True while the person's agreement stands. */
  agreed: boolean;
  noticeVersion: string | null;
  agreedAt: string | null;
  witnessedByName: string;
  withdrawnAt: string | null;
  /**
   * True for someone enrolled before any of this was recorded. They are not blocked -- their fingerprint is
   * already stored and refusing to let them punch in would help nobody -- but the shop is shown that the
   * agreement needs asking for properly.
   */
  needsAsking: boolean;
  /** Whether a fingerprint is actually stored for this person right now. */
  enrolled: boolean;
}

/** The live consent for one person, or undefined. */
export async function liveConsent(db: Db, shopId: string, userId: string) {
  return one<{ id: string; notice_version: string; agreed_at: string }>(db,
    'SELECT id, notice_version, agreed_at FROM attendance_consents WHERE shop_id = $1 AND user_id = $2 AND withdrawn_at IS NULL',
    [shopId, userId]);
}

/**
 * Refuse to store a fingerprint for someone who has not agreed.
 *
 * Someone carried over from before this was recorded counts as agreed for the purpose of letting them carry on,
 * because their fingerprint is already stored and the alternative is locking a working employee out of their
 * own attendance. Taking a *new* fingerprint still needs a real agreement, which is what the version check does.
 */
export async function requireConsent(db: Db, shopId: string, userId: string): Promise<void> {
  const c = await liveConsent(db, shopId, userId);
  if (!c || c.notice_version === THUMB_NOTICE_UNRECORDED) throw badRequest(THUMB_CONSENT_REQUIRED);
}

export async function recordConsent(db: Db, shopId: string, userId: string, by: { id: string | null; name: string }) {
  const u = await one(db, 'SELECT id, name FROM users WHERE shop_id = $1 AND id = $2', [shopId, userId]);
  if (!u) throw notFound('Staff member');
  // A fresh agreement replaces an earlier, unrecorded one rather than sitting beside it: there is one live
  // consent per person, and it should be the one that was properly given.
  await db.query('UPDATE attendance_consents SET withdrawn_at = now(), withdrawn_note = $3 WHERE shop_id = $1 AND user_id = $2 AND withdrawn_at IS NULL AND notice_version = $4',
    [shopId, userId, 'Replaced when the agreement was recorded properly.', THUMB_NOTICE_UNRECORDED]);
  const row = await one(db,
    `INSERT INTO attendance_consents (shop_id, user_id, notice_version, witnessed_by, witnessed_by_name)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (shop_id, user_id) WHERE withdrawn_at IS NULL DO NOTHING
     RETURNING id, to_char(agreed_at, 'YYYY-MM-DD') AS agreed_on`,
    [shopId, userId, THUMB_NOTICE_VERSION, by.id, by.name]);
  return { id: row?.id ?? null, name: u.name as string, alreadyAgreed: !row };
}

/**
 * Take the agreement back, and delete the fingerprints in the same breath.
 *
 * The deletion is the whole point: a withdrawal that leaves the numbers on the server is not a withdrawal. The
 * consent row itself stays, now marked withdrawn, because the shop needs to be able to show both that consent
 * was given and that it was honoured when taken back. Attendance already recorded is untouched — those are the
 * shop's wage records, not biometric data.
 */
export async function withdrawConsent(db: Db, shopId: string, userId: string, note: string) {
  const c = await liveConsent(db, shopId, userId);
  if (!c) throw badRequest('There is no agreement on record for this person to withdraw.');
  await db.query('UPDATE attendance_consents SET withdrawn_at = now(), withdrawn_note = $3 WHERE id = $1 AND shop_id = $2',
    [c.id, shopId, note.slice(0, 300)]);
  const gone = await db.query(
    `UPDATE attendance_thumbs SET removed_at = now(), template = NULL
      WHERE shop_id = $1 AND user_id = $2 AND removed_at IS NULL`, [shopId, userId]);
  return { fingerprintsDeleted: gone.rowCount ?? 0 };
}

/**
 * Deletes the stored fingerprints of anyone who has left.
 *
 * Promised in the notice — "when your employment ends, your stored fingerprint is deleted" — so it has to
 * actually happen rather than wait for someone to remember. Attendance history is left alone.
 */
export async function purgeDepartedThumbs(db: Db, shopId: string): Promise<number> {
  const r = await db.query(
    `UPDATE attendance_thumbs t SET removed_at = now(), template = NULL
      WHERE t.shop_id = $1 AND t.removed_at IS NULL
        AND EXISTS (SELECT 1 FROM users u WHERE u.shop_id = t.shop_id AND u.id = t.user_id AND NOT u.active)`,
    [shopId]);
  return r.rowCount ?? 0;
}

/** Everyone who can punch in, with where their agreement stands. */
export async function consentList(db: Db, shopId: string): Promise<ConsentRow[]> {
  return (await many(db, `
    SELECT u.id AS user_id, u.name,
           c.notice_version, c.agreed_at, c.withdrawn_at, coalesce(c.witnessed_by_name, '') AS witnessed_by_name,
           EXISTS (SELECT 1 FROM attendance_thumbs t WHERE t.shop_id = u.shop_id AND t.user_id = u.id AND t.removed_at IS NULL) AS enrolled
      FROM users u
      LEFT JOIN attendance_consents c ON c.shop_id = u.shop_id AND c.user_id = u.id AND c.withdrawn_at IS NULL
     WHERE u.shop_id = $1 AND u.active
     ORDER BY u.name`, [shopId])).map((r) => ({
    userId: r.user_id,
    name: r.name,
    agreed: !!r.notice_version,
    noticeVersion: r.notice_version ?? null,
    agreedAt: r.agreed_at ? String(r.agreed_at) : null,
    witnessedByName: r.witnessed_by_name ?? '',
    withdrawnAt: r.withdrawn_at ? String(r.withdrawn_at) : null,
    needsAsking: r.notice_version === THUMB_NOTICE_UNRECORDED,
    enrolled: !!r.enrolled,
  }));
}

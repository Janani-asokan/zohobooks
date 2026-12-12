import { query, tx, type Db } from '../db';
import { hashPassword, randomToken } from '../auth';
import { deletedEmail, SHOP_RESTORE_DAYS } from '../../../shared/accountDeletion';

/**
 * Frees the mobile numbers of a closed shop, straight away. A number is a sign-in identity — one number, one login —
 * so keeping it through the restore window would stop the person signing up again with their own number. The rest of
 * the personal details (names, emails, passwords) stay for SHOP_RESTORE_DAYS so the shop can still be restored, and
 * go in the sweep below. A login that also belongs to another shop that is still open keeps its number: it is
 * someone else's staff too.
 */
export async function releasePhoneNumbers(db: Db, shopId: string) {
  const { rowCount } = await db.query(
    `UPDATE users SET phone = '' WHERE shop_id = $1 AND phone <> '' AND deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM user_shops us JOIN shops s ON s.id = us.shop_id
                        WHERE us.user_id = users.id AND us.shop_id <> $1 AND s.active)`, [shopId]);
  await db.query("UPDATE shops SET phone = '' WHERE id = $1", [shopId]);
  return rowCount ?? 0;
}

/**
 * Erases the personal details of a closed shop: the names, emails, phone numbers and passwords of its logins and of
 * the shop itself. A login that also belongs to another shop that is still open keeps its details. Bills, customers
 * and accounts stay until records_until, as GST law requires.
 */
export async function erasePersonalData(db: Db, shopId: string) {
  const users = (await db.query<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.shop_id = $1 AND u.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM user_shops us JOIN shops s ON s.id = us.shop_id
                        WHERE us.user_id = u.id AND us.shop_id <> $1 AND s.active)`, [shopId])).rows;
  for (const u of users) {
    await db.query(`UPDATE users SET name = 'Deleted user', email = $2, phone = '', password_hash = $3, active = false,
                      deleted_at = now(), must_change_password = false, failed_attempts = 0, locked_until = NULL WHERE id = $1`,
      [u.id, deletedEmail(u.id), await hashPassword(randomToken())]);
  }
  await db.query(`UPDATE shops SET owner_name = 'Deleted', email = '', phone = '', personal_data_erased_at = now() WHERE id = $1`, [shopId]);
  // The email log keeps that an email went out, but no longer to whom.
  await db.query(`UPDATE email_log SET recipient = 'deleted', cc = '' WHERE shop_id = $1`, [shopId]);
  return users.length;
}

/**
 * Hourly: shops closed by their owner more than SHOP_RESTORE_DAYS ago lose the rest of their personal details. Until
 * then the shop can still be restored through support — only the mobile numbers went at the moment of closing.
 */
export async function runAccountDeletions(): Promise<number> {
  const due = await query<{ id: string }>(
    `SELECT id FROM shops WHERE deletion_requested_at < now() - make_interval(days => $1)
       AND personal_data_erased_at IS NULL AND active = false`, [SHOP_RESTORE_DAYS]);
  for (const { id } of due) await tx((db) => erasePersonalData(db, id));
  return due.length;
}

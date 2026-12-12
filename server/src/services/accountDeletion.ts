import { query, tx, type Db } from '../db';
import { hashPassword, randomToken } from '../auth';
import { deletedEmail } from '../../../shared/accountDeletion';

/**
 * Erases the personal details of a closed shop: the names, emails, phone numbers and passwords of its logins and of
 * the shop itself. A login that also belongs to another shop that is still open keeps its details (it is someone
 * else's staff too). Bills, customers and accounts stay until records_until, as GST law requires.
 *
 * Runs in the same transaction as the close, so a number or an address is free to be used again at once: a mobile
 * number is a sign-in identity (one number, one login), and holding it back would lock the person out of signing up
 * again with their own number.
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
 * Hourly: catches any closed shop whose personal details are still there — one closed before erasing became part of
 * closing, or one whose erase could not finish at the time.
 */
export async function runAccountDeletions(): Promise<number> {
  const due = await query<{ id: string }>(
    'SELECT id FROM shops WHERE deletion_requested_at IS NOT NULL AND personal_data_erased_at IS NULL AND active = false');
  for (const { id } of due) await tx((db) => erasePersonalData(db, id));
  return due.length;
}

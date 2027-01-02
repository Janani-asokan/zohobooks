import { pruneIdempotencyKeys } from './idempotency';
import { runLeadReminders } from './services/salesLeads';
import { runAccountDeletions } from './services/accountDeletion';
import { pruneOutboundLogs } from './services/outbound';
import { trimReceipts } from './services/deliveryReceipts';
import { config } from './config';
import { query, withTenant } from './db';
import { sendMail } from './mailer';
import { runBackup } from './services/backup';
import { createInvoice } from './services/documents';
import { getOrg } from './services/common';
import { emailReminder } from './routes/shop/sales';
import { todayISO } from './auth';
import { runLicenseJob } from './services/licenses';
import { lastDayOfMonth, monthlyGraceEnd, nextDay } from '../../shared/billing';
import { billingPolicy } from './services/subscriptionCycle';
import { featureByKey } from '../../shared/features';

const addPeriod = (iso: string, f: string) => {
  const d = new Date(iso + 'T00:00:00');
  if (f === 'weekly') d.setDate(d.getDate() + 7);
  else if (f === 'monthly') d.setMonth(d.getMonth() + 1);
  else if (f === 'quarterly') d.setMonth(d.getMonth() + 3);
  else d.setFullYear(d.getFullYear() + 1);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/**
 * Generates invoices for every recurring profile that is due (catches up missed periods). Shops without the
 * Recurring invoices feature are skipped and their profiles are left untouched. When the feature is turned on again,
 * periods that fell while it was off are passed over rather than billed all at once.
 */
export async function runRecurring(today = todayISO()) {
  const shops = await query(`SELECT s.id, f.starts_on AS feature_since FROM shops s
    JOIN shop_features f ON f.shop_id = s.id AND f.feature_key = 'recurring' AND f.status = 'active' AND f.starts_on <= $1 AND (f.ends_on IS NULL OR f.ends_on >= $1)
    WHERE s.active AND s.license_end >= $1`, [today]);
  let created = 0;
  for (const s of shops) {
    await withTenant(s.id, async (db) => {
      const due = (await db.query("SELECT * FROM recurring_profiles WHERE shop_id = $1 AND active AND next_date <= $2 AND (end_date IS NULL OR next_date <= end_date) FOR UPDATE SKIP LOCKED", [s.id, today])).rows;
      for (const p of due) {
        let next = p.next_date as string;
        while (next < s.feature_since && next <= today) next = addPeriod(next, p.frequency); // periods while the feature was off
        while (next <= today && (!p.end_date || next <= p.end_date)) {
          await db.query('SAVEPOINT rec');
          try {
            await createInvoice(db, null, s.id, {
              customerId: p.customer_id, date: next, dueDate: addDays(next, p.terms_days),
              branchId: p.branch_id, lines: p.lines, withGst: p.with_gst, reverseCharge: false, tcsRate: 0, notes: p.notes,
            }, { issue: p.auto_issue, source: 'recurring', recurringId: p.id });
            await db.query('RELEASE SAVEPOINT rec');
            created++;
          } catch (e) {
            await db.query('ROLLBACK TO SAVEPOINT rec');
            console.error(`[recurring] profile ${p.id} failed:`, (e as Error).message);
            await db.query('UPDATE recurring_profiles SET active = false WHERE id = $1', [p.id]);
            break;
          }
          next = addPeriod(next, p.frequency);
        }
        await db.query('UPDATE recurring_profiles SET next_date = $2, last_run_at = now() WHERE id = $1', [p.id, next]);
      }
    });
  }
  return created;
}

/** Emails overdue-invoice reminders for shops that turned on auto reminders (at most every N days per invoice). */
export async function runReminders() {
  const shops = await query('SELECT id FROM shops WHERE active AND license_end >= current_date');
  let sent = 0;
  for (const s of shops) {
    await withTenant(s.id, async (db) => {
      const org = await getOrg(db, s.id);
      if (!org.auto_reminders) return;
      const invs = (await db.query(
        `SELECT * FROM invoices WHERE shop_id = $1 AND status = 'Issued' AND due_date < current_date AND total - amount_paid - amount_credited > 0
           AND (last_reminder_at IS NULL OR last_reminder_at < now() - make_interval(days => $2)) LIMIT 200`,
        [s.id, org.reminder_days],
      )).rows;
      for (const inv of invs) {
        const r = await emailReminder(db, s.id, inv, org);
        await db.query("INSERT INTO reminder_log (shop_id, invoice_id, channel, status, detail) VALUES ($1,$2,'email',$3,$4)", [s.id, inv.id, r.status, `Auto: ${r.detail}`]);
        await db.query('UPDATE invoices SET last_reminder_at = now() WHERE id = $1', [inv.id]);
        if (r.status === 'sent') sent++;
      }
    });
  }
  return sent;
}

/** Emails shop owners 15, 7 and 1 day(s) before their license expires. Monthly shops are told separately. */
export async function runLicenseReminders() {
  const rows = await query(
    `SELECT s.id, s.name, s.license_end, u.email, u.name AS owner, s.license_end - current_date AS days
       FROM shops s JOIN users u ON u.shop_id = s.id AND u.role = 'Owner'
      WHERE s.active AND s.renews AND s.billing_cycle <> 'monthly' AND s.license_end - current_date IN (15, 7, 1)
        AND (s.last_expiry_reminder IS NULL OR s.last_expiry_reminder < current_date)`,
  );
  for (const r of rows) {
    await sendMail({
      kind: 'licence_expiry', shopId: r.id,
      to: r.email,
      subject: `Your Corpus360 license expires in ${r.days} day${r.days > 1 ? 's' : ''}`,
      text: `Hi ${r.owner},\n\nThe license for "${r.name}" expires on ${r.license_end}. Renew from ${config.appUrl}/app/billing to avoid interruption.`,
    });
    await query('UPDATE shops SET last_expiry_reminder = current_date WHERE id = $1', [r.id]);
  }
  return rows.length;
}

/**
 * Tells monthly shops that their next month is due, three days before and again once it has fallen due.
 *
 * It sends a notice and a link to pay; it does not collect anything. This product's payment gateway is used for
 * one-off hosted checkouts, with no mandate, autopay or subscription set up on it, so there is no standing
 * authority to charge a saved card. Nothing here marks a licence renewed — only a settled payment does that.
 */
export async function runMonthlyRenewalNotices() {
  const policy = await billingPolicy();
  // Every shop with something monthly falling due: the licence, an add-on, or both. One email covers the lot,
  // because three separate emails about the same 1st of the month is how people stop reading them.
  const rows = await query(
    `SELECT s.id, s.name, to_char(s.license_end, 'YYYY-MM-DD') AS license_end, s.billing_cycle, s.renews, u.email, u.name AS owner,
            s.license_end - current_date AS days
       FROM shops s JOIN users u ON u.shop_id = s.id AND u.role = 'Owner'
      WHERE s.active AND s.plan_id <> 'trial'
        AND (s.last_expiry_reminder IS NULL OR s.last_expiry_reminder < current_date)
        AND (
          -- Anything the business has told us not to renew is left out: we stop asking, and it runs to the
          -- date it was paid to.
          (s.billing_cycle = 'monthly' AND s.renews AND s.license_end - current_date <= 3)
          OR EXISTS (SELECT 1 FROM shop_features f WHERE f.shop_id = s.id AND f.status = 'active'
                       AND f.cycle = 'monthly' AND f.source = 'paid' AND f.renews
                       AND f.ends_on IS NOT NULL AND f.ends_on - current_date <= 3)
        )`,
  );
  let sent = 0;
  for (const r of rows) {
    const addons = await query(
      `SELECT f.feature_key, to_char(f.ends_on, 'YYYY-MM-DD') AS ends_on FROM shop_features f
        WHERE f.shop_id = $1 AND f.status = 'active' AND f.cycle = 'monthly' AND f.source = 'paid' AND f.renews
          AND f.ends_on IS NOT NULL AND f.ends_on - current_date <= 3
        ORDER BY f.ends_on, f.feature_key`,
      [r.id],
    );
    const licenceDue = r.billing_cycle === 'monthly' && r.renews !== false && Number(r.days) <= 3;
    const lines: string[] = [];
    if (licenceDue) {
      const next = nextDay(String(r.license_end));
      lines.push(`· Your subscription, paid up to ${r.license_end}. The next month runs ${next} to ${lastDayOfMonth(next)}.`);
    }
    for (const a of addons) {
      const next = nextDay(String(a.ends_on));
      lines.push(`· ${featureByKey(String(a.feature_key))?.name ?? a.feature_key}, paid up to ${a.ends_on}. The next month runs ${next} to ${lastDayOfMonth(next)}.`);
    }
    if (!lines.length) continue;
    const over = licenceDue && Number(r.days) < 0;
    const grace = monthlyGraceEnd(String(r.license_end), policy.graceDays);
    await sendMail({
      kind: 'licence_expiry', shopId: r.id,
      to: r.email,
      subject: over ? 'Your Corpus360 Lite monthly payment is due' : `Corpus360 Lite: what renews next for ${r.name}`,
      text: `Hi ${r.owner},\n\nThese are the monthly items coming up for "${r.name}":\n\n${lines.join('\n')}`
        + `\n\nPay for them at ${config.appUrl}/app/billing (subscription) and ${config.appUrl}/app/features (add-ons).`
        + `\n\nThis is a reminder, not a charge: we do not hold any standing authority to take the money, so nothing`
        + ` is collected until you pay.${over ? ` Your licence keeps working until ${grace}.` : ''}`,
    });
    await query('UPDATE shops SET last_expiry_reminder = current_date WHERE id = $1', [r.id]);
    sent += 1;
  }
  return sent;
}

export function startJobs() {
  if (!config.jobs.enabled) return;
  const safe = (name: string, fn: () => Promise<unknown>) => () => fn().catch((e) => console.error(`[job:${name}]`, e));
  const hourly = () => {
    safe('recurring', runRecurring)();
    safe('reminders', runReminders)();
    safe('license', runLicenseReminders)();
    safe('monthly-renewals', runMonthlyRenewalNotices)();
    // Sales leads nobody has called within 2 hours: one reminder to the sales inbox.
    safe('lead-reminders', runLeadReminders)();
    // Warehouse licences: statuses, 90/60/30/7/0-day reminders, renewal invoices. Idempotent, so hourly is safe.
    safe('warehouse-licenses', () => runLicenseJob())();
    // Shops closed by their owner: wipe login details once the restore window has passed.
    safe('account-deletions', runAccountDeletions)();
    // Email and API-call logs older than their keep periods (EMAIL_LOG_DAYS, API_LOG_DAYS).
    safe('outbound-logs', pruneOutboundLogs)();
    // Delivery receipts older than RECEIPT_LOG_DAYS. Kept for less time than the API log: these rows hold numbers.
    safe('delivery-receipts', trimReceipts)();
    safe('idempotency-keys', pruneIdempotencyKeys)();
    safe('sessions', () => query("DELETE FROM sessions WHERE expires_at < now(); DELETE FROM password_resets WHERE expires_at < now() - interval '7 days'; DELETE FROM signup_verifications WHERE expires_at < now() - interval '1 day' OR verified_at < now() - interval '1 day'"))();
  };
  setTimeout(hourly, 10_000);
  setInterval(hourly, 60 * 60_000);
  if (config.backups.enabled) setInterval(safe('backup', runBackup), 24 * 60 * 60_000);
}

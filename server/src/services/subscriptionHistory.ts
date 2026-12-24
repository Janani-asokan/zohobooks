/**
 * The record of which plan a shop was on, over which dates, and how that came about.
 *
 * Add-ons have kept this since they existed, in shop_features. The plan kept none: a shop that moved from
 * Standard to Premium left no trace of when, and "Subscription history" had nothing to show. Written at every
 * point a licence is extended -- a gateway payment, a payment the provider recorded, or an extension support
 * granted -- so the list is the truth rather than something reconstructed from payments afterwards.
 */
import type { Db } from '../db';

export type PeriodSource = 'trial' | 'paid' | 'recorded' | 'granted' | 'migrated';

export interface PeriodInput {
  planId: string;
  startsOn: string;
  endsOn: string;
  cycle: 'monthly' | 'yearly';
  source: PeriodSource;
  amount?: number;
  taxAmount?: number;
  paymentId?: string | null;
  note?: string;
}

export async function recordSubscriptionPeriod(db: Db, shopId: string, p: PeriodInput): Promise<void> {
  // A replayed settlement must not add the same stretch twice: one payment buys one period.
  if (p.paymentId) {
    const { rows } = await db.query('SELECT 1 FROM subscription_periods WHERE payment_id = $1', [p.paymentId]);
    if (rows.length) return;
  }
  await db.query(
    `INSERT INTO subscription_periods (shop_id, plan_id, starts_on, ends_on, cycle, source, amount, tax_amount, payment_id, note)
     VALUES ($1,$2,$3::date,$4::date,$5,$6,$7,$8,$9,$10)`,
    [shopId, p.planId, p.startsOn, p.endsOn, p.cycle, p.source, p.amount ?? 0, p.taxAmount ?? 0, p.paymentId ?? null, p.note ?? ''],
  );
}

export interface SubscriptionPeriod {
  id: string; planId: string; startsOn: string; endsOn: string; cycle: 'monthly' | 'yearly';
  source: PeriodSource; amount: number; taxAmount: number; paymentId: string | null; note: string;
  /** True for the stretch covering today. */
  current: boolean;
}

/**
 * Make sure the stretch the shop is in right now is on the record.
 *
 * A licence can reach its expiry date by routes this table does not see: a shop that existed before the table
 * did, a demo shop the seed created, or support editing an expiry straight in the database. Without this, such
 * a shop opens Subscription history and finds it empty while plainly being subscribed -- which reads as lost
 * records rather than as an unrecorded one. Writing the stretch the licence itself proves is the honest
 * repair, and it is marked 'migrated' so nobody mistakes it for a payment we took.
 */
export async function ensureCurrentPeriod(db: Db, shopId: string): Promise<void> {
  await db.query(
    `INSERT INTO subscription_periods (shop_id, plan_id, starts_on, ends_on, cycle, source, note)
     SELECT s.id, s.plan_id, s.license_start, s.license_end,
            CASE WHEN s.billing_cycle = 'monthly' THEN 'monthly' ELSE 'yearly' END,
            CASE WHEN s.plan_id = 'trial' THEN 'trial' ELSE 'migrated' END,
            'Taken from the licence itself, which had no period recorded against it.'
       FROM shops s
      WHERE s.id = $1
        AND NOT EXISTS (
          SELECT 1 FROM subscription_periods p
           WHERE p.shop_id = s.id AND p.starts_on <= current_date AND p.ends_on >= current_date)`,
    [shopId]);
}

export async function subscriptionPeriods(db: Db, shopId: string, limit = 50): Promise<SubscriptionPeriod[]> {
  await ensureCurrentPeriod(db, shopId);
  const { rows } = await db.query(
    `SELECT *, (starts_on <= current_date AND ends_on >= current_date) AS current
       FROM subscription_periods WHERE shop_id = $1 ORDER BY starts_on DESC, created_at DESC LIMIT $2`,
    [shopId, limit]);
  return rows.map((r) => ({
    id: r.id, planId: r.plan_id, startsOn: String(r.starts_on).slice(0, 10), endsOn: String(r.ends_on).slice(0, 10),
    cycle: r.cycle === 'monthly' ? 'monthly' : 'yearly', source: r.source, amount: Number(r.amount),
    taxAmount: Number(r.tax_amount), paymentId: r.payment_id ?? null, note: r.note, current: !!r.current,
  }));
}

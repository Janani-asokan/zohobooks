/**
 * What happens when Cashfree says an order is paid.
 *
 * Both the browser's "did that go through?" call and Cashfree's webhook end up here, so a licence renewal and an
 * add-on purchase are settled exactly the same way however the news reaches us. The row was written before the
 * customer ever saw a payment page, so nothing here trusts the browser or the webhook body about what was bought.
 *
 * Safe to run twice: the caller holds the row with SELECT ... FOR UPDATE and skips a row already marked paid, so a
 * replayed webhook cannot extend a licence twice or give an add-on a second year.
 */
import type { Db } from '../db';
import { one } from '../db';
import { applyPaidPeriod } from './subscriptionCycle';
import { recordSubscriptionPeriod } from './subscriptionHistory';
import { activateFeature } from './features';
import { assignInvoiceNo } from './licenseInvoice';
import { featureByKey } from '../../../shared/features';

export interface PendingPayment {
  id: string; shop_id: string; plan_id: string; years: number; status: string;
  kind?: string | null; feature_key?: string | null; feature_level?: string | null;
  /** How the licence was bought. A monthly row carries the calendar month it paid for. */
  cycle?: string | null; period_start?: string | null; period_end?: string | null;
  /** What was charged, for the subscription history row this settlement writes. */
  amount?: number | string | null; tax_amount?: number | string | null;
}

/**
 * Gives the shop what it paid for and marks the row paid, inside the caller's transaction.
 * Returns the payment id when this call is the one that settled it, or null when it was already settled.
 */
/** Today in the business timezone (the process runs on it; see src/tz.ts), as YYYY-MM-DD. */
const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

export async function settlePaidOrder(db: Db, sp: PendingPayment, reference: string): Promise<string | null> {
  if (sp.status === 'paid') return null;

  if ((sp.kind ?? 'license') === 'addon') {
    const key = String(sp.feature_key);
    const level = String(sp.feature_level);
    const f = featureByKey(key);
    if (!f) throw new Error(`paid for an unknown add-on: ${key}`);
    // A month bought on the calendar ends on the day it was quoted and charged for, which is written on the row.
    // A year is still whole days added to whatever is left of a period the shop already has, so buying early
    // never loses days.
    let ends: string;
    if (sp.cycle === 'monthly' && sp.period_end) {
      ends = String(sp.period_end).slice(0, 10);
    } else {
      const cur = await one<{ ends_on: string | null }>(
        db,
        `SELECT ends_on FROM shop_features WHERE shop_id = $1 AND feature_key = $2 AND status = 'active'
           AND starts_on <= current_date AND (ends_on IS NULL OR ends_on >= current_date)
         ORDER BY ends_on DESC NULLS FIRST LIMIT 1`,
        [sp.shop_id, key],
      );
      // Whole calendar days, anchored at UTC midnight so the arithmetic is exact, with "today" read in the
      // business timezone the rest of the system uses. Reading it off toISOString() instead would hand a shop
      // buying at 1am IST an expiry a day short, because UTC is still on yesterday's date.
      const base = cur?.ends_on && cur.ends_on > today() ? cur.ends_on : today();
      ends = new Date(Date.parse(`${base}T00:00:00Z`) + sp.years * 365 * 86400000).toISOString().slice(0, 10);
    }
    await activateFeature(db, sp.shop_id, key, { level, source: 'paid', endsOn: ends, cycle: sp.cycle === 'monthly' ? 'monthly' : 'yearly', note: sp.cycle === 'monthly' ? `Paid online · ${sp.period_start ? String(sp.period_start).slice(0, 10) : ends} to ${ends}` : 'Paid online' }, 'cashfree');
  } else {
    // The period was worked out and charged for when the order was made, so settling uses that same period
    // rather than recomputing it from today: a payment that lands a day late still buys what it paid for.
    const periodEnd = sp.period_end ? String(sp.period_end).slice(0, 10) : null;
    const period = await applyPaidPeriod(db, sp.shop_id, sp.plan_id, { cycle: sp.cycle === 'monthly' ? 'monthly' : 'yearly', periodEnd, years: sp.years });
    // Written here rather than worked out from the payments list later, so the history says what really happened.
    await recordSubscriptionPeriod(db, sp.shop_id, {
      planId: sp.plan_id, startsOn: period.startsOn, endsOn: period.endsOn,
      cycle: sp.cycle === 'monthly' ? 'monthly' : 'yearly', source: 'paid',
      amount: Number(sp.amount ?? 0), taxAmount: Number(sp.tax_amount ?? 0), paymentId: sp.id,
    });
  }

  await db.query("UPDATE subscription_payments SET status = 'paid', reference = $2, paid_at = now() WHERE id = $1", [sp.id, reference]);
  // Numbered in the same transaction that marks it paid, so a payment is never left paid but uninvoiced.
  await assignInvoiceNo(db, sp.id);
  return sp.id;
}

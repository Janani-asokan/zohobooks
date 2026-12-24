/**
 * Cashfree's payment webhook. Public (Cashfree has no session with us), so every POST must carry a valid
 * x-webhook-signature made with the Cashfree secret key over the exact raw bytes — which is why this router is
 * mounted before the JSON body parser and outside the session and CSRF checks.
 *
 * Why it exists at all: a shop that pays by UPI often closes the tab, or loses signal, before the browser comes
 * back to tell us. Without this, their money would have left their account with the licence not extended. With it,
 * Cashfree tells us directly and the licence is extended the moment the payment succeeds.
 *
 * Nothing here trusts the body's own idea of what was bought: the amount, plan and years come from the
 * subscription_payments row we wrote before the customer ever reached the payment page.
 */
import express, { Router } from 'express';
import { one, tx } from '../db';
import { fetchOrder, verifyWebhook } from '../integrations/cashfree';
import { emailLicenseInvoice } from '../services/licenseInvoice';
import { settlePaidOrder } from '../services/settle';

export const cashfreeWebhookRouter = Router();

cashfreeWebhookRouter.post('/', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyWebhook(raw, req.header('x-webhook-timestamp'), req.header('x-webhook-signature'))) return res.sendStatus(401);

  let payload: any;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { return res.sendStatus(400); }

  const orderId = String(payload?.data?.order?.order_id ?? '');
  if (!orderId) return res.sendStatus(200);

  const paymentStatus = String(payload?.data?.payment?.payment_status ?? '');
  const success = String(payload?.type ?? '') === 'PAYMENT_SUCCESS_WEBHOOK' || paymentStatus === 'SUCCESS';

  /*
   * A payment that did not go through is worth recording too.
   *
   * Until this was added, a refused card or a UPI request the bank turned down left the row sitting at
   * 'created' for ever, which is the same thing a closed tab leaves behind. A shop asking "why did my payment
   * fail" had nothing to look at, and support had nothing to quote. Cashfree's own words for what went wrong
   * are kept verbatim, because paraphrasing a bank's reason is how people end up retrying the thing that will
   * not work.
   */
  const failed = String(payload?.type ?? '') === 'PAYMENT_FAILED_WEBHOOK'
    || paymentStatus === 'FAILED' || paymentStatus === 'USER_DROPPED' || paymentStatus === 'CANCELLED';
  if (failed) {
    const reason = String(payload?.data?.error_details?.error_description
      ?? payload?.data?.payment?.payment_message ?? '').slice(0, 300);
    const code = String(payload?.data?.error_details?.error_code ?? paymentStatus).slice(0, 60);
    await tx(async (db) => {
      // Only a payment still waiting can fail. One already settled stays settled: a late failure notice for an
      // order that really was paid must never undo an extended licence.
      await db.query(
        `UPDATE subscription_payments SET status = 'failed', failed_at = now(), failure_reason = $2, failure_code = $3
          WHERE gateway_order_id = $1 AND status = 'created'`,
        [orderId, reason || 'The payment did not go through. Your bank did not say why.', code]);
    }).catch((e) => console.error('[cashfree] could not record the failure:', (e as Error).message));
    return res.sendStatus(200);
  }

  if (!success) return res.sendStatus(200);

  try {
    // The signature proves the message came from Cashfree, and this proves the order really is paid: the status
    // is read back from Cashfree's own API rather than taken from the message we were handed.
    const status = await fetchOrder(orderId);
    if (!status.paid) return res.sendStatus(200);
    // Returns the row this delivery settled, if any, so only the delivery that did the work sends the invoice.
    const settled = await tx(async (db): Promise<{ shopId: string; paymentId: string } | null> => {
      const sp = await one(db, 'SELECT * FROM subscription_payments WHERE gateway_order_id = $1 FOR UPDATE', [orderId]);
      if (!sp) return null;                      // not an order of ours
      // the browser may already have settled it, or this webhook was sent twice
      const paid = await settlePaidOrder(db, sp as never, status.reference);
      return paid ? { shopId: sp.shop_id, paymentId: paid } : null;
    });
    // After the commit, and never allowed to fail the delivery: Cashfree is told the payment was taken whether
    // or not the email went out, because a retry would only try to extend an already-extended licence.
    if (settled) await emailLicenseInvoice(settled.shopId, settled.paymentId);
    res.sendStatus(200);
  } catch (e) {
    // A 5xx makes Cashfree deliver again later; extending is guarded by the status check above, so a repeat
    // delivery cannot extend a licence twice.
    console.error('[cashfree] webhook failed:', (e as Error).message);
    res.sendStatus(500);
  }
});

/**
 * Cashfree Payments, for shops paying their Corpus360 licence.
 *
 * The flow has three parts, and only the middle one happens in the browser:
 *
 *   1. we create an order on Cashfree's servers and get back a payment session id;
 *   2. the browser opens Cashfree's own checkout with that id, so card and UPI details never touch us;
 *   3. we ask Cashfree what happened.
 *
 * Step 3 is the one that matters. We never believe the browser about whether money moved: the licence is extended
 * only after Cashfree's own API says the order is PAID. A webhook does the same job for the customer who pays and
 * then closes the tab before the page comes back.
 *
 * Keys live in the environment, never in the database and never in the client bundle.
 * API reference: https://docs.cashfree.com/reference/pg-new-apis-endpoint
 */
import crypto from 'node:crypto';
import { config } from '../config';
import { HttpError } from '../http';
import { trackedFetch } from '../services/outbound';

/** Cashfree's API version. Pinned: their responses change shape between versions. */
const API_VERSION = '2023-08-01';
const BASE = (mode: string) => (mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg');

export const cashfreeEnabled = () => !!config.cashfree;

const keys = () => {
  const cf = config.cashfree;
  if (!cf) throw new HttpError(501, 'Online payments are not set up yet. Contact your service provider.', 'not_configured');
  return cf;
};

const headers = () => {
  const cf = keys();
  return {
    'Content-Type': 'application/json',
    'x-api-version': API_VERSION,
    'x-client-id': cf.appId,
    'x-client-secret': cf.secretKey,
  };
};

export interface NewOrder {
  orderId: string;
  /** What the browser hands to Cashfree's checkout. Not a secret in the way the keys are, but short-lived. */
  paymentSessionId: string;
  /** 'sandbox' or 'production': the checkout script needs to be told which. */
  mode: string;
  amount: number;
}

/**
 * Opens an order with Cashfree. `orderId` is ours, so the payment can always be traced back to the row we wrote
 * before the customer ever reached the payment page.
 */
export async function createOrder(input: {
  orderId: string;
  amountRupees: number;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  returnUrl: string;
  note: string;
}): Promise<NewOrder> {
  const cf = keys();
  const res = await trackedFetch('cashfree', 'plan_payment', `${BASE(cf.mode)}/orders`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      order_id: input.orderId,
      order_amount: Number(input.amountRupees.toFixed(2)),
      order_currency: 'INR',
      order_note: input.note.slice(0, 200),
      customer_details: {
        customer_id: input.customerId,
        customer_name: input.customerName.slice(0, 100),
        customer_email: input.customerEmail,
        // Cashfree insists on a phone number. Shops that never gave one still have to be able to pay, so a
        // placeholder goes in rather than the payment being refused for a field nobody uses.
        customer_phone: /^[6-9]\d{9}$/.test(input.customerPhone) ? input.customerPhone : '9999999999',
      },
      order_meta: { return_url: input.returnUrl },
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { payment_session_id?: string; order_id?: string; message?: string };
  if (!res.ok || !body.payment_session_id) {
    // Cashfree's own words help support far more than a generic failure, but they are not shown to the shop.
    console.error('[cashfree] order failed', res.status, body.message ?? '');
    throw new HttpError(502, 'Could not start the payment. Please try again in a moment.', 'gateway_error');
  }
  // Our own order id is returned, not the one echoed back: it is the id our row was written under, and the only
  // one that can find that row again when the payment is settled.
  return { orderId: input.orderId, paymentSessionId: body.payment_session_id, mode: cf.mode, amount: input.amountRupees };
}

export interface OrderStatus {
  paid: boolean;
  status: string;
  amount: number;
  /** Cashfree's own payment reference, for the shop's records and for support. */
  reference: string;
}

/**
 * Asks Cashfree what became of an order. This, not the browser, decides whether a licence is extended.
 * An order that is not PAID is simply reported as such; it is not an error.
 */
export async function fetchOrder(orderId: string): Promise<OrderStatus> {
  const cf = keys();
  const res = await trackedFetch('cashfree', 'plan_payment', `${BASE(cf.mode)}/orders/${encodeURIComponent(orderId)}`, { method: 'GET', headers: headers() });
  if (!res.ok) {
    console.error('[cashfree] order lookup failed', res.status);
    throw new HttpError(502, 'Could not check the payment just now. If money has left your account, it will be matched within a few minutes.', 'gateway_error');
  }
  const body = (await res.json().catch(() => ({}))) as { order_status?: string; order_amount?: number; cf_order_id?: string | number };
  const status = String(body.order_status ?? 'UNKNOWN');
  return { paid: status === 'PAID', status, amount: Number(body.order_amount ?? 0), reference: String(body.cf_order_id ?? '') };
}

/**
 * Cashfree signs each webhook as base64(HMAC-SHA256(timestamp + rawBody, secretKey)).
 * Compared in constant time, and over the exact bytes that arrived rather than anything re-serialised.
 */
export function verifyWebhook(rawBody: Buffer, timestamp: string | undefined, signature: string | undefined): boolean {
  const cf = config.cashfree;
  if (!cf || !timestamp || !signature) return false;
  const expected = crypto.createHmac('sha256', cf.secretKey).update(timestamp + rawBody.toString('utf8')).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * MSG91's delivery reports: what actually happened to a sign-in code, a bill message or an attendance alert after
 * MSG91 said "success".
 *
 * Public, because MSG91 has no session with us. Meta signs its webhook body and Cashfree signs its own, so those
 * two can be verified properly; MSG91 publishes no signature scheme, no shared secret and no documented payload
 * for this callback at all. So authentication here is a long random token in the URL path, which is what is left
 * when a provider offers nothing better. The token is compared in constant time and never logged; the URL is
 * therefore a secret, and the super admin screen says so plainly rather than leaving someone to guess.
 *
 * It answers 200 to anything it can parse, including reports it cannot understand. A 5xx would make MSG91 retry,
 * and a retry cannot fix a payload we do not recognise -- it would just arrive again. Unrecognised reports are
 * stored whole and counted instead, which is the only honest way to find out what MSG91 really sends.
 */
import express, { Router } from 'express';
import crypto from 'node:crypto';
import { config } from '../config';
import { applyReceipt } from '../services/deliveryReceipts';

export const msg91WebhookRouter = Router();

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/**
 * MSG91's dashboard may send reports as JSON or as a form post, and some providers send a JSON array of several
 * reports in one request. All three are accepted; the body is read raw so a wrong content-type cannot lose it.
 */
function parseBody(raw: Buffer, contentType: string): unknown {
  const text = raw.toString('utf8').trim();
  if (!text) return null;
  if (/json/i.test(contentType) || text.startsWith('{') || text.startsWith('[')) {
    try { return JSON.parse(text); } catch { /* fall through: a mislabelled form post is still worth reading */ }
  }
  const form = new URLSearchParams(text);
  const out: Record<string, string> = {};
  for (const [k, v] of form) out[k] = v;
  /*
   * MSG91's own console shows examples where the form carries a single field whose value is itself JSON. Read it
   * if so, rather than storing a string that looks like data but cannot be queried.
   */
  if (Object.keys(out).length === 1) {
    const only = Object.values(out)[0] ?? '';
    if (only.startsWith('{') || only.startsWith('[')) {
      try { return JSON.parse(only); } catch { /* keep the form as it came */ }
    }
  }
  return Object.keys(out).length ? out : text;
}

const handler = async (req: express.Request, res: express.Response) => {
  const expected = config.msg91WebhookToken;
  if (!expected) return res.sendStatus(404); // Not configured: the route should not look like it exists.
  if (!same(String(req.params.token ?? ''), expected)) return res.sendStatus(401);

  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const payload = parseBody(raw, req.header('content-type') ?? '');
  if (payload == null) return res.sendStatus(400);

  // Several reports can share one request; each is applied on its own so one bad entry cannot lose the rest.
  const items = Array.isArray(payload) ? payload : [payload];
  let matched = 0;
  for (const item of items.slice(0, 200)) {
    try {
      const out = await applyReceipt(item);
      matched += out.matched;
    } catch (e) {
      console.error('[msg91] a delivery report could not be stored:', (e as Error).message);
    }
  }
  /*
   * The count goes back to MSG91 and into our own logs: if reports are arriving and matching nothing, that shows
   * up here as a stream of zeros rather than as silence.
   */
  res.json({ ok: true, received: items.length, matched });
};

// MSG91's console may be configured with the token on the path or as ?token=. Both work; both are the same secret.
msg91WebhookRouter.post('/:token', express.raw({ type: '*/*', limit: '1mb' }), handler);
msg91WebhookRouter.post('/', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
  (req.params as Record<string, string>).token = String(req.query.token ?? '');
  return handler(req, res);
});

/**
 * Some consoles check the URL with a GET before they will save it. Answering 200 for the right token and 401 for
 * a wrong one lets that check pass without revealing anything about what is behind it.
 */
msg91WebhookRouter.get('/:token', (req, res) => {
  const expected = config.msg91WebhookToken;
  if (!expected) return res.sendStatus(404);
  if (!same(String(req.params.token ?? ''), expected)) return res.sendStatus(401);
  res.json({ ok: true });
});

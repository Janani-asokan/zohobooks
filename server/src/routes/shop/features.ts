import { Router } from 'express';
import { z } from 'zod';
import { perm } from '../../auth';
import { audit } from '../../audit';
import { badRequest, parse } from '../../http';
import { query } from '../../db';
import { aiBalance } from '../../services/aiUsage';
import { CORE_FEATURES, featureByKey, offeredTo } from '../../../../shared/features';
import { cashfreeEnabled, createOrder, fetchOrder } from '../../integrations/cashfree';
import { config } from '../../config';
import { licenseTax } from '../../../../shared/licenseTax';
import { emailLicenseInvoice } from '../../services/licenseInvoice';
import { settlePaidOrder } from '../../services/settle';
import { one, tx } from '../../db';
import { notFound } from '../../http';
import { cancelRequest, loadEntitlements, priceList, requestFeature, setFeatureRenewal, shopFeatureHistory } from '../../services/features';
import { T } from './ctx';
import { quoteAddonCycle } from '../../services/subscriptionCycle';

/**
 * The add-on marketplace: what can be switched on, what it costs, what this shop has, and buying it.
 *
 * Mounted so that a shop whose licence has EXPIRED can still reach it. An expired shop has to be able to see its
 * plan, see the add-ons it owns, pick what it wants and pay -- locking it out of the shop window is how you lose
 * a renewal. Nothing here turns a feature on by itself; only a verified payment does that.
 */
export const marketplaceRouter = Router();

/** The rest of the Features page -- AI credits -- which needs a live licence like any other working feature. */
export const featuresRouter = Router();

marketplaceRouter.get(
  '/features',
  perm('admin'),
  T(async (_db, _req, c) => {
    const [prices, ent, history, org] = await Promise.all([
      priceList(), loadEntitlements(c.shopId), shopFeatureHistory(c.shopId),
      query('SELECT state FROM organizations WHERE shop_id = $1', [c.shopId]),
    ]);
    return {
      // The screen needs to know whether it can sell, or it would offer a Buy button that goes nowhere.
      onlinePayments: cashfreeEnabled(),
      // Our prices exclude GST, so the screen can show the tax before asking anyone to pay it.
      placeOfSupply: String(org[0]?.state ?? ''),
      features: offeredTo(ent).map((f) => {
        const current = history.find((h) => h.feature === f.key && h.status === 'active' && h.live);
        const request = history.find((h) => h.feature === f.key && h.status === 'requested');
        return {
          key: f.key, name: f.name, group: f.group === 'Grow' ? 'Grow your business' : f.group, summary: f.summary, includes: f.includes, retired: f.retired ?? null,
          levels: f.levels.map((l) => ({ ...l, ...prices.find((p) => p.feature === f.key && p.level === l.key)! })),
          on: !!ent[f.key],
          level: ent[f.key] ?? null,
          source: current?.source ?? null,
          endsOn: current?.endsOn ?? null,
          /** Monthly add-ons end with the calendar month and fall due alongside the subscription. */
          cycle: current?.cycle ?? 'yearly',
          /**
           * Whether this add-on is set to carry on past the date it is paid to. Turned off, it keeps working
           * until endsOn and then stops; the money already paid is untouched and the history stays.
           */
          renews: current ? current.renews !== false : true,
          /** Only a paid period can be stopped — a complimentary or trial one is ours to end, not theirs. */
          canStopRenewal: !!current && current.source === 'paid',
          requested: request ? { level: request.level, at: request.createdAt } : null,
        };
      }),
      history: history.slice(0, 50),
    };
  }),
);

marketplaceRouter.post(
  '/features/:key/request',
  perm('admin'),
  T(async (db, req, c) => {
    const b = parse(z.object({ level: z.string().min(1).max(40), note: z.string().trim().max(300).default('') }), req.body);
    const id = await requestFeature(c.shopId, req.params.key!, b.level, c.email, b.note);
    await audit(db, req, c.shopId, 'request_feature', 'feature', id, { feature: req.params.key, level: b.level });
    return { ok: true };
  }),
);

/**
 * Stop (or restart) an add-on's renewal. The brief's rule, exactly: stop charging for it from the next period,
 * keep it working to the end of the period already paid for, and keep the purchase history.
 */
marketplaceRouter.put(
  '/features/:key/renewal',
  perm('admin'),
  T(async (db, req, c) => {
    const b = parse(z.object({ renews: z.boolean() }), req.body);
    const out = await setFeatureRenewal(c.shopId, req.params.key!, b.renews);
    await audit(db, req, c.shopId, 'update', 'feature_renewal', c.shopId, { feature: req.params.key, renews: b.renews });
    return out;
  }),
);

marketplaceRouter.delete(
  '/features/:key/request',
  perm('admin'),
  T(async (db, req, c) => {
    await cancelRequest(c.shopId, req.params.key!, c.email);
    await audit(db, req, c.shopId, 'withdraw_feature_request', 'feature', c.shopId, { feature: req.params.key });
  }),
);


/* ---------------- Buying an add-on online ---------------- */

/**
 * Starts a Cashfree order for one add-on, by the year (one, two or three) or by the month.
 *
 * By the year is the "pay yearly and get two months free" price the Pricing page publishes. By the month follows
 * the same calendar months the subscription does — to the last day of the month it starts in, then whole months
 * from the 1st — so a shop paying monthly has one renewal date for everything rather than several.
 *
 * Nothing is turned on here. The row is written first, with the price and tax we worked out on the server, so the
 * add-on can only ever be switched on by a payment Cashfree itself confirms.
 */
/**
 * What an add-on would cost and cover, without starting a payment. The buy screen asks this whenever the level,
 * the term or the way of paying changes, so what it shows is what the order route will charge.
 */
marketplaceRouter.get(
  '/features/:key/quote',
  perm('admin'),
  T(async (db, req, c) => {
    const key = String(req.params.key);
    const f = featureByKey(key);
    if (!f) throw notFound('Add-on');
    const level = String(req.query.level ?? '');
    const cycle = req.query.cycle === 'monthly' ? 'monthly' : 'yearly';
    const years = Math.min(3, Math.max(1, Math.trunc(Number(req.query.years ?? 1)) || 1));
    if (!f.levels.some((l) => l.key === level)) throw badRequest(`${f.name} has no level “${level}”`);
    const price = (await priceList()).find((p) => p.feature === key && p.level === level);
    if (!price || price.yearly <= 0) throw badRequest(`${f.name} is not on sale online. Ask us and we will set it up for you.`);
    const q = await quoteAddonCycle(db, c.shopId, key, price, { cycle, years });
    const [org] = await query('SELECT state FROM organizations WHERE shop_id = $1', [c.shopId]);
    return { ...q, tax: licenseTax(q.base, String(org?.state ?? '')) };
  }),
);

marketplaceRouter.post(
  '/features/:key/order',
  perm('admin'),
  T(async (_db, req, c) => {
    const b = parse(z.object({
      level: z.string().min(1).max(40),
      years: z.number().int().min(1).max(3).default(1),
      cycle: z.enum(['yearly', 'monthly']).default('yearly'),
    }), req.body);
    const key = String(req.params.key);
    const f = featureByKey(key);
    if (!f) throw notFound('Add-on');
    if (CORE_FEATURES.has(key)) throw badRequest(`${f.name} is included for every business — it is already on.`);
    if (!f.available) throw badRequest(`${f.name} is coming soon and can’t be bought yet`);
    if (f.retired && !(await loadEntitlements(c.shopId))[key]) throw badRequest(f.retired);
    if (!f.levels.some((l) => l.key === b.level)) throw badRequest(`${f.name} has no level “${b.level}”`);

    // The price comes from the platform's own price list, never from the browser.
    const price = (await priceList()).find((p) => p.feature === key && p.level === b.level);
    if (!price || price.yearly <= 0) throw badRequest(`${f.name} is not on sale online. Ask us and we will set it up for you.`);

    // What this payment buys and what it costs, worked out once on the server and written on the row, so the
    // add-on gets exactly the period that was charged for even if the money lands a day later.
    const q = await quoteAddonCycle(_db, c.shopId, key, price, { cycle: b.cycle, years: b.years });
    const [org] = await query('SELECT state FROM organizations WHERE shop_id = $1', [c.shopId]);
    const tax = licenseTax(q.base, String(org?.state ?? ''));
    const orderId = `add_${c.shopId.slice(0, 8)}_${Date.now()}`;
    const [shop] = await query('SELECT name, phone, plan_id FROM shops WHERE id = $1', [c.shopId]);
    const level = f.levels.find((l) => l.key === b.level)!;
    const term = q.cycle === 'monthly' ? `${q.period.start} to ${q.period.end}` : `${q.years} year${q.years > 1 ? 's' : ''}`;
    const note = `${f.name}${f.levels.length > 1 ? ` · ${level.name}` : ''} · ${term}`;
    await query(
      `INSERT INTO subscription_payments (shop_id, plan_id, years, amount, tax_amount, place_of_supply, method, status, gateway_order_id, kind, feature_key, feature_level, cycle, period_start, period_end)
       VALUES ($1,$2,$3,$4,$5,$6,'cashfree','created',$7,'addon',$8,$9,$10,$11,$12)`,
      [c.shopId, shop.plan_id, q.years, tax.base, tax.total - tax.base, tax.placeOfSupply, orderId, key, b.level, q.cycle, q.period.start, q.period.end],
    );
    const order = await createOrder({
      orderId,
      amountRupees: tax.total,
      customerId: c.shopId,
      customerName: String(shop?.name ?? 'Corpus360 Lite customer'),
      customerEmail: c.email,
      customerPhone: String(shop?.phone ?? ''),
      returnUrl: `${config.appUrl.replace(/\/$/, '')}/app/features?order={order_id}`,
      note,
    });
    return { ...order, tax, quote: q, description: note };
  }),
);

/**
 * Did that add-on payment go through? Cashfree is asked, not the browser. Safe to call twice: the second call
 * sees the row is already paid and changes nothing.
 */
marketplaceRouter.post(
  '/features/checkout/verify',
  perm('admin'),
  T(async (_db, req, c) => {
    const b = parse(z.object({ orderId: z.string().trim().min(6).max(80) }), req.body);
    const status = await fetchOrder(b.orderId);
    let paid = false;
    let settled: string | null = null;
    await tx(async (pdb) => {
      const sp = await one(pdb, "SELECT * FROM subscription_payments WHERE gateway_order_id = $1 AND shop_id = $2 AND kind = 'addon' FOR UPDATE", [b.orderId, c.shopId]);
      if (!sp) throw notFound('Payment');
      if (sp.status === 'paid') { paid = true; return; }
      // Not paid yet is left alone rather than marked failed: a UPI payment can still land a minute later.
      if (!status.paid) return;
      settled = await settlePaidOrder(pdb, sp as never, status.reference);
      paid = true;
    });
    if (settled) await emailLicenseInvoice(c.shopId, settled);
    return { ok: paid, status: status.status };
  }),
);

/* ---------------- AI credits ---------------- */

const PURPOSE: Record<string, string> = {
  assistant: 'Ask AI', smart_reader: 'Reading bills and photos', bill_parse: 'Type or speak a bill', item_suggest: 'Item details',
  stock_advice: 'Stock advice', reminder: 'Payment reminders', column_map: 'Import column matching', field_summary: 'Field team summary', briefing: 'Daily plan',
};

/** This month's AI credits: allowance, use by person and by tool, the last six months, and the top-up pack on offer. */
featuresRouter.get(
  '/ai/usage',
  perm('admin'),
  T(async (_db, _req, c) => {
    const [balance, byUser, byPurpose, months, [pack], [open]] = await Promise.all([
      aiBalance(c.shopId),
      query(`SELECT coalesce(u.name, 'Unknown') AS name, sum(a.credits) AS credits, count(*)::int AS calls FROM ai_usage a LEFT JOIN users u ON u.id = a.user_id
        WHERE a.shop_id = $1 AND a.created_at >= date_trunc('month', current_date) GROUP BY 1 ORDER BY 2 DESC`, [c.shopId]),
      query(`SELECT purpose, sum(credits) AS credits, count(*)::int AS calls FROM ai_usage
        WHERE shop_id = $1 AND created_at >= date_trunc('month', current_date) GROUP BY 1 ORDER BY 2 DESC`, [c.shopId]),
      query(`SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month, sum(credits) AS credits FROM ai_usage
        WHERE shop_id = $1 AND created_at >= date_trunc('month', current_date) - interval '5 months' GROUP BY 1 ORDER BY 1`, [c.shopId]),
      query('SELECT ai_topup_credits AS credits, ai_topup_price AS price FROM platform_config WHERE id = 1'),
      query("SELECT credits, price, created_at FROM ai_topups WHERE shop_id = $1 AND status = 'requested'", [c.shopId]),
    ]);
    const n = (v: unknown) => Math.round(Number(v) * 10) / 10;
    return {
      balance,
      byUser: byUser.map((r) => ({ name: r.name, credits: n(r.credits), calls: r.calls })),
      byPurpose: byPurpose.map((r) => ({ purpose: r.purpose, label: PURPOSE[r.purpose] ?? r.purpose, credits: n(r.credits), calls: r.calls })),
      months: months.map((r) => ({ month: r.month, credits: n(r.credits) })),
      pack: { credits: pack.credits, price: Number(pack.price) },
      requested: open ? { credits: open.credits, price: Number(open.price), at: open.created_at } : null,
    };
  }),
);

/** Owner asks for one top-up pack for this month; the platform grants it after payment. */
featuresRouter.post(
  '/ai/topup',
  perm('admin'),
  T(async (db, req, c) => {
    if (!(await loadEntitlements(c.shopId)).ai) throw badRequest('Turn on the AI assistant first');
    const [pack] = await query('SELECT ai_topup_credits AS credits, ai_topup_price AS price FROM platform_config WHERE id = 1');
    const r = await query(`INSERT INTO ai_topups (shop_id, month, credits, price, status, requested_by) VALUES ($1, date_trunc('month', current_date)::date, $2, $3, 'requested', $4)
      ON CONFLICT DO NOTHING RETURNING id`, [c.shopId, pack.credits, pack.price, c.email]);
    if (!r.length) throw badRequest('You have already asked for more credits. We will be in touch shortly.');
    await audit(db, req, c.shopId, 'request_ai_topup', 'feature', r[0].id, { credits: pack.credits });
  }),
);

featuresRouter.delete(
  '/ai/topup',
  perm('admin'),
  T(async (db, req, c) => {
    await query("UPDATE ai_topups SET status = 'declined', decided_by = $2, note = 'Withdrawn by the shop', decided_at = now() WHERE shop_id = $1 AND status = 'requested'", [c.shopId, c.email]);
    await audit(db, req, c.shopId, 'withdraw_ai_topup', 'feature', c.shopId, {});
  }),
);

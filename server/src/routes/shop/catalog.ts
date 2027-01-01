import crypto from 'node:crypto';
import { Router } from 'express';
import { cleanExtra, templateByKey } from '../../../../shared/templates';
import { z } from 'zod';
import { perm, todayISO } from '../../auth';
import { initiate } from '../../services/transfers';
import { audit } from '../../audit';
import { many, one, type Db } from '../../db';
import { HttpError, badRequest, parse } from '../../http';
import { branchByName, primaryBranchId, requireRow } from '../../services/common';
import { moveStock } from '../../services/stock';
import { parseCsv, toCsv } from '../../../../shared/csv';
import { fillCanonical } from '../../../../shared/columnMap';
import { DEFAULT_GENERATOR, barcodeKey, newShopBarcode, nextCode, type GeneratorSettings } from '../../../../shared/barcode';
import { allowed, T } from './ctx';
import { SerialImport, imei2Cell, looksLikeRowNumbers, serialCell, splitSerialCell } from '../../services/importSerials';

export const catalogRouter = Router();

const money = z.number().min(0);
const itemBody = z.object({
  type: z.enum(['Goods', 'Services']),
  name: z.string().trim().min(1, 'Item name is required').max(200),
  sku: z.string().trim().max(60).default(''),
  barcode: z.string().trim().max(60).default(''),
  unit: z.string().trim().max(20).default('pcs'),
  hsn: z.string().trim().regex(/^\d{0,8}$/, 'HSN/SAC must be digits').default(''),
  cost: money,
  sp1: z.number().positive('SP1 is required'),
  sp2: z.number().positive('SP2 is required'),
  sp3: z.number().positive('SP3 is required'),
  taxSlabId: z.string().min(1, 'Select a tax slab'),
  reorderLevel: money.default(10),
  trackBatches: z.boolean().default(false),
  trackSerials: z.boolean().default(false),
  description: z.string().max(1000).default(''),
  category: z.string().trim().max(60).default(''),
  brand: z.string().trim().max(60).default(''),
  // small data-URL thumbnail (client downscales to ~400px)
  image: z.string().max(250_000).refine((v) => !v || v.startsWith('data:image/') || isImageLink(v), 'Image must be a picture').default(''),
  mrp: z.number().min(0).nullable().default(null),
  /** Values of the shop's trade fields (purity, IMEI warranty, schedule, …), checked against its field list. */
  extra: z.record(z.union([z.string().max(120), z.number()])).optional(),
});

/** Cleans trade field values against the shop's own field list; a bad value is reported on its field. */
async function shopExtra(db: Db, shopId: string, extra: Record<string, unknown> | undefined) {
  const org = await one(db, 'SELECT item_fields FROM organizations WHERE shop_id = $1', [shopId]);
  const { value, errors } = cleanExtra(Array.isArray(org?.item_fields) ? org.item_fields : [], extra);
  if (Object.keys(errors).length) throw badRequest(Object.values(errors)[0]!, Object.fromEntries(Object.entries(errors).map(([k, v]) => [`extra.${k}`, v])));
  return value;
}

/*
 * Item photographs are kept in the items table as data URLs, which is fine until a shop photographs its
 * catalogue: base64 is a third larger than the bytes, and the items list is fetched by the counter, the
 * billing screen, the item screen and every picker. On the live shop three photographs out of sixteen items
 * were 86% of that list. So the list carries a link and the picture is fetched once, per picture, and then
 * cached by the browser -- and by the service worker, which already keeps GET /api/shop/* for offline use.
 *
 * The link carries a short hash of the picture, so replacing a photograph changes the address and no stale
 * copy is shown.
 */
const imageVersion = (dataUrl: string) => crypto.createHash('sha1').update(dataUrl).digest('hex').slice(0, 12);
const imageLink = (id: string, dataUrl: string) => (dataUrl ? `/api/shop/items/${id}/image?v=${imageVersion(dataUrl)}` : '');
/** True for a link this server handed out, which a form posting an unchanged item sends straight back. */
export const isImageLink = (v: string) => /^\/api\/shop\/items\/[0-9a-f-]{36}\/image\?v=[0-9a-f]{12}$/i.test(v);

export async function listItems(db: Db, shopId: string, showCost: boolean, ids?: string[]) {
  const rows = await many(
    db,
    `SELECT i.*, t.rate AS tax_rate,
            coalesce((SELECT jsonb_object_agg(s.branch_id, s.qty) FROM item_stock s WHERE s.item_id = i.id), '{}'::jsonb) AS stock_by_branch,
            coalesce((SELECT sum(s.qty) FROM item_stock s WHERE s.item_id = i.id), 0) AS stock,
            -- Sent to a branch but not received there yet (not in any branch's stock until the code is entered).
            coalesce((SELECT jsonb_object_agg(x.to_branch_id, x.q) FROM (SELECT t.to_branch_id, sum(ti.qty_sent) AS q FROM stock_transfer_items ti
               JOIN stock_transfers t ON t.id = ti.transfer_id WHERE ti.item_id = i.id AND t.status = 'In transit' GROUP BY t.to_branch_id) x), '{}'::jsonb) AS transit_by_branch,
            coalesce((SELECT array_agg(ib.value ORDER BY ib.created_at) FROM item_barcodes ib WHERE ib.item_id = i.id AND ib.status = 'alias'), '{}') AS aliases
       FROM items i JOIN tax_slabs t ON t.id = i.tax_slab_id
      WHERE i.shop_id = $1 AND NOT i.archived ${ids ? 'AND i.id = ANY($2::uuid[])' : ''}
      ORDER BY i.created_at DESC`,
    ids ? [shopId, ids] : [shopId],
  );
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    name: r.name,
    sku: r.sku,
    barcode: r.barcode,
    /** Earlier barcodes of this item: still scan to it (labels already on shelves). */
    aliases: r.aliases ?? [],
    unit: r.unit,
    hsn: r.hsn,
    cost: showCost ? Number(r.cost) : null,
    sp1: Number(r.sp1),
    sp2: Number(r.sp2),
    sp3: Number(r.sp3),
    taxSlabId: r.tax_slab_id,
    taxRate: Number(r.tax_rate),
    reorderLevel: Number(r.reorder_level),
    trackBatches: r.track_batches,
    trackSerials: r.track_serials,
    parentId: r.parent_id,
    isGroup: r.is_group,
    variantAttrs: r.variant_attrs ?? {},
    attributes: r.attributes ?? [],
    extra: r.extra ?? {},
    description: r.description,
    category: r.category,
    brand: r.brand,
    image: imageLink(r.id as string, r.image as string),
    mrp: r.mrp === null ? null : Number(r.mrp),
    stock: Number(r.stock),
    stockByBranch: Object.fromEntries(Object.entries(r.stock_by_branch as Record<string, unknown>).map(([k, v]) => [k, Number(v)])),
    inTransitByBranch: Object.fromEntries(Object.entries((r.transit_by_branch ?? {}) as Record<string, unknown>).map(([k, v]) => [k, Number(v)])),
    createdAt: r.created_at,
  }));
}

async function assertSlab(db: Db, id: string) {
  const s = await one(db, 'SELECT active FROM tax_slabs WHERE id = $1', [id]);
  if (!s) throw badRequest('Unknown tax slab', { taxSlabId: 'Unknown tax slab' });
  return s;
}

catalogRouter.get('/items', T(async (db, _req, c) => listItems(db, c.shopId, allowed(c, 'items.cost'))));

/**
 * One item's photograph, as a picture rather than as text inside a list.
 *
 * Registered before the other /items/:id routes so the word "image" is not read as part of an id. It stays
 * inside the shop like every other route here, and is marked private so a shared machine's browser does not
 * hand one shop's catalogue to the next person. The hash in the address is the picture's own, so the copy
 * can be kept for a year: a new photograph is a new address.
 */
catalogRouter.get(
  '/items/:id/image',
  T(async (db, req, c, res) => {
    const row = await one(db, 'SELECT image FROM items WHERE shop_id = $1 AND id = $2', [c.shopId, req.params.id!]);
    const data = (row?.image as string) ?? '';
    const m = /^data:([\w/+.-]+);base64,(.+)$/s.exec(data);
    if (!m) throw new HttpError(404, 'That item has no photo');
    const body = Buffer.from(m[2]!, 'base64');
    const etag = '"' + crypto.createHash('sha1').update(data).digest('hex').slice(0, 20) + '"';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('Content-Type', m[1]!);
    res.setHeader('Content-Length', String(body.length));
    // An unchanged picture costs one small round trip rather than the bytes again.
    if (req.headers['if-none-match'] === etag) { res.status(304).end(); return undefined; }
    res.end(body);
    return undefined;
  }),
);


catalogRouter.post(
  '/items',
  perm('items.write'),
  T(async (db, req, c) => {
    const b = parse(
      itemBody.extend({ id: z.string().uuid().optional(), openingStock: money.default(0), branchId: z.string().uuid().nullable().optional(), batchNo: z.string().max(60).optional(), expiryDate: z.string().optional() }),
      req.body,
    );
    const slab = await assertSlab(db, b.taxSlabId);
    if (!slab.active) throw badRequest('This tax slab is disabled', { taxSlabId: 'Disabled slab' });
    const extra = await shopExtra(db, c.shopId, b.extra);
    const it = await one(
      db,
      `INSERT INTO items (id, shop_id, type, name, sku, barcode, unit, hsn, cost, sp1, sp2, sp3, tax_slab_id, reorder_level, track_batches, description, category, brand, image, mrp, track_serials, extra)
       VALUES (coalesce($22::uuid, gen_random_uuid()), $1,$2,$3,upper($4),$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
      [c.shopId, b.type, b.name, b.sku, b.barcode, b.unit, b.hsn, b.cost, b.sp1, b.sp2, b.sp3, b.taxSlabId, b.reorderLevel, b.type === 'Goods' && b.trackBatches, b.description, b.category, b.brand, isImageLink(b.image) ? '' : b.image, b.mrp, b.type === 'Goods' && b.trackSerials, JSON.stringify(extra), b.id ?? null],
    );
    if (b.type === 'Goods' && b.openingStock > 0) {
      const branchId = await primaryBranchId(db, c.shopId, b.branchId);
      await moveStock(db, { shopId: c.shopId, itemId: it.id, branchId, qty: b.openingStock, reason: 'opening', userId: c.id, batchNo: b.batchNo, expiryDate: b.expiryDate || null, unitCost: Number(b.cost ?? 0) });
    }
    await audit(db, req, c.shopId, 'create', 'item', it.id, { name: b.name });
    return (await listItems(db, c.shopId, true, [it.id]))[0];
  }),
);

catalogRouter.patch(
  '/items/:id',
  perm('items.write'),
  T(async (db, req, c) => {
    const cur = await requireRow(db, 'items', c.shopId, req.params.id!, 'Item');
    const b = parse(itemBody.partial(), req.body);
    if (b.taxSlabId) await assertSlab(db, b.taxSlabId);
    const merged = { ...cur, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) } as any;
    await db.query(
      `UPDATE items SET type=$3, name=$4, sku=upper($5), barcode=$6, unit=$7, hsn=$8, cost=$9, sp1=$10, sp2=$11, sp3=$12, tax_slab_id=$13,
              reorder_level=$14, track_batches=$15, description=$16, category=$17, brand=$18, image=$19, mrp=$20, track_serials=$21 WHERE shop_id=$1 AND id=$2`,
      [
        c.shopId, cur.id, merged.type, merged.name, merged.sku, merged.barcode, merged.unit, merged.hsn, merged.cost, merged.sp1, merged.sp2, merged.sp3,
        b.taxSlabId ?? cur.tax_slab_id, b.reorderLevel ?? cur.reorder_level, b.trackBatches ?? cur.track_batches, merged.description,
        merged.category, merged.brand, isImageLink(merged.image) ? cur.image : merged.image, b.mrp !== undefined ? b.mrp : cur.mrp, merged.type === 'Goods' && (b.trackSerials ?? cur.track_serials),
      ],
    );
    if (b.extra !== undefined) await db.query('UPDATE items SET extra = $3 WHERE shop_id = $1 AND id = $2', [c.shopId, cur.id, JSON.stringify(await shopExtra(db, c.shopId, b.extra))]);
    await audit(db, req, c.shopId, 'update', 'item', cur.id, b);
    return (await listItems(db, c.shopId, allowed(c, 'items.cost'), [cur.id]))[0];
  }),
);

/**
 * Today's rates: change the selling prices of many items in one save (vegetables, gold, steel change every day).
 * Each update sets all three price levels to one rate unless sp2/sp3 are given. Past invoices keep their prices.
 */
catalogRouter.post(
  '/items/rates',
  perm('items.write'),
  T(async (db, req, c) => {
    const price = z.number().positive('Price must be more than 0').max(100_000_000);
    const b = parse(z.object({ updates: z.array(z.object({ id: z.string().uuid(), sp1: price, sp2: price.optional(), sp3: price.optional() })).min(1).max(1000) }), req.body);
    let changed = 0;
    for (const u of b.updates) {
      const r = await db.query('UPDATE items SET sp1 = $3, sp2 = $4, sp3 = $5 WHERE shop_id = $1 AND id = $2 AND NOT archived AND (sp1, sp2, sp3) IS DISTINCT FROM ($3::numeric, $4::numeric, $5::numeric)',
        [c.shopId, u.id, u.sp1, u.sp2 ?? u.sp1, u.sp3 ?? u.sp1]);
      changed += r.rowCount ?? 0;
    }
    await audit(db, req, c.shopId, 'update_rates', 'item', c.shopId, { changed, items: b.updates.slice(0, 50) });
    return { changed };
  }),
);

/** Distinct categories & brands, for the item form's suggestions and the list filters. */
catalogRouter.get(
  '/items/facets',
  T(async (db, _req, c) => {
    const cats = await many(db, "SELECT category AS v, count(*)::int AS n FROM items WHERE shop_id = $1 AND NOT archived AND category <> '' GROUP BY 1 ORDER BY 1", [c.shopId]);
    const brands = await many(db, "SELECT brand AS v, count(*)::int AS n FROM items WHERE shop_id = $1 AND NOT archived AND brand <> '' GROUP BY 1 ORDER BY 1", [c.shopId]);
    const units = await many(db, 'SELECT DISTINCT unit AS v FROM items WHERE shop_id = $1 ORDER BY 1', [c.shopId]);
    return { categories: cats.map((r) => ({ name: r.v, count: r.n })), brands: brands.map((r) => ({ name: r.v, count: r.n })), units: units.map((r) => r.v) };
  }),
);

/** Items are archived, not deleted — past invoices keep referring to them. */
catalogRouter.delete(
  '/items/:id',
  perm('items.write'),
  T(async (db, req, c) => {
    const cur = await requireRow(db, 'items', c.shopId, req.params.id!, 'Item');
    await db.query('UPDATE items SET archived = true WHERE shop_id = $1 AND id = $2', [c.shopId, cur.id]);
    await audit(db, req, c.shopId, 'archive', 'item', cur.id, { name: cur.name });
  }),
);

/*
 * Every place an item can still be spoken for. An item named on a document cannot be removed: the document
 * has to go on meaning what it said, and for an invoice that has been filed in a return, it has to go on
 * saying it for years. Those are archived instead, which is what the trash button always did.
 *
 * The document tables keep their lines as JSON with no foreign key, so the database would not stop the
 * delete -- it would simply leave an invoice pointing at an item that no longer exists.
 */
const LINE_TABLES = ['invoices', 'credit_notes', 'bills', 'purchase_orders', 'sales_orders', 'delivery_challans',
  'stock_transfers', 'stock_adjustments', 'recurring_profiles', 'journals'] as const;

/** Of the ids given, those that something still refers to, each with the first reason found. */
async function itemsInUse(db: Db, shopId: string, ids: string[]): Promise<Map<string, string>> {
  const used = new Map<string, string>();
  const note = (id: string, why: string) => { if (id && !used.has(id)) used.set(id, why); };
  for (const t of LINE_TABLES) {
    const rows = await many(db,
      `SELECT DISTINCT l->>'itemId' AS id FROM ${t}, jsonb_array_elements(lines) l WHERE shop_id = $1 AND l->>'itemId' = ANY($2::text[])`,
      [shopId, ids]);
    for (const r of rows) note(r.id, PLACES[t]);
  }
  for (const r of await many(db, 'SELECT DISTINCT item_id AS id FROM stock_transfer_items WHERE shop_id = $1 AND item_id = ANY($2::uuid[])', [shopId, ids])) note(r.id, 'a stock transfer');
  for (const r of await many(db, 'SELECT DISTINCT item_id AS id FROM item_serials WHERE item_id = ANY($1::uuid[])', [ids])) note(r.id, 'an IMEI or serial number on record');
  for (const r of await many(db, 'SELECT DISTINCT renewal_item_id AS id FROM warehouse_licenses WHERE shop_id = $1 AND renewal_item_id = ANY($2::uuid[]) UNION SELECT DISTINCT usage_item_id FROM warehouse_licenses WHERE shop_id = $1 AND usage_item_id = ANY($2::uuid[])', [shopId, ids])) note(r.id, 'a warehouse licence');
  for (const r of await many(db, 'SELECT DISTINCT parent_id AS id FROM items WHERE shop_id = $1 AND parent_id = ANY($2::uuid[])', [shopId, ids])) note(r.id, 'another item that belongs to it');
  return used;
}

const PLACES: Record<string, string> = {
  invoices: 'an invoice', credit_notes: 'a credit note', bills: 'a purchase bill', purchase_orders: 'a purchase order',
  sales_orders: 'a sales order', delivery_challans: 'a delivery challan', stock_transfers: 'a stock transfer',
  stock_adjustments: 'a stock adjustment', recurring_profiles: 'a repeating invoice', journals: 'a journal entry',
};

/**
 * Removing items for good, which is not the same as the trash button: that archives, and always did.
 *
 * Anything a document still names is archived rather than removed, and the reply says which and why, so
 * nothing disappears without the shop being told. Clearing the whole catalogue is the owner\'s to do: a
 * warehouse hand has items.write so that they can correct stock, not empty the shop.
 */
catalogRouter.post(
  '/items/delete',
  perm('items.write'),
  T(async (db, req, c) => {
    const b = parse(z.object({
      ids: z.array(z.string().uuid()).max(2000).optional(),
      /** Every item in the catalogue, archived ones included. Owner only. */
      all: z.boolean().optional(),
      /** The word the person typed to confirm. Anything else and nothing happens. */
      confirm: z.string(),
    }), req.body);
    if (b.confirm.trim().toUpperCase() !== 'DELETE') throw badRequest('Type DELETE to confirm', { confirm: 'Type DELETE to confirm' });
    if (b.all && c.role !== 'Owner') throw new HttpError(403, 'Only the owner can empty the whole catalogue.', 'forbidden');
    const ids = b.all
      ? (await many(db, 'SELECT id FROM items WHERE shop_id = $1', [c.shopId])).map((r) => r.id as string)
      : (await many(db, 'SELECT id FROM items WHERE shop_id = $1 AND id = ANY($2::uuid[])', [c.shopId, b.ids ?? []])).map((r) => r.id as string);
    if (!ids.length) throw badRequest('Nothing to delete');

    const used = await itemsInUse(db, c.shopId, ids);
    const free = ids.filter((id) => !used.has(id));
    if (free.length) {
      // The item\'s own records go with it. Anything shared with a document would have put it in `used`.
      for (const t of ['branch_pricing_rules', 'item_barcodes', 'item_batches', 'item_stock', 'stock_movements']) {
        await db.query(`DELETE FROM ${t} WHERE item_id = ANY($1::uuid[])`, [free]);
      }
      await db.query('DELETE FROM items WHERE shop_id = $1 AND id = ANY($2::uuid[])', [c.shopId, free]);
    }
    const keptIds = [...used.keys()];
    if (keptIds.length) await db.query('UPDATE items SET archived = true WHERE shop_id = $1 AND id = ANY($2::uuid[])', [c.shopId, keptIds]);
    const named = keptIds.length
      ? await many(db, 'SELECT id, name FROM items WHERE shop_id = $1 AND id = ANY($2::uuid[]) ORDER BY name', [c.shopId, keptIds])
      : [];
    await audit(db, req, c.shopId, b.all ? 'delete_all' : 'delete', 'item', '', { deleted: free.length, archived: keptIds.length });
    return {
      deleted: free.length,
      archived: keptIds.length,
      kept: named.map((r) => ({ id: r.id, name: r.name, reason: used.get(r.id) ?? 'in use' })).slice(0, 200),
    };
  }),
);

catalogRouter.post(
  '/items/bulk',
  perm('items.write'),
  T(async (db, req, c) => {
    const b = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(500), action: z.enum(['archive', 'setTax']), taxSlabId: z.string().optional() }), req.body);
    if (b.action === 'archive') await db.query('UPDATE items SET archived = true WHERE shop_id = $1 AND id = ANY($2::uuid[])', [c.shopId, b.ids]);
    else {
      if (!b.taxSlabId) throw badRequest('Select a tax slab');
      await assertSlab(db, b.taxSlabId);
      await db.query('UPDATE items SET tax_slab_id = $3 WHERE shop_id = $1 AND id = ANY($2::uuid[])', [c.shopId, b.ids, b.taxSlabId]);
    }
    await audit(db, req, c.shopId, `bulk_${b.action}`, 'item', '', { count: b.ids.length, taxSlabId: b.taxSlabId });
    return { updated: b.ids.length };
  }),
);

/**
 * Gives every goods item without a barcode its own shop barcode (EAN-13 starting with 2), so loose items can be
 * labelled and scanned. Pass ids to limit it to those items. Items that already have a barcode are never changed.
 */
catalogRouter.post(
  '/items/generate-barcodes',
  perm('items.write'),
  T(async (db, req, c) => {
    const b = parse(z.object({ ids: z.array(z.string().uuid()).max(5000).optional() }), req.body ?? {});
    // Lock the shop's items so two people generating at once cannot hand out the same code.
    const org = await one(db, 'SELECT label_settings FROM organizations WHERE shop_id = $1 FOR UPDATE', [c.shopId]);
    const gen: GeneratorSettings = { ...DEFAULT_GENERATOR, ...(org?.label_settings?.generator ?? {}) };
    const all = await many(db, 'SELECT id, sku, barcode, type, is_group, archived FROM items WHERE shop_id = $1 FOR UPDATE', [c.shopId]);
    const old = await many(db, 'SELECT value FROM item_barcodes WHERE shop_id = $1', [c.shopId]);
    // Earlier barcodes (aliases) still scan to their item, so they are never handed out again.
    const taken = new Set([...all.map((i) => barcodeKey(i.barcode)), ...old.map((o) => barcodeKey(o.value))].filter(Boolean));
    const want = all.filter((i) => !i.barcode && i.type === 'Goods' && !i.is_group && !i.archived && (!b.ids || b.ids.includes(i.id)));
    const done: Array<{ id: string; barcode: string }> = [];
    const state = { next: gen.next };
    for (const it of want) {
      // The shop's generator (Barcode labels › Barcodes): in-store EAN-13 by default, SKU, a series or GS1.
      const code = gen.mode === 'gs1' && !/^\d{6,11}$/.test(gen.gs1Prefix) ? newShopBarcode(taken) : nextCode(gen, it, taken, state);
      await db.query("UPDATE items SET barcode = $3 WHERE shop_id = $1 AND id = $2 AND barcode = ''", [c.shopId, it.id, code]);
      done.push({ id: it.id, barcode: code });
    }
    if (state.next !== gen.next) await db.query("UPDATE organizations SET label_settings = jsonb_set(label_settings, '{generator}', $2::jsonb) WHERE shop_id = $1", [c.shopId, JSON.stringify({ ...gen, next: state.next })]);
    if (done.length) await audit(db, req, c.shopId, 'generate_barcodes', 'item', '', { count: done.length, mode: gen.mode });
    return { generated: done.length, items: done };
  }),
);

/* ---------------- Stock ---------------- */
catalogRouter.post(
  '/items/:id/adjust',
  perm('items.write'),
  T(async (db, req, c) => {
    const it = await requireRow(db, 'items', c.shopId, req.params.id!, 'Item');
    if (it.type !== 'Goods') throw badRequest('Services don’t carry stock');
    const b = parse(
      z.object({ branchId: z.string().uuid(), qty: z.number().refine((v) => v !== 0, 'Enter a quantity'), note: z.string().trim().min(1, 'Add a reason').max(200), batchNo: z.string().max(60).optional(), expiryDate: z.string().optional() }),
      req.body,
    );
    const branchId = await primaryBranchId(db, c.shopId, b.branchId);
    await moveStock(db, { shopId: c.shopId, itemId: it.id, branchId, qty: b.qty, reason: 'adjustment', note: b.note, userId: c.id, batchNo: b.batchNo, expiryDate: b.expiryDate || null });
    await audit(db, req, c.shopId, 'stock_adjust', 'item', it.id, { qty: b.qty, branchId, note: b.note });
    return (await listItems(db, c.shopId, allowed(c, 'items.cost'), [it.id]))[0];
  }),
);

/**
 * Quick transfer of one item (item drawer). It used to move the stock instantly; it now makes a normal transfer:
 * the units leave the source (batches earliest-expiry first) and wait in transit until the destination's manager
 * enters the emailed code, exactly like Inventory → Transfers.
 */
catalogRouter.post(
  '/stock/transfer',
  perm('items.write'),
  T(async (db, req, c, res) => {
    const b = parse(z.object({ itemId: z.string().uuid(), fromBranchId: z.string().uuid(), toBranchId: z.string().uuid(), qty: z.number().positive(), note: z.string().max(200).default('') }), req.body);
    if (b.fromBranchId === b.toBranchId) throw badRequest('Choose two different branches');
    const it = await requireRow(db, 'items', c.shopId, b.itemId, 'Item');
    if (it.track_serials) throw badRequest(`${it.name} has serial numbers: send it from Inventory → Transfers, where you pick the serials`);
    let lines: Array<{ itemId: string; batchNo: string | null; qty: number }> = [{ itemId: it.id, batchNo: null, qty: b.qty }];
    if (it.track_batches) {
      lines = [];
      let need = b.qty;
      for (const bt of await many(db, 'SELECT batch_no, qty FROM item_batches WHERE item_id = $1 AND branch_id = $2 AND qty > 0 ORDER BY expiry_date NULLS LAST, created_at', [it.id, b.fromBranchId])) {
        if (need <= 0) break;
        const take = Math.min(need, Number(bt.qty));
        lines.push({ itemId: it.id, batchNo: bt.batch_no, qty: Math.round(take * 1000) / 1000 });
        need = Math.round((need - take) * 1000) / 1000;
      }
      if (need > 0) throw badRequest(`Only ${Math.round((b.qty - need) * 1000) / 1000} ${it.unit} of ${it.name} in batches at the source branch`);
    }
    const out = await initiate(db, req, c, { fromBranchId: b.fromBranchId, toBranchId: b.toBranchId, date: todayISO(), notes: b.note, ewayBillNo: '', vehicleNo: '', lines });
    res.status(201);
    return { transfer: out.transfer, otp: out.otp, item: (await listItems(db, c.shopId, allowed(c, 'items.cost'), [it.id]))[0] };
  }),
);

catalogRouter.get(
  '/items/:id/movements',
  T(async (db, req, c) => {
    const it = await requireRow(db, 'items', c.shopId, req.params.id!, 'Item');
    const rows = await many(
      db,
      `SELECT m.*, b.name AS branch_name, u.name AS user_name FROM stock_movements m
         JOIN branches b ON b.id = m.branch_id LEFT JOIN users u ON u.id = m.user_id
        WHERE m.shop_id = $1 AND m.item_id = $2 ORDER BY m.at DESC LIMIT 200`,
      [c.shopId, it.id],
    );
    const batches = await many(db, 'SELECT b.*, br.name AS branch_name FROM item_batches b JOIN branches br ON br.id = b.branch_id WHERE b.shop_id = $1 AND b.item_id = $2 AND b.qty <> 0 ORDER BY b.expiry_date NULLS LAST', [c.shopId, it.id]);
    return {
      movements: rows.map((r) => ({ id: r.id, at: r.at, branch: r.branch_name, qty: Number(r.qty_change), reason: r.reason, batchNo: r.batch_no, note: r.note, user: r.user_name ?? 'System', refType: r.ref_type, refId: r.ref_id })),
      batches: batches.map((b) => ({ id: b.id, branch: b.branch_name, batchNo: b.batch_no, expiryDate: b.expiry_date, qty: Number(b.qty) })),
    };
  }),
);

/** Low-stock (≤ reorder level, any branch total) and batches expiring within N days. */
catalogRouter.get(
  '/stock/alerts',
  T(async (db, req, c) => {
    const days = Math.min(365, Math.max(1, Number(req.query.days ?? 30)));
    const low = await many(
      db,
      `SELECT i.id, i.name, i.unit, i.reorder_level, coalesce(sum(s.qty),0) AS stock FROM items i LEFT JOIN item_stock s ON s.item_id = i.id
        WHERE i.shop_id = $1 AND i.type = 'Goods' AND NOT i.archived GROUP BY i.id HAVING coalesce(sum(s.qty),0) <= i.reorder_level ORDER BY stock`,
      [c.shopId],
    );
    const expiring = await many(
      db,
      `SELECT b.batch_no, b.expiry_date, b.qty, i.name, i.id AS item_id, br.name AS branch FROM item_batches b JOIN items i ON i.id = b.item_id JOIN branches br ON br.id = b.branch_id
        WHERE b.shop_id = $1 AND b.qty > 0 AND b.expiry_date IS NOT NULL AND b.expiry_date <= current_date + $2::int ORDER BY b.expiry_date`,
      [c.shopId, days],
    );
    return {
      lowStock: low.map((r) => ({ itemId: r.id, name: r.name, unit: r.unit, stock: Number(r.stock), reorderLevel: Number(r.reorder_level) })),
      expiring: expiring.map((r) => ({ itemId: r.item_id, name: r.name, batchNo: r.batch_no, expiryDate: r.expiry_date, qty: Number(r.qty), branch: r.branch })),
    };
  }),
);

/* ---------------- CSV import / export ---------------- */
const ITEM_COLS = [
  { key: 'type', label: 'Type' }, { key: 'name', label: 'Name' }, { key: 'sku', label: 'SKU' }, { key: 'barcode', label: 'Barcode' },
  { key: 'unit', label: 'Unit' }, { key: 'hsn', label: 'HSN' }, { key: 'cost', label: 'Cost' }, { key: 'sp1', label: 'SP1' },
  { key: 'sp2', label: 'SP2' }, { key: 'sp3', label: 'SP3' }, { key: 'taxRate', label: 'Tax Rate' }, { key: 'stock', label: 'Stock' },
  { key: 'reorderLevel', label: 'Reorder Level' },
];

catalogRouter.get(
  '/items/export.csv',
  T(async (db, _req, c, res) => {
    const items = await listItems(db, c.shopId, allowed(c, 'items.cost'));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="items.csv"');
    res.send('﻿' + toCsv(items as any, ITEM_COLS));
  }),
);

/** Imports items from CSV text. Upserts by SKU (or barcode) — returns per-row errors without aborting good rows. */
catalogRouter.post(
  '/items/import',
  perm('items.write'),
  T(async (db, req, c) => {
    const body = parse(z.object({
      csv: z.string().min(1).max(2_000_000),
      /** Where the stock lands for rows that do not name a warehouse themselves. Defaults to the main branch. */
      branchId: z.string().uuid().nullable().optional(),
      /**
       * Run the whole import for real and then undo it, so the figures shown before importing are the figures
       * the import will produce -- not a second, simpler reading of the file that could disagree with it.
       */
      dryRun: z.boolean().optional(),
      /** Column choices the person corrected by hand on the mapping step: our field name -> their heading. */
      mapping: z.record(z.string().max(120)).optional(),
    }), req.body);
    const { csv, dryRun } = body;
    // Fill in our column names from whatever the shop's own software called them, before anything is read.
    const { rows, columns } = fillCanonical(parseCsv(csv), 'items', body.mapping);
    if (!rows.length) throw badRequest('The file has no data rows');
    if (rows.length > 5000) throw badRequest('Import up to 5,000 rows at a time');
    const slabs = await many(db, 'SELECT id, rate FROM tax_slabs WHERE active');
    // A warehouse chosen on screen must belong to this shop; anything else falls back to the main branch.
    const chosen = body.branchId
      ? (await one(db, 'SELECT id FROM branches WHERE shop_id = $1 AND id = $2', [c.shopId, body.branchId]))?.id
      : null;
    if (body.branchId && !chosen) throw badRequest('That warehouse is not one of yours');
    const branchId = chosen ?? (await primaryBranchId(db, c.shopId));
    // Everything below runs for real even on a dry run, and is undone at the end, so the preview cannot drift
    // from the import: it is the same code, against the same data, with the same constraints.
    if (dryRun) await db.query('SAVEPOINT dry_run');
    // A "Store / warehouse" column puts each row's opening stock in that branch; without it everything goes to the main one.
    const where = await branchByName(db, c.shopId, branchId);
    // Rows without a GST rate get the shop's usual rate for its trade (5% for most toys); 18% when none is set.
    const usualGst = templateByKey((await one(db, 'SELECT business_type FROM organizations WHERE shop_id = $1', [c.shopId]))?.business_type ?? '')?.defaultGst ?? 18;
    const num = (v: string | undefined) => { const m = (v ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/); return m ? Number(m[0]) : NaN; };
    const errors: Array<{ row: number; error: string }> = [];
    let created = 0;
    let updated = 0;
    // IMEI / serial numbers: one unit of stock each (one row per unit, or several in one cell).
    const serialImp = new SerialImport(db, c.shopId, branchId, c.id);
    const ignoreSerials = looksLikeRowNumbers(rows.map(serialCell));
    if (ignoreSerials) serialImp.warnings.push('The “Serial No.” column counts rows (1, 2, 3…), so it was not read as device serial numbers');
    const madeHere = new Set<string>();
    let stockFromSerials = false;
    for (const [i, r] of rows.entries()) {
      const rowNo = i + 2;
      const serials = ignoreSerials ? [] : splitSerialCell(serialCell(r));
      const imei2 = splitSerialCell(imei2Cell(r));
      const rateText = (r.tax_rate ?? r.tax ?? r.gst ?? '').trim();
      const slab = slabs.find((s) => Number(s.rate) === (rateText ? num(rateText) : usualGst));
      const mrp = num(r.mrp);
      // A retail list may carry only MRP: sell at MRP until the owner sets a price.
      const sp1 = num(r.sp1 ?? r.price) > 0 ? num(r.sp1 ?? r.price) : mrp > 0 ? mrp : NaN;
      const parsed = itemBody.safeParse({
        type: /serv/i.test(r.type ?? '') ? 'Services' : 'Goods',
        name: r.name, sku: r.sku ?? '', barcode: (r.barcode ?? '').replace(/\s/g, ''), unit: r.unit || 'pcs', hsn: r.hsn ?? '',
        cost: num(r.cost) > 0 ? num(r.cost) : 0, sp1, sp2: num(r.sp2) > 0 ? num(r.sp2) : sp1, sp3: num(r.sp3) > 0 ? num(r.sp3) : sp1,
        taxSlabId: slab?.id ?? '', reorderLevel: num(r.reorder_level) >= 0 ? num(r.reorder_level) : 10,
        mrp: mrp > 0 ? mrp : null, category: (r.category ?? '').trim(), brand: (r.brand ?? '').trim(),
      });
      if (!parsed.success) { errors.push({ row: rowNo, error: parsed.error.issues[0]!.message }); continue; }
      if (!slab) { errors.push({ row: rowNo, error: `No active tax slab for rate ${rateText || usualGst}` }); continue; }
      const b = parsed.data;
      await db.query('SAVEPOINT row');
      try {
        const existing = b.sku
          /*
           * By code first. Failing that, by name, but only against an item that carries no code of its own:
           * a shop imports the list it has, which has no code column, and later a fuller one that does, and
           * matching on the code alone gives it every item twice. An item that already carries a different
           * code is never touched here, so two real products that share a name stay two products.
           */
          ? (await one(db, 'SELECT id, sku FROM items WHERE shop_id = $1 AND lower(sku) = lower($2) AND NOT archived', [c.shopId, b.sku]))
            ?? await one(db, "SELECT id, sku FROM items WHERE shop_id = $1 AND sku = '' AND lower(name) = lower($2) AND NOT archived AND NOT is_group ORDER BY created_at LIMIT 1", [c.shopId, b.name])
          // The same box can be listed as a 12-digit UPC or a 13-digit EAN with a leading 0.
          : b.barcode ? await one(db, "SELECT id FROM items WHERE shop_id = $1 AND barcode <> '' AND ltrim(barcode, '0') = ltrim($2, '0') AND NOT archived", [c.shopId, b.barcode])
          /*
           * Neither: match on the name. Services have no barcode and often no SKU, and a shop that exported its
           * items, changed a price and sent the file back got a second copy of every one of those -- two "Screen
           * repair" lines at different prices, with no way to tell which the till would pick. This is also how
           * one row per phone with only a name adds its IMEI to the same item.
           */
          : await one(db, 'SELECT id FROM items WHERE shop_id = $1 AND lower(name) = lower($2) AND NOT archived AND NOT is_group ORDER BY created_at LIMIT 1', [c.shopId, b.name]);
        if (existing) {
          await db.query(`UPDATE items SET type=$3,name=$4,barcode=$5,unit=$6,hsn=$7,cost=$8,sp1=$9,sp2=$10,sp3=$11,tax_slab_id=$12,reorder_level=$13,
              mrp=coalesce($14, mrp), category=coalesce(nullif($15, ''), category), brand=coalesce(nullif($16, ''), brand) WHERE shop_id=$1 AND id=$2`, [
            c.shopId, existing.id, b.type, b.name, b.barcode, b.unit, b.hsn, b.cost, b.sp1, b.sp2, b.sp3, b.taxSlabId, b.reorderLevel, b.mrp ?? null, b.category, b.brand,
          ]);
          // It was matched by name because it had no code; give it the one the file supplies.
          if (b.sku && !existing.sku) await db.query("UPDATE items SET sku = upper($3) WHERE shop_id = $1 AND id = $2 AND sku = ''", [c.shopId, existing.id, b.sku]);
          if (!madeHere.has(existing.id)) updated++;
          if (serials.length) await serialImp.add({ id: existing.id, name: b.name }, serials, imei2, rowNo);
        } else {
          const it = await one(db, 'INSERT INTO items (shop_id,type,name,sku,barcode,unit,hsn,cost,sp1,sp2,sp3,tax_slab_id,reorder_level,mrp,category,brand) VALUES ($1,$2,$3,upper($4),$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id', [
            c.shopId, b.type, b.name, b.sku, b.barcode, b.unit, b.hsn, b.cost, b.sp1, b.sp2, b.sp3, b.taxSlabId, b.reorderLevel, b.mrp ?? null, b.category, b.brand,
          ]);
          const stock = Number(r.stock || r.opening_stock || 0);
          const at = where.at(r.warehouse ?? r.branch ?? r.godown ?? r.store ?? r.location);
          if (serials.length) {
            // Stock is the number of IMEI / serial numbers: each is one unit.
            if (stock > 0 && stock !== serials.length) stockFromSerials = true;
            await serialImp.add({ id: it.id, name: b.name }, serials, imei2, rowNo, at);
          } else if (b.type === 'Goods' && stock > 0) await moveStock(db, { shopId: c.shopId, itemId: it.id, branchId: at, qty: stock, reason: 'opening', userId: c.id, note: 'CSV import' });
          madeHere.add(it.id);
          created++;
        }
        await db.query('RELEASE SAVEPOINT row');
      } catch (e) {
        await db.query('ROLLBACK TO SAVEPOINT row');
        errors.push({ row: rowNo, error: (e as { code?: string }).code === '23505' ? 'Duplicate barcode or SKU' : 'Could not save row' });
      }
    }
    if (stockFromSerials) serialImp.warnings.push('For items with IMEI / serial numbers, stock was counted from the numbers (one unit each), not the Stock column');
    if (where.unknown.size) serialImp.warnings.push(`No store or warehouse named ${[...where.unknown].slice(0, 5).map((n) => `“${n}”`).join(', ')}; that stock went to your main branch. Create the warehouse (Inventory → Warehouses) and import again, or move it with a transfer`);
    if (!dryRun) await audit(db, req, c.shopId, 'import', 'item', '', { created, updated, errors: errors.length, serials: serialImp.added });
    if (dryRun) await db.query('ROLLBACK TO SAVEPOINT dry_run');
    return { created, updated, errors, serials: serialImp.added, warnings: serialImp.warnings.slice(0, 50), columns, dryRun: !!dryRun, rows: rows.length };
  }),
);


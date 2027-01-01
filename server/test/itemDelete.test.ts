import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';

/**
 * Removing items for good. The trash button has always archived; this is the other thing, and it cannot be
 * undone, so these tests exist mainly to pin down what it must refuse to do.
 */
let owner: Awaited<ReturnType<typeof login>>;
let shop: string;
const count = async () => Number((await query('SELECT count(*) AS n FROM items WHERE shop_id = $1', [shop]))[0].n);
const named = async (name: string) => (await query('SELECT id, archived FROM items WHERE shop_id = $1 AND name = $2', [shop, name]))[0];

const make = async (name: string) => {
  const slab = (await owner.get('/api/shop/tax-slabs')).body[0];
  const r = await owner.post('/api/shop/items').send({
    type: 'Goods', name, sku: '', barcode: '', unit: 'pcs', hsn: '', cost: 10, sp1: 20, sp2: 20, sp3: 20,
    taxSlabId: slab.id, reorderLevel: 0, category: '', brand: '',
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as string;
};

beforeEach(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  shop = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
});

describe('deleting items for good', () => {
  it('does nothing at all unless DELETE was typed', async () => {
    const id = await make('Spare Washer');
    const before = await count();
    for (const confirm of ['', 'delet', 'yes', 'Spare Washer']) {
      const r = await owner.post('/api/shop/items/delete').send({ ids: [id], confirm });
      expect(r.status, `"${confirm}" was accepted as confirmation`).toBe(400);
    }
    expect(await count()).toBe(before);
    expect(await named('Spare Washer')).toBeTruthy();
  });

  it('accepts the word however it was typed', async () => {
    const id = await make('Spare Washer');
    const r = await owner.post('/api/shop/items/delete').send({ ids: [id], confirm: ' delete ' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.deleted).toBe(1);
  });

  it('removes an item nothing refers to, and its stock rows with it', async () => {
    const id = await make('Spare Washer');
    const r = await owner.post('/api/shop/items/delete').send({ ids: [id], confirm: 'DELETE' });
    expect(r.body).toMatchObject({ deleted: 1, archived: 0 });
    expect(await named('Spare Washer')).toBeUndefined();
    for (const t of ['item_stock', 'stock_movements', 'item_barcodes']) {
      const left = await query(`SELECT count(*) AS n FROM ${t} WHERE item_id = $1`, [id]);
      expect(Number(left[0].n), `${t} rows were left behind`).toBe(0);
    }
  });

  it('refuses to remove an item an invoice names, and says why', async () => {
    const id = await make('Billed Widget');
    const customerId = (await owner.get('/api/shop/customers')).body[0].id;
    const t = new Date().toISOString().slice(0, 10);
    const inv = await owner.post('/api/shop/invoices').send({ customerId, date: t, dueDate: t, withGst: true, issue: true, lines: [{ itemId: id, qty: 1, rate: 100, tier: 'SP1' }], stockOverride: { reason: 'Test fixture: billing without stock on hand.' } });
    expect(inv.status, JSON.stringify(inv.body)).toBe(200);

    const r = await owner.post('/api/shop/items/delete').send({ ids: [id], confirm: 'DELETE' });
    expect(r.status).toBe(200);
    expect(r.body, 'an item on an invoice must never be removed').toMatchObject({ deleted: 0, archived: 1 });
    expect(r.body.kept[0].name).toBe('Billed Widget');
    expect(r.body.kept[0].reason).toBe('an invoice');
    const row = await named('Billed Widget');
    expect(row, 'the item is gone and the invoice now points at nothing').toBeTruthy();
    expect(row.archived).toBe(true);

    const still = await owner.get(`/api/shop/invoices/${inv.body.id}`);
    expect(still.status).toBe(200);
    expect(still.body.lines[0].name).toBe('Billed Widget');
  });

  it('empties the catalogue for the owner, keeping only what is spoken for', async () => {
    const free = await make('Never Sold');
    const billed = await make('Sold Once');
    const customerId = (await owner.get('/api/shop/customers')).body[0].id;
    const t = new Date().toISOString().slice(0, 10);
    await owner.post('/api/shop/invoices').send({ customerId, date: t, dueDate: t, withGst: true, issue: true, lines: [{ itemId: billed, qty: 1, rate: 100, tier: 'SP1' }], stockOverride: { reason: 'Test fixture: billing without stock on hand.' } });

    const r = await owner.post('/api/shop/items/delete').send({ all: true, confirm: 'DELETE' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.deleted).toBeGreaterThan(0);
    expect(await query('SELECT id FROM items WHERE shop_id = $1 AND id = $2', [shop, free])).toHaveLength(0);
    const kept = await query('SELECT archived FROM items WHERE shop_id = $1 AND id = $2', [shop, billed]);
    expect(kept, 'an invoiced item was removed by "delete all"').toHaveLength(1);
    expect(kept[0].archived).toBe(true);
  });

  it('will not let a warehouse hand empty the catalogue', async () => {
    const wh = await login('warehouse@shop.com', 'warehouse123');
    const before = await count();
    const r = await wh.post('/api/shop/items/delete').send({ all: true, confirm: 'DELETE' });
    expect(r.status).toBe(403);
    expect(await count()).toBe(before);
  });

  it('lets a warehouse hand remove an item they just added by mistake', async () => {
    const id = await make('Typo Item');
    const wh = await login('warehouse@shop.com', 'warehouse123');
    const r = await wh.post('/api/shop/items/delete').send({ ids: [id], confirm: 'DELETE' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.deleted).toBe(1);
  });

  it('cannot reach another shop’s items', async () => {
    const other = await query('SELECT id, shop_id FROM items WHERE shop_id <> $1 LIMIT 1', [shop]);
    if (!other.length) return; // only one shop in the seed
    const r = await owner.post('/api/shop/items/delete').send({ ids: [other[0].id], confirm: 'DELETE' });
    expect(r.status).toBe(400);
    expect(await query('SELECT id FROM items WHERE id = $1', [other[0].id])).toHaveLength(1);
  });
});

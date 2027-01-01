import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';

/**
 * Removing customers and suppliers for good. Same rule as items: anyone a document still names stays, and
 * is named back with the reason. Customers can be archived as well; the vendors table has no archive, so
 * those are simply left alone.
 */
let owner: Awaited<ReturnType<typeof login>>;
let shop: string;
const today = () => new Date().toISOString().slice(0, 10);

const newCustomer = async (name: string) => {
  const r = await owner.post('/api/shop/customers').send({ type: 'Individual', name, gstin: '', phone: '', email: '', state: 'Tamil Nadu', address: '' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as string;
};
const newVendor = async (name: string) => {
  const r = await owner.post('/api/shop/vendors').send({ name, gstin: '', phone: '', email: '', state: 'Tamil Nadu', address: '' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as string;
};

beforeEach(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  shop = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
});

describe('deleting customers', () => {
  it('needs DELETE typed, whatever else is sent', async () => {
    const id = await newCustomer('Walk Past Only');
    for (const confirm of ['', 'delet', 'yes']) {
      const r = await owner.post('/api/shop/customers/delete').send({ ids: [id], confirm });
      expect(r.status, `"${confirm}" was accepted`).toBe(400);
    }
    expect(await query('SELECT id FROM customers WHERE id = $1', [id])).toHaveLength(1);
  });

  it('removes one nobody has billed, and their notes with them', async () => {
    const id = await newCustomer('Never Billed');
    await owner.post(`/api/shop/customers/${id}/activity`).send({ kind: 'note', note: 'Asked about prices.' });
    const r = await owner.post('/api/shop/customers/delete').send({ ids: [id], confirm: 'DELETE' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ deleted: 1, archived: 0 });
    expect(await query('SELECT id FROM customers WHERE id = $1', [id])).toHaveLength(0);
    expect(await query('SELECT id FROM customer_activity WHERE customer_id = $1', [id])).toHaveLength(0);
  });

  it('keeps and archives one who has an invoice, and says so', async () => {
    const id = await newCustomer('Has An Invoice');
    const item = (await owner.get('/api/shop/items')).body.find((i: { type: string }) => i.type === 'Goods');
    const inv = await owner.post('/api/shop/invoices').send({
      customerId: id, date: today(), dueDate: today(), withGst: true, issue: true,
      lines: [{ itemId: item.id, qty: 1, rate: 100, tier: 'SP1' }],
      stockOverride: { reason: 'Test fixture: checking deletion, not stock.' },
    });
    expect(inv.status, JSON.stringify(inv.body)).toBe(200);

    const r = await owner.post('/api/shop/customers/delete').send({ ids: [id], confirm: 'DELETE' });
    expect(r.body).toMatchObject({ deleted: 0, archived: 1 });
    expect(r.body.kept[0]).toMatchObject({ name: 'Has An Invoice', reason: 'an invoice' });
    const row = await query('SELECT archived FROM customers WHERE id = $1', [id]);
    expect(row[0].archived).toBe(true);
  });

  it('explains itself on the single delete instead of failing on a foreign key', async () => {
    const id = await newCustomer('Has A Challan');
    const item = (await owner.get('/api/shop/items')).body.find((i: { type: string }) => i.type === 'Goods');
    const dc = await owner.post('/api/shop/delivery-challans').send({ customerId: id, date: today(), reason: 'Job work', lines: [{ itemId: item.id, qty: 1 }] });
    if (dc.status !== 200) return; // challans are an add-on; skip where it is off
    const r = await owner.del(`/api/shop/customers/${id}`);
    expect(r.status, 'a raw foreign-key error reached the shop').toBe(409);
    expect(r.body.error).toContain('delivery challan');
  });

  it('is the owner’s alone to empty the whole list', async () => {
    const sales = await login('sales@shop.com', 'sales123');
    const before = (await query('SELECT id FROM customers WHERE shop_id = $1', [shop])).length;
    const r = await sales.post('/api/shop/customers/delete').send({ all: true, confirm: 'DELETE' });
    expect(r.status).toBe(403);
    expect((await query('SELECT id FROM customers WHERE shop_id = $1', [shop])).length).toBe(before);
  });
});

describe('deleting suppliers', () => {
  it('removes one with no purchases against them', async () => {
    const id = await newVendor('Never Bought From');
    const r = await owner.post('/api/shop/vendors/delete').send({ ids: [id], confirm: 'DELETE' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.deleted).toBe(1);
    expect(await query('SELECT id FROM vendors WHERE id = $1', [id])).toHaveLength(0);
  });

  it('keeps one who is on a bill, and says which', async () => {
    const id = await newVendor('Supplied Something');
    const item = (await owner.get('/api/shop/items')).body.find((i: { type: string }) => i.type === 'Goods');
    const bill = await owner.post('/api/shop/bills').send({ vendorId: id, date: today(), dueDate: today(), withGst: true, lines: [{ itemId: item.id, qty: 1, rate: 50 }] });
    expect(bill.status, JSON.stringify(bill.body)).toBe(200);
    const r = await owner.post('/api/shop/vendors/delete').send({ ids: [id], confirm: 'DELETE' });
    expect(r.body).toMatchObject({ deleted: 0, archived: 0 });
    expect(r.body.kept[0]).toMatchObject({ name: 'Supplied Something', reason: 'a purchase bill' });
    expect(await query('SELECT id FROM vendors WHERE id = $1', [id]), 'a supplier on a bill was removed').toHaveLength(1);
  });

  it('cannot reach another shop’s suppliers', async () => {
    const other = await query('SELECT id FROM vendors WHERE shop_id <> $1 LIMIT 1', [shop]);
    if (!other.length) return;
    const r = await owner.post('/api/shop/vendors/delete').send({ ids: [other[0].id], confirm: 'DELETE' });
    expect(r.status).toBe(200);
    expect(r.body.deleted).toBe(0);
    expect(await query('SELECT id FROM vendors WHERE id = $1', [other[0].id])).toHaveLength(1);
  });
});

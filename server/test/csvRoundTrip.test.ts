import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';

beforeAll(freshDb);

/*
 * Same story for items. These match on SKU, then barcode, then name -- the name step used to apply only to
 * rows carrying serial numbers, which left services and loose goods, the very things with no SKU and no
 * barcode, being added afresh every time.
 */
describe('items: export then re-import', () => {
  it('does not add a second copy of an item that has no SKU and no barcode', async () => {
    const o = await login('owner@shop.com', 'owner123');
    const slab = (await o.get('/api/shop/tax-slabs')).body[0].id;
    const name = 'Plain Repair Service';
    expect((await o.post('/api/shop/items').send({ type: 'Services', name, sku: '', barcode: '', unit: 'pcs', hsn: '', cost: 0, sp1: 500, sp2: 450, sp3: 400, taxSlabId: slab, reorderLevel: 0 })).status).toBe(200);
    const before = (await o.get('/api/shop/items')).body;
    const csv = (await o.get('/api/shop/items/export.csv')).text;
    expect(csv).toContain(`Services,${name},,,`); // no SKU, no barcode
    const res = await o.post('/api/shop/items/import').send({ csv });
    expect(res.body.created, 'the shop’s own export added items again').toBe(0);
    const after = (await o.get('/api/shop/items')).body;
    expect(after, 'the item list grew when the same file was sent back').toHaveLength(before.length);
    expect(after.filter((i: { name: string }) => i.name === name)).toHaveLength(1);
  });
});

/*
 * The customer list offers "CSV for re-import" beside the Import button, so the expected use is to export,
 * correct a few rows in a spreadsheet and send the same file back. That has to leave one of each customer.
 */
describe('customers: export then re-import', () => {
  const tricky = 'Sharma, R. "Raja" & Sons';
  const address = 'No. 4, Big St\nChennai';

  it('brings a name back exactly, commas, quotes and line breaks included', async () => {
    const o = await login('owner@shop.com', 'owner123');
    await o.post('/api/shop/customers').send({ type: 'Individual', name: tricky, companyName: '', gstin: '', email: '', phone: '9876500011', state: 'Tamil Nadu', address, tier: 'SP1' });
    const csv = (await o.get('/api/shop/customers/export.csv')).text;
    expect(csv).toContain('"Sharma, R. ""Raja"" & Sons"');
    await o.post('/api/shop/customers/import').send({ csv });
    const back = (await o.get('/api/shop/customers')).body.filter((c: { name: string }) => c.name === tricky);
    expect(back).toHaveLength(1);
    expect(back[0].address).toBe(address);
  });

  it('updates the same customers instead of adding a second copy of each', async () => {
    const o = await login('owner@shop.com', 'owner123');
    const before = (await o.get('/api/shop/customers')).body;
    const csv = (await o.get('/api/shop/customers/export.csv')).text;
    const res = await o.post('/api/shop/customers/import').send({ csv });
    expect(res.body.created, 'importing the shop’s own export added customers again').toBe(0);
    expect(res.body.updated).toBe(before.length);
    const after = (await o.get('/api/shop/customers')).body;
    expect(after, 'the customer list grew when the same file was sent back').toHaveLength(before.length);
  });

  it('applies a correction made in the spreadsheet', async () => {
    const o = await login('owner@shop.com', 'owner123');
    const target = (await o.get('/api/shop/customers')).body.find((c: { name: string }) => c.name === tricky);
    const quoted = `"${tricky.replace(/"/g, '""')}"`;
    const csv = `Customer ID,Type,Name,Phone,State\r\n${target.customId},Individual,${quoted},9876500099,Tamil Nadu`;
    const res = await o.post('/api/shop/customers/import').send({ csv });
    expect(res.body.errors).toHaveLength(0);
    expect(res.body.updated).toBe(1);
    const after = (await o.get('/api/shop/customers')).body.find((c: { customId: string }) => c.customId === target.customId);
    expect(after.phone).toContain('98765 00099');
  });

  it('still adds a row that carries no customer ID of ours', async () => {
    const o = await login('owner@shop.com', 'owner123');
    const before = (await o.get('/api/shop/customers')).body.length;
    const res = await o.post('/api/shop/customers/import').send({ csv: 'Name,Phone,State\r\nBrand New Buyer,9876500077,Tamil Nadu' });
    expect(res.body.created).toBe(1);
    expect((await o.get('/api/shop/customers')).body).toHaveLength(before + 1);
  });
});

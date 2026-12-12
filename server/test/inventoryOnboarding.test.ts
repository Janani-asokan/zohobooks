import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query, withTenant } from '../src/db';
import { isValidEan13 } from '../../shared/barcode';

/* Onboarding a shop's stock: barcodes for loose items in one go, and item lists imported from a supplier file. */

type Client = Awaited<ReturnType<typeof login>>;
let owner: Client;

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  await owner.post('/api/shop/organization/business-type').send({ key: 'toys', samples: false, printLayout: false });
});

describe('barcodes for items that have none', () => {
  it('gives every goods item without one a valid, unique shop barcode and leaves the rest alone', async () => {
    const mk = (name: string, extra: Record<string, unknown> = {}) => owner.post('/api/shop/items').send({ type: 'Goods', name, unit: 'pcs', hsn: '9503', cost: 100, sp1: 199, sp2: 199, sp3: 199, taxSlabId: 'tax_5', ...extra });
    const loose = [(await mk('Loose bouncy ball')).body, (await mk('Loose spinning top')).body, (await mk('Loose whistle')).body];
    const branded = (await mk('Branded puzzle', { barcode: '8901234500017' })).body;
    const service = (await owner.post('/api/shop/items').send({ type: 'Services', name: 'Gift wrapping', unit: 'job', hsn: '9985', cost: 0, sp1: 30, sp2: 30, sp3: 30, taxSlabId: 'tax_18' })).body;
    const r = await owner.post('/api/shop/items/generate-barcodes').send({});
    expect(r.status).toBe(200);
    const items = (await owner.get('/api/shop/items')).body;
    for (const l of loose) {
      const it = items.find((i: any) => i.id === l.id);
      expect(isValidEan13(it.barcode)).toBe(true);
      expect(it.barcode.startsWith('2')).toBe(true);
    }
    expect(items.find((i: any) => i.id === branded.id).barcode).toBe('8901234500017');
    expect(items.find((i: any) => i.id === service.id).barcode).toBe('');
    const codes = items.map((i: any) => i.barcode).filter(Boolean);
    expect(new Set(codes).size).toBe(codes.length);
    expect((await owner.post('/api/shop/items/generate-barcodes').send({})).body.generated).toBe(0);
  });

  it('staff who cannot edit items cannot generate barcodes', async () => {
    const sales = await login('sales@shop.com', 'sales123');
    expect((await sales.post('/api/shop/items/generate-barcodes').send({})).status).toBe(403);
  });
});

describe('importing a supplier’s item list', () => {
  it('keeps MRP, category and brand apart from the price, and uses the trade’s usual GST when the file has none', async () => {
    const m = await owner.post('/api/shop/data-import/map').send({ headers: ['Item Name', 'Barcode', 'MRP', 'Selling Price', 'Category', 'Brand', 'Qty'] });
    expect(m.body.mapping).toMatchObject({ name: 'Item Name', barcode: 'Barcode', mrp: 'MRP', sp1: 'Selling Price', category: 'Category', brand: 'Brand', stock: 'Qty' });
    const r = await owner.post('/api/shop/data-import').send({ kind: 'items', rows: [
      { name: 'Import doll house', barcode: '8901234500024', mrp: '1,499', sp1: '1299', category: 'Dolls', brand: 'Funskool', stock: '6' },
      { name: 'Import kite (MRP only)', mrp: '₹99', category: 'Outdoor', stock: '40' },
    ] });
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(2);
    expect(r.body.warnings.join(' ')).toMatch(/set to 5%, the usual rate for your business type/);
    const items = (await owner.get('/api/shop/items')).body;
    expect(items.find((i: any) => i.name === 'Import doll house')).toMatchObject({ sp1: 1299, mrp: 1499, category: 'Dolls', brand: 'Funskool', taxRate: 5, stock: 6, barcode: '8901234500024' });
    expect(items.find((i: any) => i.name === 'Import kite (MRP only)')).toMatchObject({ sp1: 99, mrp: 99, taxRate: 5, stock: 40 });
  });
});

describe('importing items from the Items page (CSV file)', () => {
  it('reads MRP, category and brand, prices MRP-only rows at MRP, uses 5% for toys without a GST column, and updates by barcode', async () => {
    const csv = 'Name,Barcode,Category,Brand,Cost,MRP,SP1,Stock\r\nCSV racing car,0890123450007,Cars,Hot Track,220,399,349,12\r\nCSV skipping rope,,Outdoor,,30,79,,50\r\n';
    const r = await owner.post('/api/shop/items/import').send({ csv });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ created: 2, updated: 0, errors: [] });
    let items = (await owner.get('/api/shop/items')).body;
    expect(items.find((i: any) => i.name === 'CSV racing car')).toMatchObject({ sp1: 349, mrp: 399, category: 'Cars', brand: 'Hot Track', taxRate: 5, stock: 12 });
    expect(items.find((i: any) => i.name === 'CSV skipping rope')).toMatchObject({ sp1: 79, mrp: 79, taxRate: 5, stock: 50 });
    // The supplier's next list has the same box as a 12-digit UPC and a new price: the item is updated, not doubled.
    const again = await owner.post('/api/shop/items/import').send({ csv: 'Name,Barcode,SP1,Tax Rate\r\nCSV racing car (new pack),890123450007,379,18\r\n' });
    expect(again.body).toMatchObject({ created: 0, updated: 1 });
    items = (await owner.get('/api/shop/items')).body;
    const car = items.filter((i: any) => i.name.startsWith('CSV racing car'));
    expect(car).toHaveLength(1);
    expect(car[0]).toMatchObject({ sp1: 379, taxRate: 18, category: 'Cars', mrp: 399 });
  });
});


describe('opening stock goes to the store or warehouse named in the file', () => {
  let shopId = '';
  let main = '';
  let godown = '';
  beforeAll(async () => {
    const [u] = await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'");
    shopId = u.shop_id;
    main = (await query('SELECT id FROM branches WHERE shop_id = $1 ORDER BY is_primary DESC, created_at LIMIT 1', [shopId]))[0].id;
    // Made directly: the plan limit and the "More warehouses" add-on are checked by the branches route, not the importer.
    [{ id: godown }] = await query("INSERT INTO branches (shop_id, name, kind) VALUES ($1, 'Main Warehouse', 'warehouse') RETURNING id", [shopId]);
  });

  const stockAt = async (name: string, branchId: string) =>
    withTenant(shopId, async (db) => Number((await db.query(
      `SELECT coalesce(sum(s.qty), 0)::float AS qty FROM item_stock s JOIN items i ON i.id = s.item_id
         WHERE i.name = $1 AND s.branch_id = $2`, [name, branchId])).rows[0].qty));

  it('puts each row where its Warehouse column says, and leaves a blank cell on the main branch', async () => {
    const csv = 'Name,SKU,Cost,SP1,Stock,Warehouse\r\n'
      + 'Shelf stock pen,WH-PEN,5,10,30,\r\n'
      + 'Godown stock pen,WH-PEN2,5,10,40,Main Warehouse\r\n'
      + 'Godown by short name,WH-PEN3,5,10,25,main\r\n';
    const r = await owner.post('/api/shop/items/import').send({ csv });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ created: 3, errors: [] });
    expect(await stockAt('Shelf stock pen', main)).toBe(30);
    expect(await stockAt('Godown stock pen', godown)).toBe(40);
    expect(await stockAt('Godown stock pen', main)).toBe(0);
    expect(await stockAt('Godown by short name', godown)).toBe(25); // "Main Warehouse" found from "main"
  });

  it('warns and falls back to the main branch when there is no such warehouse', async () => {
    const r = await owner.post('/api/shop/items/import').send({
      csv: 'Name,SKU,Cost,SP1,Stock,Warehouse\r\nLost stock pen,WH-PEN4,5,10,7,Chennai Godown\r\n' });
    expect(r.body).toMatchObject({ created: 1, errors: [] });
    expect(await stockAt('Lost stock pen', main)).toBe(7);
    expect((r.body.warnings ?? []).join(' ')).toContain('Chennai Godown');
  });

  it('sends IMEI units to the named warehouse too', async () => {
    const r = await owner.post('/api/shop/items/import').send({
      csv: 'Name,SKU,Cost,SP1,Tax Rate,Warehouse,IMEI / Serial No\r\nGodown phone,WH-PH1,9000,12999,18,Main Warehouse,356789104512369\r\n' });
    expect(r.body).toMatchObject({ created: 1, errors: [] });
    expect(await stockAt('Godown phone', godown)).toBe(1);
    const [s] = await withTenant(shopId, async (db) => (await db.query("SELECT branch_id FROM item_serials WHERE serial = '356789104512369'")).rows);
    expect(s.branch_id).toBe(godown);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';

/**
 * Importing stock into a warehouse. The preview runs the real import inside a savepoint and undoes it, so
 * what the person is shown before committing is what committing will do -- these tests exist to keep that
 * true, and to keep the preview from writing anything.
 */
let owner: Awaited<ReturnType<typeof login>>;
let shop: string;
let second: string;

const FILE = [
  'Product Name,SKU,Qty,MRP,Cost,GST %,HSN Code,Unit',
  'Warehouse Widget A,WW-A,7,250,180,18,8302,pcs',
  'Warehouse Widget B,WW-B,3,400,300,18,8302,pcs',
].join('\n');

const count = async () => Number((await query("SELECT count(*) AS n FROM items WHERE name LIKE 'Warehouse Widget%'"))[0].n);
const stockAt = async (branch: string) => Number((await query(
  "SELECT coalesce(sum(s.qty),0) AS n FROM item_stock s JOIN items i ON i.id = s.item_id WHERE i.name LIKE 'Warehouse Widget%' AND s.branch_id = $1", [branch]))[0].n);

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  shop = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  second = (await query('SELECT id FROM branches WHERE shop_id = $1 AND NOT is_primary ORDER BY name LIMIT 1', [shop]))[0].id;
});

describe('previewing an inventory import', () => {
  it('reads another shop’s column names without being told', async () => {
    const r = await owner.post('/api/shop/items/import').send({ csv: FILE, dryRun: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.errors).toEqual([]);
    expect(r.body.created).toBe(2);
    expect(r.body.rows).toBe(2);
    // The server reports the headings as it reads them, tidied; the screen shows the person their own wording.
    const to = r.body.columns.mapped.map((m: { to: string }) => m.to);
    // Only genuinely renamed columns are reported; "MRP" and "Cost" already carry our own names.
    expect(to).toEqual(expect.arrayContaining(['name', 'stock', 'tax_rate', 'hsn']));
  });

  it('writes absolutely nothing', async () => {
    expect(await count(), 'the preview created items in the database').toBe(0);
  });

  it('puts the stock in the warehouse that was chosen, not the main one', async () => {
    const r = await owner.post('/api/shop/items/import').send({ csv: FILE, branchId: second });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.created).toBe(2);
    expect(await stockAt(second), 'stock did not land in the chosen warehouse').toBe(10);
  });

  it('refuses a warehouse that belongs to somebody else', async () => {
    const r = await owner.post('/api/shop/items/import').send({ csv: FILE, branchId: '00000000-0000-0000-0000-000000000000' });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('not one of yours');
  });

  it('does not add the stock twice when the same file is sent again', async () => {
    const r = await owner.post('/api/shop/items/import').send({ csv: FILE, branchId: second });
    expect(r.body.created).toBe(0);
    expect(r.body.updated).toBe(2);
    expect(await stockAt(second), 'a repeated import doubled the stock').toBe(10);
  });

  it('honours a mapping the person corrected by hand', async () => {
    // Their "MRP" column is really the cost here, and they said so on the mapping step.
    const r = await owner.post('/api/shop/items/import').send({ csv: FILE, dryRun: true, mapping: { cost: 'MRP', sp1: '' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const mapped = Object.fromEntries(r.body.columns.mapped.map((m: { from: string; to: string }) => [m.to, m.from]));
    expect(mapped.cost).toBe('mrp');
  });

  /*
   * A shop imports the list it has, which carries no codes, and later imports a fuller one that does. Matching
   * on the code alone finds nothing for those rows and every item arrives a second time -- seen happening, six
   * rows where there should have been three. An item that has no code of its own is matched on its name and
   * given the code; one that already carries a different code is left alone, so two real items that happen to
   * share a name are never merged.
   */
  it('gives an uncoded item its code instead of importing it twice', async () => {
    const noCode = 'Product Name,Qty,MRP\nBrass Tap Long,4,560\n';
    const withCode = 'Product Name,Item Number,Qty,MRP\nBrass Tap Long,BT-L,4,560\n';
    const first = await owner.post('/api/shop/items/import').send({ csv: noCode, branchId: second });
    expect(first.body.created).toBe(1);
    const again = await owner.post('/api/shop/items/import').send({ csv: withCode, branchId: second });
    expect(again.body.created, 'the same item was imported a second time').toBe(0);
    expect(again.body.updated).toBe(1);
    const rows = await query("SELECT sku FROM items WHERE name = 'Brass Tap Long' AND NOT archived");
    expect(rows).toHaveLength(1);
    expect(rows[0].sku, 'the code was not filled in').toBe('BT-L');
  });

  it('does not merge two items that carry different codes', async () => {
    const both = 'Product Name,Item Number,Qty,MRP\nCotton Tee,TEE-RED,2,300\nCotton Tee,TEE-BLUE,2,300\n';
    const r = await owner.post('/api/shop/items/import').send({ csv: both, branchId: second });
    expect(r.body.created).toBe(2);
    const rows = await query("SELECT sku FROM items WHERE name = 'Cotton Tee' AND NOT archived ORDER BY sku");
    expect(rows.map((x: { sku: string }) => x.sku)).toEqual(['TEE-BLUE', 'TEE-RED']);
  });
});

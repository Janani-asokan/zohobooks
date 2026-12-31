import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';

/**
 * A shop arriving from Tally, Zoho, Busy or its own Excel sheet does not have our column names. Its file says
 * "Customer Name", "GST No", "Mobile Number", "Item Name", "HSN Code", "Selling Price". Every one of those
 * used to fall through, so the file imported as row after row of "Name is required" and the shop had to
 * rename the columns by hand before it could begin.
 */
beforeAll(async () => { await freshDb(); });

const post = async (url: string, csv: string) => {
  const s = await login('owner@shop.com', 'owner123');
  return s.post(url).send({ csv });
};

describe('a spreadsheet written by somebody else', () => {
  it('reads customers whose columns are named the way other software names them', async () => {
    const csv = [
      'Customer Name,Company Name,GST No,Email ID,Mobile Number,State Name,Billing Address',
      'Ramesh Traders,Ramesh Traders Pvt Ltd,33AABCA1234F1Z5,ramesh@example.com,9840011111,Tamil Nadu,12 Mount Road',
      'Lakshmi Stores,,,lakshmi@example.com,9840022222,Kerala,4 Beach Road',
    ].join('\n');
    const r = await post('/api/shop/customers/import', csv);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.errors, `rows were refused: ${JSON.stringify(r.body.errors)}`).toEqual([]);
    expect(r.body.created).toBe(2);
    expect(r.body.columns.mapped.map((m: { from: string }) => m.from)).toContain('customer_name');
  });

  it('reads items whose columns are named the way other software names them', async () => {
    const csv = [
      'Item Name,SKU Code,HSN Code,Unit of Measure,Selling Price,Purchase Price,Tax %',
      'Brass Hinge 4 inch,BH-4,8302,pcs,180,120,18',
      'Steel Bracket,SB-1,7308,pcs,240,160,18',
    ].join('\n');
    const r = await post('/api/shop/items/import', csv);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.errors, `rows were refused: ${JSON.stringify(r.body.errors)}`).toEqual([]);
    expect(r.body.created).toBe(2);
  });

  it('still reads a file written by our own export exactly as before', async () => {
    const csv = ['name,email,phone,state', 'Our Own Format,own@example.com,9840033333,Tamil Nadu'].join('\n');
    const r = await post('/api/shop/customers/import', csv);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.errors).toEqual([]);
    expect(r.body.created).toBe(1);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { pool, query } from '../src/db';
import { buildGstr1 } from '../src/services/gstReturns';

/**
 * An invoice issued before states were put into one form carries whatever the spreadsheet said -- "TN" rather
 * than "Tamil Nadu". Those invoices are deliberately never rewritten: a bill that has gone to a customer and
 * into a return is a record of what was charged. But the return still has to file, and the place of supply is
 * sent as a numeric code looked up from the name, so an unrecognised name means no place of supply at all.
 */
let shop: string;
const PERIOD = '2025-06';

beforeAll(async () => {
  await freshDb();
  const owner = await login('owner@shop.com', 'owner123');
  shop = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  await query('UPDATE offers SET active = false WHERE shop_id = $1', [shop]);
  const item = (await owner.get('/api/shop/items')).body[0];
  const cust = (await owner.post('/api/shop/customers').send({
    type: 'Business', name: 'Historic Buyer', companyName: 'Historic Buyer', gstin: '33AABCA1234F1Z5', state: 'Tamil Nadu', phone: '9840012345',
  })).body;
  const r = await owner.post('/api/shop/invoices').send({
    customerId: cust.id, date: '2025-06-10', dueDate: '2025-06-10', withGst: true,
    lines: [{ itemId: item.id, qty: 1, tier: 'SP1', rate: 1000 }],
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  // Exactly what such a record looks like: written before canonicalState read the short forms.
  await query("UPDATE invoices SET place_of_supply = 'TN' WHERE id = $1", [r.body.id]);
});

describe('filing a return that contains an older invoice', () => {
  it('still sends a place of supply for an invoice that stored the short form', async () => {
    const db = await pool.connect();
    try {
      var rows = JSON.stringify(await buildGstr1(db, shop, PERIOD));
    } finally {
      db.release();
    }
    expect(rows).not.toContain('"pos":""');
    expect(rows).toContain('"pos":"33"');
  });
});

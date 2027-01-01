import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';

/**
 * Where a delivery in another state puts the place of supply.
 *
 * The law splits this in two, and the split turns on who actually receives the goods, which no software can
 * read off an address. Goods moved to the buyer's own premises elsewhere end their journey there, so the
 * place of supply is that state and the tax is IGST (IGST Act s.10(1)(a)). Goods handed to a third person on
 * the buyer's instruction are deemed received by the buyer, so the place of supply stays where the buyer is
 * and the tax is CGST + SGST (s.10(1)(b)). The invoice therefore asks, and these tests hold both answers.
 */
let owner: Awaited<ReturnType<typeof login>>;
let tnCustomer: string;
let itemId: string;
const today = () => new Date().toISOString().slice(0, 10);

const bill = (over: Record<string, unknown>) => owner.post('/api/shop/invoices').send({
  customerId: tnCustomer, date: today(), dueDate: today(), withGst: true,
  lines: [{ itemId, qty: 1, rate: 1000, tier: 'SP1' }], ...over,
});

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  const cs = (await owner.get('/api/shop/customers')).body;
  tnCustomer = cs.find((c: { state: string }) => /tamil/i.test(c.state ?? ''))?.id ?? cs[0].id;
  itemId = (await owner.get('/api/shop/items')).body.find((i: { type: string }) => i.type === 'Goods').id;
  await query("UPDATE customers SET state = 'Tamil Nadu' WHERE id = $1", [tnCustomer]);
});

const ship = { name: 'Site store', address: '4 Industrial Layout, Peenya', state: 'Karnataka', gstin: '' };

describe('a delivery in another state', () => {
  it('moves the place of supply when the goods go to the buyer’s own place there', async () => {
    const r = await bill({ shipTo: ship, posBasis: 'ship_to' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.placeOfSupply).toBe('Karnataka');
    expect(r.body.interState).toBe(true);
    expect(Number(r.body.igst), 'a supply ending in another state must be IGST').toBeGreaterThan(0);
    expect(Number(r.body.cgst)).toBe(0);
  });

  it('leaves it where the buyer is when a third person takes delivery', async () => {
    const r = await bill({ shipTo: ship, posBasis: 'bill_to' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.placeOfSupply).toBe('Tamil Nadu');
    expect(r.body.interState).toBe(false);
    expect(Number(r.body.cgst)).toBeGreaterThan(0);
    expect(Number(r.body.igst)).toBe(0);
  });

  it('bills exactly as it always did when the invoice says nothing', async () => {
    const r = await bill({ shipTo: ship });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.placeOfSupply, 'an invoice that was never asked must not change').toBe('Tamil Nadu');
    expect(Number(r.body.cgst)).toBeGreaterThan(0);
  });

  it('keeps the answer when the invoice is opened again', async () => {
    const made = await bill({ shipTo: ship, posBasis: 'ship_to', issue: false });
    const again = await owner.get(`/api/shop/invoices/${made.body.id}`);
    expect(again.body.posBasis).toBe('ship_to');
    expect(again.body.placeOfSupply).toBe('Karnataka');
  });

  it('ignores the answer when there is no delivery address to justify it', async () => {
    const r = await bill({ posBasis: 'ship_to' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.placeOfSupply, 'with no ship-to address there is nowhere else for the supply to end').toBe('Tamil Nadu');
  });
});

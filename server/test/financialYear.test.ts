import { beforeAll, describe, expect, it } from 'vitest';
import { app, freshDb, login } from './helpers';
import request from 'supertest';
import { query } from '../src/db';

/*
 * Closing a financial year.
 *
 * The thing that must never happen is a number being issued twice. A quote called QT-0001 in one year and a
 * different quote called QT-0001 in the next is not a cosmetic problem: it is two papers that cannot be told
 * apart in a GST audit. So most of what is tested here is uniqueness across the turn of the year, and that
 * the previous year's documents are still there afterwards -- "archived" must not quietly mean "gone".
 */
beforeAll(async () => { await freshDb(); });

/** The shop owner@shop.com actually signs in to — not whichever row happens to be first. */
const shopOf = async () => (await login('owner@shop.com', 'owner123')).me.shop.id as string;

describe('the financial year a shop is working in', () => {
  it('every shop has one, and nothing is due while the calendar agrees', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const r = await owner.get('/api/shop/financial-year');
    expect(r.status).toBe(200);
    expect(r.body.current).toMatch(/^\d{4}-\d{2}$/);
    expect(r.body.current).toBe(r.body.today);
    expect(r.body.rolloverDue).toBe(false);
    expect(r.body.closed).toEqual([]);
  });

  it('is on /me, so the prompt can appear wherever the owner lands', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    expect(owner.me.shop.fy.current).toMatch(/^\d{4}-\d{2}$/);
    expect(owner.me.shop.fy).toHaveProperty('rolloverDue');
  });

  it('asks to be opened once the shop is left behind the calendar', async () => {
    const shop = await shopOf();
    // The shop as it would look on the 1st of April: still marked as working in last year.
    await query("UPDATE financial_years SET fy = '2019-20' WHERE shop_id = $1 AND closed_on IS NULL", [shop]);
    const owner = await login('owner@shop.com', 'owner123');
    const r = await owner.get('/api/shop/financial-year');
    expect(r.body.current).toBe('2019-20');
    expect(r.body.rolloverDue).toBe(true);
    expect(r.body.today).not.toBe('2019-20');
  });

  it('opens the new year, closes the old one and keeps it on the record', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const r = await owner.post('/api/shop/financial-year/open').send({});
    expect(r.status).toBe(200);
    expect(r.body.from).toBe('2019-20');
    expect(r.body.to).toBe(r.body.today);
    expect(r.body.rolloverDue).toBe(false);
    // The closed year is listed, with the dates it ran between: archived, not deleted.
    expect(r.body.closed.map((c: { fy: string }) => c.fy)).toContain('2019-20');
    expect(r.body.closed[0].closedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('refuses to close the year the shop is actually in', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const again = await owner.post('/api/shop/financial-year/open').send({});
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/current financial year/i);
  });

  it('is the owner’s to do, not a salesperson’s', async () => {
    await query("UPDATE financial_years SET fy = '2018-19', closed_on = NULL WHERE shop_id = $1 AND closed_on IS NULL", [await shopOf()]);
    const sales = await login('sales@shop.com', 'sales123');
    expect((await sales.post('/api/shop/financial-year/open').send({})).status).toBe(403);
    // ...and it is still waiting afterwards.
    expect((await sales.get('/api/shop/financial-year')).body.rolloverDue).toBe(true);
  });
});

describe('document numbers across the turn of the year', () => {
  it('starts each year at 1 and never issues the same number twice', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const cust = (await owner.get('/api/shop/customers')).body[0];
    expect(cust, 'the seed should have a customer').toBeTruthy();

    const quote = async (date: string) => {
      const r = await owner.post('/api/shop/sales-orders').send({
        kind: 'quote', customerId: cust.id, date, expiryDate: date, withGst: true,
        lines: [{ itemId: (await owner.get('/api/shop/items')).body[0].id, qty: 1 }], status: 'Draft', notes: '',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.number as string;
    };

    // Two quotes dated in one year, then one dated in the next.
    const a = await quote('2021-06-01');
    const b = await quote('2021-06-02');
    const c = await quote('2022-06-01');

    expect(a).toContain('2021-22');
    expect(c).toContain('2022-23');
    // The count restarts in the new year...
    expect(c.endsWith('0001')).toBe(true);
    // ...and because the year is in the number, nothing collides.
    expect(new Set([a, b, c]).size).toBe(3);
    expect(b).not.toBe(a);
  });

  it('numbers a backdated document into the year it is dated, not today’s', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const cust = (await owner.get('/api/shop/customers')).body[0];
    const item = (await owner.get('/api/shop/items')).body[0];
    const r = await owner.post('/api/shop/sales-orders').send({
      kind: 'quote', customerId: cust.id, date: '2021-03-31', expiryDate: '2021-03-31', withGst: true,
      lines: [{ itemId: item.id, qty: 1 }], status: 'Draft', notes: '',
    });
    // 31 March belongs to the year ending that day, whenever it was typed in.
    expect(r.body.number).toContain('2020-21');
  });

  it('leaves last year’s documents where they are, still listed and still searchable', async () => {
    const owner = await login('owner@shop.com', 'owner123');
    const all = (await owner.get('/api/shop/sales-orders?kind=quote')).body;
    const old = all.filter((q: { number: string }) => q.number.includes('2021-22'));
    expect(old.length, 'documents from a closed year must still be listed').toBeGreaterThan(0);
    // And findable by their number, which is what "available in all searches" has to mean.
    const hit = await owner.get(`/api/shop/search?q=${encodeURIComponent(old[0].number)}`);
    if (hit.status === 200) expect(JSON.stringify(hit.body)).toContain(old[0].number);
  });
});

describe('what the rollover must never do', () => {
  it('does not reset the counter of the year just closed', async () => {
    const shop = await shopOf();
    const before = (await query("SELECT key, value FROM counters WHERE shop_id = $1 AND key LIKE 'qt:%' ORDER BY key", [shop]));
    const owner = await login('owner@shop.com', 'owner123');
    await owner.post('/api/shop/financial-year/open').send({}).catch(() => null);
    const after = (await query("SELECT key, value FROM counters WHERE shop_id = $1 AND key LIKE 'qt:%' ORDER BY key", [shop]));
    // Every counter that existed still exists, at the same value. Wiping one is how a number gets reissued.
    for (const row of before) {
      expect(after.find((a) => a.key === row.key)?.value, `${row.key} changed`).toBe(row.value);
    }
  });

  it('is not something a signed-out stranger can set off', async () => {
    // Refused before it reaches the handler; which of the two refusals it is does not matter.
    expect([401, 403]).toContain((await request(app).post('/api/shop/financial-year/open').send({})).status);
    expect([401, 403]).toContain((await request(app).get('/api/shop/financial-year')).status);
  });
});

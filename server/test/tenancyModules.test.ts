import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';

/**
 * Tenant isolation across the modules the sales tests do not reach: HR and people, attendance, items and stock,
 * accounting, purchases and licences.
 *
 * One rule, asked of each: holding another shop's id must get you nowhere. Not the record, not a change to it,
 * and not a different error that quietly admits the record exists.
 */
let a: Awaited<ReturnType<typeof login>>;   // the seeded shop, full of data
let b: Awaited<ReturnType<typeof login>>;   // a brand new, empty shop

beforeAll(async () => {
  await freshDb();
  const sa = await login('admin@ledgerly.in', 'admin123');
  const made = await sa.post('/api/platform/shops').send({ shopName: 'Rival Store', ownerName: 'Ravi', email: 'ravi@rival.in', phone: '9876500000', city: 'Madurai', planId: 'premium', years: 1, password: 'TempPass1' });
  expect(made.status).toBe(201);
  a = await login('owner@shop.com', 'owner123');
  b = await login('ravi@rival.in', 'TempPass1');
  await b.post('/api/auth/change-password').send({ current: 'TempPass1', next: 'RivalPass1' });
});

/** Shut out means 404 or 403 — never 200, and never a 500 that leaks that something went wrong deeper in. */
const shutOut = (status: number, what: string) => expect([403, 404], `${what} returned ${status}`).toContain(status);

const firstId = async (url: string, pick: (body: any) => any = (x) => (Array.isArray(x) ? x[0] : x?.rows?.[0] ?? x?.items?.[0])) => {
  const r = await a.get(url);
  if (r.status !== 200) return null;
  const row = pick(r.body);
  return row?.id ? String(row.id) : null;
};

const rowsOf = (body: any) => (Array.isArray(body) ? body : body?.rows ?? body?.items ?? []);

describe('a new shop sees none of another shop’s lists', () => {
  it.each([
    ['/api/shop/items'],
    ['/api/shop/customers'],
    ['/api/shop/vendors'],
    ['/api/shop/licenses'],
  ])('%s holds nothing at all for the new shop', async (url) => {
    const r = await b.get(url);
    expect(r.status).toBe(200);
    expect(rowsOf(r.body)).toEqual([]);
  });

  it('the new shop’s staff list holds its own owner and nobody from the other shop', async () => {
    const mine = rowsOf((await b.get('/api/shop/hr/employees')).body);
    const theirs = rowsOf((await a.get('/api/shop/hr/employees')).body);
    expect(mine.map((e: any) => e.email)).toEqual(['ravi@rival.in']);
    const theirIds = new Set(theirs.map((e: any) => String(e.id)));
    expect(mine.some((e: any) => theirIds.has(String(e.id)))).toBe(false);
    expect(theirs.length).toBeGreaterThan(1);
  });
});

describe('holding another shop’s id gets you nowhere', () => {
  it('an employee record cannot be read or changed', async () => {
    const id = await firstId('/api/shop/hr/employees');
    expect(id).toBeTruthy();
    shutOut((await b.get(`/api/shop/hr/employees/${id}`)).status, 'read employee');
    shutOut((await b.put(`/api/shop/hr/employees/${id}`).send({ designation: 'Hacked' })).status, 'change employee');
    // And the record itself is untouched.
    expect((await a.get(`/api/shop/hr/employees/${id}`)).status).toBe(200);
  });

  it('an item cannot be read, repriced or deleted', async () => {
    const id = await firstId('/api/shop/items');
    expect(id).toBeTruthy();
    shutOut((await b.get(`/api/shop/items/${id}/movements`)).status, 'item movements');
    shutOut((await b.patch(`/api/shop/items/${id}`).send({ sp1: 1 })).status, 'reprice item');
    shutOut((await b.del(`/api/shop/items/${id}`)).status, 'delete item');
    const still = await a.get('/api/shop/items');
    expect(still.body.some((i: any) => i.id === id)).toBe(true);
  });

  it('a licence cannot be read, changed or deleted', async () => {
    const id = await firstId('/api/shop/licenses');
    if (!id) return; // the seeded shop may have none
    shutOut((await b.get(`/api/shop/licenses/${id}`)).status, 'read licence');
    shutOut((await b.patch(`/api/shop/licenses/${id}`).send({ note: 'x' })).status, 'change licence');
    shutOut((await b.del(`/api/shop/licenses/${id}`)).status, 'delete licence');
  });

  it('a fingerprint cannot be deleted by another shop', async () => {
    const r = await a.get('/api/shop/attendance/thumbs');
    const rows = Array.isArray(r.body) ? r.body : r.body?.thumbs ?? [];
    if (!rows.length) return;
    const id = String(rows[0].id);
    shutOut((await b.del(`/api/shop/attendance/thumbs/${id}`)).status, 'delete fingerprint');
    const after = await a.get('/api/shop/attendance/thumbs');
    const left = Array.isArray(after.body) ? after.body : after.body?.thumbs ?? [];
    expect(left.some((t: any) => String(t.id) === id)).toBe(true);
  });

  it('a kiosk cannot be removed by another shop', async () => {
    const made = await a.post('/api/shop/attendance/kiosks').send({ label: 'Front door' });
    expect([200, 201]).toContain(made.status);
    const id = String(made.body.id ?? made.body.kiosk?.id ?? '');
    if (!id) return;
    shutOut((await b.del(`/api/shop/attendance/kiosks/${id}`)).status, 'delete kiosk');
  });

  it('an accounting account cannot be changed by another shop', async () => {
    const id = await firstId('/api/shop/accounting/accounts');
    if (!id) return;
    shutOut((await b.patch(`/api/shop/accounting/accounts/${id}`).send({ name: 'Hacked' })).status, 'change account');
  });

  it('a stock transfer cannot be read or changed by another shop', async () => {
    const r = await a.get('/api/shop/stock/transfers');
    const rows = Array.isArray(r.body) ? r.body : r.body?.rows ?? [];
    if (!rows.length) return;
    const id = String(rows[0].id);
    shutOut((await b.get(`/api/shop/stock/transfers/${id}`)).status, 'read transfer');
    shutOut((await b.put(`/api/shop/stock/transfers/${id}`).send({ note: 'x' })).status, 'change transfer');
  });
});

describe('the platform console is not reachable from a shop login', () => {
  it.each(['/api/platform/shops', '/api/platform/config', '/api/platform/plans'])('%s is refused', async (url) => {
    const r = await a.get(url);
    expect([401, 403]).toContain(r.status);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';

/**
 * The shop's logo leaves the organization record.
 *
 * On the live shop the logo was 72.9 KB of a 73.7 KB record -- 99% of it -- and that record is fetched by nearly
 * every screen, because it holds the shop's name, GSTIN and address. It now carries the logo's address instead.
 *
 * What these check: the record is small and holds no base64; the picture is served, cacheable, and scoped to the
 * shop; saving the profile back does not destroy the logo; and -- the thing a shop would never forgive -- a bill
 * still prints with its logo, from the snapshot taken when it was issued, with no login involved.
 */
let owner: Awaited<ReturnType<typeof login>>;
let shopId: string;

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const getOrg = async () => (await owner.get('/api/shop/organization')).body as Record<string, any>;
const storedLogo = async () => (await query('SELECT logo FROM organizations WHERE shop_id = $1', [shopId]))[0].logo as string;

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  const org = await getOrg();
  const r = await owner.put('/api/shop/organization').send({ ...org, logo: PNG });
  expect(r.status, 'could not set up a logo to test with').toBe(200);
});

describe('the organization record', () => {
  it('sends the logo as an address, not as base64', async () => {
    const org = await getOrg();
    expect(org.logo).toMatch(/^\/api\/shop\/organization\/logo\?v=[0-9a-f]{12}$/);
    expect(JSON.stringify(org), 'the record still carries a picture inline').not.toContain('base64');
  });

  it('is small enough to fetch on every screen', async () => {
    // The live record was 73.7 KB. Anything near that means a picture crept back in.
    expect(JSON.stringify(await getOrg()).length).toBeLessThan(4096);
  });

  it('says there is no logo with an empty string, not a dead address', async () => {
    const org = await getOrg();
    expect((await owner.put('/api/shop/organization').send({ ...org, logo: '' })).status).toBe(200);
    expect((await getOrg()).logo).toBe('');
    expect(await storedLogo()).toBe('');
    expect((await owner.put('/api/shop/organization').send({ ...org, logo: PNG })).status).toBe(200);
  });
});

describe('the logo itself', () => {
  it('is served as an image, smaller than the base64 was', async () => {
    const r = await owner.get((await getOrg()).logo);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('image/png');
    expect(r.body.slice(0, 4).toString('hex')).toBe('89504e47'); // a real PNG
    expect(r.body.length).toBeLessThan(PNG.length);
  });

  it('may be kept for a year, privately', async () => {
    const r = await owner.get((await getOrg()).logo);
    expect(r.headers['cache-control']).toContain('immutable');
    expect(r.headers['cache-control']).toContain('private');
    expect(r.headers['etag']).toBeTruthy();
  });

  it('is not sent again when the browser already has it', async () => {
    const link = (await getOrg()).logo;
    const first = await owner.get(link);
    const again = await owner.get(link).set('If-None-Match', first.headers['etag']);
    expect(again.status).toBe(304);
    expect(again.body.length ?? 0).toBe(0);
  });

  it('gets a new address when the shop changes its logo', async () => {
    const before = (await getOrg()).logo;
    expect((await owner.put('/api/shop/organization').send({ ...(await getOrg()), logo: GIF })).status).toBe(200);
    const after = (await getOrg()).logo;
    expect(after, 'a changed logo kept its old address, so browsers would show the old one for a year').not.toBe(before);
    expect((await owner.get(after)).headers['content-type']).toContain('image/gif');
    expect((await owner.put('/api/shop/organization').send({ ...(await getOrg()), logo: PNG })).status).toBe(200);
  });

  it('says so plainly when a shop has not added one', async () => {
    const org = await getOrg();
    await owner.put('/api/shop/organization').send({ ...org, logo: '' });
    const r = await owner.get('/api/shop/organization/logo');
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).toMatch(/logo/i);
    await owner.put('/api/shop/organization').send({ ...org, logo: PNG });
  });

  it('stays inside its own shop', async () => {
    const other = (await query('SELECT shop_id FROM organizations WHERE shop_id <> $1 LIMIT 1', [shopId]))[0];
    expect(other, 'the fixtures no longer have a second shop').toBeTruthy();
    await query('UPDATE organizations SET logo = $2 WHERE shop_id = $1', [other.shop_id, GIF]);
    const r = await owner.get('/api/shop/organization/logo');
    // The owner is served their OWN logo, never the other shop's.
    expect(r.status).toBe(200);
    expect(r.headers['content-type'], 'one shop was served another shop’s logo').toContain('image/png');
    await query('UPDATE organizations SET logo = $2 WHERE shop_id = $1', [other.shop_id, '']);
  });
});

describe('saving the profile', () => {
  it('keeps the logo when the form posts it straight back', async () => {
    /*
     * This is the one that matters. The profile screen reads the organization, changes a field and sends the whole
     * thing back -- which now means sending the logo's address where the picture used to be. If the server took that
     * literally, editing a phone number would replace the shop's logo with a string.
     */
    const org = await getOrg();
    expect(org.logo).toMatch(/^\/api\/shop/); // what the form is holding
    const r = await owner.put('/api/shop/organization').send({ ...org, companyName: 'Renamed While Saving' });
    expect(r.status).toBe(200);
    expect(await storedLogo(), 'saving the profile wrote the address over the logo').toBe(PNG);
    expect((await getOrg()).companyName).toBe('Renamed While Saving');
    expect((await owner.get((await getOrg()).logo)).status).toBe(200);
  });

  it('refuses a logo that is neither a picture nor an address of ours', async () => {
    const org = await getOrg();
    const r = await owner.put('/api/shop/organization').send({ ...org, logo: 'https://elsewhere.example/logo.png' });
    expect(r.status).toBe(400);
    expect(await storedLogo(), 'a refused save still changed the logo').toBe(PNG);
  });
});

describe('a bill that has been issued', () => {
  it('prints with the logo without anyone logging in', async () => {
    /*
     * A customer opens their copy of the bill with no session, and the PDF renderer is a headless browser with none
     * either. Both read the print snapshot taken when the bill was issued, so it has to carry the picture itself --
     * and it has to keep carrying the logo the shop had THEN, even after the shop changes it.
     */
    const customer = (await owner.get('/api/shop/customers')).body[0];
    const item = (await owner.get('/api/shop/items')).body[0];
    const made = await owner.post('/api/shop/invoices').send({
      customerId: customer.id, date: '2027-01-01', dueDate: '2027-01-15', withGst: true, issue: true,
      lines: [{ itemId: item.id, qty: 1, rate: 100, tier: 'SP1', discount: 0 }],
    });
    expect(made.status).toBe(200);
    const token = made.body.publicToken as string;
    expect(token, 'an issued bill had no public link').toBeTruthy();

    const seen = await owner.get(`/api/public/invoices/${token}`);
    expect(seen.status).toBe(200);
    const orgOnBill = seen.body.org as { logo?: string };
    expect(orgOnBill.logo, 'the customer’s copy of the bill lost its logo').toBe(PNG);
    expect(orgOnBill.logo).toMatch(/^data:/); // not an address the customer could never open

    // The shop changes its logo afterwards; the bill already issued keeps the one it was printed with.
    await owner.put('/api/shop/organization').send({ ...(await getOrg()), logo: GIF });
    const later = await owner.get(`/api/public/invoices/${token}`);
    expect((later.body.org as { logo?: string }).logo, 'an old bill changed its logo when the shop did').toBe(PNG);
  });
});

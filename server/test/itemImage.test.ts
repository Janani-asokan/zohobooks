import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';

/**
 * Item photographs leave the items list.
 *
 * The list used to carry every photograph inline as base64, which on the live shop was 86% of it. It now
 * carries a link, and these check that the link works, that it is cacheable, that it stays inside the shop,
 * and -- most important -- that a form posting an unchanged item back does not wipe or mangle the picture.
 */
let owner: Awaited<ReturnType<typeof login>>;
let staff: Awaited<ReturnType<typeof login>>;
let shopId: string;
let itemId: string;

/** A one-pixel PNG, as a browser hands one over after the user picks a photo. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const getItem = async (who = owner) =>
  ((await who.get('/api/shop/items')).body as Array<Record<string, any>>).find((i) => i.id === itemId)!;

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  staff = await login('sales@shop.com', 'sales123');
  shopId = (await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id;
  const made = await owner.post('/api/shop/items').send({
    type: 'Goods', name: 'Photographed Thing', unit: 'pcs', hsn: '8414', cost: 10, sp1: 20, sp2: 20, sp3: 20,
    taxSlabId: (await owner.get('/api/shop/tax-slabs')).body[0].id, reorderLevel: 0, image: PNG,
  });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  itemId = made.body.id;
});

describe('the list carries a link, not the picture', () => {
  it('sends a link with the picture’s own hash in it', async () => {
    const it = await getItem();
    expect(it.image).toMatch(new RegExp(`^/api/shop/items/${itemId}/image\\?v=[0-9a-f]{12}$`));
    expect(it.image, 'the list is still carrying base64').not.toContain('base64');
  });

  it('keeps the whole list small', async () => {
    const body = JSON.stringify((await owner.get('/api/shop/items')).body);
    expect(body).not.toContain('iVBORw0KGgo');
    expect(body.length / ((await owner.get('/api/shop/items')).body as unknown[]).length)
      .toBeLessThan(2000);
  });

  it('sends nothing at all for an item with no photo', async () => {
    const plain = (await owner.get('/api/shop/items')).body.find((i: { image: string; id: string }) => i.id !== itemId);
    expect(plain.image).toBe('');
  });
});

describe('fetching the picture', () => {
  it('serves the bytes, typed and cacheable', async () => {
    const it = await getItem();
    const r = await owner.get(it.image);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('image/png');
    expect(r.headers['cache-control']).toContain('private');
    expect(r.headers['cache-control']).toContain('immutable');
    expect(r.headers.etag).toBeTruthy();
    // The bytes are the picture, not base64 of it.
    expect(r.body.length).toBeLessThan(PNG.length);
    expect(r.body.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });

  it('answers 304 when the browser already has it', async () => {
    const it = await getItem();
    const first = await owner.get(it.image);
    const again = await owner.get(it.image).set('If-None-Match', first.headers.etag);
    expect(again.status).toBe(304);
    expect(again.body.length ?? 0, 'a 304 should carry no bytes').toBe(0);
  });

  it('gives a new address when the photo is replaced, so no stale copy is shown', async () => {
    const before = (await getItem()).image;
    const up = await owner.patch(`/api/shop/items/${itemId}`).send({ image: GIF });
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    const after = (await getItem()).image;
    expect(after, 'the address did not change with the picture').not.toBe(before);
    expect((await owner.get(after)).headers['content-type']).toContain('image/gif');
    // Put the original back for the tests that follow.
    expect((await owner.patch(`/api/shop/items/${itemId}`).send({ image: PNG })).status).toBe(200);
  });

  it('says so plainly for an item with no photo', async () => {
    const plain = (await owner.get('/api/shop/items')).body.find((i: { id: string }) => i.id !== itemId);
    const r = await owner.get(`/api/shop/items/${plain.id}/image`);
    expect(r.status).toBe(404);
    expect(r.body.error).toContain('no photo');
  });

  it('does not read the word image as an item id', async () => {
    // /items/:id/image must win over the other /items/:id routes.
    expect((await owner.get(`/api/shop/items/${itemId}/image`)).status).toBe(200);
  });
});

describe('posting an unchanged item back does not lose the picture', () => {
  it('keeps the photo when a form sends the link it was given', async () => {
    const it = await getItem();
    const stored = (await query('SELECT image FROM items WHERE id = $1', [itemId]))[0].image;
    expect(stored.startsWith('data:image/png')).toBe(true);

    // Exactly what the item form does: read the item, change a field, send it all back.
    const r = await owner.patch(`/api/shop/items/${itemId}`).send({ ...it, name: 'Renamed, photo untouched' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);

    const after = (await query('SELECT image, name FROM items WHERE id = $1', [itemId]))[0];
    expect(after.name).toBe('Renamed, photo untouched');
    expect(after.image, 'the link was saved over the photograph').toBe(stored);
    expect((await getItem()).image).toBe(it.image);
  });

  it('still lets the shop remove a photo', async () => {
    expect((await owner.patch(`/api/shop/items/${itemId}`).send({ image: '' })).status).toBe(200);
    expect((await query('SELECT image FROM items WHERE id = $1', [itemId]))[0].image).toBe('');
    expect((await getItem()).image).toBe('');
    expect((await owner.patch(`/api/shop/items/${itemId}`).send({ image: PNG })).status).toBe(200);
  });

  it('refuses something that is neither a picture nor one of our links', async () => {
    const bad = await owner.patch(`/api/shop/items/${itemId}`).send({ image: 'https://example.com/cat.png' });
    expect(bad.status).toBe(400);
    expect((await query('SELECT image FROM items WHERE id = $1', [itemId]))[0].image.startsWith('data:image/png')).toBe(true);
  });

  it('does not invent a photo from a link when creating an item', async () => {
    const r = await owner.post('/api/shop/items').send({
      type: 'Goods', name: 'No Photo Please', unit: 'pcs', hsn: '8414', cost: 1, sp1: 2, sp2: 2, sp3: 2,
      taxSlabId: (await owner.get('/api/shop/tax-slabs')).body[0].id, reorderLevel: 0,
      image: `/api/shop/items/${itemId}/image?v=abcdef123456`,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await query('SELECT image FROM items WHERE id = $1', [r.body.id]))[0].image).toBe('');
  });
});

describe('a photo stays inside its own shop', () => {
  it('is not served to another shop', async () => {
    /*
     * The fixtures only give the demo shop any items, so a photograph is planted in a second shop here
     * rather than hoping one exists -- an earlier version of this test quietly found nothing to check and
     * passed while the shop filter was removed.
     */
    const other = (await query('SELECT id FROM shops WHERE id <> $1 LIMIT 1', [shopId]))[0];
    expect(other, 'the fixtures no longer have a second shop').toBeTruthy();
    const slab = (await query('SELECT id FROM tax_slabs WHERE active LIMIT 1'))[0];
    const planted = (await query(
      `INSERT INTO items (shop_id, type, name, unit, hsn, cost, sp1, sp2, sp3, tax_slab_id, reorder_level, image)
       VALUES ($1, 'Goods', 'Another Shop Secret Photo', 'pcs', '8414', 1, 2, 2, 2, $2, 0, $3) RETURNING id`,
      [other.id, slab.id, PNG],
    ))[0];

    const r = await owner.get(`/api/shop/items/${planted.id}/image`);
    expect(r.status, 'one shop was served another shop’s photograph').toBe(404);
    expect(JSON.stringify(r.body)).not.toContain('PNG');
    // And it is not in the list either.
    expect(((await owner.get('/api/shop/items')).body as Array<{ id: string }>).some((i) => i.id === planted.id)).toBe(false);
    await query('DELETE FROM items WHERE id = $1', [planted.id]);
  });

  it('is served to the shop’s own staff', async () => {
    const r = await staff.get(`/api/shop/items/${itemId}/image`);
    expect(r.status).toBe(200);
  });
});

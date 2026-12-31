import { beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../src/db';
import { freshDb, login } from './helpers';

beforeAll(freshDb);

/*
 * The label module's drawing, fitting and barcode maths all have their own tests; its HTTP routes had none.
 * These cover the two promises a shop actually leans on: a label design it has approved does not change
 * underneath it, and pressing print twice does not print twice.
 */
const geometry = { w: 50, h: 25, across: 1, gutter: 0, marginL: 0, marginR: 0, rowGap: 0, media: 'die-cut', sheet: 'roll', rows: 0, marginTop: 0, safeInset: 1 };
const printer = { language: 'browser', dpi: 203, headMm: 50, media: 'die-cut', offsetX: 0, offsetY: 0, darkness: 8, speed: 4 };
const draftWith = (text: string) => ({ w: 50, h: 25, elements: [{ id: 'e1', type: 'text', x: 2, y: 2, w: 40, h: 6, text, size: 3 }] });

describe('label templates and print jobs', () => {
  it('leaves a published design alone when the draft moves on', async () => {
    const o = await login('owner@shop.com', 'owner123');
    const made = await o.post('/api/shop/label/templates').send({ name: 'Shelf label', draft: draftWith('FIRST PRICE') });
    expect(made.status).toBe(200);
    const id = made.body.id;
    expect((await o.post(`/api/shop/label/templates/${id}/publish`)).body.version).toBe(1);
    // the shop keeps designing after approving v1
    await o.put(`/api/shop/label/templates/${id}`).send({ name: 'Shelf label', draft: draftWith('SECOND PRICE') });
    expect((await o.post(`/api/shop/label/templates/${id}/publish`)).body.version).toBe(2);
    const rows = await withTenant(o.me.shop.id, (db) =>
      db.query('SELECT version, body FROM label_template_versions WHERE template_id = $1 ORDER BY version', [id]));
    const bodies = (rows.rows ?? rows).map((r: { version: number; body: { elements: Array<{ text: string }> } }) => [r.version, r.body.elements[0]!.text]);
    expect(bodies, 'an approved label design changed after it was published').toEqual([[1, 'FIRST PRICE'], [2, 'SECOND PRICE']]);
  });

  it('prints one run, not two, when the same job is sent twice', async () => {
    const o = await login('owner@shop.com', 'owner123');
    const itemId = (await o.get('/api/shop/items')).body[0].id;
    const job = {
      idemKey: 'probe-key-0001', source: { type: 'items', label: 'Items' }, template: draftWith('PRICE'),
      stock: geometry, printer, lines: [{ itemId, batch: '', qty: 6 }],
    };
    const first = await o.post('/api/shop/label/jobs').send(job);
    expect(first.status).toBe(200);
    expect(first.body.total).toBe(6);
    const again = await o.post('/api/shop/label/jobs').send(job);
    expect(again.status).toBe(200);
    expect(again.body.id, 'a repeated print made a second job').toBe(first.body.id);
    expect(again.body.total, 'the repeat doubled the labels').toBe(6);
    const all = (await o.get('/api/shop/label/jobs')).body;
    expect(all.filter((j: { id: string }) => j.id === first.body.id)).toHaveLength(1);
  });
});

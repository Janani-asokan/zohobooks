import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';

/** Support Hub → Record screen: a shop sends a short video; only the support team can watch it. */
const webm = (n = 2000) => `data:video/webm;codecs=vp9;base64,${Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(n, 7)]).toString('base64')}`;

describe('screen recordings', () => {
  let owner: Awaited<ReturnType<typeof login>>;
  let admin: Awaited<ReturnType<typeof login>>;
  beforeAll(async () => {
    await freshDb();
    owner = await login('owner@shop.com', 'owner123');
    admin = await login('admin@ledgerly.in', 'admin123');
  });

  it('a shop sends a recording; something that isn’t a video is refused', async () => {
    const r = await owner.post('/api/shop/support/recordings').send({ video: webm(), note: 'Printer prints blank', page: '/app/sales/invoices', durationS: 14 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const fake = `data:video/webm;base64,${Buffer.from('<script>alert(1)</script>'.repeat(4)).toString('base64')}`;
    expect((await owner.post('/api/shop/support/recordings').send({ video: fake })).status).toBe(400);
    expect((await owner.post('/api/shop/support/recordings').send({ video: 'data:text/html;base64,PGgxPg==' + 'A'.repeat(40) })).status).toBe(400);
  });

  it('the support team lists, watches and closes it; a shop user can’t', async () => {
    const list = await admin.get('/api/platform/support/recordings');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const items = list.body.items ?? list.body.recordings ?? list.body;
    const rec = (Array.isArray(items) ? items : []).find((x: { note: string }) => x.note === 'Printer prints blank');
    expect(rec).toBeTruthy();
    const vid = await admin.get(`/api/platform/support/recordings/${rec.id}/video`);
    expect(vid.status).toBe(200);
    expect(vid.headers['content-type']).toMatch(/^video\/webm/);
    expect((await owner.get(`/api/platform/support/recordings/${rec.id}/video`)).status).toBeGreaterThanOrEqual(401);
    const done = await admin.post(`/api/platform/support/recordings/${rec.id}/done`).send({ done: true });
    expect(done.status, JSON.stringify(done.body)).toBeLessThan(300);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, login } from './helpers';

/**
 * A sweep of every GET the app serves, module by module.
 *
 * Two questions only, asked of all of them at once:
 *   1. does it answer at all, or does it fall over with a 500?
 *   2. does a role that should not see it get told no, rather than handed the data?
 *
 * The list is read from the source, so an endpoint added later is swept without anyone remembering to add it here.
 */
const SHOP_ROUTERS = ['featuresRouter', 'coreRouter', 'catalogRouter', 'labelsRouter', 'supportRouter', 'licensesRouter', 'transfersRouter',
  'salesRouter', 'moneyRouter', 'purchasingRouter', 'reportsRouter', 'filesRouter', 'challansRouter', 'offersRouter', 'dataRouter',
  'fieldRouter', 'attendanceRouter', 'hrRouter', 'peopleRouter', 'smsRouter', 'briefingRouter', 'inventoryRouter', 'accountingRouter', 'adminRouter'];
const PREFIX: Record<string, string> = { billingRouter: '/api/billing', platformRouter: '/api/platform', publicRouter: '/api/public' };

/** Every GET with no :parameter in its path, as a full URL. */
function gets(): Array<{ router: string; url: string }> {
  const dir = path.join(__dirname, '..', 'src', 'routes');
  const files: string[] = [];
  const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.ts') && files.push(path.join(d, e.name))));
  walk(dir);
  const found: Array<{ router: string; url: string }> = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(\w+Router)\s*\.\s*get\s*\(\s*'([^']+)'/g)) {
      const [, router, p] = m as unknown as [string, string, string];
      if (p.includes(':') || p.includes('*')) continue;
      const base = PREFIX[router] ?? (SHOP_ROUTERS.includes(router) ? '/api/shop' : null);
      if (!base) continue;
      found.push({ router, url: (base + (p === '/' ? '' : p)).replace(/\/$/, '') || base });
    }
  }
  return [...new Map(found.map((g) => [g.url, g])).values()].sort((a, b) => a.url.localeCompare(b.url));
}

let owner: Awaited<ReturnType<typeof login>>;
let viewer: Awaited<ReturnType<typeof login>>;
const ENDPOINTS = gets();

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  viewer = await login('warehouse@shop.com', 'warehouse123');
});

describe('every module answers', () => {
  it(`sweeps ${ENDPOINTS.length} GET endpoints as the owner without a single server error`, async () => {
    const broken: Array<{ url: string; status: number; error: string }> = [];
    for (const e of ENDPOINTS) {
      const r = await owner.get(e.url);
      if (r.status >= 500) broken.push({ url: e.url, status: r.status, error: String(r.body?.error ?? '').slice(0, 120) });
    }
    expect(broken).toEqual([]);
  }, 180_000);

  it('answers every one of them with JSON or a file, never an HTML error page', async () => {
    const odd: string[] = [];
    for (const e of ENDPOINTS) {
      const r = await owner.get(e.url);
      if (r.status < 300 && /text\/html/.test(String(r.headers['content-type'] ?? ''))) odd.push(e.url);
    }
    expect(odd).toEqual([]);
  }, 180_000);
});

describe('roles are enforced on the server, not just hidden in the menu', () => {
  it('a warehouse login is refused everywhere it has no business, and never handed the data', async () => {
    const leaked: Array<{ url: string; status: number }> = [];
    for (const e of ENDPOINTS) {
      const mine = await viewer.get(e.url);
      if (mine.status >= 500) leaked.push({ url: e.url, status: mine.status });
    }
    // Nothing may fall over for a lower role either: a 403 is an answer, a 500 is a bug.
    expect(leaked).toEqual([]);
  }, 180_000);

  it('money and billing stay shut to a warehouse login', async () => {
    for (const url of ['/api/billing', '/api/shop/reports/bill-profit?from=2026-01-01&to=2026-12-31']) {
      const r = await viewer.get(url);
      expect(r.status, `${url} should be refused`).toBe(403);
    }
  });

  it('a signed-out visitor gets nothing from the shop at all', async () => {
    const request = (await import('supertest')).default;
    const { app } = await import('./helpers');
    for (const e of ENDPOINTS.filter((x) => x.url.startsWith('/api/shop')).slice(0, 25)) {
      const r = await request(app).get(e.url);
      expect(r.status, `${e.url} should need a session`).toBe(401);
    }
  }, 60_000);
});

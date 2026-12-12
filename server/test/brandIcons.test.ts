import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * The browser tab, the bookmark, the phone home screen and Google's search results all show the Corpus360 mark.
 * Google and older browsers ask for /favicon.ico by that exact name whatever the <link> tags say, so if the file is
 * missing the request falls through to the single-page app and they are handed index.html — which looks like a 200
 * and leaves a stale icon in search results. These tests keep the real files in place.
 */
const PUBLIC = path.join(__dirname, '../../public');
const read = (f: string) => fs.readFileSync(path.join(PUBLIC, f));

describe('the brand icon', () => {
  it('ships a real favicon.ico, not an HTML page', () => {
    const ico = read('favicon.ico');
    expect(ico.length).toBeGreaterThan(1000);
    // An .ico starts with a 6-byte header: reserved 0, type 1 (icon), then the count of images it holds.
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(3); // several sizes, so 16px is drawn for 16px
  });

  it('holds the sizes each place asks for, including the 48px Google reads', () => {
    const ico = read('favicon.ico');
    const count = ico.readUInt16LE(4);
    // Each directory entry is 16 bytes; a width byte of 0 means 256.
    const widths = Array.from({ length: count }, (_, i) => ico[6 + i * 16] || 256);
    expect(widths).toContain(16);
    expect(widths).toContain(32);
    expect(widths).toContain(48);
  });

  for (const [f, sig] of [['favicon-48.png', 'PNG'], ['favicon-32.png', 'PNG'], ['icon-192.png', 'PNG'],
    ['icon-512.png', 'PNG'], ['icon-512-maskable.png', 'PNG'], ['apple-touch-icon.png', 'PNG']] as const) {
    it(`${f} is a real image`, () => {
      const b = read(f);
      expect(b.subarray(1, 4).toString()).toBe(sig);
      expect(b.length).toBeGreaterThan(500);
    });
  }

  it('is declared in index.html, with favicon.ico named outright', () => {
    const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
    expect(html).toMatch(/rel="icon"[^>]*href="\/favicon\.ico"/);
    expect(html).toMatch(/href="\/favicon-48\.png"/);
    expect(html).toMatch(/rel="apple-touch-icon"[^>]*href="\/apple-touch-icon\.png"/);
  });

  it('lists only icons that exist in the web app manifest', () => {
    const m = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'manifest.webmanifest'), 'utf8'));
    expect(m.icons.length).toBeGreaterThan(2);
    for (const i of m.icons) expect(fs.existsSync(path.join(PUBLIC, i.src.replace(/^\//, ''))), i.src).toBe(true);
    expect(m.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
  });
});

/*
 * robots.txt and sitemap.xml have the same failure mode as favicon.ico: if the file is not there, the request falls
 * through to the single-page app and the crawler is handed an HTML page with a 200. These keep them real, and keep
 * the sitemap in step with the policy pages (regenerate with: node scripts/build-sitemap.mjs).
 */
describe('what crawlers ask for by name', () => {
  it('robots.txt is a real robots file that keeps private pages out of search', () => {
    const txt = read('robots.txt').toString();
    expect(txt).not.toMatch(/<html/i);
    expect(txt).toMatch(/^User-agent: \*/m);
    for (const p of ['/app/', '/super-admin/', '/share/', '/api/']) expect(txt).toContain(`Disallow: ${p}`);
    expect(txt).toMatch(/^Sitemap: https:\/\/corpus360lite\.com\/sitemap\.xml$/m);
  });

  it('sitemap.xml is real XML listing the public pages', () => {
    const xml = read('sitemap.xml').toString();
    expect(xml.startsWith('<?xml')).toBe(true);
    for (const loc of ['https://corpus360lite.com/', 'https://corpus360lite.com/pricing', 'https://corpus360lite.com/policies'])
      expect(xml).toContain(`<loc>${loc}</loc>`);
    // Nothing private may be advertised to crawlers.
    for (const bad of ['/app/', '/super-admin', '/share/', '/invoices/']) expect(xml).not.toContain(bad);
  });

  it('lists every policy page, so a new policy cannot be left out of the sitemap', () => {
    const docs = fs.readFileSync(path.join(__dirname, '../../src/pages/policyDocs.ts'), 'utf8');
    const slugs = [...docs.matchAll(/"slug":\s*"([a-z0-9-]+)"/g)].map((m) => m[1]);
    expect(slugs.length).toBeGreaterThan(5);
    const xml = read('sitemap.xml').toString();
    for (const s of slugs) expect(xml, s).toContain(`/policies/${s}</loc>`);
  });
});

/*
 * The rule that stops all of the above going wrong again: a missing file must 404, not quietly answer with the web
 * page. This is the regex the server uses, kept honest here so the two cannot drift apart.
 */
describe('a missing file answers 404, not the web page', () => {
  const STATIC_FILE = /\.(ico|txt|xml|json|webmanifest|png|jpe?g|gif|webp|avif|svg|js|mjs|css|map|woff2?|ttf|otf|eot|pdf|csv|xlsx?|zip|apk|aab|exe|dmg|wasm)$/i;

  it('treats the names crawlers and browsers ask for as files', () => {
    for (const p of ['/favicon.ico', '/robots.txt', '/sitemap.xml', '/manifest.webmanifest', '/icon-192.png',
      '/google1a2b3c4d5e6f.html'.replace('.html', '.txt'), '/assets/index-abc123.js', '/apple-touch-icon.png'])
      expect(STATIC_FILE.test(p), p).toBe(true);
  });

  it('still hands every page of the app to the router', () => {
    for (const p of ['/', '/pricing', '/policies', '/policies/privacy-policy', '/app/sales/invoices',
      '/app/attendance', '/login', '/share/abc123', '/invoices/42/print', '/super-admin'])
      expect(STATIC_FILE.test(p), p).toBe(false);
  });

  it('matches the rule the server actually ships', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/app.ts'), 'utf8');
    const m = /const STATIC_FILE = (\/.+\/i);/.exec(src);
    expect(m, 'STATIC_FILE not found in app.ts').not.toBeNull();
    expect(m![1]).toBe(STATIC_FILE.toString());
  });
});

/*
 * Writes public/robots.txt and public/sitemap.xml.
 *
 * Both are plain files on purpose. A request for a name the build does not produce falls through to the
 * single-page app, which answers 200 with an HTML page — so a missing robots.txt or sitemap.xml does not look
 * missing to a crawler, it looks like nonsense. Run this whenever a public page or a policy is added:
 *   node scripts/build-sitemap.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://corpus360lite.com';

// The policy pages are the single source of truth for their own slugs.
const docs = fs.readFileSync(path.join(root, 'src/pages/policyDocs.ts'), 'utf8');
const slugs = [...docs.matchAll(/"slug":\s*"([a-z0-9-]+)"/g)].map((m) => m[1]);
if (!slugs.length) throw new Error('No policy slugs found — has policyDocs.ts changed shape?');

/** Pages worth showing in search: the ones a person outside the business can read. */
const pages = [
  ['/', '1.0', 'weekly'],
  ['/pricing', '0.9', 'weekly'],
  ['/signup', '0.7', 'monthly'],
  ['/login', '0.5', 'monthly'],
  ['/policies', '0.5', 'monthly'],
  ['/privacy', '0.4', 'yearly'],
  ['/terms', '0.4', 'yearly'],
  ['/delete-account', '0.3', 'yearly'],
  ...slugs.map((s) => [`/policies/${s}`, '0.3', 'yearly']),
];

const today = new Date().toISOString().slice(0, 10);
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(([loc, priority, freq]) => `  <url>
    <loc>${SITE}${loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${freq}</changefreq>
    <priority>${priority}</priority>
  </url>`).join('\n')}
</urlset>
`;

// Everything behind a login, and every link that is private to one customer, stays out of search.
const robots = `# Corpus360 Lite
User-agent: *
Allow: /
Disallow: /app/
Disallow: /super-admin/
Disallow: /share/
Disallow: /invoices/
Disallow: /kiosk
Disallow: /scanner-check
Disallow: /reset-password
Disallow: /api/

Sitemap: ${SITE}/sitemap.xml
`;

fs.writeFileSync(path.join(root, 'public/sitemap.xml'), sitemap);
fs.writeFileSync(path.join(root, 'public/robots.txt'), robots);
console.log(`sitemap.xml: ${pages.length} urls (${slugs.length} policies) · robots.txt written`);

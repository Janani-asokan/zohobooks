import { describe, expect, it } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

/*
 * The card a shared link shows. This is in index.html rather than set from React because WhatsApp, Facebook
 * and LinkedIn never run the JavaScript: a tag added after the page loads is a tag they never see. So the
 * thing that breaks silently is someone "tidying" these into a component, and the share going back to a bare
 * blue link that nobody clicks. Hence a test on the served file itself.
 */
const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
const SITE = 'https://corpus360lite.com';

describe('the card a shared link shows', () => {
  it('carries every tag the scrapers read, in the HTML they are served', () => {
    for (const p of ['og:type', 'og:url', 'og:title', 'og:description', 'og:image', 'og:image:width', 'og:image:height', 'og:site_name']) {
      expect(html, `missing ${p}`).toContain(`property="${p}"`);
    }
    for (const n of ['twitter:card', 'twitter:title', 'twitter:image']) {
      expect(html, `missing ${n}`).toContain(`name="${n}"`);
    }
    expect(html).toContain('content="summary_large_image"');
  });

  it('points at absolute addresses, because a relative one resolves against the scraper, not the site', () => {
    const urls = [...html.matchAll(/(?:property|name)="(og:image|og:url|twitter:image)"\s+content="([^"]+)"/g)];
    expect(urls.length).toBe(3);
    for (const [, tag, value] of urls) expect(value, `${tag} is not absolute`).toMatch(new RegExp(`^${SITE}/`));
  });

  it('has the image itself, at the size the tags promise', () => {
    const file = resolve(__dirname, '../../public/og-image.png');
    const buf = readFileSync(file);
    // PNG header: width and height are two big-endian 32-bit numbers at byte 16.
    expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(buf.readUInt32BE(16)).toBe(1200);
    expect(buf.readUInt32BE(20)).toBe(630);
    expect(html).toContain('content="1200"');
    expect(html).toContain('content="630"');
    // WhatsApp gives up on large images and shows the bare link instead.
    expect(statSync(file).size).toBeLessThan(600_000);
  });

  it('still has the plain description and title a search engine reads', () => {
    expect(html).toMatch(/<meta name="description" content="[^"]{80,}"/);
    expect(html).toMatch(/<title>[^<]+<\/title>/);
    expect(html).toContain(`<link rel="canonical" href="${SITE}/" />`);
  });
});

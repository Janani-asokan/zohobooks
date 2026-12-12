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

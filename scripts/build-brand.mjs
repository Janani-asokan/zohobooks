/*
 * Draws every icon and brand file from one master: brand/corpus360-logo-master.png, the Corpus360 logo at
 * 1024px with a transparent page behind it.
 *
 *   node scripts/build-brand.mjs
 *
 * Chromium does the drawing and the resizing, so each file comes out exactly as a browser renders the logo.
 * Nothing here draws the mark by hand: the artwork is the artwork, and every size is the same picture.
 *
 * Writes: the favicons and .ico, the web-app and phone icons, the Apple touch icon, the Android launcher
 * icons, the desktop app icon, the copies the app itself loads (public/brand/corpus360-logo.webp and .png)
 * and the SVG wrappers for anything that asks for an SVG.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { chromium } from 'playwright';

const here = (p) => new URL(p, import.meta.url);
const out = (p) => { const f = here('../' + p); mkdirSync(dirname(f.pathname), { recursive: true }); return f; };
const MASTER = `data:image/png;base64,${readFileSync(here('../brand/corpus360-logo-master.png')).toString('base64')}`;

/** `pad` is the share of the tile left clear round the logo. Android's maskable icon is cropped, so it needs more. */
const page = (bg, radius, pad) => `<!doctype html><meta charset="utf-8">
<style>html,body{margin:0;height:100%}
 .b{width:100%;height:100%;display:grid;place-items:center;background:${bg};border-radius:${radius};box-sizing:border-box;padding:${pad}}
 img{width:100%;height:100%;display:block;object-fit:contain}</style>
<div class="b"><img src="${MASTER}" alt=""></div>`;

const W = '#ffffff';
const ICONS = [
  { file: 'public/favicon-32.png', size: 32, bg: W, radius: '0', pad: '2%' },
  { file: 'public/favicon-48.png', size: 48, bg: W, radius: '0', pad: '2%' },
  { file: 'public/icon-192.png', size: 192, bg: W, radius: '0', pad: '8%' },
  { file: 'public/icon-512.png', size: 512, bg: W, radius: '0', pad: '8%' },
  // Maskable: the launcher may crop this to a circle, so the mark sits well inside the safe area.
  { file: 'public/icon-512-maskable.png', size: 512, bg: W, radius: '0', pad: '20%' },
  { file: 'public/apple-touch-icon.png', size: 180, bg: W, radius: '0', pad: '10%' },
  { file: 'public/brand/corpus360-logo.png', size: 256, bg: 'transparent', radius: '0', pad: '0', alpha: true },
  { file: 'mobile/store-listing/icon-512.png', size: 512, bg: W, radius: '0', pad: '8%' },
  { file: 'mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', size: 1024, bg: W, radius: '0', pad: '8%' },
  { file: 'desktop/build/icon.png', size: 512, bg: W, radius: '0', pad: '8%' },
];
const DPI = [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]];
for (const [dpi, scale] of DPI) {
  const dir = `mobile/android/app/src/main/res/mipmap-${dpi}/`;
  ICONS.push({ file: `${dir}ic_launcher.png`, size: Math.round(48 * scale), bg: W, radius: '0', pad: '8%' });
  ICONS.push({ file: `${dir}ic_launcher_round.png`, size: Math.round(48 * scale), bg: W, radius: '50%', pad: '12%', alpha: true });
  ICONS.push({ file: `${dir}ic_launcher_foreground.png`, size: Math.round(108 * scale), bg: 'transparent', radius: '0', pad: '29%', alpha: true });
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
const shot = async (size, bg, radius, pad, alpha) => {
  const ctx = await browser.newContext({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.setContent(page(bg, radius, pad));
  await p.waitForLoadState('load');
  const png = await p.screenshot({ omitBackground: !!alpha });
  await ctx.close();
  return png;
};

for (const i of ICONS) {
  writeFileSync(out(i.file), await shot(i.size, i.bg, i.radius, i.pad, i.alpha));
  console.log(`${i.file}  ${i.size}x${i.size}`);
}

/*
 * favicon.ico, packed by hand: a six-byte header, one 16-byte directory entry per size, then the PNG for each.
 * Every browser that still asks for .ico reads PNG payloads. Only the small sizes go in — the big ones are
 * served as PNGs through the <link> tags, and putting them here only makes the file every page loads heavier.
 */
const ICO_SIZES = [16, 32, 48, 64];
const icoPngs = [];
for (const s of ICO_SIZES) icoPngs.push(await shot(s, W, '0', s <= 48 ? '2%' : '6%', false));
let offset = 6 + 16 * icoPngs.length;
const head = Buffer.alloc(6 + 16 * icoPngs.length);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(icoPngs.length, 4);
icoPngs.forEach((png, n) => {
  const at = 6 + n * 16, s = ICO_SIZES[n] % 256;
  head.writeUInt8(s, at); head.writeUInt8(s, at + 1); head.writeUInt8(0, at + 2); head.writeUInt8(0, at + 3);
  head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(png.length, at + 8); head.writeUInt32LE(offset, at + 12);
  offset += png.length;
});
const ico = Buffer.concat([head, ...icoPngs]);
for (const f of ['public/favicon.ico', 'desktop/build/icon.ico']) { writeFileSync(out(f), ico); console.log(f); }

/* The copy the app itself loads: WebP, because it is a sixth of the PNG for the same picture. */
{
  const ctx = await browser.newContext({ viewport: { width: 256, height: 256 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.setContent(page('transparent', '0', '0'));
  await p.waitForLoadState('load');
  const webp = await p.evaluate(async () => {
    const img = document.querySelector('img');
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    c.getContext('2d').drawImage(img, 0, 0, 256, 256);
    const blob = await new Promise((r) => c.toBlob(r, 'image/webp', 0.92));
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  await ctx.close();
  writeFileSync(out('public/brand/corpus360-logo.webp'), Buffer.from(webp));
  console.log('public/brand/corpus360-logo.webp');
}

/* SVG wrappers, so anything that asks for an SVG shows the same artwork. */
const svg = (png, pad = 0, bg = null) =>
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" role="img" aria-label="Corpus360 Lite">'
  + (bg ? `<rect width="1" height="1" fill="${bg}"/>` : '')
  + `<image x="${pad}" y="${pad}" width="${1 - 2 * pad}" height="${1 - 2 * pad}" `
  + `href="data:image/png;base64,${png.toString('base64')}"/></svg>\n`;
const p256 = await shot(256, 'transparent', '0', '0', true);
const p128 = await shot(128, 'transparent', '0', '0', true);
writeFileSync(out('public/brand/corpus360-c.svg'), svg(p256));
writeFileSync(out('public/brand/corpus360-mark.svg'), svg(p256));
writeFileSync(out('public/favicon.svg'), svg(p128, 0.02, '#ffffff'));
writeFileSync(out('public/icon.svg'), svg(p128, 0.06, '#ffffff'));
console.log('public/brand/corpus360-c.svg, corpus360-mark.svg, public/favicon.svg, public/icon.svg');

/*
 * The lockup: the mark beside the wordmark, for anywhere that wants the two together as one file. The wordmark
 * itself is a committed outline (public/brand/corpus360-wordmark.svg) and is not redrawn here.
 */
{
  const word = readFileSync(here('../public/brand/corpus360-wordmark.svg'), 'utf8');
  const [, vb] = word.match(/viewBox="0 0 ([\d. ]+)"/);
  const [ww, wh] = vb.trim().split(/\s+/).map(Number);
  const inner = word.slice(word.indexOf('>') + 1, word.lastIndexOf('</svg>')).replace(/fill="#[0-9A-Fa-f]{6}"/g, '');
  const gap = wh * 0.26;
  const lock = wh + gap + ww;
  writeFileSync(out('public/brand/corpus360-lockup.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lock.toFixed(2)} ${wh}" role="img" aria-label="Corpus360 Lite">`
    + `<image x="0" y="0" width="${wh}" height="${wh}" href="data:image/png;base64,${p256.toString('base64')}"/>`
    + `<g transform="translate(${(wh + gap).toFixed(2)} 0)" fill="#142d4e">${inner}</g></svg>\n`);
  console.log('public/brand/corpus360-lockup.svg');
}

/*
 * The Android splash screens: the logo on the brand navy, at every size Capacitor keeps. The colour is the
 * one index.html gives the browser as its theme colour, so the app opens on the same navy the shell uses.
 */
const SPLASH = [
  ['drawable', 480, 320], ['drawable-land-mdpi', 480, 320], ['drawable-land-hdpi', 800, 480],
  ['drawable-land-xhdpi', 1280, 720], ['drawable-land-xxhdpi', 1600, 960], ['drawable-land-xxxhdpi', 1920, 1280],
  ['drawable-port-mdpi', 320, 480], ['drawable-port-hdpi', 480, 800], ['drawable-port-xhdpi', 720, 1280],
  ['drawable-port-xxhdpi', 960, 1600], ['drawable-port-xxxhdpi', 1280, 1920],
];
for (const [dir, w, h] of SPLASH) {
  const file = `mobile/android/app/src/main/res/${dir}/splash.png`;
  if (!existsSync(here('../' + file))) continue;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const mark = Math.round(Math.min(w, h) * 0.28);
  await p.setContent(`<!doctype html><meta charset="utf-8">
<style>html,body{margin:0;height:100%}
 .b{width:100%;height:100%;display:grid;place-items:center;background:#142d4e}
 img{width:${mark}px;height:${mark}px;display:block}</style>
<div class="b"><img src="${MASTER}" alt=""></div>`);
  await p.waitForLoadState('load');
  writeFileSync(out(file), await p.screenshot());
  await ctx.close();
  console.log(`${file}  ${w}x${h}`);
}

await browser.close();

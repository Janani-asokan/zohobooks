/*
 * Draws the app icons (favicon PNGs, the Android / phone home-screen icons and the Apple touch icon) from the same
 * mark the website uses, so they never drift apart.
 *
 *   node scripts/build-icons.mjs
 *
 * Chromium does the drawing, so the PNGs come out exactly as a browser renders the SVG.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const here = (p) => new URL(p, import.meta.url);
const mark = readFileSync(here('../public/brand/corpus360-c.svg'), 'utf8');

/** `pad` leaves room round the mark; Android's maskable icon crops a circle out of the square, so it needs more. */
const page = (bg, radius, pad) => `<!doctype html><meta charset="utf-8">
<style>html,body{margin:0;height:100%}
 .b{width:100%;height:100%;display:grid;place-items:center;background:${bg};border-radius:${radius};box-sizing:border-box;padding:${pad}}
 svg{width:100%;height:100%;display:block}</style>
<div class="b">${mark}</div>`;

const ICONS = [
  { file: 'public/icon-192.png', size: 192, bg: '#ffffff', radius: '0', pad: '12%' },
  { file: 'public/icon-512.png', size: 512, bg: '#ffffff', radius: '0', pad: '12%' },
  // Maskable: the launcher may crop this to a circle, so the mark sits well inside the safe area.
  { file: 'public/icon-512-maskable.png', size: 512, bg: '#ffffff', radius: '0', pad: '22%' },
  { file: 'public/apple-touch-icon.png', size: 180, bg: '#ffffff', radius: '0', pad: '14%' },
];

/*
 * Android launcher icons. The legacy `ic_launcher` / `ic_launcher_round` are the finished icon at each density; the
 * adaptive `ic_launcher_foreground` is the 108dp canvas whose middle 72dp is all a launcher is guaranteed to show,
 * so the mark gets a wide margin there and the background colour comes from values/ic_launcher_background.xml.
 */
const DPI = [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]];
for (const [dpi, scale] of DPI) {
  const dir = `mobile/android/app/src/main/res/mipmap-${dpi}/`;
  ICONS.push({ file: `${dir}ic_launcher.png`, size: Math.round(48 * scale), bg: '#ffffff', radius: '0', pad: '12%' });
  ICONS.push({ file: `${dir}ic_launcher_round.png`, size: Math.round(48 * scale), bg: '#ffffff', radius: '50%', pad: '16%', alpha: true });
  ICONS.push({ file: `${dir}ic_launcher_foreground.png`, size: Math.round(108 * scale), bg: 'transparent', radius: '0', pad: '29%', alpha: true });
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
for (const i of ICONS) {
  const ctx = await browser.newContext({ viewport: { width: i.size, height: i.size }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.setContent(page(i.bg, i.radius, i.pad));
  await p.waitForTimeout(120);
  writeFileSync(here('../' + i.file), await p.screenshot({ omitBackground: !!i.alpha }));
  await ctx.close();
  console.log(`${i.file}  ${i.size}x${i.size}`);
}
await browser.close();

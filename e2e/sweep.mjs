/**
 * Loads every screen in the app and fails on any that crashes, errors in the console, returns a 5xx, or comes
 * up blank. The smoke test walks a few journeys deeply; this walks every screen shallowly, which is how a page
 * that white-screens only for the super admin gets noticed.
 *
 * Start the app first (`npm run db:seed && npm run dev`), then: `npm run test:sweep`.
 * Set CHROMIUM_PATH when Playwright's own browser download is not present.
 *
 * Routes are read from src/App.tsx at run time, so a screen added later is swept without touching this file.
 * Ones taking a parameter (:id) are skipped -- the smoke test covers those.
 */
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL ?? 'http://localhost:5173';
// Hosts a sandbox commonly blocks, and map tiles. Their failures say nothing about the app.
const IGNORE = /ERR_TUNNEL_CONNECTION_FAILED|openstreetmap|googletagmanager|gvt1\.com|play\.google|webapp-assets\.cashfree|mantra/i;

const routes = (() => {
  const src = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const out = { app: [], super: [] };
  let group = '';
  for (const line of src.split('\n')) {
    const m = line.match(/path="([^"]+)"/);
    if (!m) continue;
    const path = m[1];
    if (path === '/app') { group = 'app'; continue; }
    if (path === '/super-admin') { group = 'super'; continue; }
    if (path.startsWith('/') || path.includes(':') || path.includes('*') || !group) continue;
    out[group].push(`${group === 'app' ? '/app' : '/super-admin'}/${path}`);
  }
  return { app: [...new Set(out.app)], super: [...new Set(out.super)] };
})();

const browser = await chromium.launch(process.env.CHROMIUM_PATH
  ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] }
  : {});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let current = '';
// Only count what happens while a screen is being looked at. Signing in and out fires its own 401 as the app
// checks who you are, and that used to be filed against whichever screen had been swept last.
let recording = false;
const bad = [];
const note = (kind, detail) => { if (recording) bad.push(`${kind.padEnd(9)} ${current}  ${detail}`); };
page.on('pageerror', (e) => note('crash', e.message.split('\n')[0].slice(0, 130)));
page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.test(m.text())) note('console', m.text().slice(0, 130)); });
page.on('response', (r) => { if (r.status() >= 500 && !IGNORE.test(r.url())) note(`http ${r.status()}`, r.url().replace(BASE, '').slice(0, 100)); });

const signIn = async (email, password) => {
  await page.goto(`${BASE}/login`);
  await page.fill('input[type=email]', email);
  await page.fill('input[autocomplete=current-password]', password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/(app|super-admin)/);
  const welcome = page.locator('.overlay button:has-text("Start using it")').first();
  await welcome.waitFor({ state: 'visible', timeout: 3000 }).then(() => welcome.click(), () => undefined);
};

/*
 * DEEP=1 also works the controls on each screen. Only the two kinds that cannot commit anything on their own
 * are touched: a tab, and a dropdown moved through its options and put back. Buttons are deliberately left
 * alone -- among them are Delete, Send and Pay, and a sweep that presses those is a sweep nobody dares run.
 *
 * This is worth the extra minutes because the one real fault the shallow pass turned up -- a page that went
 * blank -- needed a dropdown changed before it showed itself. Loading a screen proves less than it looks.
 */
const poke = async () => {
  const tabs = await page.locator('[role=tab], .tabs a, .tabs button').all();
  for (const tab of tabs.slice(0, 8)) {
    if (!(await tab.isVisible().catch(() => false))) continue;
    await tab.click({ timeout: 4000 }).catch(() => undefined);
    await page.waitForTimeout(220);
  }
  const selects = await page.locator('select:not([disabled])').all();
  for (const sel of selects.slice(0, 10)) {
    if (!(await sel.isVisible().catch(() => false))) continue;
    const values = await sel.locator('option').evaluateAll((os) => os.map((o) => o.value)).catch(() => []);
    const was = await sel.inputValue().catch(() => null);
    for (const v of values.slice(0, 6)) {
      await sel.selectOption(v, { timeout: 4000 }).catch(() => undefined);
      await page.waitForTimeout(180);
    }
    if (was !== null) await sel.selectOption(was, { timeout: 4000 }).catch(() => undefined);
  }
};

const sweep = async (list) => {
  recording = true;
  for (const route of list) {
    current = route;
    try {
      await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => undefined);
      await page.waitForTimeout(250);
      if (await page.evaluate(() => (document.body.innerText || '').trim().length < 40)) note('blank', 'the screen rendered almost no text');
      if (process.env.DEEP) await poke();
    } catch (e) { note('nav', String(e).split('\n')[0].slice(0, 120)); }
  }
  recording = false;
};

await signIn('owner@shop.com', 'owner123');
await sweep(routes.app);

await page.click('.profile-btn');
await page.click('text=Sign out');
await page.waitForURL('**/login');
await signIn('admin@ledgerly.in', 'admin123');
// The console refuses to open while this account still has the demo password. That is deliberate, so say why
// the console was not swept rather than reporting its screens as broken.
if (await page.locator('text=Set your own password').count()) {
  console.log('skipped the super admin console: the account is still on the demo password, which it rightly refuses');
} else {
  await sweep(routes.super);
}

console.log(`swept ${routes.app.length} shop screens and ${routes.super.length} console screens`);
for (const b of bad) console.log('  ' + b);
console.log(bad.length ? `\n${bad.length} problem(s)` : '\nno problems');
await browser.close();
process.exitCode = bad.length ? 1 : 0;

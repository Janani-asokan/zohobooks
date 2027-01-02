import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Cookie Policy promised, in writing, that analytics cookies are set only if the visitor agrees, that a
 * banner offers the choice on the first visit, and that a "Cookie settings" link in the footer can change it.
 * None of it was true: Google Analytics and Tag Manager loaded on the first paint and `_ga` was set before
 * anyone had been asked. The site was breaking its own published policy, which under the DPDP Act lands on
 * the business.
 *
 * These run in node, so window, document and localStorage are stood up by hand before the module is loaded —
 * the module decides whether consent even applies at import time.
 */

const store = new Map<string, string>();
let cookieJar: string[] = [];

function stubBrowser() {
  store.clear();
  cookieJar = [];
  const g = globalThis as Record<string, unknown>;
  g.window = {
    location: { hostname: 'corpus360lite.com', pathname: '/' },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  g.document = {
    get cookie() { return cookieJar.join('; '); },
    set cookie(v: string) { cookieJar.push(v); },
  };
}

const load = async () => {
  vi.resetModules();
  return import('./consent');
};

beforeEach(stubBrowser);
afterEach(() => {
  const g = globalThis as Record<string, unknown>;
  delete g.window; delete g.localStorage; delete g.document;
});

describe('cookie consent', () => {
  it('no answer means no: analytics is off until the visitor agrees', async () => {
    const c = await load();
    expect(c.cookieChoice(), 'a first-time visitor should have no choice on file').toBeNull();
    expect(c.analyticsAllowed(), 'analytics ran before anyone was asked').toBe(false);
  });

  it('records a yes, and only then is analytics allowed', async () => {
    const c = await load();
    c.setCookieChoice({ analytics: true, marketing: false });
    expect(c.analyticsAllowed()).toBe(true);
    expect(c.cookieChoice()?.at, 'the date of the consent is not recorded').toBeTruthy();
  });

  it('records a no, and a no stays a no', async () => {
    const c = await load();
    c.setCookieChoice({ analytics: false, marketing: false });
    expect(c.analyticsAllowed()).toBe(false);
    expect(c.cookieChoice(), 'refusing must be remembered, or the banner asks again every page').not.toBeNull();
  });

  it('refusing clears the analytics cookies already on the device', async () => {
    // Someone who visited before any of this existed is already carrying _ga.
    cookieJar = ['_ga=GA1.1.123', '_ga_JRTYV5SF8Y=GS1.1.x', 'session=keep-me'];
    const c = await load();
    c.setCookieChoice({ analytics: false, marketing: false });
    const expired = cookieJar.filter((v) => /expires=Thu, 01 Jan 1970/.test(v));
    expect(expired.some((v) => v.startsWith('_ga=')), '_ga was left on the device after it was refused').toBe(true);
    expect(expired.some((v) => v.startsWith('_ga_JRTYV5SF8Y=')), 'the per-property cookie was left behind').toBe(true);
    expect(expired.some((v) => v.startsWith('session=')), 'the sign-in cookie must never be cleared').toBe(false);
  });

  it('tells the page the moment the answer changes, so nothing waits for a reload', async () => {
    const c = await load();
    let told = 0;
    const off = c.onConsentChange(() => { told += 1; });
    c.setCookieChoice({ analytics: true, marketing: false });
    expect(told, 'accepting did not start anything until the next page load').toBe(1);
    off();
    c.setCookieChoice({ analytics: false, marketing: false });
    expect(told, 'the listener was still called after it was removed').toBe(1);
  });

  it('a stored answer from an older set of categories is asked again', async () => {
    store.set('c360:cookie-choice', JSON.stringify({ analytics: true, marketing: true, at: '2026-01-01', v: 0 }));
    const c = await load();
    expect(c.cookieChoice(), 'an answer to a different question was treated as consent').toBeNull();
    expect(c.analyticsAllowed()).toBe(false);
  });

  it('nonsense in storage is not read as a yes', async () => {
    store.set('c360:cookie-choice', 'not json at all');
    const c = await load();
    expect(c.cookieChoice()).toBeNull();
    expect(c.analyticsAllowed()).toBe(false);
  });

  it('storage that refuses to be written does not crash the page', async () => {
    const c = await load();
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('private browsing'); },
    };
    expect(() => c.setCookieChoice({ analytics: false, marketing: false })).not.toThrow();
  });
});

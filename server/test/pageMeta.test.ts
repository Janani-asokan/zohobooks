import { describe, expect, it } from 'vitest';
import { isKnownPage, metaFor, withPageMeta } from '../src/services/pageMeta';

/**
 * Every page was served the home page's title and, worse, `<link rel="canonical" href="https://corpus360lite.com/">`
 * — which tells a search engine that /pricing and every policy page *is* the home page, and is an instruction
 * to drop them. A mistyped address answered 200 with the sign-in page, so a crawler indexed the login form
 * under whatever nonsense URL it had followed.
 */

const HTML = `<!DOCTYPE html><html><head>
<meta name="description" content="HOME DESC" />
<title>Corpus360 Lite — Bill Faster. Stock Smarter. Grow Bigger.</title>
<link rel="canonical" href="https://corpus360lite.com/" />
<meta property="og:title" content="HOME OG" />
<meta property="og:description" content="HOME OG DESC" />
<meta property="og:url" content="https://corpus360lite.com/" />
<meta name="twitter:title" content="HOME TW" />
<meta name="twitter:description" content="HOME TW DESC" />
</head><body></body></html>`;

const ORIGIN = 'https://corpus360lite.com';
const canonicalOf = (html: string) => /<link rel="canonical" href="([^"]*)"/.exec(html)?.[1];
const titleOf = (html: string) => /<title>([\s\S]*?)<\/title>/.exec(html)?.[1];
const descOf = (html: string) => /<meta name="description" content="([^"]*)"/.exec(html)?.[1];

describe('each page says which page it is', () => {
  it('every page is its own canonical, not the home page', () => {
    for (const p of ['/pricing', '/policies', '/policies/privacy-policy', '/login', '/signup', '/delete-account']) {
      const out = withPageMeta(HTML, ORIGIN, p);
      expect(canonicalOf(out), `${p} still points at another page`).toBe(`${ORIGIN}${p}`);
      expect(canonicalOf(out), `${p} still claims to be the home page`).not.toBe(`${ORIGIN}/`);
    }
  });

  it('the home page is still its own canonical', () => {
    expect(canonicalOf(withPageMeta(HTML, ORIGIN, '/'))).toBe(`${ORIGIN}/`);
  });

  it('a trailing slash does not create a second address for the same page', () => {
    expect(canonicalOf(withPageMeta(HTML, ORIGIN, '/pricing/'))).toBe(`${ORIGIN}/pricing`);
  });

  it('og:url follows the canonical, so a shared link names the right page', () => {
    const out = withPageMeta(HTML, ORIGIN, '/pricing');
    expect(/<meta property="og:url" content="([^"]*)"/.exec(out)?.[1]).toBe(`${ORIGIN}/pricing`);
  });

  it('pages have their own title and description instead of the home page’s', () => {
    const out = withPageMeta(HTML, ORIGIN, '/pricing');
    expect(titleOf(out)).toBe('Pricing — Corpus360 Lite');
    expect(titleOf(out)).not.toMatch(/Bill Faster/);
    expect(descOf(out), '/pricing reused the home page description').not.toBe('HOME DESC');
    expect(titleOf(withPageMeta(HTML, ORIGIN, '/login'))).toBe('Sign in — Corpus360 Lite');
    expect(titleOf(withPageMeta(HTML, ORIGIN, '/signup'))).toBe('Create your shop — Corpus360 Lite');
  });

  it('a policy page takes its title from its own slug', () => {
    expect(titleOf(withPageMeta(HTML, ORIGIN, '/policies/privacy-policy'))).toBe('Privacy Policy — Corpus360 Lite');
    expect(titleOf(withPageMeta(HTML, ORIGIN, '/policies/refund-and-cancellation-policy')))
      .toBe('Refund And Cancellation Policy — Corpus360 Lite');
  });

  it('the social cards follow the page title too', () => {
    const out = withPageMeta(HTML, ORIGIN, '/pricing');
    expect(/<meta property="og:title" content="([^"]*)"/.exec(out)?.[1]).toBe('Pricing — Corpus360 Lite');
    expect(/<meta name="twitter:title" content="([^"]*)"/.exec(out)?.[1]).toBe('Pricing — Corpus360 Lite');
  });

  it('a page with no entry keeps the defaults but still gets its own canonical', () => {
    const out = withPageMeta(HTML, ORIGIN, '/app/sales/invoices');
    expect(titleOf(out)).toMatch(/Bill Faster/);
    expect(canonicalOf(out)).toBe(`${ORIGIN}/app/sales/invoices`);
    expect(metaFor('/app/sales/invoices')).toBeUndefined();
  });

  it('a page that does not exist claims no canonical and asks not to be indexed', () => {
    const out = withPageMeta(HTML, ORIGIN, '/this-page-does-not-exist');
    expect(canonicalOf(out), 'a 404 named itself as a canonical page').toBeUndefined();
    expect(out, 'a 404 was left indexable').toMatch(/<meta name="robots" content="noindex"/);
    expect(titleOf(out)).toBe('Page not found — Corpus360 Lite');
  });

  it('nothing is broken by a quote or a bracket in the address', () => {
    const out = withPageMeta(HTML, ORIGIN, '/policies/a"b<c');
    expect(out).not.toContain('href="https://corpus360lite.com/policies/a"b');
    expect(out).toContain('&quot;');
  });
});

describe('a page we do not have is a 404, not the sign-in page', () => {
  it('knows the real pages', () => {
    for (const p of ['/', '/login', '/signup', '/pricing', '/policies', '/policies/privacy-policy',
      '/app', '/app/sales/invoices', '/super-admin', '/super-admin/plans', '/share/AbC123', '/kiosk',
      '/invoices/9f/print', '/privacy', '/terms', '/delete-account', '/reset-password', '/scanner-check']) {
      expect(isKnownPage(p), `${p} is a real page and would now answer 404`).toBe(true);
    }
  });

  it('does not recognise what does not exist', () => {
    for (const p of ['/this-page-does-not-exist', '/pricing-old', '/appy', '/policie', '/wp-admin', '/admin']) {
      expect(isKnownPage(p), `${p} would be answered with a 200 and the sign-in page`).toBe(false);
    }
  });

  it('a prefix match does not leak past a path segment', () => {
    // /appy must not pass because it starts with /app.
    expect(isKnownPage('/appointments')).toBe(false);
    expect(isKnownPage('/app/anything/deep')).toBe(true);
  });
});

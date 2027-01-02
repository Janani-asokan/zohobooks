/**
 * Per-page title, description and canonical address, written into index.html as it is served.
 *
 * The site is one built file, so every address was handed the home page's title, the home page's description
 * and — worst of the three — `<link rel="canonical" href="https://corpus360lite.com/">`. That last one tells a
 * search engine that /pricing, /policies/privacy-policy and every other page *is* the home page, which is an
 * instruction to drop them from the results. Setting these in the browser after the page loads does not help:
 * the crawler reads what arrived.
 *
 * This is deliberately a small table rather than a rendering framework. There are a dozen public pages and
 * they change rarely; anything the table does not name keeps the defaults from index.html.
 */

export interface PageMeta { title: string; description?: string }

const SUFFIX = ' — Corpus360 Lite';

/** Exact paths. Policy pages are handled separately, from their own titles. */
const PAGES: Record<string, PageMeta> = {
  '/login': { title: `Sign in${SUFFIX}`, description: 'Sign in to Corpus360 Lite to bill customers, track stock and run your shop.' },
  '/signup': { title: `Create your shop${SUFFIX}`, description: 'Start a free 14-day trial of Corpus360 Lite. GST billing, stock, staff and reports for Indian shops.' },
  '/pricing': { title: `Pricing${SUFFIX}`, description: 'Plans and add-ons for Corpus360 Lite, billed monthly or yearly. See what each plan includes and what costs extra.' },
  '/policies': { title: `Policies${SUFFIX}`, description: 'Privacy, terms, refunds, security and the other policies that govern Corpus360 Lite.' },
  '/delete-account': { title: `Delete your account${SUFFIX}`, description: 'How to close a Corpus360 Lite account, what is deleted, and what the law requires us to keep.' },
  '/reset-password': { title: `Reset your password${SUFFIX}` },
  '/scanner-check': { title: `Check your fingerprint scanner${SUFFIX}`, description: 'Test that a Mantra MFS100 fingerprint scanner is working on this PC.' },
};

/**
 * Paths that are real pages. Anything else is a 404 — which is the honest answer and, until now, was not given:
 * a mistyped address returned the sign-in page with a 200.
 */
const PREFIXES = [
  '/app', '/super-admin', '/super', '/policies', '/share', '/invoices', '/kiosk', '/scanner-check',
  '/login', '/signup', '/reset-password', '/pricing', '/privacy', '/terms', '/delete-account',
];

export function isKnownPage(pathname: string): boolean {
  if (pathname === '/' || pathname === '') return true;
  return PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Policy slugs carry their own titles, so /policies/<slug> gets a real one without repeating the list here. */
function policyMeta(pathname: string, policyTitle?: string): PageMeta | undefined {
  if (!pathname.startsWith('/policies/')) return undefined;
  const title = policyTitle
    ?? pathname.slice('/policies/'.length).replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return { title: `${title}${SUFFIX}`, description: `${title} for Corpus360 Lite, from Aleta Software Labs Private Limited.` };
}

export function metaFor(pathname: string, policyTitle?: string): PageMeta | undefined {
  return PAGES[pathname] ?? policyMeta(pathname, policyTitle);
}

/**
 * Rewrites the title, description and canonical of the built index.html for one address. The canonical is set
 * for every page, named in the table or not, because the wrong canonical is worse than a repeated title.
 */
export function withPageMeta(html: string, origin: string, pathname: string, policyTitle?: string): string {
  /*
   * A page that does not exist has no canonical address to offer, and naming itself as one invites a crawler
   * to index the 404. The tag comes out altogether.
   */
  if (!isKnownPage(pathname)) {
    return html
      .replace(/<link rel="canonical"[^>]*>/i, '<meta name="robots" content="noindex" />')
      .replace(/<title>[\s\S]*?<\/title>/i, '<title>Page not found — Corpus360 Lite</title>');
  }
  const canonical = `${origin}${pathname === '/' ? '/' : pathname.replace(/\/+$/, '')}`;
  let out = html.replace(
    /<link rel="canonical"[^>]*>/i,
    `<link rel="canonical" href="${esc(canonical)}" />`,
  );
  out = out.replace(/(<meta property="og:url" content=")[^"]*(")/i, `$1${esc(canonical)}$2`);

  const m = metaFor(pathname, policyTitle);
  if (!m) return out;
  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(m.title)}</title>`);
  out = out.replace(/(<meta property="og:title" content=")[^"]*(")/i, `$1${esc(m.title)}$2`);
  out = out.replace(/(<meta name="twitter:title" content=")[^"]*(")/i, `$1${esc(m.title)}$2`);
  if (m.description) {
    for (const re of [/(<meta name="description" content=")[^"]*(")/i, /(<meta property="og:description" content=")[^"]*(")/i, /(<meta name="twitter:description" content=")[^"]*(")/i]) {
      out = out.replace(re, `$1${esc(m.description)}$2`);
    }
  }
  return out;
}

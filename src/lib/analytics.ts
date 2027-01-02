/**
 * Google Analytics 4 on the website only: never in the phone app (its Play Store data-safety form says it collects
 * no analytics) and never inside a shop's records. What GA sees is the kind of page, not whose: ids, share tokens and
 * every ?query are stripped (a password-reset link carries its token in the query), so /app/sales/invoices/9f…
 * arrives as /app/sales/invoices/:id. Loaded after the page is idle so the landing page stays fast. The Google Tag
 * Manager container (GTM_ID) loads the same way, under the same rules, and gets a "virtual_page_view" per screen.
 */
import { IS_APP } from './platform';
import { analyticsAllowed, onConsentChange } from './consent';

export const GA_ID: string = import.meta.env.VITE_GA_ID ?? 'G-JRTYV5SF8Y';
/** Google Tag Manager container, shared with corpus365.com. Set VITE_GTM_ID to '' to leave it out. */
export const GTM_ID: string = import.meta.env.VITE_GTM_ID ?? 'GTM-WN3BG3R9';
const CONFIGURED = !IS_APP && (!!GA_ID || !!GTM_ID) && typeof window !== 'undefined' && !/^(localhost|127\.|\[::1\])/.test(window.location.hostname);
/**
 * Nothing loads until the visitor has said yes. The Cookie Policy promises exactly this, and it used to be
 * untrue: both tags went out on the first paint, before anyone had been asked.
 */
const ON = () => CONFIGURED && analyticsAllowed();

type Gtag = (...args: unknown[]) => void;
const w = (typeof window !== 'undefined' ? window : {}) as unknown as { dataLayer?: unknown[]; gtag?: Gtag };

/** /share/AbC…, /app/items/9f…/edit, /reset-password?token=… → the shape of the page only. */
export function cleanPath(path: string): string {
  const p = path.split(/[?#]/)[0]
    .replace(/^\/share\/[^/]+/, '/share/:token')
    .split('/')
    .map((s) => (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(s) || /^\d+$/.test(s) || (/\d/.test(s) && s.length >= 16) ? ':id' : s))
    .join('/');
  return p || '/';
}

let started = false;
function start() {
  if (started || !ON()) return;
  started = true;
  w.dataLayer = w.dataLayer || [];
  // gtag must push the arguments object itself, as Google's snippet does.
  w.gtag = function gtag() { w.dataLayer!.push(arguments); } as Gtag; // eslint-disable-line prefer-rest-params
  w.gtag('js', new Date());
  const scripts: HTMLScriptElement[] = [];
  const add = (src: string) => { const s = document.createElement('script'); s.async = true; s.src = src; scripts.push(s); };
  if (GA_ID) {
    w.gtag('config', GA_ID, { send_page_view: false, page_location: window.location.origin + cleanPath(window.location.pathname) });
    add(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`);
  }
  if (GTM_ID) {
    // Tag Manager's own start event, which its page-view triggers wait for.
    w.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    add(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_ID)}`);
  }
  const load = () => scripts.forEach((s) => document.head.appendChild(s));
  if ('requestIdleCallback' in window) (window as unknown as { requestIdleCallback: (f: () => void, o: object) => void }).requestIdleCallback(load, { timeout: 4000 });
  else setTimeout(load, 1500);
}

/** One page view per screen change (React Router), with the cleaned path. */
export function trackPage(pathname: string) {
  if (!ON()) return;
  start();
  const path = cleanPath(pathname);
  const page_location = window.location.origin + path;
  if (GA_ID) {
    w.gtag!('set', { page_location, page_path: path });
    w.gtag!('event', 'page_view', { page_location, page_path: path, page_title: document.title });
  }
  // For Tag Manager: one event per screen change, with the same cleaned path (no ids, tokens or ?query).
  if (GTM_ID) w.dataLayer!.push({ event: 'virtual_page_view', page_location, page_path: path, page_title: document.title });
}

/** A named event (sign_up, login, generate_lead…). Never pass names, emails, phone numbers or amounts of a shop. */
export function track(name: string, params: Record<string, string | number | boolean> = {}) {
  if (!ON()) return;
  start();
  if (GA_ID) w.gtag!('event', name, params);
  if (GTM_ID) w.dataLayer!.push({ event: name, ...params });
}

/**
 * Saying yes has to work there and then. Without this the visitor would have to change page before anything
 * they just agreed to actually started, and saying no mid-visit would not stop what was already running.
 */
if (CONFIGURED) {
  onConsentChange(() => {
    if (analyticsAllowed()) trackPage(window.location.pathname);
  });
}

/**
 * What the visitor has agreed to have set on their device.
 *
 * The Cookie Policy promises three things: a banner on the first visit offering accept all, reject
 * non-essential or choose by category; analytics and marketing only once agreed; and a "Cookie settings" link
 * in the footer to change the answer later. None of them existed — Google Analytics and Tag Manager loaded on
 * the first paint, so the site set `_ga` cookies while promising in writing that it would not. That is the
 * site breaking its own published policy, and under the DPDP Act it is the shop owner who carries it.
 *
 * Strictly necessary cookies — the session that keeps a shop logged in — are not covered here and are never
 * asked about: without them the product cannot work, and the policy says so.
 */
import { IS_APP } from './platform';

export interface CookieChoice {
  analytics: boolean;
  marketing: boolean;
  /** When the choice was made, so a policy change can ask again later. */
  at: string;
}

const KEY = 'c360:cookie-choice';
/** Bumped only when the categories change meaning, which makes every visitor answer again. */
const VERSION = 1;

/** The phone and Windows apps carry no analytics at all, so there is nothing to ask about there. */
export const CONSENT_APPLIES = !IS_APP && typeof window !== 'undefined';

export function cookieChoice(): CookieChoice | null {
  if (!CONSENT_APPLIES) return null;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as CookieChoice & { v?: number };
    if (v.v !== VERSION) return null;
    return { analytics: !!v.analytics, marketing: !!v.marketing, at: String(v.at ?? '') };
  } catch {
    return null;
  }
}

/** True only when the visitor has actually said yes. No answer means no. */
export const analyticsAllowed = () => cookieChoice()?.analytics === true;

const LISTENERS = new Set<() => void>();
/** Lets the banner, the footer link and the analytics loader follow the choice without a reload. */
export function onConsentChange(fn: () => void): () => void {
  LISTENERS.add(fn);
  return () => LISTENERS.delete(fn);
}

/**
 * Clears the cookies Google has already set. Someone who visited before this existed, or who changes their
 * mind, should not be left carrying the cookies they just refused.
 */
function dropAnalyticsCookies() {
  if (typeof document === 'undefined') return;
  const host = window.location.hostname;
  // The registrable domain too: Google sets _ga on ".corpus360lite.com".
  const domains = [undefined, host, `.${host}`, `.${host.split('.').slice(-2).join('.')}`];
  for (const raw of document.cookie.split(';')) {
    const name = raw.split('=')[0]?.trim();
    if (!name || !/^(_ga|_gid|_gat|_gcl)/.test(name)) continue;
    for (const d of domains) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${d ? `; domain=${d}` : ''}`;
    }
  }
}

export function setCookieChoice(next: { analytics: boolean; marketing: boolean }) {
  if (!CONSENT_APPLIES) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...next, at: new Date().toISOString(), v: VERSION }));
  } catch {
    // Private browsing: the choice holds for this visit only, which is better than ignoring it.
  }
  if (!next.analytics) dropAnalyticsCookies();
  for (const fn of LISTENERS) fn();
}

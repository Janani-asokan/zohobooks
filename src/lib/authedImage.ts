import { API_BASE, IS_APP, appToken } from '@/lib/platform';

/**
 * Showing a picture the server keeps behind a login.
 *
 * On the website this is nothing: the address is same-origin, the browser sends the session cookie with the
 * `<img>` request, and the picture is cached like any other file.
 *
 * In the phone and Windows apps it is not nothing. They are served from their own origin and sign in with a
 * bearer token, which an `<img>` tag cannot send, so the picture is fetched through the API the way every
 * other request is and handed to the tag as a blob. Each address is fetched once and the blob is shared by
 * every thumbnail showing it, because the same item appears in the picker, the cart and the list at once.
 *
 * The alternative -- putting a signature in the address so the tag could fetch it unaided -- was not taken:
 * it would turn a picture behind a login into a link that works for anyone holding it.
 */

/** Addresses this module resolves. Anything else (a data URL, an absolute link) is handed back untouched. */
const ours = (src: string) => src.startsWith('/api/');

const cache = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();

async function load(src: string): Promise<string> {
  const res = await fetch(API_BASE + src, {
    headers: { 'X-Requested-With': 'ledgerly', 'X-Client': 'corpuslite', ...(appToken() ? { Authorization: `Bearer ${appToken()}` } : {}) },
    credentials: 'include',
  });
  if (!res.ok) throw new Error(String(res.status));
  const url = URL.createObjectURL(await res.blob());
  cache.set(src, url);
  return url;
}

/**
 * The address to put in an `<img>`, or null while the app is still fetching it.
 *
 * Returns the address unchanged on the website and for data URLs, so the common path costs nothing.
 */
export function imageSrc(src: string | undefined, onReady: (url: string) => void): string | undefined {
  if (!src) return undefined;
  if (!IS_APP || !ours(src)) return src;
  const have = cache.get(src);
  if (have) return have;
  if (!inFlight.has(src)) {
    inFlight.set(src, load(src).finally(() => inFlight.delete(src)));
  }
  void inFlight.get(src)!.then(onReady).catch(() => {
    // No picture is better than a broken one: the thumbnail falls back to the item's initials.
  });
  return undefined;
}

/** Releases the blobs, for a sign-out: another person on this device should not see the last shop's catalogue. */
export function forgetImages() {
  for (const url of cache.values()) URL.revokeObjectURL(url);
  cache.clear();
}

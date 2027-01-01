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

/*
 * Why the logo is fetched as a data URL and not a blob in the apps: the receipt going to a Bluetooth printer is drawn
 * to a canvas and read back with getImageData, and a picture from another origin taints the canvas, so that read
 * throws. A data URL is inert, belongs to no origin, and prints from any path.
 */
async function loadAsDataUrl(src: string): Promise<string> {
  const res = await fetch(API_BASE + src, {
    headers: { 'X-Requested-With': 'ledgerly', 'X-Client': 'corpuslite', ...(appToken() ? { Authorization: `Bearer ${appToken()}` } : {}) },
    credentials: 'include',
  });
  if (!res.ok) throw new Error(String(res.status));
  const blob = await res.blob();
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('unreadable'));
    r.readAsDataURL(blob);
  });
  cache.set(src, url);
  return url;
}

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

/**
 * The address to put in an `<img>` for a picture that may be printed, such as the shop's logo.
 *
 * On the website this is the address itself: it is same-origin, so the browser sends the session cookie and a canvas
 * drawn from it is not tainted. In the apps it resolves to a data URL, for the reason above.
 */
export function printableSrc(src: string | undefined, onReady: (url: string) => void): string | undefined {
  if (!src) return undefined;
  if (!IS_APP || !ours(src)) return src;
  const have = cache.get(src);
  if (have) return have;
  if (!inFlight.has(src)) inFlight.set(src, loadAsDataUrl(src).finally(() => inFlight.delete(src)));
  void inFlight.get(src)!.then(onReady).catch(() => {
    // The bill prints without the logo rather than not at all.
  });
  return undefined;
}

/**
 * Cashfree's own checkout, loaded only when someone actually chooses to pay — not on every page load.
 * Card and UPI details go straight to Cashfree; they never touch our page or our server.
 */

interface CashfreeCheckout {
  checkout: (opts: { paymentSessionId: string; redirectTarget?: string }) => Promise<{ error?: { message?: string }; paymentDetails?: unknown }>;
}
declare global {
  interface Window { Cashfree?: (opts: { mode: string }) => CashfreeCheckout }
}

const SDK = 'https://sdk.cashfree.com/js/v3/cashfree.js';

export const loadCashfree = () =>
  new Promise<void>((resolve, reject) => {
    if (window.Cashfree) return resolve();
    const found = document.querySelector<HTMLScriptElement>(`script[src="${SDK}"]`);
    if (found) {
      found.addEventListener('load', () => resolve());
      found.addEventListener('error', () => reject(new Error('Could not load the payment window')));
      return;
    }
    const s = document.createElement('script');
    s.src = SDK;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load the payment window. Check the internet connection and try again.'));
    document.body.appendChild(s);
  });

/** Opens Cashfree over the page, so the shop stays inside Corpus360 instead of navigating away. */
export async function payWith(mode: string, paymentSessionId: string) {
  await loadCashfree();
  const cf = window.Cashfree!({ mode: mode === 'production' ? 'production' : 'sandbox' });
  return cf.checkout({ paymentSessionId, redirectTarget: '_modal' });
}

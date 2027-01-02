/**
 * The cookie banner the Cookie Policy has always promised and the site never had.
 *
 * It offers the three answers the policy names — accept all, reject everything that is not essential, or choose
 * by category — and nothing loads until one of them is given. The footer's "Cookie settings" link reopens it,
 * which is the other promise in that policy.
 *
 * It is deliberately not a modal: a visitor who wants to read the page first should be able to, and trapping
 * them in a dialog to force a yes is the dark pattern this is meant to avoid. Rejecting is one click, exactly
 * like accepting.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CONSENT_APPLIES, cookieChoice, setCookieChoice } from '@/lib/consent';

/** Opens the banner again from anywhere — the footer link uses this. */
export function openCookieSettings() {
  window.dispatchEvent(new CustomEvent('c360:cookie-settings'));
}

/**
 * Inside the signed-in app the screens have their own sticky bars along the bottom — the invoice's "Issue &
 * record payment", the POS total — and a banner parked there fights them for the same strip of glass. It is
 * not needed there either: every way into the app goes through a public page, where the question is asked.
 * Where it has not been answered the answer counts as no, so nothing is set and nothing is lost by waiting.
 */
const INSIDE_THE_APP = /^\/(app|super-admin|kiosk|invoices)(\/|$)/;

export default function CookieBanner() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(false);
  const [analytics, setAnalytics] = useState(false);

  useEffect(() => {
    if (!CONSENT_APPLIES) return;
    // First visit: no answer on file yet.
    if (!cookieChoice()) setOpen(true);
    const reopen = () => {
      const c = cookieChoice();
      setAnalytics(c?.analytics ?? false);
      setDetail(true);
      setOpen(true);
    };
    window.addEventListener('c360:cookie-settings', reopen);
    return () => window.removeEventListener('c360:cookie-settings', reopen);
  }, []);

  /**
   * The banner is fixed to the bottom of the window, so it sat on top of whatever was there — on the sign-in
   * page, the Sign in button itself. The page is given exactly as much room underneath as the banner takes,
   * so nothing is ever hidden behind it, and the room is given back when it closes.
   */
  const barRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    if (!open || INSIDE_THE_APP.test(pathname)) { root.style.removeProperty('--ck-bar-h'); return; }
    const measure = () => root.style.setProperty('--ck-bar-h', `${barRef.current?.offsetHeight ?? 0}px`);
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro && barRef.current) ro.observe(barRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
      root.style.removeProperty('--ck-bar-h');
    };
  }, [open, detail, pathname]);

  if (!open || INSIDE_THE_APP.test(pathname)) return null;

  const decide = (next: { analytics: boolean; marketing: boolean }) => {
    setCookieChoice(next);
    setOpen(false);
    setDetail(false);
  };

  return (
    <div ref={barRef} className="ck-bar" role="region" aria-label="Cookie choices">
      <div className="ck-inner">
        <div className="ck-words">
          <strong>Cookies on this site</strong>
          <p>
            We need a few cookies to keep you signed in — those are always on. We would also like to measure which
            pages are useful, and that is entirely your choice. Read the{' '}
            <Link to="/policies/cookie-policy">Cookie Policy</Link>.
          </p>
          {detail && (
            <div className="ck-cats">
              <label className="ck-cat">
                <input type="checkbox" checked disabled />
                <span><strong>Strictly necessary</strong> — signing in and keeping your session safe. Always on.</span>
              </label>
              <label className="ck-cat">
                <input type="checkbox" checked={analytics} onChange={(e) => setAnalytics(e.target.checked)} />
                <span><strong>Analytics</strong> — which pages get used, so we know what to improve.</span>
              </label>
            </div>
          )}
        </div>
        <div className="ck-acts">
          {detail ? (
            <button type="button" className="btn primary" onClick={() => decide({ analytics, marketing: false })}>
              Save my choice
            </button>
          ) : (
            <button type="button" className="btn ghost" onClick={() => { setDetail(true); setAnalytics(false); }}>
              Choose
            </button>
          )}
          <button type="button" className="btn ghost" onClick={() => decide({ analytics: false, marketing: false })}>
            Reject non-essential
          </button>
          <button type="button" className="btn primary" onClick={() => decide({ analytics: true, marketing: false })}>
            Accept all
          </button>
        </div>
      </div>
    </div>
  );
}

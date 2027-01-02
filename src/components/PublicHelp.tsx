import { lazy, Suspense, useEffect, useState, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Headset, X } from 'lucide-react';
import type { LeadSource } from '../../shared/support';
import '@/styles/sales.css';

// The panel loads only when Help is tapped, so the landing page stays light.
const SalesPanel = lazy(() => import('./SalesPanel').then((m) => ({ default: m.SalesPanel })));

/** Pages for visitors (not signed in) where Help leads to the sales team. */
const SOURCES: Array<[RegExp, LeadSource]> = [
  [/^\/$/, 'landing'], [/^\/login\/?$/, 'login'], [/^\/signup\/?$/, 'signup'], [/^\/reset-password\/?$/, 'login'],
  [/^\/(privacy|terms|delete-account)\/?$/, 'legal'],
];

const OPEN_EVENT = 'corpus:open-help';
/** Opens the help desk panel from anywhere on a public page (the landing's "Talk to our team" buttons). */
export const openHelpDesk = () => window.dispatchEvent(new Event(OPEN_EVENT));

/**
 * Help on every public page. A visitor gets the sales team (demo, plans, setup); someone already signed in gets a
 * "Customer support" button that opens Help in their workspace instead.
 */
export function PublicHelp({ signedIn }: { signedIn?: boolean }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const source = SOURCES.find(([re]) => re.test(pathname))?.[1];
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);
  const popRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  /**
   * A dialog has to take the keyboard with it. This one opened behind the page: Tab went on walking the page
   * underneath, so someone navigating by keyboard, or hearing the page read, was never told it had appeared
   * and could not reach the form inside it. Focus now moves in, stays in while it is open, and goes back to
   * the button that opened it on close.
   */
  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    const focusables = () => Array.from(
      popRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])') ?? [],
    ).filter((el) => el.offsetParent !== null);
    const t = window.setTimeout(() => (focusables()[0] ?? popRef.current)?.focus(), 30);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); return; }
      if (e.key !== 'Tab') return;
      const els = focusables();
      if (!els.length) return;
      const first = els[0]!;
      const last = els[els.length - 1]!;
      const here = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (here === first || !popRef.current?.contains(here))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && here === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', key);
      openerRef.current?.focus?.();
    };
  }, [open]);
  if (!source) return null;
  // On the sign-in and sign-up forms a phone's bottom edge holds the submit button, so Help sits at the top there.
  const top = source === 'login' || source === 'signup' ? ' ph-top' : '';
  if (signedIn) {
    return <Link to="/app/support" className={`ph-fab no-print${top}`}><Headset size={18} /><span>Customer support</span></Link>;
  }
  return (
    <>
      {open && (
        <div ref={popRef} className={`ph-pop${top}`} role="dialog" aria-modal="true" aria-label="Talk to our team" tabIndex={-1}>
          <button type="button" className="icon-btn ph-close" aria-label="Close" onClick={() => setOpen(false)}><X size={18} /></button>
          <Suspense fallback={<div className="ph-loading" aria-busy="true" />}><SalesPanel source={source} compact /></Suspense>
        </div>
      )}
      <button type="button" className={`ph-fab no-print${top}${open ? ' on' : ' attn'}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? <X size={18} /> : <Headset size={18} />}<span>{open ? 'Close' : source === 'landing' ? 'Talk to us' : 'Help'}</span>
      </button>
    </>
  );
}

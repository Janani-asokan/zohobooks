import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Menu, X } from 'lucide-react';
import { openHelpDesk } from '@/components/PublicHelp';
import { AppDownloads } from '@/components/AppDownloads';
import '@/styles/landing.css';

/** The landing design's font, loaded only on the public pages. */
function useRoboto() {
  useEffect(() => {
    if (document.getElementById('lx-font')) return;
    const l = document.createElement('link');
    l.id = 'lx-font'; l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&display=swap';
    document.head.appendChild(l);
  }, []);
}

/** Corpus360Lite mark + name, as on the landing design. */
export function LxBrand({ dark = false }: { dark?: boolean }) {
  return (
    <span className={`lx-brand ${dark ? 'dark' : ''}`}>
      <span className="lx-brand-mark"><img src="/landing/corpus-c-mark.svg" alt="" width={30} height={30} /></span>
      <span className="lx-brand-name">Corpus360<span>Lite</span></span>
    </span>
  );
}

const MENU: Array<{ label: string; to: string; items: Array<[string, string, string]> }> = [
  { label: 'Features', to: '/#showcase', items: [['POS & Billing', 'Fast GST counter billing', '/#see-it'], ['Inventory Control', 'Real-time stock & alerts', '/#see-it'], ['Barcode Labels', 'Thermal labels at exact size', '/#see-it'], ['WhatsApp sharing', 'Bills and reminders on WhatsApp', '/#see-it']] },
  { label: 'Solutions', to: '/#what-is', items: [['Supermarkets & Grocery', 'High-volume counters', '/#what-is'], ['Pharmacy & Medical', 'Batch & expiry tracking', '/#what-is'], ['Apparel & Footwear', 'Sizes and variants', '/#what-is'], ['Distributors', 'Purchase orders & dues', '/#what-is']] },
  { label: 'Pricing', to: '/pricing', items: [['Plans', 'Simple yearly plans', '/pricing'], ['Add-ons', 'Pay only for what you use', '/pricing#addons'], ['Free trial', '14 days of every feature', '/signup']] },
  { label: 'Help', to: '/#faq', items: [['FAQ', 'Common questions', '/#faq'], ['Free setup', 'We set up your shop', '/#demo'], ['Privacy', 'How we keep your data', '/privacy']] },
];

/** Smooth-scroll for "/#id" links when already on the landing page. */
const go = (to: string, close: () => void) => (e: React.MouseEvent) => {
  close();
  const [path, hash] = to.split('#');
  if (hash && (path === '' || path === '/') && window.location.pathname === '/') {
    const el = document.getElementById(hash);
    if (el) { e.preventDefault(); el.scrollIntoView({ behavior: 'smooth' }); history.replaceState(null, '', `#${hash}`); }
  }
};

export function LxHeader() {
  useRoboto();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { const s = () => setScrolled(window.scrollY > 10); window.addEventListener('scroll', s, { passive: true }); return () => window.removeEventListener('scroll', s); }, []);
  const close = () => setOpen(false);
  return (
    <header className={`lx-nav ${scrolled ? 'scrolled' : ''}`}>
      <div className="lx-wrap lx-nav-in">
        <Link to="/" aria-label="Corpus360Lite home" onClick={close}><LxBrand /></Link>
        <nav className={`lx-menu ${open ? 'open' : ''}`} aria-label="Main">
          {MENU.map((m) => (
            <div key={m.label} className="lx-menu-item">
              <Link to={m.to} className="lx-menu-link" onClick={go(m.to, close)}>{m.label} <ChevronDown size={15} /></Link>
              <div className="lx-drop">{m.items.map(([t, s, to]) => <Link key={t} to={to} onClick={go(to, close)}>{t}<span>{s}</span></Link>)}</div>
            </div>
          ))}
          <div className="lx-menu-mobile">
            <Link to="/login" className="lx-btn lx-btn-ghost" onClick={close}>Login</Link>
            <Link to="/signup" className="lx-btn lx-btn-orange" onClick={close}>Sign up for free</Link>
          </div>
        </nav>
        <div className="lx-nav-cta">
          <Link to="/login" className="lx-login">Login</Link>
          <button type="button" className="lx-btn lx-btn-outline-w" onClick={openHelpDesk}>Book free demo</button>
          <Link to="/signup" className="lx-btn lx-btn-white">Sign up for free</Link>
        </div>
        <button type="button" className="lx-burger" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X size={22} /> : <Menu size={22} />}</button>
      </div>
    </header>
  );
}

export function LxFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="lx-foot">
      <div className="lx-wrap lx-foot-grid">
        <div>
          <LxBrand dark />
          <p>GST billing, POS, inventory and barcode label software built to help growing businesses sell faster and print smarter.</p>
          <div className="lx-apps"><AppDownloads variant="footer" /></div>
        </div>
        <div><h4>Product</h4><Link to="/#see-it">POS &amp; Billing</Link><Link to="/#see-it">Inventory Control</Link><Link to="/#see-it">Barcode Labels</Link><Link to="/#see-it">WhatsApp sharing</Link><Link to="/pricing">Pricing</Link></div>
        <div><h4>Solutions</h4><Link to="/#what-is">Supermarkets</Link><Link to="/#what-is">Pharmacy</Link><Link to="/#what-is">Apparel &amp; Footwear</Link><Link to="/#what-is">Distributors</Link><Link to="/#what-is">Hardware Stores</Link></div>
        <div><h4>Company</h4><a href="#" onClick={(e) => { e.preventDefault(); openHelpDesk(); }}>Book a Demo</a><a href="#" onClick={(e) => { e.preventDefault(); openHelpDesk(); }}>Contact Support</a><Link to="/#faq">FAQ</Link><Link to="/login">Login</Link><Link to="/signup">Sign up</Link></div>
      </div>
      <div className="lx-wrap lx-foot-bottom">
        <span>© {year} Corpus360 Lite. All rights reserved. Made for modern retail.</span>
        <span className="lx-foot-legal"><Link to="/privacy">Privacy Policy</Link><Link to="/terms">Terms of Service</Link><Link to="/delete-account">Delete account</Link></span>
      </div>
    </footer>
  );
}

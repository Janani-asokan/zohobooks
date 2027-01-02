import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, ChevronDown, Menu, Store, Users, X } from 'lucide-react';
import { openHelpDesk } from '@/components/PublicHelp';
import { BrandMark } from '@/components/Logo';
import '@/styles/landing.css';
import '@/styles/site.css';
import { openCookieSettings } from '@/components/CookieBanner';

/** Corpus360 Lite: navy + emerald mark and name. */
export function LxBrand({ dark = false }: { dark?: boolean }) {
  return (
    <span className={`st-brand ${dark ? 'dark' : ''}`}>
      <span className="st-brand-mark"><BrandMark size={34} title="Corpus360 Lite" /></span>
      <span className="st-brand-name">Corpus360 <span>Lite</span></span>
    </span>
  );
}

const MENU: Array<{ label: string; to: string; items: Array<[string, string, string]> }> = [
  { label: 'Product', to: '/#features', items: [['Smart billing', 'GST invoices, quotes, challans', '/#billing'], ['Point of sale', 'Fast counter checkout', '/#pos'], ['Biometric attendance', 'Thumb scanner and phone check-in', '/#attendance'], ['Analytics', 'Reports and dashboard', '/#analytics']] },
  { label: 'Solutions', to: '/#how', items: [['Billing & payments', 'Invoices, UPI, reminders', '/#billing'], ['Inventory & purchases', 'Stock, godowns, reorder', '/#inventory'], ['Staff & attendance', 'Roles, punch in / out, hours', '/#employees']] },
  { label: 'Features', to: '/#features', items: [['All features', 'Every module in depth', '/#features'], ['Dashboard', 'Your business at a glance', '/#dashboard'], ['Security', 'How your data is protected', '/#security']] },
  { label: 'Industries', to: '/#industries', items: [['Retail', 'Shops of every kind', '/#industries'], ['Supermarkets', 'High-volume counters', '/#industries'], ['Restaurants', 'Quick billing', '/#industries'], ['Wholesale', 'Distribution and credit', '/#industries']] },
];

/** Smooth-scroll for "/#id" links on the landing page; elsewhere they navigate normally. */
const go = (to: string, close: () => void) => (e: React.MouseEvent) => {
  close();
  const [path, hash] = to.split('#');
  if (hash && (path === '' || path === '/') && window.location.pathname === '/') {
    const el = document.getElementById(hash);
    if (el) { e.preventDefault(); if (el instanceof HTMLDetailsElement) el.open = true; el.scrollIntoView({ behavior: 'smooth', block: 'start' }); history.replaceState(null, '', `#${hash}`); }
  }
};

export function LxHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { const s = () => setScrolled(window.scrollY > 8); s(); window.addEventListener('scroll', s, { passive: true }); return () => window.removeEventListener('scroll', s); }, []);
  // Arriving at "/#section" from another page: scroll to it once the page is drawn.
  useEffect(() => { const h = window.location.hash.slice(1); if (h) setTimeout(() => { const el = document.getElementById(h); if (el instanceof HTMLDetailsElement) el.open = true; el?.scrollIntoView({ block: 'start' }); }, 150); }, []);
  useEffect(() => { document.body.style.overflow = open ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [open]);
  const close = () => setOpen(false);
  return (
    <header className={`st-nav ${scrolled ? 'scrolled' : ''}`}>
      <a href="#main" className="st-skip">Skip to content</a>
      <div className="st-wrap st-nav-in">
        <Link to="/" aria-label="Corpus360 Lite home" onClick={close}><LxBrand /></Link>
        <nav className={`st-menu ${open ? 'open' : ''}`} aria-label="Main">
          {MENU.map((m) => (
            <div key={m.label} className="st-menu-item">
              <Link to={m.to} className="st-menu-link" onClick={go(m.to, close)}>{m.label} <ChevronDown size={14} /></Link>
              <div className="st-drop">{m.items.map(([t, s, to]) => <Link key={t} to={to} onClick={go(to, close)}>{t}<span>{s}</span></Link>)}</div>
            </div>
          ))}
          <Link to="/pricing" className="st-menu-link" onClick={close}>Pricing</Link>
          <div className="st-menu-mobile">
            <Link to="/login" className="st-btn st-btn-secondary" onClick={close}>Login</Link>
            <button type="button" className="st-btn st-btn-secondary" onClick={() => { close(); openHelpDesk(); }}>Book a demo</button>
            <Link to="/signup" className="st-btn st-btn-primary" onClick={close}>Get started</Link>
          </div>
        </nav>
        <div className="st-nav-cta">
          <Link to="/login" className="st-login">Login</Link>
          <button type="button" className="st-btn st-btn-ondark" onClick={openHelpDesk}>Book a demo</button>
          <Link to="/signup" className="st-btn st-btn-primary">Get started</Link>
        </div>
        <button type="button" className="st-burger" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X size={22} /> : <Menu size={22} />}</button>
      </div>
    </header>
  );
}

/** WhatsApp glyph (lucide has none). */
function WhatsAppGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.2.1-.2 0-.3 0-.5l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.8-1.2.2-.6.2-1.1.1-1.2l-.4-.2Z" />
    </svg>
  );
}

/** The company's approved footer (same layout and wording as the Corpus360 Lite landing design). */
export function LxFooter() {
  const year = new Date().getFullYear();
  const noop = () => {};
  return (
    <footer className="st-foot">
      <div className="st-wrap st-foot-grid">
        <div className="st-foot-brand">
          <Link to="/" aria-label="Corpus360 Lite home"><LxBrand dark /></Link>
          <p>One simple billing software that handles your billing, stock, staff and warehouses. Made for shop owners and small and medium businesses.</p>
          <div className="st-foot-social">
            <Link to="/#staff" aria-label="Control your staff" onClick={go('/#staff', noop)}><Users size={18} /></Link>
            <a href="https://wa.me/917736172733" target="_blank" rel="noreferrer" aria-label="WhatsApp us"><WhatsAppGlyph /></a>
            <Link to="/#analytics" aria-label="Business analytics" onClick={go('/#analytics', noop)}><BarChart3 size={18} /></Link>
            <Link to="/#industries" aria-label="Solutions for your store" onClick={go('/#industries', noop)}><Store size={18} /></Link>
          </div>
        </div>
        <div><h4>Product</h4><Link to="/#pos" onClick={go('/#pos', noop)}>POS &amp; Billing</Link><Link to="/#inventory" onClick={go('/#inventory', noop)}>Inventory Control</Link><Link to="/#faq-labels" onClick={go('/#faq-labels', noop)}>Barcode Labels</Link><Link to="/#billing" onClick={go('/#billing', noop)}>WhatsApp Bill Sharing</Link><Link to="/pricing">Pricing</Link></div>
        <div><h4>Solutions</h4>{['Retail', 'Supermarkets', 'Restaurants', 'Wholesale', 'Service businesses', 'Growing enterprises'].map((x) => <Link key={x} to="/#industries" onClick={go('/#industries', noop)}>{x}</Link>)}</div>
        <div><h4>Company</h4><Link to="/policies/about-us">About Us</Link><Link to="/#faq" onClick={go('/#faq', noop)}>Knowledge Centre</Link><Link to="/#faq-printer" onClick={go('/#faq-printer', noop)}>Printer Setup Guides</Link><button type="button" className="st-foot-btn" onClick={openHelpDesk}>Book a Demo</button><Link to="/policies/contact-us">Contact Us</Link><button type="button" className="st-foot-btn" onClick={openHelpDesk}>Contact Support</button><Link to="/policies">Policies</Link></div>
      </div>
      <div className="st-wrap st-foot-bottom">
        <span>© {year} Aleta Software Labs Private Limited. All rights reserved.</span>
        <span className="st-foot-legal"><Link to="/policies/privacy-policy">Privacy Policy</Link><Link to="/policies/terms-of-service">Terms of Service</Link><Link to="/policies/refund-and-cancellation-policy">Refund Policy</Link><Link to="/policies">All Policies</Link><button type="button" className="st-foot-legal-btn" onClick={openCookieSettings}>Cookie settings</button></span>
      </div>
      <div className="st-foot-endorse">Corpus360 Lite — An AIRCST group company</div>
    </footer>
  );
}

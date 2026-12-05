import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Mail, Menu, MessageCircle, Phone, X } from 'lucide-react';
import { openHelpDesk } from '@/components/PublicHelp';
import { AppDownloads } from '@/components/AppDownloads';
import { BrandMark } from '@/components/Logo';
import '@/styles/landing.css';
import '@/styles/site.css';

/** Corpus360Lite: navy + emerald mark and name. */
export function LxBrand({ dark = false }: { dark?: boolean }) {
  return (
    <span className={`st-brand ${dark ? 'dark' : ''}`}>
      <span className="st-brand-mark"><BrandMark size={22} stroke={3} title="Corpus360Lite" /></span>
      <span className="st-brand-name">Corpus360<span>Lite</span></span>
    </span>
  );
}

const MENU: Array<{ label: string; to: string; items: Array<[string, string, string]> }> = [
  { label: 'Product', to: '/#platform', items: [['Smart billing', 'GST invoices, quotes, challans', '/#billing'], ['Point of sale', 'Fast counter checkout', '/#pos'], ['Biometric attendance', 'Thumb scanner and phone check-in', '/#attendance'], ['Analytics', 'Reports and dashboard', '/#analytics']] },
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
    if (el) { e.preventDefault(); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); history.replaceState(null, '', `#${hash}`); }
  }
};

export function LxHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { const s = () => setScrolled(window.scrollY > 8); s(); window.addEventListener('scroll', s, { passive: true }); return () => window.removeEventListener('scroll', s); }, []);
  // Arriving at "/#section" from another page: scroll to it once the page is drawn.
  useEffect(() => { const h = window.location.hash.slice(1); if (h) setTimeout(() => document.getElementById(h)?.scrollIntoView({ block: 'start' }), 150); }, []);
  useEffect(() => { document.body.style.overflow = open ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [open]);
  const close = () => setOpen(false);
  return (
    <header className={`st-nav ${scrolled ? 'scrolled' : ''}`}>
      <a href="#main" className="st-skip">Skip to content</a>
      <div className="st-wrap st-nav-in">
        <Link to="/" aria-label="Corpus360Lite home" onClick={close}><LxBrand /></Link>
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

export function LxFooter() {
  const year = new Date().getFullYear();
  const help = (e: React.MouseEvent) => { e.preventDefault(); openHelpDesk(); };
  return (
    <footer className="st-foot">
      <div className="st-wrap st-foot-grid">
        <div className="st-foot-brand">
          <LxBrand dark />
          <p>All-in-one business management: billing, POS, inventory, purchases, biometric attendance, staff and reports in one connected platform.</p>
          <div className="st-apps"><AppDownloads variant="footer" /></div>
        </div>
        <div><h4>Product</h4><Link to="/#billing">Smart billing</Link><Link to="/#pos">Point of sale</Link><Link to="/#inventory">Inventory</Link><Link to="/#attendance">Biometric attendance</Link><Link to="/#analytics">Analytics</Link><Link to="/pricing">Pricing</Link></div>
        <div><h4>Industries</h4><Link to="/#industries">Retail</Link><Link to="/#industries">Supermarkets</Link><Link to="/#industries">Restaurants</Link><Link to="/#industries">Wholesale &amp; distribution</Link><Link to="/#industries">Service businesses</Link></div>
        <div><h4>Company</h4><Link to="/#security">Security</Link><a href="#" onClick={help}>Book a demo</a><a href="#" onClick={help}>Contact sales</a><Link to="/login">Login</Link><Link to="/signup">Get started</Link></div>
        <div><h4>Contact</h4><a href="#" onClick={help}><MessageCircle size={14} /> WhatsApp &amp; chat</a><a href="#" onClick={help}><Phone size={14} /> Request a call-back</a><a href="#" onClick={help}><Mail size={14} /> Email us</a></div>
      </div>
      <div className="st-wrap st-foot-bottom">
        <span>© {year} Corpus360 Lite. All rights reserved.</span>
        <span className="st-foot-legal"><Link to="/privacy">Privacy policy</Link><Link to="/terms">Terms and conditions</Link><Link to="/delete-account">Delete account</Link></span>
      </div>
    </footer>
  );
}

import { openHelpDesk } from '@/components/PublicHelp';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, BarChart3, Boxes, Briefcase, Building2, Check, ClipboardList, DatabaseBackup, Fingerprint, History, KeyRound, LayoutDashboard,
  Lock, Network, Receipt, ScanLine, ShieldCheck, ShoppingBag, ShoppingCart, Store, Truck, Users, UtensilsCrossed, Zap, type LucideIcon,
} from 'lucide-react';
import { AppDownloads } from '@/components/AppDownloads';
import { LxFooter, LxHeader } from './LandingChrome';
import { Analytics, Attendance, EmployeesMock, InventoryMock, InvoiceMock, Restaurant, RetailPos, Supermarket } from '@/components/site/ShowcaseScenes';
import '@/styles/site.css';

/*
 * The public website. One platform shown across five real business situations (the "same model, different
 * outfits" idea): retail POS, restaurant, supermarket, biometric attendance and analytics, then each capability
 * in depth. Mock-ups are drawn in HTML from the brand tokens and are marked as sample data; every button goes to a
 * real page (sign up, sign in, the sales help desk, pricing, app downloads).
 */

const SCENES = [
  { key: 'retail', label: 'Retail store', icon: ShoppingBag, line: 'Scan, bill and take payment at the counter.' },
  { key: 'restaurant', label: 'Restaurant', icon: UtensilsCrossed, line: 'Table orders become GST invoices in a tap.' },
  { key: 'super', label: 'Supermarket', icon: ScanLine, line: 'Barcode checkout that updates stock instantly.' },
  { key: 'staff', label: 'Attendance', icon: Fingerprint, line: 'Thumb-scanner punch in and out, with the day’s register.' },
  { key: 'insights', label: 'Analytics', icon: BarChart3, line: 'Revenue, invoices and stock on one dashboard.' },
] as const;
const SCENE_MS = 5200;

const VALUES: Array<{ icon: LucideIcon; title: string; text: string }> = [
  { icon: Zap, title: 'Faster billing', text: 'GST invoices and counter bills in seconds, with barcode, voice or touch.' },
  { icon: Boxes, title: 'Connected inventory', text: 'Every sale and purchase moves stock across shops and godowns.' },
  { icon: Fingerprint, title: 'Simplified attendance', text: 'Thumb scanner, phone check-in or by hand, all in one register.' },
  { icon: BarChart3, title: 'Better visibility', text: 'Sales, dues, stock and staff hours at a glance, from anywhere.' },
  { icon: LayoutDashboard, title: 'Centralised management', text: 'Branches, businesses, staff and roles from a single login.' },
];

const SHOWCASE: Array<{ id: string; eyebrow: string; icon: LucideIcon; title: string; text: string; points: string[]; mock: React.ReactNode; cta: string }> = [
  { id: 'billing', eyebrow: 'Smart billing', icon: Receipt, title: 'Invoices that fill themselves in.', text: 'GST invoices, quotes, credit notes and challans with automatic CGST, SGST and IGST.', points: ['HSN, tax rate and place of supply handled for you', 'Share on WhatsApp with a UPI QR and payment link', 'Print A4, A5 or thermal, or send as PDF'], mock: <InvoiceMock />, cta: 'Explore billing' },
  { id: 'pos', eyebrow: 'Point of sale', icon: ShoppingCart, title: 'A counter that keeps up with the rush.', text: 'Barcode scanner, camera or voice; split payments; hold a bill and serve the next customer.', points: ['Works when the internet drops; syncs later', 'Cash, UPI, card or split on one bill', 'Thermal receipts and weighing-scale support'], mock: <RetailPos step={4} />, cta: 'Explore POS' },
  { id: 'attendance', eyebrow: 'Biometric attendance', icon: Fingerprint, title: 'Thumb in. Thumb out. Done.', text: 'A USB fingerprint scanner on a shop PC becomes an attendance kiosk; staff can also check in from their phone.', points: ['Punch in / out with the thumb scanner or phone fingerprint', 'Owner gets an SMS for every punch (optional)', 'Daily register and monthly hours report'], mock: <Attendance />, cta: 'Explore attendance' },
  { id: 'inventory', eyebrow: 'Inventory management', icon: Boxes, title: 'Know what you have. Everywhere.', text: 'Stock by shop and godown, batches and expiry, transfers and smart reorder.', points: ['Low-stock and expiry alerts', 'Suggested purchase orders from real sales', 'Barcode labels printed at their exact size'], mock: <InventoryMock />, cta: 'Explore inventory' },
  { id: 'employees', eyebrow: 'Employee management', icon: Users, title: 'Your team, organised.', text: 'Staff logins with roles, attendance history and hours, field visits and targets.', points: ['Owner, manager, accountant and sales roles', 'Attendance history with method and location', 'Monthly report exported to Excel or PDF'], mock: <EmployeesMock />, cta: 'Explore employees' },
  { id: 'analytics', eyebrow: 'Business analytics', icon: BarChart3, title: 'Decisions on today’s numbers.', text: 'Profit and loss, GST returns, sales by item and customer, and an AI morning plan.', points: ['GSTR-1, GSTR-3B, P&L and balance sheet', 'Bill-wise profit and dues ageing', 'Ask questions about your business in plain words'], mock: <Analytics />, cta: 'Explore analytics' },
];

const INDUSTRIES: Array<{ icon: LucideIcon; title: string; text: string; tags: string[] }> = [
  { icon: Store, title: 'Retail', text: 'Garments, footwear, electronics, mobiles and general stores.', tags: ['POS', 'Barcode labels', 'Offers'] },
  { icon: ShoppingCart, title: 'Supermarkets', text: 'High-volume counters, weighed items, batches and expiry.', tags: ['Fast checkout', 'Scale', 'Reorder'] },
  { icon: UtensilsCrossed, title: 'Restaurants', text: 'Counter billing, GST invoices and day-end reports.', tags: ['Quick bills', 'GST', 'Reports'] },
  { icon: Truck, title: 'Wholesale & distribution', text: 'Price levels, credit, challans and field sales teams.', tags: ['Challans', 'Dues', 'Field team'] },
  { icon: Briefcase, title: 'Service businesses', text: 'Service items, recurring invoices and payment reminders.', tags: ['Recurring', 'Reminders', 'UPI'] },
  { icon: Building2, title: 'Growing enterprises', text: 'Many branches, godowns and businesses under one owner.', tags: ['Branches', 'Transfers', 'Roles'] },
];

const SECURITY: Array<{ icon: LucideIcon; title: string; text: string }> = [
  { icon: KeyRound, title: 'Secure sign-in', text: 'Hashed passwords, Google sign-in, mobile OTP and lock-out after repeated failed attempts.' },
  { icon: Users, title: 'Role-based access', text: 'Owners decide what managers, accountants and sales staff can see and change.' },
  { icon: History, title: 'Audit history', text: 'Who created, changed or deleted what, and when, for every record.' },
  { icon: DatabaseBackup, title: 'Daily backups', text: 'The database is backed up every day, and records are never lost when a device fails.' },
  { icon: Lock, title: 'Encrypted connections', text: 'All traffic is HTTPS; sessions use secure cookies or device tokens.' },
  { icon: ShieldCheck, title: 'Separate business data', text: 'Each business’s records are kept apart in the database, so one can never see another’s.' },
];

/** Adds .in to elements as they scroll into view (once). Respects reduced motion via CSS. */
function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll('.st .reveal');
    if (!('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return; }
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
}

function HeroShowcase() {
  const [i, setI] = useState(0);
  const [held, setHeld] = useState(false);
  const [posStep, setPosStep] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  useEffect(() => { if (held || reduce) return; const t = setTimeout(() => setI((x) => (x + 1) % SCENES.length), SCENE_MS); return () => clearTimeout(t); }, [i, held, reduce]);
  // The retail scene builds the bill item by item, then takes the payment.
  useEffect(() => { if (i !== 0) return; setPosStep(reduce ? 4 : 1); if (reduce) return; const ts = [900, 1800, 2700].map((ms, k) => setTimeout(() => setPosStep(k + 2), ms)); return () => ts.forEach(clearTimeout); }, [i, reduce]);
  const s = SCENES[i]!;
  return (
    <div className="st-show" ref={box}>
      <div className="st-stage" aria-live="polite">
        <div className={`st-scene ${i === 0 ? 'on' : ''}`} aria-hidden={i !== 0}><RetailPos step={posStep} /></div>
        <div className={`st-scene ${i === 1 ? 'on' : ''}`} aria-hidden={i !== 1}><Restaurant /></div>
        <div className={`st-scene ${i === 2 ? 'on' : ''}`} aria-hidden={i !== 2}><Supermarket /></div>
        <div className={`st-scene ${i === 3 ? 'on' : ''}`} aria-hidden={i !== 3}><Attendance /></div>
        <div className={`st-scene ${i === 4 ? 'on' : ''}`} aria-hidden={i !== 4}><Analytics /></div>
        <div className="st-float f1" aria-hidden="true"><span className="st-fic"><Check size={13} /></span><div><b>Payment received</b><small>UPI · ₹3,096</small></div></div>
        <div className="st-float f2" aria-hidden="true"><span className="st-fic warn"><Boxes size={13} /></span><div><b>Low stock</b><small>Sunflower Oil 1 L · 14 left</small></div></div>
        <div className="st-float f3" aria-hidden="true"><span className="st-fic"><Fingerprint size={13} /></span><div><b>Priya punched in</b><small>09:02 AM · Counter 1</small></div></div>
      </div>
      <div className="st-scenes" role="tablist" aria-label="See it in different businesses">
        {SCENES.map((x, k) => (
          <button key={x.key} type="button" role="tab" aria-selected={k === i} className={k === i ? 'on' : ''} onClick={() => { setI(k); setHeld(true); }}>
            <x.icon size={15} /> <span>{x.label}</span>{k === i && !held && !reduce && <i className="st-prog" key={i} />}
          </button>
        ))}
      </div>
      <p className="st-scene-line">{s.line}</p>
    </div>
  );
}

export default function Landing() {
  useReveal();
  useEffect(() => { document.title = 'Corpus360Lite — All-in-one business management: billing, POS, inventory & attendance'; }, []);
  return (
    <div className="st">
      <LxHeader />
      <main id="main">
        {/* 2. Hero */}
        <section className="st-hero">
          <div className="st-wrap st-hero-grid">
            <div className="st-hero-copy">
              <span className="st-eyebrow">All-in-one business management</span>
              <h1>Run your entire business. <span>From one platform.</span></h1>
              <p className="st-lead">Manage billing, payments, inventory, employees and business operations with one intelligent business management platform.</p>
              <div className="st-ctas">
                <Link to="/signup" className="st-btn st-btn-primary st-btn-lg">Start your business journey <ArrowRight size={18} /></Link>
                <a href="#platform" className="st-btn st-btn-secondary st-btn-lg">Explore the platform</a>
              </div>
              <ul className="st-assure">
                <li><ShieldCheck size={15} /> Secure business management</li>
                <li><Network size={15} /> Connected operations</li>
                <li><BarChart3 size={15} /> Real-time insights</li>
              </ul>
              <div className="st-apps"><AppDownloads variant="hero" /></div>
            </div>
            <HeroShowcase />
          </div>
        </section>

        {/* 3. Value */}
        <section className="st-sec" id="platform">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">One platform. Every part of your business.</span><h2>Everything your business needs. Connected.</h2><p>Billing, POS, attendance, staff, inventory, purchases, customers, suppliers and reports share the same data, so nothing is typed twice.</p></div>
            <div className="st-values">
              {VALUES.map((v, k) => <div key={v.title} className="st-value reveal" style={{ transitionDelay: `${k * 60}ms` }}><span className="st-ic"><v.icon size={20} /></span><h3>{v.title}</h3><p>{v.text}</p></div>)}
            </div>
          </div>
        </section>

        {/* 4. Product showcase */}
        <section className="st-sec st-grey" id="features">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Product</span><h2>Powerful tools. One connected platform.</h2><p>Each module works on its own and better together.</p></div>
            {SHOWCASE.map((f, k) => (
              <div key={f.id} id={f.id} className={`st-feature ${k % 2 ? 'flip' : ''}`}>
                <div className="st-feature-copy reveal">
                  <span className="st-tag"><f.icon size={14} /> {f.eyebrow}</span>
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                  <ul className="st-checks">{f.points.map((p) => <li key={p}><Check size={15} /> {p}</li>)}</ul>
                  <Link to="/signup" className="st-link">{f.cta} <ArrowRight size={15} /></Link>
                </div>
                <div className="st-feature-mock reveal">{f.mock}</div>
              </div>
            ))}
          </div>
        </section>

        {/* 5. Industries */}
        <section className="st-sec" id="industries">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Industries</span><h2>One platform. Every kind of business.</h2><p>Set up for your trade in minutes: the right item fields, invoice fields and add-ons switch on for you.</p></div>
            <div className="st-inds">
              {INDUSTRIES.map((d, k) => (
                <Link key={d.title} to="/signup" className="st-ind reveal" style={{ transitionDelay: `${(k % 3) * 60}ms` }}>
                  <span className="st-ic"><d.icon size={20} /></span>
                  <h3>{d.title}</h3><p>{d.text}</p>
                  <div className="st-ind-tags">{d.tags.map((t) => <span key={t}>{t}</span>)}</div>
                  <span className="st-link">Set up my business <ArrowRight size={14} /></span>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* 6. How it works */}
        <section className="st-sec st-grey" id="how">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">How it works</span><h2>From sign-up to first bill in minutes.</h2></div>
            <ol className="st-steps">
              {[[Building2, 'Set up your business', 'Sign up with email, Google or your mobile number; add your GSTIN, logo and items.'], [Network, 'Connect your operations', 'Add counters, staff, the thumb scanner, branches and godowns as you need them.'], [LayoutDashboard, 'Manage everything from one dashboard', 'Bill, track stock, see attendance and read your reports from any device.']].map(([Icon, h, p], k) => {
                const I = Icon as LucideIcon;
                return <li key={h as string} className="st-step reveal" style={{ transitionDelay: `${k * 90}ms` }}><span className="st-step-n">{k + 1}</span><span className="st-ic"><I size={20} /></span><h3>{h as string}</h3><p>{p as string}</p></li>;
              })}
            </ol>
          </div>
        </section>

        {/* 7. Dashboard preview */}
        <section className="st-sec" id="dashboard">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Dashboard</span><h2>Your whole business on one screen.</h2><p>The figures below are sample data, shown to illustrate the dashboard.</p></div>
            <div className="st-dash reveal" aria-label="Dashboard preview with sample data">
              <div className="mk-bar"><span className="mk-dots"><i /><i /><i /></span><span className="mk-title"><LayoutDashboard size={13} /> Dashboard · Sunrise Traders</span><span className="mk-sample">Sample data</span></div>
              <div className="st-dash-kpis">
                {[['Total sales (month)', '₹12,84,560', '▲ 18%'], ['Revenue collected', '₹10,92,300', '▲ 11%'], ['Invoices', '1,482', '▲ 9%'], ['Stock value', '₹6,42,300', '23 low'], ['Attendance today', '18 / 21', '2 late']].map(([l, v, d]) => <div key={l}><small>{l}</small><b>{v}</b><em>{d}</em></div>)}
              </div>
              <div className="st-dash-grid">
                <div className="st-dash-card"><div className="st-dash-h"><b>Sales analytics</b><small>Last 12 months</small></div>
                  <svg viewBox="0 0 600 200" className="st-line" preserveAspectRatio="none" aria-hidden="true">
                    {[40, 80, 120, 160].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} />)}
                    <path className="area" d="M0 160 L55 150 L110 140 L165 146 L220 120 L275 126 L330 100 L385 104 L440 80 L495 86 L550 60 L600 52 L600 200 L0 200Z" />
                    <path className="ln" d="M0 160 L55 150 L110 140 L165 146 L220 120 L275 126 L330 100 L385 104 L440 80 L495 86 L550 60 L600 52" />
                    <path className="ln2" d="M0 176 L55 170 L110 166 L165 168 L220 152 L275 156 L330 140 L385 142 L440 128 L495 132 L550 118 L600 112" />
                  </svg>
                  <div className="st-legend"><span><i className="a" /> Sales</span><span><i className="b" /> Purchases</span></div>
                </div>
                <div className="st-dash-card"><div className="st-dash-h"><b>Recent transactions</b></div>
                  {[['INV-0214', 'Nila Textiles', '₹9,334', 'Paid'], ['INV-0213', 'Walk-in', '₹1,360', 'Paid'], ['PUR-0088', 'Sharma Traders', '₹68,880', 'Due'], ['INV-0212', 'BrightPath Academy', '₹6,489', 'Overdue'], ['INV-0211', 'Table 3', '₹840', 'Paid']].map(([n, c, a, s]) => (
                    <div key={n} className="st-tx"><span><b>{n}</b><small>{c}</small></span><span><b>{a}</b><i className={`mk-tag ${s === 'Paid' ? 'in' : s === 'Due' ? 'late' : 'absent'}`}>{s}</i></span></div>
                  ))}
                </div>
                <div className="st-dash-card"><div className="st-dash-h"><b>Inventory levels</b></div>
                  {[['Rice & grains', 82], ['Oil & ghee', 34], ['Pulses', 61], ['Beverages', 18]].map(([n, v]) => <div key={n as string} className="st-meter"><span>{n}</span><div><i style={{ width: `${v}%` }} className={(v as number) < 25 ? 'low' : ''} /></div><b>{v}%</b></div>)}
                </div>
                <div className="st-dash-card"><div className="st-dash-h"><b>Employee attendance</b><small>Today</small></div>
                  <div className="st-att"><div><b>18</b><small>Present</small></div><div><b>2</b><small>Late</small></div><div><b>1</b><small>Absent</small></div></div>
                  <div className="mk-month" aria-hidden="true">{Array.from({ length: 28 }, (_, k) => <span key={k} className={k % 7 === 6 ? 'off' : k === 9 ? 'abs' : ''} />)}</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 8. Security */}
        <section className="st-sec st-grey" id="security">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Security & reliability</span><h2>Your business data deserves serious protection.</h2><p>What is built in today, without extra cost.</p></div>
            <div className="st-secgrid">{SECURITY.map((x, k) => <div key={x.title} className="st-secitem reveal" style={{ transitionDelay: `${(k % 3) * 60}ms` }}><span className="st-ic"><x.icon size={20} /></span><div><h3>{x.title}</h3><p>{x.text}</p></div></div>)}</div>
          </div>
        </section>

        {/* 9. CTA */}
        <section className="st-cta">
          <div className="st-wrap st-cta-in reveal">
            <div><h2>Ready to manage your business smarter?</h2><p>Bring billing, inventory, attendance and business operations together in one platform.</p></div>
            <div className="st-ctas">
              <Link to="/signup" className="st-btn st-btn-primary st-btn-lg">Get started <ArrowRight size={18} /></Link>
              <button type="button" className="st-btn st-btn-ondark st-btn-lg" onClick={openHelpDesk}><ClipboardList size={17} /> Book a demo</button>
            </div>
          </div>
        </section>
      </main>
      <LxFooter />
    </div>
  );
}

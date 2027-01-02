import { openHelpDesk } from '@/components/PublicHelp';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, BarChart3, Boxes, Briefcase, Building2, Check, ClipboardList, DatabaseBackup, Fingerprint, History, KeyRound, LayoutDashboard, Printer,
  Award, Landmark, Lock, Network, Receipt, Smartphone, Sparkles, TrendingUp, ScanLine, ShieldCheck, ShoppingBag, ShoppingCart, Store, Truck, Users, UtensilsCrossed, Zap, type LucideIcon,
} from 'lucide-react';
import { AppDownloads } from '@/components/AppDownloads';
import { BrandMark } from '@/components/Logo';
import { LxFooter, LxHeader } from './LandingChrome';
import { Analytics, Attendance, Restaurant, RetailPos, Supermarket } from '@/components/site/ShowcaseScenes';
import BiometricKit from '@/components/site/BiometricKit';
import { MODULE_ART } from '@/components/site/ModuleArt';
import Stage3D from '@/components/site/Stage3D';
import { trackTree } from '@/lib/scroll3d';
import '@/styles/site.css';

/*
 * The public website. One platform shown across five real business situations (the "same model, different
 * outfits" idea): retail POS, restaurant, supermarket, biometric attendance and analytics, then each capability
 * in depth. Mock-ups are drawn in HTML from the brand tokens and are marked as sample data; every button goes to a
 * real page (sign up, sign in, the sales help desk, pricing, app downloads).
 */

const SCENES = [
  { key: 'retail', label: 'Retail store', icon: ShoppingBag, line: 'Scan, bill and take payment at the counter.' },
  { key: 'restaurant', label: 'Restaurant', icon: UtensilsCrossed, line: 'Counter billing with GST, printed in seconds.' },
  { key: 'super', label: 'Supermarket', icon: ScanLine, line: 'Barcode checkout that updates stock instantly.' },
  { key: 'staff', label: 'Attendance', icon: Fingerprint, line: 'Thumb-scanner punch in and out, with the day’s register.' },
  { key: 'insights', label: 'Analytics', icon: BarChart3, line: 'Revenue, invoices and stock on one dashboard.' },
] as const;
const SCENE_MS = 5200;

/* Approved company copy ("Corpus360 Lite – Public Introduction Points"). */
const PILLARS: Array<{ id: string; icon: LucideIcon; title: string; points: string[] }> = [
  { id: 'bill-faster', icon: Zap, title: 'Bill Faster', points: ['As easy to use as your smartphone. Anyone can learn it in minutes.', 'Scan a product and the bill is ready in seconds.'] },
  { id: 'stock-smarter', icon: Boxes, title: 'Stock Smarter', points: ['Artificial intelligence (AI) manages your stock for you (AI add-on).', 'Take a photo of the purchase bill printout. Your stock is updated.', 'Know what’s selling fast and what isn’t moving.', 'Get alerts before an item runs out, so you never lose a sale.', 'Avoid buying too much and blocking your money in stock.'] },
  { id: 'grow-bigger', icon: TrendingUp, title: 'Grow Bigger', points: ['See the profit and margin on every single bill, not just the total sales.', 'Know which products and which customers earn you the most.', 'An AI morning plan reads yesterday’s numbers and tells you what to do today.'] },
  { id: 'staff', icon: Fingerprint, title: 'Control Your Staff', points: ['Record your cash counter staff’s attendance.', 'Monitor counter activity online.', 'Know who is working and what is happening at each counter.'] },
  { id: 'from-home', icon: Smartphone, title: 'Run Your Shop from Home', points: ['Check today’s sales from your phone or laptop, anywhere.', 'See cash collections, stock levels and reports in real time.', 'Stay in control even when you’re not at the shop.'] },
];

const WHY: Array<{ icon: LucideIcon; title: string; text: string }> = [
  { icon: LayoutDashboard, title: 'All in one', text: 'Billing, stock, barcodes, staff and reports in one place.' },
  { icon: Sparkles, title: 'Smart', text: 'AI reorder advice, bill-wise profit and a morning plan.' },
  { icon: Check, title: 'Simple', text: 'Easy enough for anyone at your counter.' },
  { icon: Award, title: 'Built for Indian GST', text: 'CGST, SGST, IGST, HSN and GSTR returns built in.' },
];

/*
 * The nine modules, each with an object of its own (src/components/site/ModuleArt.tsx). The art is not
 * decoration: invoices are paper on a stack, inventory is boxes with sides, the till is a till. A reader
 * scrolling past should be able to tell which module a row is about before reading the heading.
 */
const SHOWCASE: Array<{ id: string; eyebrow: string; icon: LucideIcon; title: string; text: string; points: string[]; art: keyof typeof MODULE_ART; cta: string }> = [
  { id: 'billing', eyebrow: 'Smart billing', icon: Receipt, title: 'Invoices that fill themselves in.', text: 'GST invoices, quotes, credit notes and challans with automatic CGST, SGST and IGST.', points: ['HSN, tax rate and place of supply handled for you', 'Share on WhatsApp with a UPI QR and payment link', 'Print A4, A5 or thermal, or send as PDF'], art: 'invoicing', cta: 'Explore billing' },
  { id: 'accounting', eyebrow: 'Accounting', icon: Landmark, title: 'Books that keep themselves.', text: 'Every bill, receipt and payment posts itself, so the ledgers are written by the time you look.', points: ['Journal, ledgers and trial balance that ties', 'P&L and balance sheet on demand', 'Tally export when your accountant asks'], art: 'accounting', cta: 'Explore accounting' },
  { id: 'sales', eyebrow: 'Sales', icon: TrendingUp, title: 'Quote, order, invoice — one thread.', text: 'A quote becomes an order and an order becomes an invoice, carrying its items and prices with it.', points: ['Quotes, sales orders and delivery challans', 'Price levels per customer', 'Dues, reminders and part payments'], art: 'sales', cta: 'Explore sales' },
  { id: 'purchases', eyebrow: 'Purchases', icon: Truck, title: 'Know what is coming in.', text: 'Purchase orders, supplier bills and expenses, matched against what actually arrived.', points: ['Suggested orders from real sales', 'Supplier dues and ageing', 'Expenses against the right account'], art: 'purchases', cta: 'Explore purchases' },
  { id: 'inventory', eyebrow: 'Inventory management', icon: Boxes, title: 'Know what you have. Everywhere.', text: 'Stock by shop and godown, batches and expiry, transfers and smart reorder.', points: ['Low-stock and expiry alerts', 'Suggested purchase orders from real sales', 'Barcode labels printed at their exact size'], art: 'inventory', cta: 'Explore inventory' },
  { id: 'pos', eyebrow: 'Point of sale', icon: ShoppingCart, title: 'A counter that keeps up with the rush.', text: 'Barcode scanner, camera or voice; split payments; hold a bill and serve the next customer.', points: ['Works when the internet drops; syncs later', 'Cash, UPI, card or split on one bill', 'Thermal receipts and weighing-scale support'], art: 'pos', cta: 'Explore POS' },
  { id: 'attendance', eyebrow: 'Biometric attendance', icon: Fingerprint, title: 'Thumb in. Thumb out. Done.', text: 'Integrate a biometric attendance system at an affordable cost: one USB fingerprint scanner on the shop PC, and the whole team punches on it.', points: ['A finger says who it is — nobody can mark anybody else in', 'Several staff queue at one reader, one after another', 'No monthly charge per employee and no charge per punch', 'Daily register, monthly hours and optional SMS on every punch'], art: 'attendance', cta: 'Explore attendance' },
  { id: 'employees', eyebrow: 'Staff & HR', icon: Users, title: 'Your team, organised.', text: 'Staff logins with roles, attendance history and hours, field visits and targets.', points: ['Owner, manager, accountant and sales roles', 'Attendance history with method and location', 'Monthly report exported to Excel or PDF'], art: 'hr', cta: 'Explore employees' },
  { id: 'analytics', eyebrow: 'Reports & analytics', icon: BarChart3, title: 'Decisions on today\u2019s numbers.', text: 'Profit and loss, GST returns, sales by item and customer, and an AI morning plan.', points: ['GSTR-1, GSTR-3B, P&L and balance sheet', 'Bill-wise profit and dues ageing', 'Ask questions about your business in plain words'], art: 'reports', cta: 'Explore analytics' },
];

const INDUSTRIES: Array<{ icon: LucideIcon; title: string; text: string; tags: string[] }> = [
  { icon: Store, title: 'Retail', text: 'Garments, footwear, electronics, mobiles and general stores.', tags: ['POS', 'Barcode labels', 'Offers'] },
  { icon: ShoppingCart, title: 'Supermarkets', text: 'High-volume counters, weighed items, batches and expiry.', tags: ['Fast checkout', 'Scale', 'Reorder'] },
  { icon: UtensilsCrossed, title: 'Restaurants', text: 'Counter billing, GST invoices and day-end reports.', tags: ['Quick bills', 'GST', 'Reports'] },
  { icon: Truck, title: 'Wholesale & distribution', text: 'Price levels, credit, challans and field sales teams.', tags: ['Challans', 'Dues', 'Field team'] },
  { icon: Briefcase, title: 'Service businesses', text: 'Service items, recurring invoices and payment reminders.', tags: ['Recurring', 'Reminders', 'UPI'] },
  { icon: Building2, title: 'Growing enterprises', text: 'Many branches, godowns and businesses under one owner.', tags: ['Branches', 'Transfers', 'Roles'] },
];

/**
 * Everything the product actually ships, grouped the way the app's own menu is grouped. Every line here was checked
 * against a real page in the app; nothing is listed that a shop cannot open today.
 *
 * Core billing is on every plan. The rest are paid add-ons, and each one is marked, because the pricing page sells
 * them separately: a reader should never find out at the checkout that a line here costs extra. The marks follow
 * shared/features.ts, so they stay true to what the app actually charges for.
 */
type Inc = string | { t: string; addon: true };
/** A line that is a paid add-on rather than part of the core plan. */
const ax = (t: string): { t: string; addon: true } => ({ t, addon: true });
const INCLUDED: Array<{ icon: LucideIcon; title: string; addon?: boolean; items: Inc[] }> = [
  { icon: Receipt, title: 'Billing & sales', items: ['GST invoices with CGST, SGST and IGST', 'POS counter with barcode, camera and voice', 'Credit notes', 'Payments received, part payments and dues', ax('Quotes, sales orders and delivery challans'), ax('Recurring invoices'), ax('Offers and loyalty points')] },
  { icon: Boxes, title: 'Stock & inventory', items: ['Items with HSN, tax rate and price tiers', 'Stock levels and low-stock alerts', 'Batches, expiry and loose or weighed items', 'Adjustments and stock summary', 'Barcode labels at their exact size', ax('More than one godown, with transfer notes'), ax('Stock counts and smart reorder suggestions')] },
  { icon: Truck, title: 'Purchases', addon: true, items: ['Vendors and vendor dues', 'Purchase orders and purchase bills', 'A photo of the purchase bill fills in the items', 'Purchase payments', 'Expenses'] },
  { icon: Fingerprint, title: 'Staff & attendance', items: ['Thumb-scanner kiosk on a shop PC', 'Phone fingerprint and location check-in', 'Daily register and monthly hours', 'Roles and permissions for every login', 'Shifts, holidays and leave', ax('Field visits, targets and the team board')] },
  { icon: ClipboardList, title: 'Accounting', addon: true, items: ['Chart of accounts and journals', 'Ledger and banking', 'Profit & loss, balance sheet and trial balance', ax('Export to Tally')] },
  { icon: BarChart3, title: 'Reports & GST', items: ['GSTR-1 and GSTR-3B', 'Bill-wise profit and margin', 'Dues ageing', 'Sales by item, customer and branch', 'Every report as PDF, Excel or CSV', ax('Ask about your business in plain words')] },
  { icon: Users, title: 'HR & people', addon: true, items: ['Employee records and documents', 'Time sheets', 'Onboarding and exit', 'Performance reviews', 'Letters and salary claims'] },
  { icon: Landmark, title: 'Microfinance', addon: true, items: ['Borrowers and loan accounts', 'A collector’s daily sheet', 'Repayment schedules and receipts', 'What is overdue, by collector'] },
  { icon: Smartphone, title: 'Run it anywhere', items: ['Web browser, Android app and Windows app', 'Billing keeps working when the internet drops', 'Share bills on WhatsApp, SMS or email', 'Audit history of every change', 'Daily backups', ax('More businesses and branches under one owner')] },
];

const SECURITY: Array<{ icon: LucideIcon; title: string; text: string }> = [
  { icon: KeyRound, title: 'Secure sign-in', text: 'Hashed passwords, Google sign-in, mobile OTP and lock-out after repeated failed attempts.' },
  { icon: Users, title: 'Role-based access', text: 'Owners decide what managers, accountants and sales staff can see and change.' },
  { icon: History, title: 'Audit history', text: 'Who created, changed or deleted what, and when, for every record.' },
  { icon: DatabaseBackup, title: 'Daily backups', text: 'The database is backed up every day.' },
  { icon: Lock, title: 'Encrypted connections', text: 'All traffic is HTTPS; sessions use secure cookies or device tokens.' },
  { icon: ShieldCheck, title: 'Separate business data', text: 'Each business’s records are kept separate and protected.' },
];

const FAQ: Array<{ id?: string; q: string; a: React.ReactNode }> = [
  { q: 'What is Corpus360 Lite?', a: <p>One simple billing software that handles your billing, stock, staff and warehouses. Made for shop owners and small and medium businesses.</p> },
  { q: 'Do I need to install anything?', a: <p>No. It works in your web browser on a laptop or PC. There is also an Android app and a Windows app; the download buttons are at the top of this page.</p> },
  { q: 'What if the internet goes down?', a: <p>The counter keeps billing. Bills made offline are kept on the device and sent automatically when the internet is back.</p> },
  { id: 'faq-printer', q: 'How do I set up my thermal receipt printer?', a: <ol><li>Install the printer’s Windows driver and connect the printer.</li><li>Sign in, open <strong>Settings → Print settings → Thermal receipt</strong>, choose your roll size (58 mm / 2 inch or 80 mm / 3 inch) and a bill design.</li><li>Print a sample bill. In the print box choose your printer once, set the paper to the same roll size, margins to <em>None</em> and scale to <em>Default</em>.</li><li>If the receipt prints tiny, set the paper size in the printer’s Windows <em>Printing preferences</em> to the roll size.</li></ol> },
  { id: 'faq-printer-phone', q: 'Can I print receipts from my phone?', a: <p>Yes, with the Android app and a Bluetooth receipt printer. Pair the printer once in the phone’s Bluetooth settings, then choose it in the app’s print settings and print a test slip. Receipts then print straight away.</p> },
  { id: 'faq-labels', q: 'How do I print barcode labels?', a: <p>Open <strong>Items → Barcode labels</strong>, pick your label roll (for example 50 × 25 mm, or 2-up 38 × 25 mm) and print. Labels print at their exact size; if they sit off the label, print the calibration sheet and adjust the offsets once.</p> },
  { q: 'Can my staff use it?', a: <p>Yes. Give each staff member their own login. The owner decides what managers, accountants and sales staff can see and change, and every change is recorded.</p> },
  { q: 'How does staff attendance work?', a: <p>Connect a USB fingerprint scanner to the shop PC and open the attendance kiosk; staff punch in and out with their thumb. Staff can also check in from their phone. Optional SMS alerts for every punch (charges may apply).</p> },
  { q: 'Is my data safe?', a: <p>All traffic is encrypted, passwords are never stored in readable form, each business’s records are kept apart, and the database is backed up every day.</p> },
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
  const page = useRef<HTMLDivElement>(null);
  // One observer drives every data-d-* element on the page, including the ones further down that React has
  // not rendered yet (src/lib/scroll3d.ts).
  useEffect(() => (page.current ? trackTree(page.current) : undefined), []);
  useEffect(() => { document.title = 'Corpus360 Lite — Bill Faster. Stock Smarter. Grow Bigger.'; }, []);
  return (
    <div className="st" ref={page}>
      <LxHeader />
      <main id="main">
        {/* 2. Hero */}
        <section className="st-hero">
          <div className="st-wrap st-hero-grid">
            <div className="st-hero-copy">
              <span className="st-eyebrow">Made in India. Built for quality and growth.</span>
              <h1>Bill Faster. Stock Smarter. <span>Grow Bigger.</span></h1>
              <p className="st-lead">One simple billing software that handles your billing, stock, staff and warehouses. Made for shop owners and small and medium businesses.</p>
              <div className="st-ctas">
                <Link to="/signup" className="st-btn st-btn-primary st-btn-lg">Get started <ArrowRight size={18} /></Link>
                <a href="#what-is" className="st-btn st-btn-secondary st-btn-lg">See what it does</a>
              </div>
              <ul className="st-assure">
                <li><LayoutDashboard size={15} /> All in one</li>
                <li><Sparkles size={15} /> AI-powered stock</li>
                <li><Check size={15} /> Simple for anyone</li>
              </ul>
              <div className="st-apps"><AppDownloads variant="hero" /></div>
            </div>
            <Stage3D className="st-hero-stage" />
          </div>
        </section>

        {/* 3. What is Corpus360 Lite? */}
        <section className="st-sec st-deep" id="what-is">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">What is Corpus360 Lite?</span><h2>One simple billing software for your <span className="st-hl">whole shop</span>.</h2><p>It handles your billing, stock, staff and warehouses. Made for shop owners and small and medium businesses.</p></div>
            <div className="st-pillars">
              {PILLARS.map((v, k) => (
                <div key={v.id} id={v.id} className="st-pillar st-lift reveal" style={{ transitionDelay: `${(k % 3) * 60}ms` }}>
                  <span className="st-ic"><v.icon size={20} /></span>
                  <h3>{v.title}</h3>
                  <ul className="st-checks">{v.points.map((p) => <li key={p}><Check size={15} /> {p}</li>)}</ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Why choose */}
        <section className="st-sec st-grey st-deep" id="why">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Why choose us</span><h2>Why Choose <span className="st-hl">Corpus360 Lite</span>?</h2></div>
            <div className="st-values st-why">
              {WHY.map((v, k) => <div key={v.title} className="st-value st-lift reveal" style={{ transitionDelay: `${k * 60}ms` }}><span className="st-ic"><v.icon size={20} /></span><h3>{v.title}</h3><p>{v.text}</p></div>)}
            </div>
          </div>
        </section>

        {/* 4. Product showcase */}
        <section className="st-sec st-3d" id="features">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Product</span><h2>Powerful tools. <span className="st-hl">One connected platform.</span></h2><p>Each module works on its own and better together.</p></div>
            {SHOWCASE.map((f, k) => (
              <div key={f.id} id={f.id} className={`st-feature ${k % 2 ? 'flip' : ''}`}>
                <div className="st-feature-copy reveal">
                  <span className="st-tag"><f.icon size={14} /> {f.eyebrow}</span>
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                  <ul className="st-checks">{f.points.map((p) => <li key={p}><Check size={15} /> {p}</li>)}</ul>
                  <Link to="/signup" className="st-link">{f.cta} <ArrowRight size={15} /></Link>
                </div>
                <div className="st-feature-art" data-d-present style={{ ["--d-delay" as string]: "80ms" }}>{(() => { const Art = MODULE_ART[f.art]; return <Art />; })()}</div>
              </div>
            ))}
          </div>
        </section>

        {/* What a shop actually has to buy to run biometric attendance, with photographs of the device. */}
        <BiometricKit />

        {/* Everything included */}
        <section className="st-sec st-3d st-deep" id="included">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Everything it does</span><h2>Every module, <span className="st-hl">in one place</span>.</h2><p>Each line is a page a shop can open today. Core billing is on every plan; lines marked <em>Add-on</em> are paid extras you switch on when you need them, from ₹49 a month — see <Link to="/pricing#addons">pricing</Link>.</p></div>
            <div className="st-incs">
              {INCLUDED.map((g, k) => (
                <div key={g.title} className="st-inc st-lift reveal" style={{ transitionDelay: `${(k % 3) * 60}ms` }}>
                  <span className="st-ic"><g.icon size={20} /></span>
                  <h3>{g.title}{g.addon && <em className="st-addon">Add-on</em>}</h3>
                  <ul>{g.items.map((i) => { const t = typeof i === 'string' ? i : i.t; return <li key={t}><Check size={14} /> <span>{t}{typeof i !== 'string' && !g.addon && <em className="st-addon">Add-on</em>}</span></li>; })}</ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Product showcase: the app itself, laid back in space and running. */}
        <section className="st-sec st-grey d3-showsec" id="showcase">
          <div className="st-wrap">
            <div className="st-head" data-d-rise><span className="st-eyebrow">See it running</span><h2>The same platform, <span className="st-hl">in your kind of shop</span>.</h2><p>Five real counters, each a screen the product actually draws. Pick one, or let it play.</p></div>
            <div className="d3-show" data-d-lay>
              <div className="d3-show-stack">
                {/* two panels standing behind, so the live one reads as the front of a stack */}
                <div className="d3-win-back b1" aria-hidden="true" />
                <div className="d3-win-back b2" aria-hidden="true" />
                <div className="d3-show-front" data-d-present>
                  <HeroShowcase />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Industries */}
        <section className="st-sec st-grey st-deep" id="industries">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Industries</span><h2>One platform. <span className="st-hl">Every kind of business.</span></h2><p>Set up for your trade in minutes: the right item fields, invoice fields and add-ons switch on for you.</p></div>
            <div className="st-inds">
              {INDUSTRIES.map((d, k) => (
                <Link key={d.title} to="/signup" className="st-ind st-lift reveal" style={{ transitionDelay: `${(k % 3) * 60}ms` }}>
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
        <section className="st-sec st-deep" id="how">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">How it works</span><h2>From sign-up to first bill <span className="st-hl">in minutes</span>.</h2></div>
            <ol className="st-steps">
              {[[Building2, 'Set up your business', 'Sign up with email, Google or your mobile number; add your GSTIN, logo and items.'], [Network, 'Connect your operations', 'Add counters, staff, the thumb scanner, branches and godowns as you need them.'], [LayoutDashboard, 'Manage everything from one dashboard', 'Bill, track stock, see attendance and read your reports from any device.']].map(([Icon, h, p], k) => {
                const I = Icon as LucideIcon;
                return <li key={h as string} className="st-step st-lift reveal" style={{ transitionDelay: `${k * 90}ms` }}><span className="st-step-n">{k + 1}</span><span className="st-ic"><I size={20} /></span><h3>{h as string}</h3><p>{p as string}</p></li>;
              })}
            </ol>
          </div>
        </section>

        {/* 7. Dashboard preview */}
        <section className="st-sec st-grey" id="dashboard">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Dashboard</span><h2>Your whole business on <span className="st-hl">one screen</span>.</h2><p>The figures below are sample data, shown to illustrate the dashboard.</p></div>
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
                  {[['INV-0214', 'Nila Textiles', '₹9,019.50', 'Paid'], ['INV-0213', 'Walk-in', '₹1,360', 'Paid'], ['PUR-0088', 'Sharma Traders', '₹68,880', 'Due'], ['INV-0212', 'BrightPath Academy', '₹6,489', 'Overdue'], ['INV-0211', 'Table 3', '₹840', 'Paid']].map(([n, c, a, s]) => (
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
        <section className="st-sec st-deep" id="security">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Security & reliability</span><h2>Your business data deserves <span className="st-hl">serious protection</span>.</h2><p>What is built in today, without extra cost.</p></div>
            <div className="st-secgrid">{SECURITY.map((x, k) => <div key={x.title} className="st-secitem st-lift reveal" style={{ transitionDelay: `${(k % 3) * 60}ms` }}><span className="st-ic"><x.icon size={20} /></span><div><h3>{x.title}</h3><p>{x.text}</p></div></div>)}</div>
          </div>
        </section>

        {/* Knowledge centre: FAQ and printer setup guides */}
        <section className="st-sec st-grey" id="faq">
          <div className="st-wrap">
            <div className="st-head reveal"><span className="st-eyebrow">Knowledge centre</span><h2>Frequently asked <span className="st-hl">questions</span></h2><p>Quick answers, and how to set up your printers.</p></div>
            <div className="st-faq">
              {FAQ.map((f) => (
                <details key={f.q} id={f.id} className="st-faq-item">
                  <summary>{f.id?.startsWith('faq-printer') || f.id === 'faq-labels' ? <Printer size={16} /> : null}{f.q}</summary>
                  <div className="st-faq-a">{f.a}</div>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* 9. CTA */}
        <section className="st-cta d3-close">
          <div className="st-wrap d3-close-in" data-d-rise>
            <div className="d3-close-mark d-float">
              <span className="d3-close-rings" aria-hidden="true">{[180, 300, 440, 620].map((d) => <i key={d} style={{ width: d, height: d }} />)}</span>
              <BrandMark size={62} title="Corpus360 Lite" />
            </div>
          </div>
          <div className="st-wrap st-cta-in reveal">
            <div><h2>Ready to manage your business <span className="st-hl">smarter</span>?</h2><p>Bring billing, inventory, attendance and business operations together in one platform.</p></div>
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

import { openHelpDesk } from '@/components/PublicHelp';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, BarChart3, Barcode, Check, ChevronDown, CloudUpload, Cloudy, FileText, Globe2, Headset, Lock, Mic, Play,
  RefreshCw, ShieldCheck, Smile, Sparkles, TrendingUp, Users, Wallet, X, Zap, type LucideIcon,
} from 'lucide-react';
import { AppDownloads } from '@/components/AppDownloads';
import { LxFooter, LxHeader } from './LandingChrome';
import '@/styles/landing-lx.css';

/*
 * The public landing page (Corpus360Lite design). Every button goes somewhere real: sign up, sign in, the sales
 * help desk (demo / call-back), the Pricing page, and the Android / Windows app downloads.
 */

const WHO = [
  { img: '/landing/solutions-owner.webp', title: 'For shop owners', text: 'See sales, dues and stock on one screen every morning.', cta: 'See the dashboard' },
  { img: '/landing/solutions-counter.webp', title: 'For the billing counter', text: 'Scan, bill and print — even during the evening rush.', cta: 'Try POS billing' },
  { img: '/landing/solutions-accountant.webp', title: 'For your accountant', text: 'Clean books, GST returns and exports ready to file.', cta: 'View reports' },
];

const BENEFITS: Array<{ icon: LucideIcon; title: string; short: string; more: string }> = [
  { icon: Wallet, title: 'Cost-Effective', short: 'No costly servers or heavy hardware — run everything from the cloud on devices you already own.', more: 'You pay a simple subscription and skip the upfront IT spend, annual maintenance and upgrade costs that come with on-premise software.' },
  { icon: Users, title: 'Highly Scalable', short: 'Add counters, users and outlets in minutes as your business grows — with no reinstalls.', more: 'Scale across branches and devices; your data and settings stay in sync everywhere as you expand.' },
  { icon: Zap, title: 'Faster Decision Making', short: 'Instant access to live sales, stock and dues so you can decide in the moment.', more: 'Real-time numbers at your fingertips mean you act on today’s data — whether you’re at the counter or on the move.' },
  { icon: BarChart3, title: 'Real-Time Business Reports', short: 'Keep a close eye on profit, GST and performance with always-current reports.', more: 'Every bill turns into live insight — P&L, GST summaries, top items and customer dues — ready to filter and export.' },
  { icon: RefreshCw, title: 'Smooth Cashflow Management', short: 'A clear view of day-to-day money in and out keeps your cash flow healthy.', more: 'Track receivables, payables and bank balances in one place, and send payment reminders on WhatsApp in one tap.' },
  { icon: Cloudy, title: 'Automatic Data Backup', short: 'Even if a device crashes, your data is safe — backed up to the cloud automatically.', more: 'Every bill is saved on the server as you make it, and the whole database is backed up every day.' },
  { icon: Smile, title: 'Improved Customer Experience', short: 'Fast, error-free barcode billing means shorter queues and happier customers.', more: 'Accurate pricing, instant GST invoices and bills shared on WhatsApp make every checkout quick and professional.' },
  { icon: Lock, title: 'Safe & Secure', short: 'Your business data is protected with encryption and role-based access.', more: 'Encrypted connections (HTTPS), each shop’s records kept apart, and staff logins that only see what their role allows.' },
];

const TABS: Array<{ icon: LucideIcon; label: string; img: string; title: string; points: string[] }> = [
  { icon: Zap, label: 'AI morning plan', img: '/landing/feature-1.webp', title: 'Start every day with an AI morning plan', points: ['Dues to collect, low stock and tasks — prioritised each morning', 'A plain-English plan written by AI from your live books', 'One tap to send WhatsApp payment reminders'] },
  { icon: Mic, label: 'Speak the bill', img: '/landing/feature-2.webp', title: 'Bill faster — just speak it', points: ['Call out items and quantities; the bill fills itself', 'Scan, camera or keyboard shortcuts for a fast counter', 'Cash, UPI or card — settled in seconds'] },
  { icon: RefreshCw, label: 'Smart reorder', img: '/landing/feature-3.webp', title: 'Never run out with Smart Reorder', points: ['Suggested purchase orders from real sales speed', 'Spot out-of-stock, slow stock and expiring batches at a glance', 'Set supplier lead time and order cover in one place'] },
  { icon: Sparkles, label: 'Ask AI', img: '/landing/feature-4.webp', title: 'Ask AI about your business', points: ['Ask anything about sales, dues or stock in plain language', 'Instant answers pulled from your live numbers', 'Trends, comparisons and next-step suggestions'] },
  { icon: Barcode, label: 'Barcode labels', img: '/landing/feature-5.webp', title: 'Print pixel-perfect barcode labels', points: ['Thermal labels 1 to 5 across, printed at their exact size', 'Works with common 2, 3 and 4 inch label printers', 'Bulk-print from items or a price list'] },
  { icon: FileText, label: 'GST invoice', img: '/landing/feature-6.webp', title: 'GST-compliant invoices in seconds', points: ['Automatic CGST / SGST / IGST split with HSN codes', 'Track outstanding, overdue and paid at a glance', 'Print, PDF or share on WhatsApp instantly'] },
  { icon: TrendingUp, label: 'Reports', img: '/landing/feature-7.webp', title: 'Reports your accountant will love', points: ['Profit & Loss, Balance Sheet and Cash Flow', 'Sales by customer and item, bill-wise profit and ageing', 'Filter by date and export to PDF, Excel or CSV'] },
];

const FAQ: Array<[string, string]> = [
  ['What exactly is Corpus360 Lite?', 'Corpus360 Lite is an all-in-one GST billing, POS, inventory and barcode label software for shops, wholesalers and small-to-mid businesses. Fast billing, real-time stock, GST invoices and label printing in one easy app.'],
  ['Do I need technical skills to set it up?', 'Not at all. Sign up, enter your shop details and start billing in minutes. You can import your items from Excel or a price list, and our team helps you set up for free.'],
  ['Can I try it before paying?', 'Yes. Every new shop gets a free 14-day trial of every feature, with no card needed. You can also book a free 1:1 demo with our team.'],
  ['Does it work offline if my internet goes down?', 'Yes. Billing keeps working on the counter without internet, and bills are sent automatically with their proper numbers when the connection is back.'],
  ['Which businesses is Corpus360 Lite best suited for?', 'Supermarkets, kirana and grocery stores, pharmacies, garments, footwear, hardware, mobile and electronics shops, fruits and vegetables, jewellery and distributors.'],
  ['Is Corpus360 Lite fully GST compliant?', 'Yes. GST invoices with automatic CGST, SGST and IGST, HSN/SAC codes and a rate per item, plus GSTR-1 and GSTR-3B summaries, e-invoice and e-way bill JSON for your accountant.'],
  ['Can I create different tax rates for different products?', 'Yes. Each item can have its own GST rate (0%, 5%, 12%, 18%, 28% and others), applied automatically when you bill.'],
  ['Does it support both B2B and B2C invoices?', 'Yes. B2B invoices with the customer’s GSTIN, quick B2C counter bills, credit notes, quotes and sales orders.'],
  ['Can I customise the invoice with my logo and shop details?', 'Yes. Add your logo, address, GSTIN, bank and UPI details and terms. Print on A4, A5 or thermal receipt rolls.'],
  ['How do I share invoices with my customers?', 'Print instantly, save as PDF, or share on WhatsApp with a UPI QR code and payment link, right from the billing screen.'],
  ['How does real-time inventory tracking work?', 'Every sale, purchase and return updates stock instantly, with low-stock alerts, batch and expiry tracking, and stock across shops and warehouses.'],
  ['Which label printers are supported?', 'Common 2, 3 and 4 inch thermal label printers and A4 sticker sheets. After the first print the app asks how it came out and adjusts the size for that printer.'],
  ['Can I use it on more than one device or counter?', 'Yes. Use it in any browser, on the Android app and on the Windows app; everything stays in sync. The number of logins depends on your plan.'],
  ['How safe is my business data?', 'Connections are encrypted, each shop’s records are kept apart, and the data is backed up every day. You own your data and can export it any time.'],
  ['Can I control what my staff can access?', 'Yes. Owners, managers, accountants and sales staff each get their own login, and roles decide what they can see and change.'],
  ['What kind of support do you provide?', 'Help inside the app, WhatsApp and phone support, and a free setup by our team so you can bill from day one.'],
];

function useBanner() {
  const [open, setOpen] = useState(() => { try { return sessionStorage.getItem('lx.banner') !== 'closed'; } catch { return true; } });
  return [open, () => { setOpen(false); try { sessionStorage.setItem('lx.banner', 'closed'); } catch { /* */ } }] as const;
}

export default function Landing() {
  const [banner, closeBanner] = useBanner();
  const [more, setMore] = useState<Record<string, boolean>>({});
  const [tab, setTab] = useState(0);
  const [held, setHeld] = useState(false);
  const [faqOpen, setFaqOpen] = useState(0);
  const [allFaq, setAllFaq] = useState(false);
  useEffect(() => { document.title = 'Corpus360Lite — GST Billing, POS & Inventory Software'; }, []);
  // The live preview moves to the next feature every few seconds until someone picks one.
  useEffect(() => { if (held) return; const t = setTimeout(() => setTab((x) => (x + 1) % TABS.length), 4500); return () => clearTimeout(t); }, [tab, held]);
  const t = TABS[tab]!;

  const Benefit = ({ b }: { b: typeof BENEFITS[number] }) => (
    <div className="lx-benefit">
      <div className="lx-benefit-h"><span className="lx-ic"><b.icon size={18} /></span><h3>{b.title}</h3></div>
      <p>{b.short}</p>
      {more[b.title] && <p>{b.more}</p>}
      <button type="button" className="lx-more" onClick={() => setMore((m) => ({ ...m, [b.title]: !m[b.title] }))}>{more[b.title] ? '− Read less' : '+ Read more'}</button>
    </div>
  );

  return (
    <div className="lx">
      {banner && (
        <div className="lx-banner" role="region" aria-label="Offer">
          <Zap size={15} /> <span><strong>Free 14-day trial</strong> of every feature — no card needed</span>
          <button type="button" className="lx-banner-link" onClick={openHelpDesk}>Book 1:1 Demo <ArrowRight size={14} /></button>
          <button type="button" className="lx-banner-x" aria-label="Close" onClick={closeBanner}><X size={16} /></button>
        </div>
      )}
      <LxHeader />

      <main id="main">
        {/* Hero */}
        <section className="lx-hero">
          <div className="lx-wrap lx-hero-grid">
            <div>
              <div className="lx-badge"><span className="lx-dots"><i /><i /><i /></span> Made in India · Built for quality and growth</div>
              <h1>Bill Faster. <span className="lx-blue">Stock Smarter.</span> Grow Bigger.</h1>
              <p className="lx-lead">One simple billing software that handles billing, stock, staff and warehouses in one place — built for shop owners and small-to-medium businesses, with built-in GST billing.</p>
              <ul className="lx-checks">
                <li><Check size={14} /> As easy as a smartphone — scan a product and bill in seconds</li>
                <li><Check size={14} /> AI-assisted stock and profit insights that help you grow</li>
                <li><Check size={14} /> Track staff attendance and monitor every counter</li>
                <li><Check size={14} /> Check sales, stock and reports remotely from anywhere</li>
              </ul>
              <div className="lx-cta-row">
                <Link to="/signup" className="lx-btn lx-btn-orange">Start free trial <ArrowRight size={17} /></Link>
                <button type="button" className="lx-btn lx-btn-ghost" onClick={openHelpDesk}><Play size={14} fill="currentColor" /> Book free demo</button>
              </div>
              <div className="lx-assure"><span>No credit card required</span><span>Free 14-day trial</span><span>Setup in minutes</span></div>
              <div className="lx-apps"><AppDownloads variant="hero" /></div>
            </div>
            <img className="lx-hero-img" src="/landing/hero-office.webp" width={911} height={643} alt="A shop owner checking sales on Corpus360 Lite" fetchPriority="high" />
          </div>
        </section>

        {/* Who it's for */}
        <section className="lx-sec" id="what-is">
          <div className="lx-wrap">
            <div className="lx-head"><span className="lx-chip"><Users size={13} /> Who it’s for</span><h2>What is <span className="lx-blue">Corpus360 Lite</span>?</h2><p>One place for billing, stock and accounts — so your shop runs smoothly and your accountant is happy.</p></div>
            <div className="lx-who">
              {WHO.map((w) => (
                <Link key={w.title} to="/signup" className="lx-who-card">
                  <img src={w.img} alt="" loading="lazy" width={760} height={475} />
                  <div><h3>{w.title}</h3><p>{w.text}</p><span className="lx-link">{w.cta} <ArrowRight size={14} /></span></div>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* Benefits */}
        <section className="lx-sec" id="showcase">
          <div className="lx-wrap">
            <div className="lx-head"><span className="lx-chip"><Cloudy size={13} /> Why cloud</span><h2>Benefits of Cloud-Based <span className="lx-blue">GST, Billing &amp; Accounting</span> Software</h2><p>Everything your shop needs, hosted securely in the cloud — faster, safer and ready on every device.</p></div>
            <div className="lx-benefits">
              <div className="lx-col">{BENEFITS.slice(0, 4).map((b) => <Benefit key={b.title} b={b} />)}</div>
              <div className="lx-phone" aria-hidden="true">
                <div className="lx-phone-notch" />
                <div className="lx-phone-top"><span className="lx-phone-av">S</span><div><b>Sunrise Traders</b><small>FY 2026-27</small></div></div>
                <div className="lx-phone-bal"><small>TOTAL BALANCE</small><b>₹12,84,560</b><small>▲ 18% this month</small></div>
                <div className="lx-phone-grid">
                  <div><small>SALES</small><b className="g">₹8.4L</b></div><div><small>PURCHASES</small><b className="r">₹5.2L</b></div>
                  <div><small>RECEIVABLE</small><b>₹1.2L</b></div><div><small>PAYABLE</small><b>₹82k</b></div>
                </div>
                <div className="lx-phone-chart"><div className="row"><b>Revenue</b><small>Last 6 months</small></div>
                  <svg viewBox="0 0 200 60" preserveAspectRatio="none"><defs><linearGradient id="lxg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#2874f0" stopOpacity=".35" /><stop offset="1" stopColor="#2874f0" stopOpacity="0" /></linearGradient></defs><path d="M0 48 C30 44 45 30 70 34 S115 18 140 22 S180 8 200 10 L200 60 L0 60Z" fill="url(#lxg)" /><path d="M0 48 C30 44 45 30 70 34 S115 18 140 22 S180 8 200 10" fill="none" stroke="#2874f0" strokeWidth="2.5" /></svg>
                </div>
              </div>
              <div className="lx-col">{BENEFITS.slice(4).map((b) => <Benefit key={b.title} b={b} />)}</div>
            </div>
          </div>
        </section>

        {/* See it in action */}
        <section className="lx-sec lx-ice" id="see-it">
          <div className="lx-wrap">
            <div className="lx-head"><span className="lx-chip"><Play size={12} fill="currentColor" /> Live preview</span><h2>See it <span className="lx-blue">in action</span></h2><p>Pick a feature to see exactly how Corpus360 Lite works for your shop.</p></div>
            <div className="lx-via">
              <div className="lx-tabs" role="tablist">
                {TABS.map((x, i) => (
                  <button key={x.label} type="button" role="tab" aria-selected={i === tab} className={i === tab ? 'on' : ''} onClick={() => { setTab(i); setHeld(true); }}>
                    <span className="lx-ic"><x.icon size={16} /></span>{x.label}{i === tab && !held && <span className="lx-progress" key={tab} />}
                  </button>
                ))}
              </div>
              <div className="lx-via-body" role="tabpanel">
                <h3>{t.title}</h3>
                <ul className="lx-checks">{t.points.map((p) => <li key={p}><Check size={14} /> {p}</li>)}</ul>
                <div className="lx-browser"><div className="lx-browser-bar"><i /><i /><i /><span>corpus360lite.com</span></div><img src={t.img} alt={`${t.label} screen`} loading="lazy" width={1200} height={524} /></div>
              </div>
            </div>
          </div>
        </section>

        {/* AI purchase entry */}
        <section className="lx-sec">
          <div className="lx-wrap lx-split">
            <div>
              <span className="lx-chip"><Sparkles size={13} /> AI powered purchase entry</span>
              <h2>Scan a Purchase Bill. Entry Done. <span className="lx-blue">Stock Updated</span></h2>
              <p className="lx-lead">Take a photo or upload any supplier bill. AI fills in the supplier, items, quantity, GST and HSN details. Review and save — the purchase is recorded and your stock is updated.</p>
              <ul className="lx-checks">
                <li><Check size={14} /> Upload a photo, image or PDF</li>
                <li><Check size={14} /> Supplier, items, rates and GST read for you</li>
                <li><Check size={14} /> Stock updates when the purchase is saved</li>
                <li><Check size={14} /> Works even from small or blurry photos</li>
              </ul>
              <div className="lx-cta-row"><Link to="/signup" className="lx-btn lx-btn-blue">Try scan &amp; record bills <ArrowRight size={16} /></Link><button type="button" className="lx-btn lx-btn-ghost" onClick={openHelpDesk}><Play size={14} fill="currentColor" /> Book a free demo</button></div>
            </div>
            <div className="lx-bills" aria-hidden="true">
              <div className="lx-paper"><b>Sharma Traders</b><small>Tax Invoice · Bill No. 2291 · 28 Oct 2026</small>
                {[['Basmati Rice 25kg', '14,000'], ['Toor Dal 30kg', '13,500'], ['Sugar 50kg', '15,000'], ['Atta 10kg', '3,600'], ['Mustard Oil 15L', '19,500']].map(([a, b]) => <div className="row" key={a}><span>{a}</span><span>{b}</span></div>)}
                <div className="row tot"><span>Total</span><span>68,880</span></div></div>
              <div className="lx-entry"><div className="row"><b>Purchase entry</b><span className="lx-done">Done</span></div><small>AI auto-fill</small>
                <div className="row"><span>Party</span><b>Sharma Traders</b></div><div className="row"><span>Items</span><b>5 · GST 5%</b></div><div className="row"><span>Total</span><b>₹68,880</b></div>
                <div className="lx-saved"><Check size={14} /> Purchase saved · Stock updated</div></div>
            </div>
          </div>
        </section>

        {/* Anywhere */}
        <section className="lx-sec" id="anywhere">
          <div className="lx-wrap lx-split">
            <div>
              <span className="lx-chip"><Globe2 size={13} /> Anytime, anywhere</span>
              <h2>Run Your Business <span className="lx-blue">Anywhere</span></h2>
              <p className="lx-lead">Keep your finger on the pulse of your business, even when you’re away from the counter. Billing, stock and reports from your phone or laptop.</p>
              <div className="lx-rows">
                <div><span className="lx-ic"><RefreshCw size={16} /></span> Live sales and stock on your phone, in sync with the counter.</div>
                <div><span className="lx-ic"><ShieldCheck size={16} /></span> Daily cloud backup, so your business data is never lost.</div>
                <div><span className="lx-ic"><BarChart3 size={16} /></span> GST summaries, day book and profit reports from anywhere.</div>
                <div><span className="lx-ic"><Globe2 size={16} /></span> Works in any browser, on the Android app and the Windows app.</div>
              </div>
              <div className="lx-apps"><AppDownloads variant="hero" /></div>
            </div>
            <div className="lx-frame"><img src="/landing/run-anywhere-laptop.webp" alt="Corpus360 Lite on a laptop and a phone" loading="lazy" width={900} height={558} /></div>
          </div>
        </section>

        {/* Free setup */}
        <section className="lx-blueband" id="demo">
          <div className="lx-wrap lx-split">
            <div>
              <span className="lx-chip lx-chip-dark"><Headset size={13} /> Free onboarding</span>
              <h2><span className="lx-yellow">100% Free</span> Complete Account Setup</h2>
              <p>Our team gets you fully set up at no cost — so you are ready to bill from day one.</p>
              <ul className="lx-checks lx-checks-light">
                <li><Check size={14} /> Invoice customisation</li><li><Check size={14} /> Upload inventory &amp; parties</li>
                <li><Check size={14} /> Detailed product demo</li><li><Check size={14} /> Staff training</li>
              </ul>
              <button type="button" className="lx-btn lx-btn-white" onClick={openHelpDesk}><Play size={14} fill="currentColor" /> Book free demo</button>
            </div>
            <div className="lx-setup-img"><img src="/landing/account-setup.webp" alt="Our team setting up a shop" loading="lazy" width={547} height={365} /><span className="lx-free"><Check size={14} /> 100% Free</span></div>
          </div>
        </section>

        {/* Steps */}
        <section className="lx-sec" id="workflow">
          <div className="lx-wrap">
            <div className="lx-head"><span className="lx-chip"><Play size={12} fill="currentColor" /> Get started in minutes</span><h2>Managing your business becomes <span className="lx-blue">simple &amp; easy</span><br />with our online GST, billing &amp; accounting software</h2><p>No installation, no setup headaches — go from signup to your first bill in three quick steps.</p></div>
            <div className="lx-steps">
              {[['01', '/landing/signup.svg', 'Signup', 'Sign up in any web browser with your email or Google account.'], ['02', '/landing/create-company.svg', 'Create Company', 'Enter your shop name, GSTIN and address.'], ['03', '/landing/start-billing.svg', 'Start Billing', 'Add items, manage your stock and start billing right away.']].map(([n, img, h, p]) => (
                <Link key={n} to="/signup" className="lx-step"><span className="lx-step-n">{n}</span><span className="lx-step-img"><img src={img} alt="" loading="lazy" width={90} height={90} /></span><h3>{h}</h3><p>{p}</p></Link>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="lx-sec" id="faq">
          <div className="lx-wrap lx-narrow">
            <div className="lx-head"><span className="lx-chip"><Users size={13} /> Got questions?</span><h2>Frequently Asked <span className="lx-blue">Questions</span></h2><p>Everything you need to know about Corpus360 Lite — billing, stock, label printing and security.</p></div>
            <div className="lx-faq">
              {(allFaq ? FAQ : FAQ.slice(0, 5)).map(([q, a], i) => (
                <div key={q} className={`lx-q ${faqOpen === i ? 'open' : ''}`}>
                  <button type="button" aria-expanded={faqOpen === i} onClick={() => setFaqOpen(faqOpen === i ? -1 : i)}>{q}<ChevronDown size={18} /></button>
                  {faqOpen === i && <p>{a}</p>}
                </div>
              ))}
            </div>
            {!allFaq && <div className="lx-center"><button type="button" className="lx-btn lx-btn-ghost" onClick={() => setAllFaq(true)}>View more FAQs <ChevronDown size={16} /></button></div>}
            <div className="lx-center lx-final">
              <Link to="/signup" className="lx-btn lx-btn-orange">Start free trial <ArrowRight size={17} /></Link>
              <button type="button" className="lx-btn lx-btn-ghost" onClick={openHelpDesk}><CloudUpload size={15} /> Talk to our team</button>
            </div>
          </div>
        </section>
      </main>
      <LxFooter />
    </div>
  );
}

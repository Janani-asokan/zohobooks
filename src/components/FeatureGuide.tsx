import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '@/api/client';
import { useAuth } from '@/context/AuthContext';
import {
  BarChart3, Boxes, CheckSquare, ChevronLeft, ChevronRight, Fingerprint, LayoutDashboard, Package, Printer, Receipt, ScanLine, ShoppingBag, UserRound, Users, X,
  type LucideIcon,
} from 'lucide-react';

/**
 * "How it works" guides. The first time someone opens a feature, a short walkthrough explains it step by step
 * (Previous / Next), with the recommended order of things to set up. It can be skipped, and opened again any time
 * from Support Hub → Knowledge Base. "Show help tips again" in the profile menu brings the automatic ones back.
 */
export interface GuideStep { title: string; text: string }
export interface FeatureGuideDef { id: string; title: string; icon: LucideIcon; page: RegExp; intro: string; steps: GuideStep[]; workflow: Array<{ label: string; text: string; to: string }> }

export const FEATURE_GUIDES: FeatureGuideDef[] = [
  {
    id: 'start', title: 'Getting started', icon: LayoutDashboard, page: /^\/app\/?$/,
    intro: 'Corpus360 Lite handles your billing, stock, staff and reports in one place. Here is how to get going.',
    steps: [
      { title: 'Your dashboard', text: 'Today’s sales, money to collect, low stock and staff attendance at a glance. Each card opens the details.' },
      { title: 'Add your items', text: 'Add products with price, GST rate and opening stock, or import them from Excel or Tally.' },
      { title: 'Make your first bill', text: 'Use Point of Sale at the counter, or Invoices for GST invoices to business customers.' },
      { title: 'Get help any time', text: 'Support Hub (top right) has the knowledge base, chat with our team, and screen recording to show us a problem.' },
    ],
    workflow: [
      { label: 'Set up your business', text: 'Name, address, GSTIN and logo.', to: '/app/organization' },
      { label: 'Add items', text: 'Products, prices, GST and stock.', to: '/app/items/new' },
      { label: 'Add staff', text: 'Give each person their own login and role.', to: '/app/team' },
      { label: 'Choose print settings', text: 'A4 invoice or thermal receipt, logo and layout.', to: '/app/print-settings' },
      { label: 'Make a bill', text: 'Counter sale or GST invoice.', to: '/app/pos' },
    ],
  },
  {
    id: 'invoices', title: 'Invoices', icon: Receipt, page: /^\/app\/sales\/invoices\/?$/,
    intro: 'GST invoices with tax worked out for you, ready to print, share on WhatsApp or email.',
    steps: [
      { title: 'Pick the customer', text: 'Choose a customer or add a new one with the + button. Business customers can have their GSTIN checked.' },
      { title: 'Add items', text: 'Type the item name or scan its barcode, then the quantity. Press Enter to move to the next line.' },
      { title: 'GST or no tax', text: 'Choose “Calculate with GST” or “Net price”. CGST + SGST or IGST is chosen from the customer’s state.' },
      { title: 'Issue and share', text: 'Issue the invoice, record a payment if paid, then print, download the PDF or send it on WhatsApp.' },
      { title: 'Missed something?', text: 'Any missing detail is highlighted in red and the page takes you straight to it.' },
    ],
    workflow: [
      { label: 'New invoice', text: 'Make a GST invoice.', to: '/app/sales/invoices/new' },
      { label: 'Customers', text: 'Add or edit customers.', to: '/app/sales/customers' },
      { label: 'Payments received', text: 'Record money collected.', to: '/app/sales/payments' },
    ],
  },
  {
    id: 'pos', title: 'Point of Sale', icon: ScanLine, page: /^\/app\/pos\/?$/,
    intro: 'Fast counter billing that keeps working when the internet drops.',
    steps: [
      { title: 'Scan or search', text: 'Scan a barcode, or type part of the item name. Weighed items take the weight in kg or grams.' },
      { title: 'Take payment', text: 'Press Enter in the empty box to go to payment: cash, UPI, card, or split between them.' },
      { title: 'Print the receipt', text: 'The receipt prints on your thermal printer (58 mm or 80 mm), or share it on WhatsApp.' },
      { title: 'Hold a bill', text: 'Serve the next customer and come back to a held bill later.' },
    ],
    workflow: [
      { label: 'Thermal printer', text: 'Pick the roll size and bill design.', to: '/app/print-settings' },
      { label: 'Items and barcodes', text: 'Add barcodes to your items.', to: '/app/items' },
    ],
  },
  {
    id: 'items', title: 'Items and stock', icon: Package, page: /^\/app\/items\/?$/,
    intro: 'Your products, prices, GST rates and stock in every branch and godown.',
    steps: [
      { title: 'Add an item', text: 'Type the name; the HSN code, GST rate and unit are suggested. Add the selling price and opening stock.' },
      { title: 'Barcodes', text: 'Use the maker’s barcode or let us create one, then print barcode labels at their exact size.' },
      { title: 'Low-stock alerts', text: 'Set a reorder level and you’ll see the item in low stock before it runs out.' },
      { title: 'Bulk import', text: 'Bring in your item list from Excel or Tally in one go.' },
    ],
    workflow: [
      { label: 'New item', text: 'Add a product.', to: '/app/items/new' },
      { label: 'Barcode labels', text: 'Print labels for your items.', to: '/app/items/labels' },
      { label: 'Stock summary', text: 'See stock in every location.', to: '/app/inventory/stock-summary' },
    ],
  },
  {
    id: 'bills', title: 'Purchase bills', icon: ShoppingBag, page: /^\/app\/purchases\/bills\/?$/,
    intro: 'Record what you buy, so stock goes up and you know what you owe each supplier.',
    steps: [
      { title: 'Photo of the bill', text: 'Take a photo or upload the PDF of your supplier’s bill; the lines are filled in for you to check.' },
      { title: 'Check and save', text: 'Match each line to your item, check the quantity and rate, then save. Stock is added at once.' },
      { title: 'Pay the supplier', text: 'Record payments against the bill; what you still owe shows on the dashboard.' },
    ],
    workflow: [
      { label: 'New bill', text: 'Enter a purchase bill.', to: '/app/purchases/bills?new=1' },
      { label: 'Vendors', text: 'Your suppliers.', to: '/app/purchases/vendors' },
    ],
  },
  {
    id: 'customers', title: 'Customers', icon: UserRound, page: /^\/app\/sales\/customers\/?$/,
    intro: 'Everyone you sell to, what they bought and what they owe.',
    steps: [
      { title: 'Add a customer', text: 'Name and phone are enough. For a business, enter the GSTIN and press Validate to fill in the details.' },
      { title: 'Credit and dues', text: 'See each customer’s balance, overdue invoices and payment history.' },
      { title: 'Reminders', text: 'Send a payment reminder on WhatsApp with a UPI link in one tap.' },
    ],
    workflow: [{ label: 'New customer', text: 'Add someone you sell to.', to: '/app/sales/customers?new=1' }],
  },
  {
    id: 'transfers', title: 'Stock transfers', icon: Boxes, page: /^\/app\/inventory\/transfers\/?$/,
    intro: 'Move stock between your shops and godowns with a record at both ends.',
    steps: [
      { title: 'Send stock', text: 'Choose where it goes and the items. Stock leaves your branch at once.' },
      { title: 'Receive it', text: 'The receiving branch confirms with the code sent to its manager, and the stock is added there.' },
    ],
    workflow: [{ label: 'New transfer', text: 'Send stock to another branch.', to: '/app/inventory/transfers?new=1' }],
  },
  {
    id: 'reports', title: 'Reports', icon: BarChart3, page: /^\/app\/reports\/?$/,
    intro: 'Sales, profit, stock and GST returns, ready to export for you or your accountant.',
    steps: [
      { title: 'Pick a report', text: 'Sales by item or customer, profit and loss, stock value, dues ageing and more.' },
      { title: 'Choose the dates', text: 'Every report has a date range; this month is shown first.' },
      { title: 'Export', text: 'Download as Excel or PDF, or share it on WhatsApp or email.' },
    ],
    workflow: [{ label: 'GST returns', text: 'GSTR-1 and GSTR-3B for the month.', to: '/app/reports/gst' }],
  },
  {
    id: 'attendance', title: 'Staff attendance', icon: Fingerprint, page: /^\/app\/attendance\/?$/,
    intro: 'Who came in, when, and for how long — from a finger on the shop’s reader.',
    steps: [
      { title: 'Set up the reader', text: 'One small file and the scanner’s driver, once per computer. The Thumb scanner screen ticks each step off by itself and can show you pictures.' },
      { title: 'Ask, then register', text: 'Record each person’s agreement — the law makes you responsible for their fingerprints — then register the finger. Nothing is stored until they have agreed.' },
      { title: 'Set the shift', text: 'Add your shift timings, break and weekly off days, so late arrivals and working hours are worked out for you.' },
      { title: 'They just touch the reader', text: 'No signing in and no buttons: the scan says who it is. As many times a day as they need — the first touch is in, the next is out.' },
      { title: 'Leave and holidays', text: 'Staff ask for leave in the app and you approve it. Add your shop’s holidays once a year.' },
      { title: 'Attendance summary', text: 'Each person’s first in, last out, hours and status for the week or month, ready to export for salaries.' },
    ],
    workflow: [
      { label: 'Thumb scanner', text: 'Set the reader up, record agreements, register fingers.', to: '/app/attendance?tab=thumb' },
      { label: 'Define shifts', text: 'Timings, break and weekly offs.', to: '/app/attendance?tab=shifts' },
      { label: 'Holidays', text: 'Your shop’s holiday list.', to: '/app/attendance?tab=holidays' },
      { label: 'Leave requests', text: 'Approve or reject leave.', to: '/app/attendance?tab=leave' },
      { label: 'Attendance summary', text: 'Payable days and hours for salaries.', to: '/app/attendance?tab=summary' },
    ],
  },
  {
    id: 'print', title: 'Print settings', icon: Printer, page: /^\/app\/print-settings\/?$/,
    intro: 'Decide how your invoices, receipts and barcode labels look.',
    steps: [
      { title: 'Invoice layout', text: 'Choose A4 or A5, a template and colour, your logo and its shape, and which details to show.' },
      { title: 'Your own words', text: 'Add a line under your business name and rename columns, for example “Product” instead of “Item”.' },
      { title: 'Thermal receipts', text: 'Pick 58 mm or 80 mm paper and a bill design, then print a sample.' },
    ],
    workflow: [{ label: 'Business profile', text: 'Logo, address and GSTIN.', to: '/app/organization' }],
  },
  {
    id: 'team', title: 'Users and roles', icon: Users, page: /^\/app\/team\/?$/,
    intro: 'Give each person their own login. Each role sees only what it needs.',
    steps: [
      { title: 'Add staff', text: 'Enter their name and email or mobile, and choose a role: manager, accountant, sales staff or warehouse.' },
      { title: 'Control access', text: 'Change what each role can see and do. Shop-wide money is shown only to roles with reports.' },
      { title: 'Branches', text: 'Add your shops and godowns, and assign staff to a branch.' },
    ],
    workflow: [{ label: 'Audit log', text: 'See who changed what.', to: '/app/audit' }],
  },
];

const OPEN_EVENT = 'corpus:open-guide';
export const openFeatureGuide = (id: string) => window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: id }));

/*
 * Which guides a person has already seen lives with their login, so one never opens twice: not on the shop's second
 * computer, not on a new phone, not after the app's storage is cleared. The copy in this browser is only a stand-in
 * until the login's own list arrives, and for when the server can't be reached.
 */
const seenKey = (id: string) => `ledgerly.gs.guide.${id}`;
const localSeen = (id: string) => { try { return localStorage.getItem(seenKey(id)) === '1'; } catch { return true; } };
const markLocal = (id: string) => { try { localStorage.setItem(seenKey(id), '1'); } catch { /* private window */ } };
/** Remembered against the login, so a guide shown here never comes back on another device. */
export async function markGuideSeen(id: string) {
  markLocal(id);
  try { await api.post('/auth/guides/seen', { id }); } catch { /* the copy in this browser still holds */ }
}
/** "Show help tips again": every guide starts over, on every device this person uses. */
export async function resetGuidesSeen() {
  try { Object.keys(localStorage).filter((k) => k.startsWith('ledgerly.gs.')).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
  try { await api.post('/auth/guides/seen', { reset: true }); } catch { /* the browser copy is cleared either way */ }
}

/** Mounted once in the app shell: shows a feature's guide on its first visit, or when asked from the Knowledge Base. */
export function FeatureGuideHost() {
  const { pathname } = useLocation();
  const { me } = useAuth();
  const [guide, setGuide] = useState<FeatureGuideDef | null>(null);
  const server = me?.kind === 'user' ? me.user.seenGuides : undefined;
  useEffect(() => {
    const open = (e: Event) => { const g = FEATURE_GUIDES.find((x) => x.id === (e as CustomEvent<string>).detail); if (g) setGuide(g); };
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, []);
  useEffect(() => {
    // Wait until the login's own list is in: showing one before it arrives is how a guide repeats itself.
    if (!server) return;
    const g = FEATURE_GUIDES.find((x) => x.page.test(pathname));
    if (!g || server.includes(g.id) || localSeen(g.id)) return;
    // Wait for the page to draw; never on top of another window (the licence welcome, a form…): it shows next visit.
    const t = window.setTimeout(() => {
      if (document.querySelector('.overlay')) return;
      // Counted as seen the moment it opens, so closing the app, pressing back or tapping a link doesn't bring it back.
      void markGuideSeen(g.id);
      setGuide(g);
    }, 900);
    return () => window.clearTimeout(t);
  }, [pathname, server]);
  if (!guide) return null;
  return <GuideDialog key={guide.id} guide={guide} onClose={() => { void markGuideSeen(guide.id); setGuide(null); }} />;
}

function GuideDialog({ guide, onClose }: { guide: FeatureGuideDef; onClose: () => void }) {
  const [i, setI] = useState(0);
  const last = guide.steps.length - 1;
  const step = guide.steps[i]!;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setI((x) => Math.min(last, x + 1));
      if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [last, onClose]);
  const Icon = guide.icon;
  return (
    <div className="overlay guide-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal guide" role="dialog" aria-modal="true" aria-label={`${guide.title}: how it works`}>
        <button type="button" className="icon-btn guide-close" onClick={onClose} aria-label="Close the guide"><X size={18} /></button>
        <div className="guide-main">
          <span className="guide-kicker"><Icon size={15} /> {guide.title} · How it works</span>
          <p className="guide-intro">{guide.intro}</p>
          <div className="guide-slide" aria-live="polite">
            <span className="guide-num">{i + 1}</span>
            <div><h3>{step.title}</h3><p>{step.text}</p></div>
          </div>
          <div className="guide-dots" role="tablist" aria-label="Steps">
            {guide.steps.map((s, k) => <button key={s.title} type="button" role="tab" aria-selected={k === i} aria-label={`Step ${k + 1}: ${s.title}`} className={k === i ? 'on' : ''} onClick={() => setI(k)} />)}
          </div>
          <div className="guide-nav">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Skip guide</button>
            <span className="guide-pn">
              <button type="button" className="btn btn-secondary" onClick={() => setI(i - 1)} disabled={i === 0}><ChevronLeft size={16} /> Previous</button>
              {i < last ? <button type="button" className="btn btn-primary" onClick={() => setI(i + 1)}>Next <ChevronRight size={16} /></button>
                : <button type="button" className="btn btn-primary" onClick={onClose}>Got it</button>}
            </span>
          </div>
        </div>
        {guide.workflow.length > 0 && (
          <aside className="guide-side">
            <h4>Follow our recommended workflow to get started.</h4>
            <ol>
              {guide.workflow.map((w) => (
                <li key={w.label}><CheckSquare size={18} /><div><Link to={w.to} onClick={onClose}>{w.label}</Link><span>{w.text}</span></div></li>
              ))}
            </ol>
          </aside>
        )}
      </div>
    </div>
  );
}

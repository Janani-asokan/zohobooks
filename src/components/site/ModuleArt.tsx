/**
 * One object per module.
 *
 * The brief's sharpest instruction about the module section was "do not use the same visual for every module",
 * and that is the whole design here: invoices are a stack of paper, accounting is layered ledgers, inventory is
 * boxes with real sides, the till is a till, attendance is a scanner with a thumb on it. Nine compositions, no
 * two alike, none of them a card with an icon in the corner.
 *
 * All of it is CSS 3D over a handful of divs. That is a deliberate trade against the WebGL hero: a canvas per
 * module would be nine contexts, nine render loops and several megabytes, for objects a visitor scrolls past in
 * a second. These weigh nothing, stay crisp at any zoom, take their colours from the brand tokens, and tilt
 * towards the pointer like the rest of the page.
 */
import { useEffect, useRef } from 'react';
import { ArrowDownUp, ArrowRight, BadgeIndianRupee, Banknote, Boxes, Check, ClipboardList, Fingerprint, LineChart, Package, Receipt, ScanLine, Truck, Users } from 'lucide-react';
import { pointerTilt } from '@/lib/scroll3d';

/** The frame every piece of art sits in: perspective, a light pool, and a tilt that follows the pointer. */
function Frame({ glow = 'emerald', children }: { glow?: 'orange' | 'lime' | 'emerald'; children: React.ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => (el.current ? pointerTilt(el.current, 1) : undefined), []);
  return (
    <div className="d3-art" ref={el} data-d-tilt aria-hidden="true">
      <div className={`d-glow ${glow}`} style={{ left: '14%', top: '20%', width: '72%', height: '70%' }} />
      <div className="d3-art-in">{children}</div>
    </div>
  );
}

const sheet = (lines: Array<'w40' | 'w60' | 'w75' | 'on' | ''>) => (
  <>
    <div className="d3-sheet-h" />
    {lines.map((w, i) => <div key={i} className={`d3-sheet-l ${w}`} />)}
  </>
);


/**
 * A carton with three faces. A single rotated div reads as a tile, not an object; giving it a top and a side
 * that catch different amounts of the key light is what makes the eye accept it as solid.
 */
function Carton({ left, top, size, low = false, z = 0 }: { left: string; top: string; size: string; low?: boolean; z?: number }) {
  const face = low ? 'linear-gradient(150deg, #ffd9b3, #f7a254)' : 'linear-gradient(150deg, #fdfefe, #dbe3ec)';
  const topF = low ? '#ffe6cc' : '#f4f8fc';
  const sideF = low ? '#e08b3a' : '#b9c6d5';
  const d = `calc(${size} * 0.26)`;
  return (
    <div style={{ position: 'absolute', left, top, width: size, height: size, transformStyle: 'preserve-3d', transform: `rotateY(-24deg) rotateX(12deg) translateZ(${z}px)` }}>
      <div style={{ position: 'absolute', inset: 0, background: face, borderRadius: 4, boxShadow: 'var(--d-e3)', display: 'grid', placeItems: 'center' }}>
        <Boxes size={15} color={low ? '#9a3412' : '#7d8ca0'} />
      </div>
      {/* the top, hinged back from the front face */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: d, background: topF, transformOrigin: '50% 0%', transform: `rotateX(90deg) translateZ(0)`, borderRadius: '4px 4px 0 0' }} />
      {/* the right side, hinged away */}
      <div style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: d, background: sideF, transformOrigin: '100% 50%', transform: `rotateY(90deg)`, borderRadius: '0 4px 4px 0' }} />
    </div>
  );
}

/* ------------------------------------------------------- 1. Invoicing --- */
/** Three invoices, the top one issued: paper coming off a stack. */
export function ArtInvoicing() {
  return (
    <Frame glow="emerald">
      <div className="d3-sheet" style={{ left: '6%', top: '16%', width: '62%', height: '74%', transform: 'rotateY(16deg) rotateZ(-5deg) translateZ(-60px)', opacity: 0.55 }} />
      <div className="d3-sheet" style={{ left: '12%', top: '10%', width: '62%', height: '74%', transform: 'rotateY(14deg) rotateZ(-2deg) translateZ(-25px)', opacity: 0.8 }} />
      <div className="d3-sheet" style={{ left: '18%', top: '4%', width: '62%', height: '74%', transform: 'rotateY(12deg) translateZ(20px)' }}>
        {sheet(['w75', '', 'w60', '', 'w40'])}
        <div style={{ margin: '12px 10px 0', paddingTop: 8, borderTop: '1px dashed #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <small style={{ fontSize: 9, color: '#64748b' }}>Total</small>
          <b style={{ fontSize: 13, color: 'var(--d-emerald)' }}>₹9,019.50</b>
        </div>
      </div>
      <span className="d3-chip good" style={{ right: '2%', top: '14%', transform: 'translateZ(70px)' }}><Check size={12} /> GSTR-1 ready</span>
      <span className="d3-chip" style={{ left: '0%', bottom: '8%', transform: 'translateZ(55px)' }}><Receipt size={12} /> CGST · SGST · IGST</span>
    </Frame>
  );
}

/* ------------------------------------------------------ 2. Accounting --- */
/** Ledgers stacked in depth, the trial balance tying at the front. */
export function ArtAccounting() {
  return (
    <Frame glow="emerald">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="d3-sheet"
          style={{ left: `${8 + i * 9}%`, top: `${26 - i * 9}%`, width: '66%', height: '48%', transform: `rotateX(46deg) rotateZ(${-16 + i * 3}deg) translateZ(${i * 34}px)`, opacity: 0.6 + i * 0.2 }}
        >
          {i === 2 ? (
            <div style={{ padding: '10px 12px' }}>
              {[['Sales', '₹12,84,560'], ['Purchases', '₹7,10,220'], ['Gross profit', '₹5,74,340']].map(([l, v], k) => (
                <div key={l} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, padding: '3px 0', color: k === 2 ? 'var(--d-emerald)' : '#475569', fontWeight: k === 2 ? 700 : 400 }}>
                  <span>{l}</span><b>{v}</b>
                </div>
              ))}
            </div>
          ) : sheet(['w75', 'w60', ''])}
        </div>
      ))}
      <span className="d3-chip good" style={{ right: '0%', top: '4%', transform: 'translateZ(90px)' }}><Check size={12} /> Debits = credits</span>
      <span className="d3-chip" style={{ left: '2%', bottom: '2%', transform: 'translateZ(80px)' }}><BadgeIndianRupee size={12} /> P&amp;L · Balance sheet</span>
    </Frame>
  );
}

/* ----------------------------------------------------------- 3. Sales --- */
/** A quote becoming an order becoming an invoice: three cards stepping forward. */
export function ArtSales() {
  const steps: Array<[string, string, number]> = [['Quote', '#f1f5f9', 0], ['Order', '#e6f4ea', 1], ['Invoice', '#ffffff', 2]];
  return (
    <Frame glow="emerald">
      {steps.map(([label, bg, i]) => (
        <div
          key={label}
          className="d3-sheet"
          style={{ left: `${4 + i * 24}%`, top: `${32 - i * 10}%`, width: '44%', height: '44%', background: bg, transform: `rotateY(18deg) translateZ(${i * 46}px)`, display: 'grid', placeItems: 'center' }}
        >
          <div style={{ textAlign: 'center' }}>
            <b style={{ fontSize: 12, color: i === 2 ? 'var(--d-emerald)' : 'var(--d-slate)' }}>{label}</b>
            <div style={{ fontSize: 9, color: '#64748b', marginTop: 2 }}>{i === 2 ? 'Issued' : i === 1 ? 'Accepted' : 'Sent'}</div>
          </div>
        </div>
      ))}
      <ArrowRight size={16} style={{ position: 'absolute', left: '28%', top: '46%', color: 'var(--d-emerald)', transform: 'translateZ(60px)' }} />
      <ArrowRight size={16} style={{ position: 'absolute', left: '53%', top: '36%', color: 'var(--d-emerald)', transform: 'translateZ(80px)' }} />
    </Frame>
  );
}

/* ------------------------------------------------------- 4. Purchases --- */
/** A purchase order against a lorry: goods coming in rather than going out. */
export function ArtPurchases() {
  return (
    <Frame glow="orange">
      <div className="d3-sheet" style={{ left: '4%', top: '8%', width: '56%', height: '66%', transform: 'rotateY(15deg) translateZ(10px)' }}>
        {sheet(['w75', '', 'w60'])}
        <div style={{ margin: '10px 10px 0', display: 'flex', justifyContent: 'space-between' }}>
          <small style={{ fontSize: 9, color: '#64748b' }}>PUR-0088</small>
          <b style={{ fontSize: 11, color: '#9a3412' }}>₹68,880</b>
        </div>
      </div>
      <div className="d3-solid" style={{ right: '4%', bottom: '18%', width: '38%', height: '30%', background: 'linear-gradient(150deg, #2a4873, var(--d-navy))', display: 'grid', placeItems: 'center', transform: 'rotateY(-18deg) translateZ(55px)' }}>
        <Truck size={28} color="var(--d-orange-lit)" />
      </div>
      <span className="d3-chip warn" style={{ right: '0%', top: '6%', transform: 'translateZ(75px)' }}><Package size={12} /> 3 due today</span>
    </Frame>
  );
}

/* ------------------------------------------------------- 5. Inventory --- */
/** Boxes with real sides on a shelf, one of them low. */
export function ArtInventory() {
  const boxes: Array<[string, string, string, boolean]> = [
    ['2%', '40%', '27%', false],
    ['28%', '30%', '31%', false],
    ['58%', '42%', '25%', true],
    ['14%', '4%', '29%', false],
    ['46%', '0%', '26%', false],
  ];
  return (
    <Frame glow="orange">
      {boxes.map(([l, t, w, low], i) => <Carton key={i} left={l} top={t} size={w} low={low} z={i * 14} />)}
      <span className="d3-chip warn" style={{ right: '2%', bottom: '2%', transform: 'translateZ(110px)' }}>1 below reorder</span>
      <span className="d3-chip" style={{ left: '0%', bottom: '14%', transform: 'translateZ(100px)' }}><ArrowDownUp size={12} /> 3 godowns</span>
    </Frame>
  );
}

/* ------------------------------------------------------------- 6. POS --- */
/** A counter terminal with its screen on and a cash drawer under it. */
export function ArtPos() {
  return (
    <Frame glow="emerald">
      <div className="d3-sheet dark" style={{ left: '14%', top: '6%', width: '62%', height: '52%', transform: 'rotateY(-14deg) rotateX(6deg) translateZ(50px)' }}>
        <div style={{ padding: '12px 12px 0' }}>
          {[['Paneer Tikka', '₹280'], ['Butter Naan ×4', '₹160'], ['Veg Biryani', '₹240']].map(([n, p]) => (
            <div key={n} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, color: '#cbd5e1', padding: '3px 0' }}><span>{n}</span><b>{p}</b></div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 7, paddingTop: 7, borderTop: '1px solid rgba(255,255,255,.14)', fontSize: 12 }}>
            <span style={{ color: '#94a3b8' }}>Total</span><b style={{ color: 'var(--d-lime)' }}>₹840</b>
          </div>
        </div>
      </div>
      {/* the drawer */}
      <div className="d3-solid" style={{ left: '10%', bottom: '8%', width: '70%', height: '22%', background: 'linear-gradient(170deg, #e2e8f0, #b9c6d4)', transform: 'rotateY(-14deg) rotateX(18deg) translateZ(20px)' }} />
      <span className="d3-chip lime" style={{ right: '-2%', top: '32%', transform: 'translateZ(90px)' }}><ScanLine size={12} /> Barcode</span>
      <span className="d3-chip good" style={{ left: '2%', top: '2%', transform: 'translateZ(80px)' }}><Banknote size={12} /> UPI · Cash · Card</span>
    </Frame>
  );
}

/* ------------------------------------------------------ 7. Attendance --- */
/** The scanner, with the ridges of a thumb on the glass and the register behind it. */
export function ArtAttendance() {
  return (
    <Frame glow="lime">
      <div className="d3-sheet dark" style={{ right: '-2%', top: '2%', width: '56%', height: '58%', transform: 'rotateY(-18deg) translateZ(-10px)' }}>
        <div style={{ padding: '12px' }}>
          {[['Priya S', 'In 09:02'], ['Rahul K', 'In 09:11'], ['Vignesh R', 'Late 09:28']].map(([n, t], i) => (
            <div key={n} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, padding: '4px 0', color: '#cbd5e1' }}>
              <span>{n}</span><b style={{ color: i === 2 ? '#fbbf24' : 'var(--d-emerald-lit)' }}>{t}</b>
            </div>
          ))}
        </div>
      </div>
      {/* the scanner itself, raised well forward */}
      <div
        className="d3-solid"
        style={{ left: '0%', bottom: '6%', width: '42%', aspectRatio: '1 / 1.08', background: 'linear-gradient(155deg, #28415f, #101f3a)', borderRadius: 14, display: 'grid', placeItems: 'center', transform: 'rotateY(16deg) rotateX(10deg) translateZ(80px)', boxShadow: 'var(--d-e5)' }}
      >
        <div style={{ display: 'grid', placeItems: 'center', width: '58%', aspectRatio: '1 / 1.2', borderRadius: 10, background: 'radial-gradient(circle at 50% 40%, rgba(126,217,87,.26), rgba(126,217,87,.04))', border: '1px solid rgba(126,217,87,.4)' }}>
          <Fingerprint size={34} color="var(--d-lime)" />
        </div>
      </div>
      <span className="d3-chip lime" style={{ right: '8%', bottom: '8%', transform: 'translateZ(100px)' }}>Thumb matched</span>
    </Frame>
  );
}

/* -------------------------------------------------------------- 8. HR --- */
/** Staff cards fanned out, each a person with a role. */
export function ArtHr() {
  const people: Array<[string, string]> = [['Priya S', 'Cashier'], ['Rahul K', 'Manager'], ['Anitha M', 'Accountant']];
  return (
    <Frame glow="emerald">
      {people.map(([n, role], i) => (
        <div
          key={n}
          className="d3-sheet"
          style={{ left: `${6 + i * 20}%`, top: `${30 - i * 11}%`, width: '48%', height: '42%', transform: `rotateY(16deg) rotateZ(${-6 + i * 4}deg) translateZ(${i * 42}px)`, padding: 12 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 24, height: 24, borderRadius: '50%', background: 'var(--d-mint)', display: 'grid', placeItems: 'center' }}><Users size={12} color="var(--d-emerald)" /></span>
            <div><b style={{ fontSize: 11, color: 'var(--d-slate)', display: 'block' }}>{n}</b><small style={{ fontSize: 9, color: '#64748b' }}>{role}</small></div>
          </div>
          <div className="d3-sheet-l w75" style={{ marginTop: 10, marginLeft: 0 }} />
          <div className="d3-sheet-l w40" style={{ marginLeft: 0 }} />
        </div>
      ))}
      <span className="d3-chip" style={{ right: '0%', bottom: '6%', transform: 'translateZ(90px)' }}><ClipboardList size={12} /> Payroll · Leave</span>
    </Frame>
  );
}

/* --------------------------------------------------------- 9. Reports --- */
/** Bars rising out of the page with the line chart floating above them. */
export function ArtReports() {
  const bars = [38, 52, 44, 68, 58, 82, 74, 96];
  return (
    <Frame glow="emerald">
      <div className="d3-bars" style={{ left: '6%', bottom: '14%', width: '72%', height: '56%', transform: 'rotateY(-16deg) rotateX(10deg) translateZ(0px)' }}>
        {bars.map((h, i) => <i key={i} style={{ height: `${h}%` }} className={i === bars.length - 1 ? 'hi' : ''} />)}
      </div>
      <div className="d3-sheet" style={{ right: '0%', top: '6%', width: '52%', height: '34%', transform: 'rotateY(-14deg) translateZ(80px)', padding: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}><LineChart size={13} color="var(--d-emerald)" /><b style={{ fontSize: 10, color: 'var(--d-slate)' }}>Sales vs last year</b></div>
        <svg viewBox="0 0 120 40" style={{ width: '100%', height: 34 }} preserveAspectRatio="none">
          <polyline points="0,34 15,30 30,27 45,29 60,20 75,22 90,13 105,15 120,5" fill="none" stroke="var(--d-emerald)" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <polyline points="0,38 15,36 30,34 45,35 60,30 75,31 90,26 105,27 120,22" fill="none" stroke="#cbd5e1" strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      <span className="d3-chip good" style={{ left: '0%', top: '2%', transform: 'translateZ(70px)' }}>▲ 18% this month</span>
    </Frame>
  );
}

export const MODULE_ART: Record<string, () => JSX.Element> = {
  invoicing: ArtInvoicing,
  accounting: ArtAccounting,
  sales: ArtSales,
  purchases: ArtPurchases,
  inventory: ArtInventory,
  pos: ArtPos,
  attendance: ArtAttendance,
  hr: ArtHr,
  reports: ArtReports,
};

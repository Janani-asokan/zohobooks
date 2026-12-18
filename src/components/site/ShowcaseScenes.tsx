/**
 * Product mock-ups for the public site, drawn with HTML so they stay sharp, match the brand tokens and load
 * instantly. Every number is sample data and is labelled as such where it is shown.
 */
import { BarChart3, Check, Clock, CreditCard, Fingerprint, LogIn, Package, Receipt, ScanLine, ShoppingCart, Smartphone, Truck, Users, UtensilsCrossed } from 'lucide-react';

const rs = (n: number) => `₹${n.toLocaleString('en-IN')}`;
/** The same, with paise: tax on a real bill rarely lands on a whole rupee. */
const rs2 = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function MockBar({ title, icon }: { title: string; icon?: React.ReactNode }) {
  return (
    <div className="mk-bar"><span className="mk-dots"><i /><i /><i /></span><span className="mk-title">{icon}{title}</span><span className="mk-sample">Sample data</span></div>
  );
}

/* Scene 1: retail POS */
export function RetailPos({ step = 3 }: { step?: number }) {
  const lines = [['Cotton Kurta (M)', 1, 899], ['Denim Jeans 32', 1, 1499], ['Leather Belt', 2, 349]] as const;
  const shown = lines.slice(0, Math.max(1, Math.min(3, step)));
  const total = shown.reduce((s, [, q, p]) => s + q * p, 0);
  return (
    <div className="mk mk-pos">
      <MockBar title="Point of Sale · Counter 1" icon={<ShoppingCart size={13} />} />
      <div className="mk-pos-grid">
        <div className="mk-pos-items">
          <div className="mk-search"><ScanLine size={14} /> Scan or search items…</div>
          <div className="mk-tiles">
            {['Kurta', 'Jeans', 'Belt', 'Shirt', 'Saree', 'Socks'].map((t, i) => <div key={t} className={`mk-tile ${i < shown.length ? 'on' : ''}`}><b>{t}</b><small>{rs([899, 1499, 349, 799, 2499, 149][i]!)}</small></div>)}
          </div>
        </div>
        <div className="mk-cart">
          <div className="mk-cart-h">Cart</div>
          {shown.map(([n, q, p]) => <div key={n} className="mk-line"><span>{n} <small>×{q}</small></span><b>{rs(q * p)}</b></div>)}
          <div className="mk-total"><span>Total</span><b>{rs(total)}</b></div>
          <div className={`mk-pay ${step >= 4 ? 'done' : ''}`}>{step >= 4 ? <><Check size={14} /> Paid by UPI</> : <><CreditCard size={14} /> Charge {rs(total)}</>}</div>
        </div>
      </div>
    </div>
  );
}

/* Scene 2: restaurant counter billing */
export function Restaurant() {
  const menu = [['Starters', 12, 'busy'], ['Breads', 8, ''], ['Rice', 9, ''], ['Curries', 14, ''], ['Drinks', 11, ''], ['Desserts', 6, '']] as const;
  return (
    <div className="mk mk-rest">
      <MockBar title="Counter billing" icon={<UtensilsCrossed size={13} />} />
      <div className="mk-rest-grid">
        <div className="mk-tables">{menu.map(([t, n, on]) => <div key={t} className={`mk-table ${on}`}><b>{t}</b><small>{n} items</small></div>)}</div>
        <div className="mk-order">
          <div className="mk-cart-h">Bill #148</div>
          {[['Paneer Tikka', 280], ['Butter Naan ×4', 160], ['Veg Biryani', 240], ['Fresh Lime ×2', 120]].map(([n, p]) => <div key={n as string} className="mk-line"><span>{n}</span><b>{rs(p as number)}</b></div>)}
          <div className="mk-line muted"><span>GST 5%</span><b>{rs(40)}</b></div>
          <div className="mk-total"><span>Total</span><b>{rs(840)}</b></div>
          <div className="mk-pay done"><Receipt size={14} /> Invoice INV-0148 created</div>
        </div>
      </div>
    </div>
  );
}

/* Scene 3: supermarket scan and stock update */
export function Supermarket() {
  return (
    <div className="mk mk-super">
      <MockBar title="Express checkout" icon={<ScanLine size={13} />} />
      <div className="mk-super-grid">
        <div className="mk-scan"><div className="mk-beam" /><ScanLine size={36} /><b>8901030 875342</b><small>Toor Dal 1 kg · added</small></div>
        <div className="mk-order">
          {[['Toor Dal 1 kg', 2, 165], ['Basmati Rice 5 kg', 1, 620], ['Sunflower Oil 1 L', 2, 145], ['Milk 500 ml', 4, 30]].map(([n, q, p]) => <div key={n as string} className="mk-line"><span>{n} <small>×{q}</small></span><b>{rs((q as number) * (p as number))}</b></div>)}
          <div className="mk-total"><span>Total</span><b>{rs(1360)}</b></div>
          <div className="mk-stock"><Package size={13} /> Stock updated · Toor Dal 1 kg: 46 → 44</div>
        </div>
      </div>
    </div>
  );
}

/* Scene 4: biometric attendance */
export function Attendance() {
  const staff = [['Priya S', '09:02', 'in'], ['Rahul K', '09:11', 'in'], ['Anitha M', '—', 'absent'], ['Vignesh R', '09:28', 'late']] as const;
  return (
    <div className="mk mk-att">
      <MockBar title="Attendance · today" icon={<Fingerprint size={13} />} />
      <div className="mk-att-grid">
        <div className="mk-finger"><span className="mk-ring"><Fingerprint size={42} /></span><b>Priya S</b><small><LogIn size={12} /> Punched IN · 09:02 AM</small><span className="mk-device"><span className="mk-led" /> USB scanner connected</span></div>
        <div className="mk-order">
          <div className="mk-kpis"><div><b>18</b><small>Present</small></div><div><b>2</b><small>Late</small></div><div><b>1</b><small>Absent</small></div></div>
          {staff.map(([n, t, s]) => <div key={n} className="mk-line"><span><Users size={12} /> {n}</span><span className={`mk-tag ${s}`}>{s === 'in' ? `In ${t}` : s === 'late' ? `Late ${t}` : 'Absent'}</span></div>)}
        </div>
      </div>
    </div>
  );
}

/* Scene 5: analytics */
export function Analytics({ big = false }: { big?: boolean }) {
  const bars = [42, 55, 48, 62, 58, 71, 66, 79, 74, 86, 81, 92];
  return (
    <div className={`mk mk-ana ${big ? 'big' : ''}`}>
      <MockBar title="Business performance" icon={<BarChart3 size={13} />} />
      <div className="mk-kpis four">
        <div><small>Revenue</small><b>{rs(1284560)}</b><em>▲ 18%</em></div>
        <div><small>Invoices</small><b>1,482</b><em>▲ 9%</em></div>
        <div><small>Avg. bill</small><b>{rs(867)}</b><em>▲ 4%</em></div>
        <div><small>Stock value</small><b>{rs(642300)}</b><em className="flat">—</em></div>
      </div>
      <div className="mk-chart" aria-hidden="true">{bars.map((h, i) => <span key={i} style={{ height: `${h}%` }} />)}</div>
      <div className="mk-axis">{['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((m) => <span key={m}>{m}</span>)}</div>
    </div>
  );
}

/* Showcase-only mock-ups */
/** The sample invoice's own lines. Everything below is added up from these, so the bill always agrees with itself. */
const INV_LINES: Array<[string, number, number]> = [['Cotton fabric (m)', 40, 180], ['Silk thread', 12, 95], ['Packing charge', 1, 250]];
const INV_SUB = INV_LINES.reduce((t, [, q, r]) => t + q * r, 0);
const INV_TAX = INV_SUB * 0.025;
export const INV_TOTAL = INV_SUB + INV_TAX * 2;

export function InvoiceMock() {
  return (
    <div className="mk mk-inv">
      <MockBar title="New invoice" icon={<Receipt size={13} />} />
      <div className="mk-inv-head"><div><small>Customer</small><b>Nila Textiles</b><small>GSTIN 33ABCDE1234F1Z5</small></div><div><small>Invoice</small><b>INV-2026-27-0214</b><small>Due in 15 days</small></div></div>
      <div className="mk-inv-table">
        <div className="th"><span>Item</span><span>Qty</span><span>Rate</span><span>Amount</span></div>
        {INV_LINES.map(([n, q, r]) => <div key={n}><span>{n}</span><span>{q}</span><span>{rs(r)}</span><span>{rs(q * r)}</span></div>)}
      </div>
      <div className="mk-inv-foot"><div><span>Taxable value</span><b>{rs(INV_SUB)}</b></div><div><span>CGST 2.5%</span><b>{rs2(INV_TAX)}</b></div><div><span>SGST 2.5%</span><b>{rs2(INV_TAX)}</b></div><div className="tot"><span>Total</span><b>{rs2(INV_TOTAL)}</b></div></div>
      <div className="mk-inv-actions"><span className="mk-chipbtn"><Smartphone size={12} /> WhatsApp</span><span className="mk-chipbtn">PDF</span><span className="mk-chipbtn primary">Save &amp; send</span></div>
    </div>
  );
}

export function InventoryMock() {
  const rows = [['Basmati Rice 5 kg', 'RC-005', 128, 'ok'], ['Sunflower Oil 1 L', 'OL-001', 14, 'low'], ['Toor Dal 1 kg', 'DL-001', 44, 'ok'], ['Sugar 1 kg', 'SG-001', 0, 'out'], ['Tea 250 g', 'TE-250', 63, 'ok']] as const;
  return (
    <div className="mk mk-stockm">
      <MockBar title="Stock · Main godown" icon={<Package size={13} />} />
      <div className="mk-kpis"><div><b>1,248</b><small>Items</small></div><div><b>23</b><small>Low stock</small></div><div><b>4</b><small>Out of stock</small></div></div>
      <div className="mk-inv-table stock">
        <div className="th"><span>Item</span><span>SKU</span><span>On hand</span><span>Status</span></div>
        {rows.map(([n, sku, q, s]) => <div key={n}><span>{n}</span><span>{sku}</span><span>{q}</span><span><i className={`mk-tag ${s === 'ok' ? 'in' : s === 'low' ? 'late' : 'absent'}`}>{s === 'ok' ? 'In stock' : s === 'low' ? 'Reorder' : 'Out'}</i></span></div>)}
      </div>
      <div className="mk-stock"><Truck size={13} /> Purchase order PO-0042 suggested for 3 items</div>
    </div>
  );
}

export function EmployeesMock() {
  const rows = [['Priya S', 'Cashier', 'Present', '9h 12m'], ['Rahul K', 'Store manager', 'Present', '8h 40m'], ['Anitha M', 'Accountant', 'Absent', '—'], ['Vignesh R', 'Sales', 'Late', '7h 55m']] as const;
  return (
    <div className="mk mk-emp">
      <MockBar title="Employees" icon={<Users size={13} />} />
      <div className="mk-inv-table emp">
        <div className="th"><span>Name</span><span>Role</span><span>Today</span><span>Hours</span></div>
        {rows.map(([n, r, s, h]) => <div key={n}><span className="mk-person"><span className="mk-av">{n[0]}</span>{n}</span><span>{r}</span><span><i className={`mk-tag ${s === 'Present' ? 'in' : s === 'Late' ? 'late' : 'absent'}`}>{s}</i></span><span><Clock size={11} /> {h}</span></div>)}
      </div>
      <div className="mk-month" aria-hidden="true">{Array.from({ length: 30 }, (_, i) => <span key={i} className={i % 7 === 6 ? 'off' : i === 11 || i === 23 ? 'abs' : ''} />)}</div>
    </div>
  );
}

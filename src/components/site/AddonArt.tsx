/**
 * A small picture of what each add-on actually does.
 *
 * A price and three lines of text do not tell a shop owner what "Tally export" or "Field sales team" is. Each
 * add-on gets its own miniature of the screen it really draws -- a quote being sent, a godown transfer, a
 * collector's round -- built from divs in the brand palette rather than a stock photograph or a generic icon,
 * so it stays sharp at any size, weighs nothing, and cannot show a warehouse to explain accounting.
 *
 * Every miniature is decorative: it carries aria-hidden and the card's own heading does the describing.
 */
import type { JSX } from 'react';

/** The frame each miniature sits in: a lit surface with the shop's own light falling across it. */
function Mini({ children, tone = 'mist' }: { children: React.ReactNode; tone?: 'mist' | 'navy' | 'mint' }) {
  return (
    <div className={`ad-art ad-${tone}`} aria-hidden="true">
      <div className="ad-art-in">{children}</div>
    </div>
  );
}

/* --- Sales -------------------------------------------------------------- */

/** Quotes, orders & challans: three papers fanned, the front one stamped and on its way out. */
const quotes_orders = () => (
  <Mini>
    <i className="ad-paper p3" />
    <i className="ad-paper p2" />
    <div className="ad-paper p1">
      <b className="ad-t">Quote</b>
      <i className="ad-l w70" /><i className="ad-l w50" />
      <span className="ad-chip good">Sent</span>
    </div>
    <svg className="ad-fly" viewBox="0 0 24 24" fill="none"><path d="M3 12 21 4l-6 17-3-7-9-2Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
  </Mini>
);

/** Recurring invoices: a month grid where the same bill lands again every cycle. */
const recurring = () => (
  <Mini>
    <div className="ad-cal">
      {Array.from({ length: 20 }, (_, i) => <i key={i} className={i % 7 === 3 ? 'on' : ''} />)}
    </div>
    <span className="ad-chip lime ad-tr">Every month</span>
    <svg className="ad-loop" viewBox="0 0 24 24" fill="none"><path d="M20 11a8 8 0 1 0-2.3 6.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /><path d="M20 4v7h-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
  </Mini>
);

/** Offers & loyalty: a price tag coming off the total, and points stacking up. */
const offers_loyalty = () => (
  <Mini tone="mint">
    <div className="ad-tag"><b>20%</b><i /></div>
    <div className="ad-till">
      <div className="ad-row"><span>Subtotal</span><b>₹1,200</b></div>
      <div className="ad-row cut"><span>Festival offer</span><b>−₹240</b></div>
      <div className="ad-row tot"><span>To pay</span><b>₹960</b></div>
    </div>
    <div className="ad-stars">{[0, 1, 2, 3, 4].map((i) => <i key={i} style={{ animationDelay: `${i * 110}ms` }} />)}</div>
  </Mini>
);

/* --- Buying and stock ---------------------------------------------------- */

/** Purchases & expenses: a supplier's bill and what is still owed on it. */
const purchases = () => (
  <Mini>
    <div className="ad-bill">
      <b className="ad-t">Supplier bill</b>
      <div className="ad-row"><span>Goods</span><b>₹8,400</b></div>
      <div className="ad-row"><span>GST 18%</span><b>₹1,512</b></div>
      <div className="ad-row tot"><span>Owed</span><b>₹9,912</b></div>
    </div>
    <span className="ad-chip warn ad-br">Due in 7 days</span>
  </Mini>
);

/** Advanced inventory: stock moving between two godowns. */
const inventory_plus = () => (
  <Mini>
    <div className="ad-godown g1"><i /><i /><i /><b>Shop</b></div>
    <svg className="ad-move" viewBox="0 0 40 12" fill="none"><path d="M2 6h32m0 0-5-4m5 4-5 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
    <div className="ad-godown g2"><i /><i /><b>Godown</b></div>
    <span className="ad-chip lime ad-tr">24 moved</span>
  </Mini>
);

/** More stores: shop fronts, one of them newly added. */
const extra_stores = () => (
  <Mini>
    <div className="ad-shops">
      {['Main', 'MG Road', 'New'].map((n, i) => (
        <div key={n} className={`ad-shop${i === 2 ? ' fresh' : ''}`}><span /><b>{n}</b></div>
      ))}
    </div>
    <span className="ad-chip good ad-br">+1 store</span>
  </Mini>
);

/** More warehouses: racks, with space opening up on the last one. */
const extra_warehouses = () => (
  <Mini>
    <div className="ad-racks">
      {[0, 1, 2].map((r) => (
        <div key={r} className={`ad-rack${r === 2 ? ' fresh' : ''}`}>{[0, 1, 2].map((s) => <i key={s} className={r === 2 && s > 0 ? 'empty' : ''} />)}</div>
      ))}
    </div>
    <span className="ad-chip lime ad-br">+1 godown</span>
  </Mini>
);

/** Another business: a second GSTIN with its own books, side by side. */
const extra_business = () => (
  <Mini>
    <div className="ad-gst g1"><b>Traders</b><small>32AAB…1Z5</small><i className="ad-l w70" /><i className="ad-l w40" /></div>
    <div className="ad-gst g2 fresh"><b>Agencies</b><small>32AAC…3Z9</small><i className="ad-l w60" /><i className="ad-l w50" /></div>
    <span className="ad-chip good ad-tr">Separate books</span>
  </Mini>
);

/* --- Money ---------------------------------------------------------------- */

/** Full accounting: a ledger whose two sides come out level. */
const accounting = () => (
  <Mini>
    <div className="ad-ledger">
      <div className="ad-lh"><span>Account</span><span>Debit</span><span>Credit</span></div>
      {[['Sales', '', '42,000'], ['Cash', '18,500', ''], ['Bank', '23,500', '']].map((r) => (
        <div key={r[0]} className="ad-lr"><span>{r[0]}</span><span>{r[1]}</span><span>{r[2]}</span></div>
      ))}
      <div className="ad-lr bal"><span>Balanced</span><span>42,000</span><span>42,000</span></div>
    </div>
  </Mini>
);

/** Tally export & data import: books crossing between two files. */
const tally = () => (
  <Mini>
    <div className="ad-file f1"><b>Corpus360</b><i className="ad-l w70" /><i className="ad-l w50" /></div>
    <svg className="ad-swap" viewBox="0 0 44 24" fill="none">
      <path d="M4 8h32m0 0-5-4m5 4-5 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M40 18H8m0 0 5-4m-5 4 5 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" opacity=".55" />
    </svg>
    <div className="ad-file f2"><b>Tally</b><i className="ad-l w60" /><i className="ad-l w40" /></div>
  </Mini>
);

/** Microfinance: money lent out, and the instalments coming back. */
const lending = () => (
  <Mini>
    <div className="ad-loan"><b className="ad-t">Loan ₹25,000</b>
      <div className="ad-sched">{[1, 1, 1, 0, 0, 0].map((paid, i) => <i key={i} className={paid ? 'paid' : ''} style={{ animationDelay: `${i * 90}ms` }} />)}</div>
      <div className="ad-row"><span>Collected</span><b>₹12,500</b></div>
    </div>
    <span className="ad-chip warn ad-br">2 overdue</span>
  </Mini>
);

/* --- People --------------------------------------------------------------- */

/** Field sales team: the day's route and where the salesman has been. */
const field = () => (
  <Mini tone="navy">
    <svg className="ad-map" viewBox="0 0 120 80" fill="none">
      <path d="M8 66C26 58 30 30 52 28s26 24 46 14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="4 5" />
    </svg>
    {[[14, 62], [48, 26], [96, 40]].map(([x, y], i) => <span key={i} className="ad-pin" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${i * 260}ms` }} />)}
    <span className="ad-chip lime ad-br">6 visits today</span>
  </Mini>
);

/** HR & people: the staff list, with today's state against each name. */
const hr = () => (
  <Mini>
    {[['Anitha M', 'Present'], ['Rahul S', 'Leave'], ['Faisal K', 'Present']].map(([n, s], i) => (
      <div key={n} className="ad-person" style={{ animationDelay: `${i * 120}ms` }}>
        <span className="ad-av" />
        <b>{n}</b>
        <em className={s === 'Present' ? 'ok' : 'off'}>{s}</em>
      </div>
    ))}
  </Mini>
);

/** AI assistant: a question asked of the business, and a bill read from a photo. */
const ai = () => (
  <Mini tone="navy">
    <div className="ad-ask">Which items are running out?</div>
    <div className="ad-reply"><i className="ad-l w70" /><i className="ad-l w50" /><i className="ad-l w60" /></div>
    <span className="ad-spark" />

    <span className="ad-chip lime ad-br">Reads bill photos</span>
  </Mini>
);

export const ADDON_ART: Record<string, () => JSX.Element> = {
  quotes_orders, recurring, offers_loyalty, purchases, inventory_plus, extra_stores, extra_warehouses,
  extra_business, accounting, tally, lending, field, hr, ai,
};

/** The picture for one add-on, or nothing at all when we have no honest picture of it. */
export function AddonArt({ feature }: { feature: string }) {
  const Art = ADDON_ART[feature];
  return Art ? <Art /> : null;
}

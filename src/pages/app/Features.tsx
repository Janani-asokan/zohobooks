import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, Clock, CreditCard, Loader2, Puzzle, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { api, ApiError } from '@/api/client';
import { payWith } from '@/lib/cashfree';
import { licenseTax } from '../../../shared/licenseTax';
import { useToast } from '@/context/ToastContext';
import { useMut, useOrg } from '@/api/hooks';
import { templateByKey } from '../../../shared/templates';
import { useAuth, useShopUser } from '@/context/AuthContext';
import { Badge, Field, Modal, PageHeader } from '@/components/ui';
import { AddonArt } from '@/components/site/AddonArt';
import { fmtDate, money } from '@/lib/format';

type Cycle = 'yearly' | 'monthly';
/** What the server says a purchase covers and costs: the calendar period, the price and the tax on it. */
interface FeatureQuote {
  cycle: Cycle; years: number; base: number; note: string; partMonth: boolean;
  period: { start: string; end: string; days: number; whole: boolean };
  tax: { base: number; cgst: number; sgst: number; igst: number; total: number; interState: boolean };
}
interface Level { key: string; name: string; description: string; monthly: number; yearly: number }
interface ShopFeature {
  key: string; name: string; group: string; summary: string; includes: string[]; levels: Level[]; retired?: string | null;
  on: boolean; level: string | null; source: string | null; endsOn: string | null; cycle: Cycle; requested: { level: string; at: string } | null;
  /** Whether this add-on carries on past endsOn, and whether this business is allowed to stop it. */
  renews: boolean; canStopRenewal: boolean;
}
interface HistoryRow { id: string; feature: string; level: string; status: string; source: string; startsOn: string; endsOn: string | null; monthlyPrice: number | null; createdAt: string }

/** Everything every shop gets, whatever add-ons it has. */
const CORE = ['GST invoices, bill of supply and credit notes', 'Counter billing (POS)', 'Customers, payments received and dues', 'Items, stock and low-stock alerts', 'Sales, profit and GST reports (GSTR-1, GSTR-3B)', 'Banking and cash', 'WhatsApp sharing, UPI QR and printing', 'Staff logins with roles', 'Staff attendance: thumb scanner, phone check-in, shifts and leave'];

const SOURCE: Record<string, string> = { trial: 'Trial', paid: 'On', complimentary: 'On', grandfathered: 'On' };

/** The owner picks the add-ons the business needs, sees what each costs, and asks for one in one tap. */
export default function Features() {
  const { refresh } = useAuth();
  const me = useShopUser();
  const orgType = useOrg().data?.businessType;
  const trade = orgType ? templateByKey(orgType) : undefined;
  const [params] = useSearchParams();
  const focus = params.get('f');
  const toast = useToast();
  const q = useQuery({ queryKey: ['features'], queryFn: () => api.get<{ features: ShopFeature[]; history: HistoryRow[]; onlinePayments: boolean; placeOfSupply: string }>('/shop/features') });
  const [buy, setBuy] = useState<{ f: ShopFeature; level: string; years: number; cycle: Cycle } | null>(null);
  const [paying, setPaying] = useState(false);
  const [ask, setAsk] = useState<{ f: ShopFeature; level: string; note: string } | null>(null);
  const request = useMut((v: { key: string; level: string; note: string }) => api.post(`/shop/features/${v.key}/request`, { level: v.level, note: v.note }), [['features']],
    { success: 'Request sent. We will call you to confirm and turn it on.' });
  const withdraw = useMut((key: string) => api.del(`/shop/features/${key}/request`), [['features']], { success: 'Request withdrawn' });
  /**
   * Stop an add-on renewing, or put it back. It keeps working to the day it is paid to either way — this only
   * decides whether we ask for the next period.
   */
  const renewal = useMut((v: { key: string; renews: boolean }) => api.put(`/shop/features/${v.key}/renewal`, { renews: v.renews }),
    [['features']], { success: (_o, v) => (v.renews ? 'It will renew' : 'It will not be renewed. It stays on until the date you have paid to.') });

  useEffect(() => { refresh(); }, [refresh]); // pick up features the platform turned on since sign-in
  useEffect(() => {
    if (focus && q.data) document.getElementById(`feature-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focus, q.data]);

  /**
   * Asks our server whether Cashfree says the order is paid. The browser is never believed about money: it only
   * says which order to look up. Safe to call twice -- the server does nothing the second time.
   */
  const settle = async (orderId: string) => {
    try {
      const r = await api.post<{ ok: boolean }>('/shop/features/checkout/verify', { orderId });
      if (r.ok) {
        toast('success', 'Add-on turned on', 'It is ready to use now.');
        await refresh();
        void q.refetch();
      } else {
        toast('info', 'Payment not confirmed yet', 'If money has left your account it will be matched within a few minutes, and the add-on turns on by itself.');
      }
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : 'Could not check the payment');
    }
  };

  // A shop paying by UPI often leaves the app and comes back through Cashfree's return link, so the order id
  // arrives in the address bar. Check it once, then clean the address so a reload doesn't re-check.
  useEffect(() => {
    const back = new URLSearchParams(window.location.search).get('order');
    if (!back) return;
    window.history.replaceState({}, '', window.location.pathname);
    void settle(back);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const payNow = async () => {
    if (!buy) return;
    setPaying(true);
    try {
      const order = await api.post<{ orderId: string; paymentSessionId: string; mode: string }>(
        `/shop/features/${buy.f.key}/order`, { level: buy.level, years: buy.years, cycle: buy.cycle },
      );
      const r = await payWith(order.mode, order.paymentSessionId);
      if (r?.error) {
        // The shop closed the window or the payment was declined. Nothing was charged and nothing was turned on.
        toast('info', 'Payment not completed', r.error.message || 'Nothing has been charged. You can try again.');
      } else {
        setBuy(null);
        await settle(order.orderId);
      }
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : (e as Error).message);
    } finally {
      setPaying(false);
    }
  };

  const groups = useMemo(() => {
    const m = new Map<string, ShopFeature[]>();
    for (const f of q.data?.features ?? []) m.set(f.group, [...(m.get(f.group) ?? []), f]);
    return [...m.entries()];
  }, [q.data]);
  const monthly = (q.data?.features ?? []).filter((f) => f.on && f.source === 'paid').reduce((s, f) => s + (f.levels.find((l) => l.key === f.level)?.monthly ?? 0), 0);

  return (
    <div className="page" style={{ maxWidth: 1080 }}>
      <PageHeader title="Features & add-ons" icon={Puzzle}
        subtitle="Pay only for what your business uses. Turning something off hides it; nothing you saved is ever deleted." />

      {me.shop.licenseExpired && (
        <div className="card card-body" style={{ borderColor: 'var(--amber-300, #fcd34d)', background: 'var(--amber-50, #fffbeb)', marginBottom: 16 }}>
          <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <div>
              <strong>Your licence expired on {fmtDate(me.shop.licenseEnd)}.</strong>
              <p className="small muted" style={{ margin: '4px 0 0' }}>Nothing has been deleted. Choose the add-ons you want to keep or add, then renew — they switch on with the licence.</p>
            </div>
            <Link to="/app/billing" className="btn btn-primary"><CreditCard size={15} /> Renew the licence</Link>
          </div>
        </div>
      )}

      <section className="card card-body feature-core">
        <div><h3 style={{ margin: 0 }}><Check size={16} /> Included for every business</h3>
          <ul className="feature-includes cols">{CORE.map((c) => <li key={c}><Check size={14} /> {c}</li>)}</ul></div>
        {monthly > 0 && <div className="feature-total"><span className="small muted">Your add-ons</span><strong>{money(monthly)}</strong><span className="small muted">per month</span></div>}
      </section>

      {/* AI credits are a working feature, not a shop window: with the licence lapsed the call is refused, so the
          card would sit there as a grey block forever. */}
      {me.has('ai') && !me.shop.licenseExpired && <AiCreditsCard />}

      {q.isLoading && <div className="skeleton mt-16" style={{ height: 320 }} />}
      {/* One continuous grid (each card names its area), so a group with a single add-on leaves no empty half-row. */}
      {groups.length > 0 && (
        <section className="mt-16 feature-grid-wrap">
          <div className="feature-grid">
            {groups.flatMap(([group, list]) => list.map((f) => ({ f, group }))).map(({ f, group }) => {
              const lvl = f.levels.find((l) => l.key === (f.level ?? f.requested?.level)) ?? f.levels[0]!;
              return (
                <article key={f.key} id={`feature-${f.key}`} className={`card feature-card ${f.on ? 'is-on' : ''} ${focus === f.key ? 'is-focus' : ''}`}>
                  <span className="feature-area">{group}</span>
                  <AddonArt feature={f.key} />
                  <div className="row between" style={{ alignItems: 'flex-start', gap: 8 }}>
                    <div style={{ minWidth: 0 }}><h4>{f.name}</h4>{trade?.features.includes(f.key) && <span className="small" style={{ color: 'var(--brand-700)', fontWeight: 600 }}>Recommended for {trade.name.toLowerCase()}</span>}</div>
                    {f.on ? <Badge tone={f.source === 'trial' ? 'amber' : 'green'}>{SOURCE[f.source ?? ''] ?? 'On'}{f.endsOn ? `${f.cycle === 'monthly' ? ' · monthly, paid to ' : ' till '}${fmtDate(f.endsOn)}` : ''}</Badge>
                      : f.requested ? <Badge tone="violet"><Clock size={12} /> Asked {fmtDate(String(f.requested.at).slice(0, 10))}</Badge> : <Badge tone="gray">Off</Badge>}
                  </div>
                  <p className="small muted">{f.summary}</p>
                  {f.retired && <p className="small" style={{ color: 'var(--amber-700)', margin: '4px 0 0' }}>{f.retired}</p>}
                  <ul className="feature-includes">{f.includes.map((i) => <li key={i}><Check size={14} /> {i}</li>)}</ul>
                  <div className="feature-price">
                    {f.levels.length > 1 ? <span className="small muted">From </span> : null}
                    <strong>{money(Math.min(...f.levels.map((l) => l.monthly)))}</strong><span className="small muted"> / month · {money(lvl.yearly)} / year</span>
                  </div>
                  {f.on && f.levels.length > 1 && <p className="small muted">Level: {lvl.name}</p>}
                  {f.on && f.canStopRenewal && f.endsOn && (
                    <p className="small feature-renewal">
                      {f.renews
                        ? <>Renews after {fmtDate(f.endsOn)}. <button type="button" className="linkish" disabled={renewal.isPending}
                          onClick={() => renewal.mutate({ key: f.key, renews: false })}>Don’t renew</button></>
                        : <><b>Ends {fmtDate(f.endsOn)}.</b> It keeps working until then and nothing you have entered is removed.{' '}
                          <button type="button" className="linkish" disabled={renewal.isPending}
                            onClick={() => renewal.mutate({ key: f.key, renews: true })}>Keep it</button></>}
                    </p>
                  )}
                  <CardAction f={f} pay={q.data?.onlinePayments ?? false} busy={withdraw.isPending}
                    onBuy={(level) => setBuy({ f, level, years: 1, cycle: 'yearly' })} onAsk={(level) => setAsk({ f, level, note: '' })}
                    onWithdraw={() => withdraw.mutate(f.key)} />
                </article>
              );
            })}
          </div>
        </section>
      )}

      {!!q.data?.history.length && (
        <details className="card mt-16">
          <summary className="card-body strong" style={{ cursor: 'pointer' }}>History</summary>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Feature</th><th>What happened</th><th>From</th><th>To</th><th className="num">Price / month</th></tr></thead>
            <tbody>{q.data.history.map((h) => (
              <tr key={h.id}>
                <td>{q.data.features.find((f) => f.key === h.feature)?.name ?? h.feature}</td>
                <td>{h.status === 'requested' ? 'Asked for' : h.status === 'active' ? (h.source === 'trial' ? 'Trial' : 'Turned on') : h.source === 'request' ? 'Request closed' : 'Ended'}</td>
                <td>{fmtDate(h.startsOn)}</td><td>{h.endsOn ? fmtDate(h.endsOn) : '—'}</td>
                <td className="num">{h.monthlyPrice == null ? '—' : money(h.monthlyPrice)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </details>
      )}

      <Modal open={!!ask} onClose={() => setAsk(null)} title={ask ? `Turn on ${ask.f.name}` : ''}
        subtitle="We will call you to confirm and turn it on. Nothing is charged until then."
        footer={<><button className="btn btn-secondary" onClick={() => setAsk(null)}>Cancel</button>
          <button className="btn btn-primary" disabled={request.isPending} onClick={() => ask && request.mutate({ key: ask.f.key, level: ask.level, note: ask.note }, { onSuccess: () => setAsk(null) })}>Send request</button></>}>
        {ask && <div className="stack" style={{ gap: 12 }}>
          {ask.f.levels.length > 1 ? (
            <div className="stack" role="radiogroup" aria-label="Level" style={{ gap: 8 }}>
              {ask.f.levels.map((l) => (
                <label key={l.key} className={`feature-level ${ask.level === l.key ? 'active' : ''}`}>
                  <input type="radio" name="level" checked={ask.level === l.key} onChange={() => setAsk({ ...ask, level: l.key })} />
                  <span><strong>{l.name}</strong> · {money(l.monthly)} / month<br /><span className="small muted">{l.description}</span></span>
                </label>
              ))}
            </div>
          ) : (
            <p><strong>{money(ask.f.levels[0]!.monthly)}</strong> per month, or {money(ask.f.levels[0]!.yearly)} for a year (two months free).</p>
          )}
          <Field label="Anything we should know? (optional)"><textarea id="ft-note" className="textarea" rows={2} value={ask.note} onChange={(e) => setAsk({ ...ask, note: e.target.value })} placeholder="For example: we have 3 counters" /></Field>
        </div>}
      </Modal>

      <BuyModal buy={buy} place={q.data?.placeOfSupply ?? ''} paying={paying} onLevel={(level) => buy && setBuy({ ...buy, level })}
        onYears={(years) => buy && setBuy({ ...buy, years })} onCycle={(cycle) => buy && setBuy({ ...buy, cycle })}
        onClose={() => setBuy(null)} onPay={payNow} />
    </div>
  );
}

/**
 * The one thing this card offers right now. Every add-on gets a way forward, whatever state it is in: an add-on
 * with levels can always be paid up to a higher level, including one the platform granted for free, because a
 * shop that has outgrown its two extra stores has to be able to buy the next two. The only card without a
 * button is one that is on, free, single-level and has no end date -- there is genuinely nothing to pay for,
 * and it says so instead of looking broken.
 */
function CardAction({ f, pay, busy, onBuy, onAsk, onWithdraw }: {
  f: ShopFeature; pay: boolean; busy: boolean;
  onBuy: (level: string) => void; onAsk: (level: string) => void; onWithdraw: () => void;
}) {
  if (f.requested) return <button className="btn btn-secondary btn-block" disabled={busy} onClick={onWithdraw}>Withdraw request</button>;
  const here = f.level ?? f.levels[0]!.key;
  const start = () => (pay ? onBuy(here) : onAsk(here));
  const Icon = pay ? CreditCard : Sparkles;

  if (!f.on) {
    return <button className="btn btn-primary btn-block" onClick={() => (pay ? onBuy(f.levels[0]!.key) : onAsk(f.levels[0]!.key))}>
      <Icon size={15} /> {pay ? 'Buy & turn on' : 'Ask to turn on'}</button>;
  }
  if (f.source === 'trial') {
    return <button className="btn btn-secondary btn-block" onClick={start}><Icon size={15} /> {pay ? 'Keep it after the trial' : 'Ask to keep it after the trial'}</button>;
  }
  if (f.levels.length > 1) {
    return <button className="btn btn-secondary btn-block" onClick={start}><Icon size={15} /> {pay ? 'Add more or change level' : 'Ask to change level'}</button>;
  }
  if (f.endsOn) {
    return <button className="btn btn-secondary btn-block" onClick={start}><Icon size={15} /> {pay ? (f.cycle === 'monthly' ? 'Pay for next month' : `Keep it after ${fmtDate(f.endsOn)}`) : 'Ask to keep it'}</button>;
  }
  if (f.source === 'paid') {
    return <button className="btn btn-secondary btn-block" onClick={start}><Icon size={15} /> {pay ? 'Renew for another year' : 'Ask to renew'}</button>;
  }
  return <p className="small muted" style={{ margin: '10px 0 0' }}>On your account at no extra cost. Nothing to pay.</p>;
}

/** What the shop is about to pay for one add-on, with the GST our prices exclude spelled out before the gateway. */
function BuyModal({ buy, place, paying, onLevel, onYears, onCycle, onClose, onPay }: {
  buy: { f: ShopFeature; level: string; years: number; cycle: Cycle } | null; place: string; paying: boolean;
  onLevel: (level: string) => void; onYears: (years: number) => void; onCycle: (c: Cycle) => void;
  onClose: () => void; onPay: () => void;
}) {
  const lvl = buy?.f.levels.find((l) => l.key === buy.level);
  // An add-on with no monthly price is sold by the year only, so the choice is not offered for it.
  const canMonthly = !!lvl && lvl.monthly > 0;
  const cycle: Cycle = buy?.cycle === 'monthly' && canMonthly ? 'monthly' : 'yearly';
  /**
   * The period and the price come from the server: a month runs on the calendar, and what the part month at the
   * start costs is a policy, not something to work out in the browser.
   */
  const q = useQuery({
    queryKey: ['feature-quote', buy?.f.key, buy?.level, cycle, buy?.years],
    queryFn: () => api.get<FeatureQuote>(`/shop/features/${buy!.f.key}/quote?level=${buy!.level}&cycle=${cycle}&years=${buy!.years}`),
    enabled: !!buy && !!lvl,
  });
  const period = q.data && q.data.cycle === cycle ? q.data : null;
  const quote = period ? period.tax : buy && lvl ? licenseTax(lvl.yearly * buy.years, place) : null;
  return (
    <Modal open={!!buy} onClose={onClose}
      title={buy ? `${buy.f.on ? (buy.f.levels.length > 1 ? 'Change level' : 'Renew') : 'Turn on'} \u2014 ${buy.f.name}` : ''}
      subtitle={cycle === 'monthly'
        ? 'Billed by calendar month, the same way the subscription is, so everything falls due on one date. It switches on the moment the payment is confirmed.'
        : buy?.f.on
          ? 'Pay once for the year. The new level applies the moment the payment is confirmed, and any time left on the current one is added to it.'
          : 'Pay once for the year. It switches on the moment the payment is confirmed.'}
      footer={<><button className="btn btn-secondary" onClick={onClose} disabled={paying}>Cancel</button>
        <button className="btn btn-primary" disabled={paying || !quote} onClick={onPay}>
          {paying ? <Loader2 size={15} className="spin" /> : <CreditCard size={15} />} Pay {quote ? money(quote.total) : ''}</button></>}>
      {buy && lvl && quote && (
        <div className="stack" style={{ gap: 12 }}>
          {buy.f.levels.length > 1 && (
            <div className="stack" role="radiogroup" aria-label="Level" style={{ gap: 8 }}>
              {buy.f.levels.map((l) => (
                <label key={l.key} className={`feature-level ${buy.level === l.key ? 'active' : ''}`}>
                  <input type="radio" name="buy-level" checked={buy.level === l.key} onChange={() => onLevel(l.key)} />
                  <span><strong>{l.name}</strong> · {cycle === 'monthly' && l.monthly > 0 ? `${money(l.monthly)} / month` : `${money(l.yearly)} / year`}<br /><span className="small muted">{l.description}</span></span>
                </label>
              ))}
            </div>
          )}
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <span className="small muted">How you pay</span>
            <div className="segmented">
              <button className={cycle === 'yearly' ? 'active' : ''} onClick={() => onCycle('yearly')}>By the year</button>
              <button className={cycle === 'monthly' ? 'active' : ''} disabled={!canMonthly} onClick={() => onCycle('monthly')}
                title={canMonthly ? undefined : 'This add-on has no monthly price'}>By the month</button>
            </div>
          </div>
          {canMonthly && (
            <p className="small muted" style={{ margin: 0 }}>
              {money(lvl.monthly)} a month, or {money(lvl.yearly)} for a year — paying yearly saves{' '}
              {money(Math.max(0, lvl.monthly * 12 - lvl.yearly))}. Prices are before GST.
            </p>
          )}
          {cycle === 'yearly' ? (
            <div className="row" style={{ gap: 10 }}>
              <span className="small muted">Term</span>
              <div className="segmented">{[1, 2, 3].map((y) => <button key={y} className={buy.years === y ? 'active' : ''} onClick={() => onYears(y)}>{y} year{y > 1 ? 's' : ''}</button>)}</div>
            </div>
          ) : (
            <p className="small muted" style={{ margin: 0 }}>
              {period
                ? <>This payment covers <strong>{fmtDate(period.period.start)} – {fmtDate(period.period.end)}</strong>. {period.note.replace(/^\S+ to \S+\. /, '')} After this it runs from the 1st to the last day of each month, and we email you before each one is due — nothing is charged on its own.</>
                : 'Working out this month…'}
            </p>
          )}
          <div className="lic-quote small muted">
            <div className="row"><span>{buy.f.name}{buy.f.levels.length > 1 ? ` · ${lvl.name}` : ''} · {cycle === 'monthly' ? (period ? `${fmtDate(period.period.start)} – ${fmtDate(period.period.end)}` : 'this month') : `${buy.years} year${buy.years > 1 ? 's' : ''}`}</span><span style={{ marginLeft: 'auto' }}>{money(quote.base)}</span></div>
            {quote.interState
              ? <div className="row"><span>IGST 18%</span><span style={{ marginLeft: 'auto' }}>{money(quote.igst)}</span></div>
              : <><div className="row"><span>CGST 9%</span><span style={{ marginLeft: 'auto' }}>{money(quote.cgst)}</span></div>
                 <div className="row"><span>SGST 9%</span><span style={{ marginLeft: 'auto' }}>{money(quote.sgst)}</span></div></>}
            <div className="row strong" style={{ color: 'var(--text)' }}><span>Total payable</span><span style={{ marginLeft: 'auto' }}>{money(quote.total)}</span></div>
          </div>
          <p className="small muted row" style={{ gap: 6 }}><ShieldCheck size={14} /> UPI, cards &amp; netbanking · secured by Cashfree. A GST tax invoice is emailed to you.</p>
        </div>
      )}
    </Modal>
  );
}

interface AiUsage {
  balance: { level: string | null; included: number; topups: number; allowance: number; used: number; left: number; pct: number };
  byUser: Array<{ name: string; credits: number; calls: number }>;
  byPurpose: Array<{ purpose: string; label: string; credits: number; calls: number }>;
  months: Array<{ month: string; credits: number }>;
  pack: { credits: number; price: number };
  requested: { credits: number; price: number; at: string } | null;
}

/** This month's AI credits: how much is left, who used it on what, and asking for more. */
function AiCreditsCard() {
  const q = useQuery({ queryKey: ['ai-usage'], queryFn: () => api.get<AiUsage>('/shop/ai/usage') });
  const ask = useMut(() => api.post('/shop/ai/topup', {}), [['ai-usage']], { success: 'Request sent. We will call you to add the credits.' });
  const withdraw = useMut(() => api.del('/shop/ai/topup'), [['ai-usage']], { success: 'Request withdrawn' });
  const d = q.data;
  // A failed call must not leave a grey block on the page for ever.
  if (q.isError) return null;
  if (!d) return <div className="skeleton mt-16" style={{ height: 160 }} />;
  const b = d.balance;
  const tone = b.pct >= 100 ? 'full' : b.pct >= 80 ? 'warn' : '';
  return (
    <section className="card card-body mt-16" id="ai-credits">
      <div className="row between" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0, display: 'flex', gap: 8, alignItems: 'center' }}><Zap size={16} /> AI credits this month</h3>
          <p className="small muted" style={{ margin: '4px 0 0' }}>Every AI answer, bill photo or suggestion uses a few credits. They reset on the 1st.</p>
        </div>
        <div style={{ textAlign: 'right' }}><strong style={{ fontSize: 22 }}>{Math.floor(b.left).toLocaleString('en-IN')}</strong><span className="small muted"> of {b.allowance.toLocaleString('en-IN')} left</span></div>
      </div>
      <div className={`ai-meter mt-16 ${tone}`} role="progressbar" aria-valuenow={b.pct} aria-valuemin={0} aria-valuemax={100} aria-label="AI credits used"><span style={{ width: `${b.pct}%` }} /></div>
      <p className="small muted" style={{ margin: '6px 0 0' }}>
        {b.pct >= 100 ? 'Used up. AI tools are paused until the 1st; bills, invoices and everything else keep working, and bill photos use the basic reader.'
          : b.pct >= 80 ? `${b.pct}% used. Ask for more before it runs out.` : `${b.pct}% used`}
        {b.topups > 0 && ` · includes ${b.topups.toLocaleString('en-IN')} extra credits added this month`}
      </p>
      <div className="ai-usage-grid">
        <div><div className="small strong">By person</div>
          {d.byUser.length ? <ul className="feature-includes">{d.byUser.map((u) => <li key={u.name}><span style={{ flex: 1 }}>{u.name}</span><span className="muted">{Math.round(u.credits)} · {u.calls} use{u.calls === 1 ? '' : 's'}</span></li>)}</ul> : <p className="small muted">Nobody has used AI yet this month.</p>}</div>
        <div><div className="small strong">By tool</div>
          {d.byPurpose.length ? <ul className="feature-includes">{d.byPurpose.map((p) => <li key={p.purpose}><span style={{ flex: 1 }}>{p.label}</span><span className="muted">{Math.round(p.credits)}</span></li>)}</ul> : <p className="small muted">—</p>}</div>
        <div><div className="small strong">More credits</div>
          {d.requested ? <>
            <p className="small" style={{ margin: '8px 0' }}>You asked for {d.requested.credits.toLocaleString('en-IN')} more credits ({money(d.requested.price)}). We will call you to add them.</p>
            <button className="btn btn-secondary btn-sm" disabled={withdraw.isPending} onClick={() => withdraw.mutate(undefined)}>Withdraw request</button>
          </> : <>
            <p className="small muted" style={{ margin: '8px 0' }}>{d.pack.credits.toLocaleString('en-IN')} extra credits for this month cost {money(d.pack.price)}.</p>
            <button className="btn btn-primary btn-sm" disabled={ask.isPending} onClick={() => ask.mutate(undefined)}><Zap size={14} /> Ask for {d.pack.credits.toLocaleString('en-IN')} more</button>
          </>}</div>
      </div>
    </section>
  );
}

import { SalesPanel } from '@/components/SalesPanel';
import { isPaidShop } from '../../../shared/support';
import '@/styles/sales.css';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, ShieldCheck, Loader2, AlertTriangle, CheckCircle2, Phone, Download, Puzzle } from 'lucide-react';
import { api, ApiError, download } from '@/api/client';
import { useMut } from '@/api/hooks';
import { useAuth, useShopUser } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Badge, PageHeader } from '@/components/ui';
import { fmtDate, money } from '@/lib/format';
import { daysUntil } from '@/lib/fy';
import { LicenseCard, PlanLicenseCard } from '@/components/LicenseCard';
import { LicenseIncludes, licenseOf } from '@/components/LicenseWelcome';
import '@/styles/license.css';
import { licenseTax } from '../../../shared/licenseTax';
import { payWith } from '@/lib/cashfree';

type Cycle = 'yearly' | 'monthly';
interface Compare { perMonth: number; perYear: number; annualEffectiveMonthly: number; monthlyTwelve: number; annualSaving: number; monthlyUpliftPct: number }
interface BillingInfo {
  planId: string; planName: string; licenseStart: string; licenseEnd: string; onlinePayments: boolean;
  /** Whether this subscription is set to carry on past the date it is paid to. */
  renews: boolean; renewalStoppedAt: string | null;
  gstRate: number; placeOfSupply: string;
  billingCycle: Cycle;
  billingPolicy: { firstPeriod: 'prorated' | 'full'; graceDays: number };
  plans: Array<{ id: string; name: string; pricePerYear: number; pricePerMonth: number; maxUsers: number; maxBranches: number; maxInvoicesPerMonth: number | null; buyable: boolean; monthly: boolean; compare: Compare }>;
  payments: Array<{ id: string; amount: number; tax: number; years: number; planId: string; method: string; status: string; paidAt: string | null; createdAt: string; invoiceNo: string | null; cycle: Cycle; periodStart: string | null; periodEnd: string | null }>;
}
/** What the server says the next payment covers and costs. The screen never works this out for itself. */
interface CycleQuote {
  cycle: Cycle; years: number; base: number; note: string; partMonth: boolean;
  period: { start: string; end: string; days: number; whole: boolean };
  tax: { base: number; cgst: number; sgst: number; igst: number; total: number; interState: boolean };
}

export default function Billing() {
  const me = useShopUser();
  const { refresh } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['billing'], queryFn: () => api.get<BillingInfo>('/billing'), enabled: me.can('admin') });
  // A shop that picked a plan on the public pricing page arrives with it in the address bar, so the picker opens
  // on that plan instead of making them find it again.
  const [params] = useSearchParams();
  const [planId, setPlanId] = useState(params.get('plan') ?? '');
  const [years, setYears] = useState(1);
  const [cycle, setCycle] = useState<Cycle>('yearly');
  const [busy, setBusy] = useState(false);
  const days = daysUntil(me.shop.licenseEnd);
  // Only a paid plan can be bought. The trial is shown so a shop can see where it is, never selected to pay for.
  const chosen = data?.plans.find((p) => p.buyable && p.id === (planId || (data.planId === 'trial' ? 'standard' : data.planId)));
  // A plan with no monthly price can only be bought for the year, so the choice falls back rather than offering
  // something the server would refuse.
  const canMonthly = !!chosen?.monthly;
  const useCycle: Cycle = cycle === 'monthly' && canMonthly ? 'monthly' : 'yearly';
  /**
   * What the shop will actually be charged, asked of the server: for a month that means the real calendar
   * period and whatever the part month at the start comes to, which is not something to guess at in the browser.
   */
  const q = useQuery({
    queryKey: ['billing', 'quote', chosen?.id, useCycle, years],
    queryFn: () => api.get<CycleQuote>(`/billing/cycle-quote?planId=${chosen!.id}&cycle=${useCycle}&years=${years}`),
    enabled: !!chosen && me.can('admin'),
  });
  const quote = q.data && q.data.cycle === useCycle ? q.data.tax : chosen ? licenseTax(chosen.pricePerYear * years, data?.placeOfSupply ?? '') : null;
  const period = q.data && q.data.cycle === useCycle ? q.data : null;

  /**
   * Asks our server whether Cashfree says the order is paid. The browser is never believed about money: it only
   * says which order to look up. Safe to call twice -- the server does nothing the second time.
   */
  const settle = async (orderId: string, quiet = false) => {
    try {
      const r = await api.post<{ ok: boolean; status: string }>('/billing/cashfree/verify', { orderId });
      if (r.ok) {
        toast('success', 'Payment received', 'Your licence card is ready.');
        await refresh();
        qc.invalidateQueries({ queryKey: ['billing'] });
      } else if (!quiet) {
        toast('info', 'Payment not confirmed yet', 'If money has left your account it will be matched within a few minutes. This page will show it then.');
      }
      return r.ok;
    } catch (e) {
      if (!quiet) toast('error', e instanceof ApiError ? e.message : 'Could not check the payment');
      return false;
    }
  };

  // A customer who pays by UPI often leaves the app and comes back through Cashfree's return link, so the
  // order id arrives in the address bar. Check it once, then clean the address so a reload doesn't re-check.
  useEffect(() => {
    const back = new URLSearchParams(window.location.search).get('order');
    if (!back || !me.can('admin')) return;
    window.history.replaceState({}, '', window.location.pathname);
    void settle(back);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pay = async () => {
    if (!chosen) return;
    setBusy(true);
    try {
      const order = await api.post<{ orderId: string; paymentSessionId: string; mode: string; amount: number; description: string }>(
        '/billing/cashfree/order', { planId: chosen.id, years, cycle: useCycle },
      );
      const r = await payWith(order.mode, order.paymentSessionId);
      if (r?.error) {
        // The shop closed the window or the payment was declined. Nothing was charged, and the order row stays
        // 'created' so support can still see what was attempted.
        toast('info', 'Payment not completed', r.error.message || 'Nothing has been charged. You can try again.');
      } else {
        await settle(order.orderId);
      }
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // On the trial or after the license ends, the sales team helps choose a plan (customer care is for paid plans).
  const sales = !isPaidShop(me.shop) && (
    <section className="card card-body" style={{ marginBottom: 16 }}>
      <SalesPanel source="app" shop={{ name: me.shop.name, userName: me.user.name, phone: '', renew: true }} />
    </section>
  );
  if (!me.can('admin')) return <div className="page"><PageHeader title="Subscription" subtitle="Only the shop owner can manage the subscription." />{sales}</div>;

  return (
    <div className="page" style={{ maxWidth: 1080 }}>
      <PageHeader title="Subscription & billing" subtitle="Your Corpus360 Lite software license." />
      {me.shop.licenseExpired && (
        <div className="row" style={{ gap: 10, padding: '14px 16px', borderRadius: 8, background: 'var(--red-50)', color: 'var(--red-600)', marginBottom: 16, fontWeight: 600 }}>
          <AlertTriangle size={18} /> Your license expired on {fmtDate(me.shop.licenseEnd)}. Renew to unlock your workspace — your data is safe.
        </div>
      )}
      {/* Expiry must not shut the shop window. The add-ons it already owns, and the ones it could add, stay one
          click away so a renewal can be decided in full rather than guessed at. */}
      {me.shop.licenseExpired && (
        <div className="row" style={{ gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
          <Link to="/app/features" className="btn btn-secondary"><Puzzle size={15} /> See your add-ons</Link>
          <span className="small muted">Everything you have bought is still here. Pick what you want to keep, then renew.</span>
        </div>
      )}
      {/* The licence, as a card the business owns: plan edition, licensed-to name, number, dates and add-ons. */}
      <section className="card card-body" style={{ marginBottom: 16 }}>
        <div className="lic-panel">
          <LicenseCard l={licenseOf(me)} />
          <div className="stack" style={{ gap: 10 }}>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {days < 0 ? <Badge tone="red">Expired on {fmtDate(me.shop.licenseEnd)}</Badge> : days <= 30 ? <Badge tone="amber">{days} days left</Badge> : <Badge tone="green"><CheckCircle2 size={12} /> Active · {days} days left</Badge>}
            </div>
            <div className="lic-facts">
              <div><small>Edition</small><strong>Corpus360 Lite {me.shop.planName}</strong></div>
              <div><small>Licensed to</small><strong>{me.shop.name}</strong></div>
              <div><small>Valid</small><strong>{fmtDate(me.shop.licenseStart)} – {fmtDate(me.shop.licenseEnd)}</strong></div>
              <div><small>Seats</small><strong>{me.shop.limits.users} staff logins · {me.shop.limits.branches} {me.shop.limits.branches === 1 ? 'branch' : 'branches'}</strong></div>
              <div><small>Add-ons</small><strong>{Object.keys(me.shop.features).length || 'None yet'}</strong></div>
            </div>
          </div>
        </div>
        <div className="divider" />
        <LicenseIncludes l={licenseOf(me)} />
        {data && <RenewalSwitch info={data} />}
      </section>
      {sales}
      <div>
        <div className="stack">
          <div className="card">
            <div className="card-header"><div><h3>Choose a plan</h3><p>{useCycle === 'monthly' ? 'Billed by calendar month — the first payment runs to the end of this month, then the 1st of every month' : 'Renewal extends from your current expiry date'}</p></div></div>
            <div className="card-body">
              <div className="lic-picks" role="radiogroup" aria-label="Plans">
                {(data?.plans ?? []).map((p) => (
                  <PlanLicenseCard key={p.id} plan={p} shopId={me.shop.id} shopName={me.shop.name} selected={chosen?.id === p.id}
                    current={data?.planId === p.id && !me.shop.licenseExpired} disabled={!p.buyable}
                    onSelect={() => p.buyable && setPlanId(p.id)} />
                ))}
              </div>
              {/* Monthly or yearly, with what each one really costs: a month on its own is dearer than a month
                  bought as part of a year, and the screen says so rather than letting someone work it out later. */}
              <div className="row" style={{ gap: 10, marginTop: 22, flexWrap: 'wrap' }}>
                <span className="small muted">How you pay</span>
                <div className="segmented">
                  <button className={useCycle === 'yearly' ? 'active' : ''} onClick={() => setCycle('yearly')}>By the year</button>
                  <button className={useCycle === 'monthly' ? 'active' : ''} disabled={!canMonthly} onClick={() => setCycle('monthly')}
                    title={canMonthly ? undefined : 'This plan has no monthly price yet'}>By the month</button>
                </div>
              </div>
              {chosen && (
                <div className="lic-compare small">
                  <div><small>By the month</small><strong>{money(chosen.compare.perMonth)}<span className="muted"> /month</span></strong></div>
                  <div><small>By the year</small><strong>{money(chosen.compare.perYear)}<span className="muted"> /year</span></strong></div>
                  <div><small>A year works out to</small><strong>{money(chosen.compare.annualEffectiveMonthly)}<span className="muted"> /month</span></strong></div>
                  <div><small>Paying yearly saves</small><strong style={{ color: 'var(--emerald, var(--brand-600))' }}>{money(chosen.compare.annualSaving)}<span className="muted"> a year</span></strong></div>
                </div>
              )}
              {chosen && canMonthly && (
                <p className="small muted" style={{ margin: '8px 0 0' }}>
                  Paying by the month costs {chosen.compare.monthlyUpliftPct}% more than the same months bought as a
                  year ({money(chosen.compare.monthlyTwelve)} against {money(chosen.compare.perYear)}). All prices
                  are before GST.
                </p>
              )}
              <div className="row" style={{ gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
                {useCycle === 'yearly' ? (
                  <>
                    <span className="small muted">Term</span>
                    <div className="segmented">{[1, 2, 3].map((y) => <button key={y} className={years === y ? 'active' : ''} onClick={() => setYears(y)}>{y} year{y > 1 ? 's' : ''}</button>)}</div>
                  </>
                ) : (
                  <span className="small muted">
                    {period ? <>This payment covers <strong>{fmtDate(period.period.start)} – {fmtDate(period.period.end)}</strong>. {period.note.replace(/^\S+ to \S+\. /, '')}</> : 'Working out this month…'}
                    {period?.partMonth && data?.billingPolicy.firstPeriod === 'full' ? ' ' : ''}
                  </span>
                )}
                <strong style={{ marginLeft: 'auto', fontSize: 16 }}>{quote ? money(quote.total) : '—'}</strong>
              </div>
              {useCycle === 'monthly' && (
                <p className="small muted" style={{ margin: '8px 0 0' }}>
                  After this, the next month runs from the 1st to the last day of that month. We will email you
                  before each one is due — nothing is taken from your account on its own, because we hold no
                  standing authority to charge you. You pay each month from this page.
                  {data?.billingPolicy.graceDays ? ` Your licence keeps working for ${data.billingPolicy.graceDays} day${data.billingPolicy.graceDays > 1 ? 's' : ''} after a month ends, to give you time to pay.` : ''}
                </p>
              )}
              {quote && (
                /* Our prices exclude GST, so the tax is spelled out here rather than appearing only at the gateway. */
                <div className="lic-quote small muted">
                  <div className="row"><span>{chosen?.name} · {useCycle === 'monthly' ? (period ? `${fmtDate(period.period.start)} – ${fmtDate(period.period.end)}` : 'this month') : `${years} year${years > 1 ? 's' : ''}`}</span><span style={{ marginLeft: 'auto' }}>{money(quote.base)}</span></div>
                  {quote.interState
                    ? <div className="row"><span>IGST 18%</span><span style={{ marginLeft: 'auto' }}>{money(quote.igst)}</span></div>
                    : <><div className="row"><span>CGST 9%</span><span style={{ marginLeft: 'auto' }}>{money(quote.cgst)}</span></div>
                       <div className="row"><span>SGST 9%</span><span style={{ marginLeft: 'auto' }}>{money(quote.sgst)}</span></div></>}
                  <div className="row strong" style={{ color: 'var(--text)' }}><span>Total payable</span><span style={{ marginLeft: 'auto' }}>{money(quote.total)}</span></div>
                </div>
              )}
            </div>
            <div className="card-footer" style={{ justifyContent: 'space-between' }}>
              {data?.onlinePayments ? (
                <><span className="small muted row" style={{ gap: 6 }}><ShieldCheck size={14} /> UPI, cards &amp; netbanking · secured by Cashfree</span><button className="btn btn-primary" disabled={!chosen || busy} onClick={pay}>{busy ? <Loader2 size={15} className="spin" /> : <CreditCard size={15} />} {useCycle === 'monthly' ? 'Pay this month' : 'Pay & renew'}</button></>
              ) : (
                <span className="small muted row" style={{ gap: 6 }}><Phone size={14} /> Online payment isn’t enabled yet — contact your service provider to renew. They’ll record the payment and your license updates instantly.</span>
              )}
            </div>
          </div>
          <div className="card table-wrap">
            <div className="card-header"><h3>Payment history</h3></div>
            <table className="table">
              <thead><tr><th>Date</th><th>Plan</th><th>Method</th><th>Status</th><th className="num">Amount</th><th>Tax invoice</th></tr></thead>
              <tbody>
                {(data?.payments ?? []).map((p) => <tr key={p.id}><td>{fmtDate(p.paidAt ?? p.createdAt)}</td><td>{data?.plans.find((x) => x.id === p.planId)?.name ?? p.planId} · {p.cycle === 'monthly' ? (p.periodStart && p.periodEnd ? `${fmtDate(p.periodStart)} – ${fmtDate(p.periodEnd)}` : 'monthly') : `${p.years}y`}</td><td>{p.method === 'manual' ? 'Recorded by provider' : 'Online'}</td><td><Badge tone={p.status === 'paid' ? 'green' : 'amber'}>{p.status}</Badge></td><td className="num strong">{money(p.amount + p.tax)}{p.tax > 0 && <div className="muted small" style={{ fontWeight: 400 }}>incl. GST {money(p.tax)}</div>}</td><td>{p.invoiceNo ? <button className="link-btn row" style={{ gap: 6 }} onClick={() => download(`/billing/invoice/${p.id}`, `Tax-invoice-${p.invoiceNo!.replace(/\//g, '-')}.pdf`)}><Download size={14} /> {p.invoiceNo}</button> : <span className="muted small">—</span>}</td></tr>)}
                {data?.payments.length === 0 && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 20 }}>No payments yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}


/**
 * "Carry on" or "stop after this period".
 *
 * Nothing here cancels anything today. We hold no standing authority to take money — every renewal is a notice
 * and a checkout the business chooses to complete — so stopping simply means we stop asking. The licence runs
 * to the day it was paid to either way, and no data is touched. Said plainly, because "cancel subscription"
 * normally means "cut me off now" and here it does not.
 */
function RenewalSwitch({ info }: { info: BillingInfo }) {
  const set = useMut((renews: boolean) => api.put('/billing/renewal', { renews }), [['billing'], ['me']],
    { success: 'Saved' });
  const on = info.renews;
  return (
    <div className="lic-renewal">
      <div>
        <b>{on ? 'Renewing' : 'Not renewing'}</b>
        <small>
          {on
            ? `We’ll remind you before ${fmtDate(info.licenseEnd)} and you renew when you choose. Nothing is ever charged automatically — we hold no authority to take the money.`
            : `Your subscription stays on until ${fmtDate(info.licenseEnd)} and then stops. Nothing is switched off before then, and nothing you have entered is deleted. You can turn renewal back on, or simply pay again, at any time.`}
        </small>
      </div>
      <button type="button" className={`btn ${on ? 'btn-secondary' : 'btn-primary'}`} disabled={set.isPending}
        onClick={() => set.mutate(!on)}>
        {on ? 'Stop renewing' : 'Keep renewing'}
      </button>
    </div>
  );
}

import { SalesPanel } from '@/components/SalesPanel';
import { isPaidShop } from '../../../shared/support';
import '@/styles/sales.css';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, ShieldCheck, Loader2, AlertTriangle, CheckCircle2, Phone, Download } from 'lucide-react';
import { api, ApiError, download } from '@/api/client';
import { useAuth, useShopUser } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Badge, PageHeader } from '@/components/ui';
import { fmtDate, money } from '@/lib/format';
import { daysUntil } from '@/lib/fy';
import { LicenseCard, PlanLicenseCard } from '@/components/LicenseCard';
import { LicenseIncludes, licenseOf } from '@/components/LicenseWelcome';
import '@/styles/license.css';
import { licenseTax } from '../../../shared/licenseTax';

interface BillingInfo {
  planId: string; planName: string; licenseStart: string; licenseEnd: string; onlinePayments: boolean;
  gstRate: number; placeOfSupply: string;
  plans: Array<{ id: string; name: string; pricePerYear: number; maxUsers: number; maxBranches: number; maxInvoicesPerMonth: number | null }>;
  payments: Array<{ id: string; amount: number; tax: number; years: number; planId: string; method: string; status: string; paidAt: string | null; createdAt: string; invoiceNo: string | null }>;
}

/** What Cashfree's own checkout script puts on the page. */
interface CashfreeCheckout {
  checkout: (opts: { paymentSessionId: string; redirectTarget?: string }) => Promise<{ error?: { message?: string }; paymentDetails?: unknown }>;
}
declare global {
  interface Window { Cashfree?: (opts: { mode: string }) => CashfreeCheckout }
}

const SDK = 'https://sdk.cashfree.com/js/v3/cashfree.js';

/** Cashfree's checkout script is fetched only when a shop actually chooses to pay, not on every page load. */
const loadCashfree = () =>
  new Promise<void>((resolve, reject) => {
    if (window.Cashfree) return resolve();
    const found = document.querySelector<HTMLScriptElement>(`script[src="${SDK}"]`);
    if (found) {
      found.addEventListener('load', () => resolve());
      found.addEventListener('error', () => reject(new Error('Could not load the payment window')));
      return;
    }
    const s = document.createElement('script');
    s.src = SDK;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load the payment window. Check the internet connection and try again.'));
    document.body.appendChild(s);
  });

export default function Billing() {
  const me = useShopUser();
  const { refresh } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['billing'], queryFn: () => api.get<BillingInfo>('/billing'), enabled: me.can('admin') });
  const [planId, setPlanId] = useState('');
  const [years, setYears] = useState(1);
  const [busy, setBusy] = useState(false);
  const days = daysUntil(me.shop.licenseEnd);
  const chosen = data?.plans.find((p) => p.id === (planId || (data.planId === 'trial' ? 'standard' : data.planId)));
  /** What the shop will actually be charged: the plan price plus the GST our prices exclude. */
  const quote = chosen ? licenseTax(chosen.pricePerYear * years, data?.placeOfSupply ?? '') : null;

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
        '/billing/cashfree/order', { planId: chosen.id, years },
      );
      await loadCashfree();
      const cf = window.Cashfree!({ mode: order.mode === 'production' ? 'production' : 'sandbox' });
      // '_modal' keeps the shop inside Corpus360: the payment opens over the page instead of navigating away.
      const r = await cf.checkout({ paymentSessionId: order.paymentSessionId, redirectTarget: '_modal' });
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
      <PageHeader title="Subscription & billing" subtitle="Your Corpus360 software license." />
      {me.shop.licenseExpired && (
        <div className="row" style={{ gap: 10, padding: '14px 16px', borderRadius: 8, background: 'var(--red-50)', color: 'var(--red-600)', marginBottom: 16, fontWeight: 600 }}>
          <AlertTriangle size={18} /> Your license expired on {fmtDate(me.shop.licenseEnd)}. Renew to unlock your workspace — your data is safe.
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
              <div><small>Edition</small><strong>Corpus360 {me.shop.planName}</strong></div>
              <div><small>Licensed to</small><strong>{me.shop.name}</strong></div>
              <div><small>Valid</small><strong>{fmtDate(me.shop.licenseStart)} – {fmtDate(me.shop.licenseEnd)}</strong></div>
              <div><small>Seats</small><strong>{me.shop.limits.users} staff logins · {me.shop.limits.branches} {me.shop.limits.branches === 1 ? 'branch' : 'branches'}</strong></div>
              <div><small>Add-ons</small><strong>{Object.keys(me.shop.features).length || 'None yet'}</strong></div>
            </div>
          </div>
        </div>
        <div className="divider" />
        <LicenseIncludes l={licenseOf(me)} />
      </section>
      {sales}
      <div>
        <div className="stack">
          <div className="card">
            <div className="card-header"><div><h3>Choose a plan</h3><p>Renewal extends from your current expiry date</p></div></div>
            <div className="card-body">
              <div className="lic-picks" role="radiogroup" aria-label="Plans">
                {(data?.plans ?? []).map((p) => (
                  <PlanLicenseCard key={p.id} plan={p} shopId={me.shop.id} shopName={me.shop.name} selected={chosen?.id === p.id} current={data?.planId === p.id && !me.shop.licenseExpired} onSelect={() => setPlanId(p.id)} />
                ))}
              </div>
              <div className="row" style={{ gap: 10, marginTop: 22 }}>
                <span className="small muted">Term</span>
                <div className="segmented">{[1, 2, 3].map((y) => <button key={y} className={years === y ? 'active' : ''} onClick={() => setYears(y)}>{y} year{y > 1 ? 's' : ''}</button>)}</div>
                <strong style={{ marginLeft: 'auto', fontSize: 16 }}>{quote ? money(quote.total) : '—'}</strong>
              </div>
              {quote && (
                /* Our prices exclude GST, so the tax is spelled out here rather than appearing only at the gateway. */
                <div className="lic-quote small muted">
                  <div className="row"><span>{chosen?.name} · {years} year{years > 1 ? 's' : ''}</span><span style={{ marginLeft: 'auto' }}>{money(quote.base)}</span></div>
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
                <><span className="small muted row" style={{ gap: 6 }}><ShieldCheck size={14} /> UPI, cards &amp; netbanking · secured by Cashfree</span><button className="btn btn-primary" disabled={!chosen || busy} onClick={pay}>{busy ? <Loader2 size={15} className="spin" /> : <CreditCard size={15} />} Pay &amp; renew</button></>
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
                {(data?.payments ?? []).map((p) => <tr key={p.id}><td>{fmtDate(p.paidAt ?? p.createdAt)}</td><td>{data?.plans.find((x) => x.id === p.planId)?.name ?? p.planId} · {p.years}y</td><td>{p.method === 'manual' ? 'Recorded by provider' : 'Online'}</td><td><Badge tone={p.status === 'paid' ? 'green' : 'amber'}>{p.status}</Badge></td><td className="num strong">{money(p.amount + p.tax)}{p.tax > 0 && <div className="muted small" style={{ fontWeight: 400 }}>incl. GST {money(p.tax)}</div>}</td><td>{p.invoiceNo ? <button className="link-btn row" style={{ gap: 6 }} onClick={() => download(`/billing/invoice/${p.id}`, `Tax-invoice-${p.invoiceNo!.replace(/\//g, '-')}.pdf`)}><Download size={14} /> {p.invoiceNo}</button> : <span className="muted small">—</span>}</td></tr>)}
                {data?.payments.length === 0 && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 20 }}>No payments yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

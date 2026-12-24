import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, Download, Puzzle, XCircle } from 'lucide-react';
import { api, download } from '@/api/client';
import { useMut } from '@/api/hooks';
import { Badge, EmptyState } from '@/components/ui';
import { fmtDate, money } from '@/lib/format';

export type Cycle = 'yearly' | 'monthly';

export interface Txn {
  id: string; amount: number; tax: number; years: number; planId: string; method: string; status: string;
  paidAt: string | null; createdAt: string; invoiceNo: string | null; cycle: Cycle;
  periodStart: string | null; periodEnd: string | null;
  kind: 'plan' | 'addon'; featureKey: string | null; featureName: string | null; featureLevel: string | null;
  failureReason: string | null; failureCode: string | null; failedAt: string | null; reference: string | null;
}

export interface Period {
  id: string; planId: string; startsOn: string; endsOn: string; cycle: Cycle;
  source: 'trial' | 'paid' | 'recorded' | 'granted' | 'migrated';
  amount: number; taxAmount: number; paymentId: string | null; note: string; current: boolean;
}

export interface Module {
  key: string; name: string; group: string; summary: string; level: string; levelName: string;
  source: string; startsOn: string | null; endsOn: string | null; cycle: Cycle;
  monthlyPrice: number | null; renews: boolean; canStopRenewal: boolean;
}

/** Which of the buckets a payment belongs in. Kept here so the counts and the rows cannot disagree. */
export function txnState(t: Txn): 'paid' | 'failed' | 'pending' {
  if (t.status === 'paid') return 'paid';
  if (t.status === 'failed') return 'failed';
  // 'created' and anything else: an order was made and never came back. Not the same as being refused.
  return 'pending';
}

const SOURCE_LABEL: Record<Period['source'], string> = {
  trial: 'Free trial',
  paid: 'Paid online',
  recorded: 'Recorded by the provider',
  granted: 'Granted by support',
  migrated: 'Already running when the history began',
};

/**
 * Every subscription payment: the ones that went through, the ones that did not, and the ones nobody finished.
 *
 * A refused payment is shown with the bank's own reason rather than a tidied-up version of it, and with the
 * gateway reference, because the only useful thing a shop can do with a failure is quote it to someone. An
 * unfinished checkout is kept apart from a refusal: they look alike in the database and mean quite different
 * things to the person who was standing at the payment page.
 */
export function TransactionHistory({ txns, planName }: { txns: Txn[]; planName: (planId: string) => string }) {
  const [tab, setTab] = useState<'all' | 'paid' | 'failed' | 'pending'>('all');
  const counts = useMemo(() => ({
    all: txns.length,
    paid: txns.filter((t) => txnState(t) === 'paid').length,
    failed: txns.filter((t) => txnState(t) === 'failed').length,
    pending: txns.filter((t) => txnState(t) === 'pending').length,
  }), [txns]);
  const rows = tab === 'all' ? txns : txns.filter((t) => txnState(t) === tab);

  const what = (t: Txn) => (t.kind === 'addon'
    ? `${t.featureName ?? t.featureKey} · ${t.featureLevel ?? ''}`.trim()
    : `${planName(t.planId)} · ${t.cycle === 'monthly'
      ? (t.periodStart && t.periodEnd ? `${fmtDate(t.periodStart)} – ${fmtDate(t.periodEnd)}` : 'monthly')
      : `${t.years} year${t.years > 1 ? 's' : ''}`}`);

  return (
    <div className="card table-wrap">
      <div className="card-header">
        <h3>Transaction history</h3>
        <div className="seg-sm" role="tablist" aria-label="Which transactions to show">
          {([['all', 'All'], ['paid', 'Successful'], ['failed', 'Failed'], ['pending', 'Not completed']] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k}
              className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
              {label} <span className="muted">{counts[k]}</span>
            </button>
          ))}
        </div>
      </div>
      <table className="table">
        <thead><tr><th>Date</th><th>What for</th><th>How</th><th>Status</th><th className="num">Amount</th><th>Tax invoice</th></tr></thead>
        <tbody>
          {rows.map((t) => {
            const state = txnState(t);
            return (
              <tr key={t.id}>
                <td>{fmtDate(t.paidAt ?? t.failedAt ?? t.createdAt)}</td>
                <td>
                  {what(t)}
                  {t.kind === 'addon' && <div className="muted small">Add-on</div>}
                </td>
                <td>{t.method === 'manual' ? 'Recorded by provider' : 'Online'}</td>
                <td>
                  <Badge tone={state === 'paid' ? 'green' : state === 'failed' ? 'red' : 'amber'}>
                    {state === 'paid' ? 'Successful' : state === 'failed' ? 'Failed' : 'Not completed'}
                  </Badge>
                  {state === 'failed' && t.failureReason && (
                    <div className="small muted" style={{ maxWidth: 280 }}>
                      {t.failureReason}
                      {t.failureCode ? <> · <code>{t.failureCode}</code></> : null}
                    </div>
                  )}
                  {state === 'pending' && (
                    <div className="small muted" style={{ maxWidth: 280 }}>
                      The payment page was opened and never came back. Nothing was charged. If money did leave
                      your account, send us the reference and we will match it.
                    </div>
                  )}
                  {t.reference && state !== 'paid' ? <div className="small muted">Ref {t.reference}</div> : null}
                </td>
                <td className="num strong">
                  {money(t.amount + t.tax)}
                  {t.tax > 0 && <div className="muted small" style={{ fontWeight: 400 }}>incl. GST {money(t.tax)}</div>}
                </td>
                <td>
                  {t.invoiceNo
                    ? <button className="link-btn row" style={{ gap: 6 }}
                        onClick={() => download(`/billing/invoice/${t.id}`, `Tax-invoice-${t.invoiceNo!.replace(/\//g, '-')}.pdf`)}>
                        <Download size={14} /> {t.invoiceNo}
                      </button>
                    : <span className="muted small">{state === 'paid' ? 'Being numbered' : '—'}</span>}
                </td>
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 20 }}>
              {tab === 'failed' ? 'No failed payments. Nothing of yours has been refused.'
                : tab === 'pending' ? 'No unfinished checkouts.'
                : tab === 'paid' ? 'No successful payments yet.' : 'No payments yet.'}
            </td></tr>
          )}
        </tbody>
      </table>
      <p className="small muted" style={{ padding: '0 14px 12px' }}>
        A tax invoice is numbered the moment a payment settles. Failed and unfinished payments have none,
        because nothing was charged.
      </p>
    </div>
  );
}

/** Which plan the shop has been on, over which dates, and how each stretch came about. */
export function SubscriptionHistory({ periods, planName }: { periods: Period[]; planName: (planId: string) => string }) {
  return (
    <div className="card table-wrap">
      <div className="card-header"><h3 className="row gap"><Archive size={18} aria-hidden /> Subscription history</h3></div>
      {periods.length === 0 ? (
        <EmptyState icon={Archive} title="Nothing recorded yet"
          text="Each stretch of time on a plan is listed here once it begins." />
      ) : (
        <table className="table">
          <thead><tr><th>Plan</th><th>From</th><th>To</th><th>Billed</th><th>How it started</th><th className="num">Paid</th></tr></thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p.id}>
                <td><strong>{planName(p.planId)}</strong>{p.current && <> <Badge tone="green">Current</Badge></>}</td>
                <td>{fmtDate(p.startsOn)}</td>
                <td>{fmtDate(p.endsOn)}</td>
                <td>{p.cycle === 'monthly' ? 'Monthly' : 'Yearly'}</td>
                <td className="small">{SOURCE_LABEL[p.source] ?? p.source}</td>
                <td className="num">{p.amount > 0 ? money(p.amount + p.taxAmount) : <span className="muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * The add-ons switched on right now, and the one honest way to stop paying for one.
 *
 * "Stop renewing" rather than "cancel", because nothing is switched off today: the module runs to the day it
 * was paid to and then ends. A button labelled "cancel" that cancels nothing today is how people end up
 * believing they have lost access they still have.
 */
export function ActiveModules({ modules }: { modules: Module[] }) {
  const set = useMut(
    (v: { key: string; renews: boolean }) => api.put(`/marketplace/features/${v.key}/renewal`, { renews: v.renews }),
    [['billing'], ['marketplace-features'], ['me']], { success: 'Saved' });
  return (
    <div className="card">
      <div className="card-header">
        <h3 className="row gap"><Puzzle size={18} aria-hidden /> Modules active now</h3>
        <Link to="/app/features" className="btn btn-sm">Add a module</Link>
      </div>
      {modules.length === 0 ? (
        <EmptyState icon={Puzzle} title="No add-ons switched on"
          text="Your plan’s own features are all working. Add-ons are extras you can switch on when you need them."
          action={<Link to="/app/features" className="btn btn-primary">See what’s available</Link>} />
      ) : (
        <ul className="mod-list">
          {modules.map((m) => (
            <li key={m.key} className="mod-row">
              <div>
                <b>{m.name}</b> <Badge tone="green">{m.levelName}</Badge>
                {m.source !== 'paid' && <> <Badge tone="blue">{m.source === 'trial' ? 'On trial' : 'Complimentary'}</Badge></>}
                <small className="muted">
                  {m.summary}
                  <br />
                  {m.endsOn
                    ? <>Runs to {fmtDate(m.endsOn)}{m.renews ? `, then renews ${m.cycle === 'monthly' ? 'monthly' : 'yearly'}` : ', then stops'}.</>
                    : <>No end date set.</>}
                  {m.source !== 'paid' && ' You are not being charged for this one.'}
                </small>
              </div>
              {m.canStopRenewal ? (
                <button type="button" className={`btn btn-sm ${m.renews ? '' : 'btn-primary'}`} disabled={set.isPending}
                  onClick={() => set.mutate({ key: m.key, renews: !m.renews })}>
                  {m.renews ? 'Stop renewing' : 'Keep renewing'}
                </button>
              ) : <span className="small muted">Ours to end, not billed to you</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What stopping actually does, spelled out next to the switch rather than left to be discovered. */
export function CancellationNote({ licenseEnd, renews }: { licenseEnd: string; renews: boolean }) {
  return (
    <p className="small muted row gap" style={{ alignItems: 'flex-start' }}>
      <XCircle size={16} aria-hidden />
      <span>
        {renews
          ? `Stopping renewal does not switch anything off today and does not delete anything. Your subscription runs to ${fmtDate(licenseEnd)} exactly as paid for, and we simply stop asking you to renew. We hold no authority to take money from you, so there is no standing instruction to cancel.`
          : `Renewal is already stopped. Everything keeps working until ${fmtDate(licenseEnd)} and then the subscription ends. Nothing you have entered is deleted, and you can start again at any time.`}
      </span>
    </p>
  );
}

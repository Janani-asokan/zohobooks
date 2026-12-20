import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Layers, Save, Users, GitBranch, FileText } from 'lucide-react';
import { api } from '@/api/client';
import { useMut, usePlans } from '@/api/hooks';
import type { Plan } from '@/api/types';
import { Field, PageHeader } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { money } from '@/lib/format';

function PlanCard({ plan }: { plan: Plan }) {
  const [p, setP] = useState(plan);
  useEffect(() => setP(plan), [plan]);
  const save = useMut((b: Plan) => api.put<Plan>(`/platform/plans/${b.id}`, { pricePerYear: b.pricePerYear, pricePerMonth: b.pricePerMonth, maxUsers: b.maxUsers, maxBranches: b.maxBranches, maxInvoicesPerMonth: b.maxInvoicesPerMonth }), [['platform']], { success: `${plan.name} plan updated` });
  const dirty = JSON.stringify(p) !== JSON.stringify(plan);
  const num = (v: string) => Math.max(0, Number(v) || 0);
  return (
    <section className="card">
      <div className="card-header">
        <div className="row" style={{ gap: 12 }}>
          <span className={`stat-icon ${plan.id === 'premium' ? 'tone-violet' : plan.id === 'trial' ? 'tone-amber' : 'tone-blue'}`}><Layers size={18} /></span>
          <div><h3>{plan.name}</h3><p>{plan.trialDays ? `${plan.trialDays}-day free trial` : 'Annual license'}</p></div>
        </div>
      </div>
      <div className="card-body">
        <div className="form-grid">
          <Field label="Price per year (₹)">
            <div className="input-addon"><span>₹</span><input className="input" type="number" min={0} value={p.pricePerYear} disabled={!!plan.trialDays} onChange={(e) => setP({ ...p, pricePerYear: num(e.target.value) })} /></div>
          </Field>
          <Field label="Price per month (₹)" hint={plan.trialDays ? undefined : 'Leave at 0 to sell this plan by the year only. Paying monthly should cost a little more than a twelfth of the year.'}>
            <div className="input-addon"><span>₹</span><input className="input" type="number" min={0} value={p.pricePerMonth} disabled={!!plan.trialDays} onChange={(e) => setP({ ...p, pricePerMonth: num(e.target.value) })} /></div>
          </Field>
          <Field label={<span className="row" style={{ gap: 6 }}><Users size={13} /> Max users</span>}>
            <input className="input" type="number" min={1} value={p.maxUsers} onChange={(e) => setP({ ...p, maxUsers: Math.max(1, num(e.target.value)) })} />
          </Field>
          <Field label={<span className="row" style={{ gap: 6 }}><GitBranch size={13} /> Max branches</span>}>
            <input className="input" type="number" min={1} value={p.maxBranches} onChange={(e) => setP({ ...p, maxBranches: Math.max(1, num(e.target.value)) })} />
          </Field>
          <Field label={<span className="row" style={{ gap: 6 }}><FileText size={13} /> Invoices / month</span>} hint="Leave empty for unlimited">
            <input className="input" type="number" min={1} value={p.maxInvoicesPerMonth ?? ''} placeholder="Unlimited" onChange={(e) => setP({ ...p, maxInvoicesPerMonth: e.target.value ? Math.max(1, num(e.target.value)) : null })} />
          </Field>
        </div>
      </div>
      {!plan.trialDays && p.pricePerYear > 0 && (
        <div className="card-body" style={{ paddingTop: 0 }}>
          <p className="small muted" style={{ margin: 0 }}>
            A year works out at <strong>{money(p.pricePerYear / 12)}</strong> a month.
            {p.pricePerMonth > 0
              ? <> Paying monthly at {money(p.pricePerMonth)} is {Math.round(((p.pricePerMonth - p.pricePerYear / 12) / (p.pricePerYear / 12)) * 1000) / 10}% more
                  ({money(p.pricePerMonth * 12)} over twelve months), so a shop paying yearly saves {money(Math.max(0, p.pricePerMonth * 12 - p.pricePerYear))}.</>
              : <> No monthly price set, so this plan is offered by the year only.</>}
          </p>
        </div>
      )}
      <div className="card-footer">
        <button className="btn btn-ghost" disabled={!dirty} onClick={() => setP(plan)}>Discard</button>
        <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => save.mutate(p)}><Save size={15} /> Save Changes</button>
      </div>
    </section>
  );
}

interface Policy { firstPeriod: 'prorated' | 'full'; graceDays: number }

/**
 * How a monthly subscription is billed. The part month a shop starts on is a decision, not a default hidden in
 * code: whichever is chosen here is what the shop is charged and what the screen tells them they are charged.
 */
function BillingPolicyCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['platform', 'billing-policy'], queryFn: () => api.get<Policy>('/platform/billing-policy') });
  const [p, setP] = useState<Policy | null>(null);
  useEffect(() => { if (q.data) setP(q.data); }, [q.data]);
  const [busy, setBusy] = useState(false);
  const dirty = !!p && !!q.data && JSON.stringify(p) !== JSON.stringify(q.data);
  const save = async () => {
    if (!p) return;
    setBusy(true);
    try {
      await api.put('/platform/billing-policy', p);
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast('success', 'Monthly billing policy saved');
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); }
  };
  if (!p) return null;
  return (
    <section className="card">
      <div className="card-header">
        <div className="row" style={{ gap: 12 }}>
          <span className="stat-icon tone-sage"><CalendarClock size={18} /></span>
          <div><h3>Monthly billing</h3><p>Months run on the calendar: the first payment ends on the last day of that month, then the 1st of every month.</p></div>
        </div>
      </div>
      <div className="card-body stack" style={{ gap: 14 }}>
        <Field label="The part month a shop starts on">
          <select className="input" value={p.firstPeriod} onChange={(e) => setP({ ...p, firstPeriod: e.target.value as Policy['firstPeriod'] })}>
            <option value="prorated">Charge only the days left in the month</option>
            <option value="full">Charge a whole month</option>
          </select>
        </Field>
        <p className="small muted" style={{ margin: 0 }}>
          {p.firstPeriod === 'prorated'
            ? 'A shop starting on the 20th of a 31-day month pays 12/31 of a month, and is told so before paying.'
            : 'A shop starting on the 20th pays a whole month for the 12 days left, and is told so in those words before paying.'}
        </p>
        <Field label="Days a licence keeps working after a month falls due" hint="Time to pay before the workspace locks. 0 locks on the day.">
          <input className="input" type="number" min={0} max={31} style={{ width: 120 }} value={p.graceDays}
            onChange={(e) => setP({ ...p, graceDays: Math.min(31, Math.max(0, Number(e.target.value) || 0)) })} />
        </Field>
        <p className="small muted" style={{ margin: 0 }}>
          Monthly shops are emailed before each month falls due and pay from their own Subscription page. Nothing is
          collected automatically: the payment gateway is set up for one-off checkouts, with no mandate or autopay,
          so no licence is ever extended until a payment settles.
        </p>
      </div>
      <div className="card-footer">
        <button className="btn btn-ghost" disabled={!dirty} onClick={() => setP(q.data!)}>Discard</button>
        <button className="btn btn-primary" disabled={!dirty || busy} onClick={() => void save()}><Save size={15} /> Save Changes</button>
      </div>
    </section>
  );
}

export default function Plans() {
  const { data = [] } = usePlans();
  return (
    <div className="page" style={{ maxWidth: 1080 }}>
      <PageHeader title="Plans & limits" subtitle="Limits are enforced by the server when shops add users, branches or invoices. Price changes apply to new purchases and renewals." />
      <div className="stack">
        {data.map((p) => <PlanCard key={p.id} plan={p} />)}
        <BillingPolicyCard />
      </div>
    </div>
  );
}

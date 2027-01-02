import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, Crown, Headset, Sparkles } from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/context/AuthContext';
import { AddonArt } from '@/components/site/AddonArt';
import { openHelpDesk } from '@/components/PublicHelp';
import { LxFooter, LxHeader } from './LandingChrome';
import '@/styles/landing-lx.css';

type Compare = { perMonth: number; perYear: number; annualEffectiveMonthly: number; monthlyTwelve: number; annualSaving: number; monthlyUpliftPct: number };
type Plan = { id: string; name: string; pricePerYear: number; pricePerMonth: number; trialDays: number | null; maxUsers: number; maxBranches: number; maxInvoicesPerMonth: number | null; compare: Compare };
type Addon = { key: string; name: string; summary: string; capacity: boolean; levels: Array<{ key: string; name: string; monthly: number | null }> };
const inr = (n: number) => n.toLocaleString('en-IN');
const CORE = ['GST invoices, credit notes and bill of supply', 'Counter billing (POS) with barcode scanner', 'Items, stock and low-stock alerts', 'Customers, payments and dues', 'GSTR-1, GSTR-3B and your sales, stock and dues reports', 'WhatsApp sharing with UPI QR', 'Works offline; Android and Windows apps'];

/** Pricing: the plans and add-on prices the platform really charges (Super admin → Plans and Features). */
export default function Pricing() {
  const { me } = useAuth();
  // A shop already signed in is sent to the page that can actually take the money, carrying its choice with it;
  // everyone else signs up first and the choice is carried through the sign-up.
  const inApp = me?.kind === 'user';
  const planHref = (id: string) => (inApp ? `/app/billing?plan=${id}` : `/signup?plan=${id}`);
  const addonHref = (key: string) => (inApp ? `/app/features?f=${key}` : `/signup?f=${key}`);
  const q = useQuery({ queryKey: ['public-pricing'], queryFn: () => api.get<{ plans: Plan[]; addons: Addon[] }>('/public/pricing'), staleTime: 5 * 60_000 });
  const [yearly, setYearly] = useState(true);
  useEffect(() => { document.title = 'Pricing — Corpus360 Lite'; if (window.location.hash === '#addons') setTimeout(() => document.getElementById('addons')?.scrollIntoView(), 300); }, []);
  const plans = q.data?.plans ?? [];
  const paid = plans.filter((p) => !p.trialDays);
  const trial = plans.find((p) => p.trialDays);
  const popular = paid[0]?.id;
  return (
    <div className="lx st">
      <LxHeader />
      <main id="main">
        <section className="lx-sec lx-pricing">
          <div className="lx-wrap">
            <div className="lx-head"><span className="lx-chip"><Sparkles size={13} /> Simple, transparent pricing</span><h1>Plans that <span className="lx-blue">grow</span> with your business</h1>
              <p>Every plan includes the full core billing. Start with a free {trial?.trialDays ?? 14}-day trial of every feature — no card needed.</p>
              <div className="lx-toggle" role="group" aria-label="Billing period"><button type="button" aria-pressed={!yearly} className={!yearly ? 'on' : ''} onClick={() => setYearly(false)}>Monthly</button><button type="button" aria-pressed={yearly} className={yearly ? 'on' : ''} onClick={() => setYearly(true)}>Yearly</button></div>
            </div>
            {q.isLoading && <div className="lx-plans">{[0, 1, 2].map((i) => <div key={i} className="lx-plan lx-skel" />)}</div>}
            <div className="lx-plans">
              {trial && (
                <div className="lx-plan">
                  <h3>{trial.name}</h3><p className="lx-plan-sub">Try everything, free.</p>
                  <div className="lx-price"><b>₹0</b><span>for {trial.trialDays} days</span></div>
                  <Link to={inApp ? '/app/billing' : '/signup'} className="lx-btn lx-btn-blue lx-block">{inApp ? 'Manage your plan' : 'Sign up for free'}</Link>
                  <ul className="lx-checks">
                    <li><Check size={14} /> Every feature and add-on</li>
                    <li><Check size={14} /> {trial.maxUsers} users · {trial.maxBranches} branch{trial.maxBranches > 1 ? 'es' : ''}</li>
                    {trial.maxInvoicesPerMonth && <li><Check size={14} /> Up to {trial.maxInvoicesPerMonth} invoices</li>}
                    <li><Check size={14} /> Free setup help</li>
                  </ul>
                </div>
              )}
              {paid.map((p) => {
                // The real monthly rate from the price list, not a yearly price cut into twelve: paying month by
                // month costs a little more, and the card says both numbers rather than only the flattering one.
                const canMonthly = p.pricePerMonth > 0;
                return (
                  <div key={p.id} className={`lx-plan ${p.id === popular ? 'pop' : ''}`}>
                    {p.id === popular && <span className="lx-pop">Most popular</span>}
                    <h3><Crown size={18} /> {p.name}</h3><p className="lx-plan-sub">{p.id === popular ? 'For a growing shop.' : 'For bigger businesses and chains.'}</p>
                    <div className="lx-price">
                      {yearly || !canMonthly
                        ? <><b>₹{inr(p.pricePerYear)}</b><span>/year + GST</span></>
                        : <><b>₹{inr(p.pricePerMonth)}</b><span>/month, billed monthly + GST</span></>}
                    </div>
                    {canMonthly && (
                      <p className="lx-price-note">
                        {yearly
                          ? <>Works out at ₹{inr(Math.round(p.compare.annualEffectiveMonthly))} a month. Paying by the month is ₹{inr(p.pricePerMonth)} — you save ₹{inr(p.compare.annualSaving)} a year by paying yearly.</>
                          : <>Billed on calendar months: your first payment runs to the end of this month, then the 1st of every month. ₹{inr(p.pricePerYear)} a year works out at ₹{inr(Math.round(p.compare.annualEffectiveMonthly))} a month.</>}
                      </p>
                    )}
                    <Link to={planHref(p.id)} className={`lx-btn ${p.id === popular ? 'lx-btn-orange' : 'lx-btn-blue'} lx-block`}>{inApp ? `Switch to ${p.name}` : 'Start free trial'}</Link>
                    <ul className="lx-checks">
                      <li><Check size={14} /> {p.maxUsers} users · {p.maxBranches} branch{p.maxBranches > 1 ? 'es' : ''}</li>
                      <li><Check size={14} /> {p.maxInvoicesPerMonth ? `Up to ${p.maxInvoicesPerMonth} invoices a month` : 'Unlimited invoices'}</li>
                      {CORE.map((c) => <li key={c}><Check size={14} /> {c}</li>)}
                    </ul>
                  </div>
                );
              })}
            </div>
            <div className="lx-addons" id="addons">
              <h2>Add-ons <span className="lx-blue">you choose</span></h2>
              <p>Turn on only what your shop needs, from Settings → Features. Prices per month and exclusive of GST; pay yearly and get two months free.</p>
              <div className="lx-addon-grid">
                {(q.data?.addons ?? []).filter((a) => !a.capacity).map((a) => {
                  const prices = a.levels.map((l) => l.monthly).filter((m): m is number => m != null && m > 0);
                  const from = prices.length ? Math.min(...prices) : null;
                  return (
                    <Link key={a.key} to={addonHref(a.key)} className="lx-addon">
                      <AddonArt feature={a.key} />
                      <b>{a.name}</b><p>{a.summary}</p>
                      <span>{from != null ? `${a.levels.length > 1 ? 'from ' : ''}₹${inr(from)}/month` : 'Included'}</span>
                      <em className="lx-addon-go">{inApp ? 'Add it' : 'Start free, add it later'} <ArrowRight size={14} /></em>
                    </Link>
                  );
                })}
              </div>
            </div>
            <div className="lx-cta-band">
              <div><h3>Not sure which plan fits?</h3><p>Talk to our team — we’ll suggest the right plan and set up your shop for free.</p></div>
              <div className="lx-cta-row"><button type="button" className="lx-btn lx-btn-white" onClick={openHelpDesk}><Headset size={15} /> Talk to sales</button><Link to="/signup" className="lx-btn lx-btn-orange">Start free trial <ArrowRight size={16} /></Link></div>
            </div>
          </div>
        </section>
      </main>
      <LxFooter />
    </div>
  );
}

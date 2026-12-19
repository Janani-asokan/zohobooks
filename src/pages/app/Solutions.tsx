import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight, BrainCircuit, Boxes, Check, Contact, FileText, HandCoins, Landmark, LayoutGrid, ShoppingBag, Sparkles,
} from 'lucide-react';
import { api } from '@/api/client';
import { PageHeader } from '@/components/ui';
import { money } from '@/lib/format';
import { useShopUser } from '@/context/AuthContext';
import { CORE_FEATURES } from '../../../shared/features';

/*
 * Explore Solutions: the add-ons grouped the way a business thinks about them, rather than the way the catalogue
 * lists them.
 *
 * The Features page is a catalogue — every add-on, flat, with its price and its switch. That is the right screen
 * once you know what you want. It is the wrong screen for an owner wondering whether Corpus360 Lite does the thing
 * their business needs at all, because "quotes_orders" and "tally" mean nothing until you know what they are for.
 *
 * So this page sells solutions: Invoicing, Accounting, Microfinance and the rest, each saying what the business
 * gets and what it costs all in. Buying still happens on the Features page, which already knows how to price a
 * term, apply GST and take a payment — this screen never duplicates that, it points at it.
 */

interface Level { key: string; name: string; description: string; monthly: number; yearly: number }
interface ShopFeature {
  key: string; name: string; group: string; summary: string; includes: string[]; levels: Level[]; retired?: string | null;
  on: boolean; level: string | null; source: string | null; endsOn: string | null;
}

interface Solution {
  key: string;
  name: string;
  icon: typeof FileText;
  tagline: string;
  /** What this solution is for, in the words an owner would use. */
  about: string;
  /** Add-on keys it is made of, in the order they are listed. */
  parts: string[];
  /** Included in every plan, so it is listed without a price. */
  core?: string[];
}

const SOLUTIONS: Solution[] = [
  {
    key: 'invoicing', name: 'Invoicing & Sales', icon: FileText,
    tagline: 'Bill a customer, and get paid.',
    about: 'GST invoices, counter billing and customer dues are in every plan. These add the paperwork that comes before and around a bill.',
    core: ['GST invoices, bill of supply and credit notes', 'Counter billing (POS)', 'Customers, payments received and dues', 'WhatsApp sharing, UPI QR and printing'],
    parts: ['quotes_orders', 'recurring', 'offers_loyalty'],
  },
  {
    key: 'accounting', name: 'Accounting & Compliance', icon: Landmark,
    tagline: 'Books your auditor will accept.',
    about: 'Sales, profit and the GST returns are in every plan. These add the full double-entry books behind them, and the purchase side of the business.',
    core: ['Sales, profit and GST reports (GSTR-1, GSTR-3B)', 'Banking and cash'],
    parts: ['accounting', 'purchases', 'tally'],
  },
  {
    key: 'microfinance', name: 'Microfinance', icon: HandCoins,
    tagline: 'Lend money, and get it back.',
    about: 'A complete lending book: borrowers by area, daily, weekly and monthly loans priced before you hand the money over, a collector’s round for the day, late charges, write-offs and the ageing report. Every loan and receipt posts itself to the same books as the rest of the business.',
    parts: ['lending'],
  },
  {
    key: 'inventory', name: 'Inventory', icon: Boxes,
    tagline: 'Know what you have, and where.',
    about: 'Items, stock and low-stock alerts are in every plan. This adds the godowns, counts and transfers a business needs once stock sits in more than one place.',
    core: ['Items, stock and low-stock alerts'],
    parts: ['inventory_plus'],
  },
  {
    key: 'people', name: 'Staff & People', icon: Contact,
    tagline: 'Who worked, and who is where.',
    about: 'Attendance — the thumb scanner, phone check-in, shifts and leave — is in every plan. These add the rest of the people work.',
    core: ['Staff attendance: thumb scanner, phone check-in, shifts and leave', 'Staff logins with roles'],
    parts: ['hr', 'field'],
  },
  {
    key: 'ai', name: 'AI assistant', icon: BrainCircuit,
    tagline: 'Ask your business a question.',
    about: 'Read a bill from a photo, speak an invoice, and ask what sold last month.',
    parts: ['ai'],
  },
  {
    key: 'grow', name: 'Growing bigger', icon: ShoppingBag,
    tagline: 'More shops, godowns and businesses.',
    about: 'Capacity on top of what the plan includes, for when one shop becomes three.',
    parts: ['extra_stores', 'extra_warehouses', 'extra_business'],
  },
];

export default function Solutions() {
  const me = useShopUser();
  const q = useQuery({ queryKey: ['features'], queryFn: () => api.get<{ features: ShopFeature[] }>('/shop/features') });
  const byKey = useMemo(() => new Map((q.data?.features ?? []).map((f) => [f.key, f])), [q.data]);

  /** The cheapest level of each part, added up: what the whole solution costs a month if nothing is on yet. */
  const priceOf = (s: Solution) => {
    let total = 0;
    let known = false;
    for (const key of s.parts) {
      const f = byKey.get(key);
      if (!f || f.on) continue;
      const cheapest = Math.min(...f.levels.map((l) => l.monthly));
      if (Number.isFinite(cheapest)) { total += cheapest; known = true; }
    }
    return known ? total : 0;
  };

  return (
    <div className="page">
      <PageHeader
        icon={LayoutGrid}
        title="Explore solutions"
        subtitle="What Corpus360 Lite can do for your business, and what each part costs."
        actions={me.can('admin') ? <Link className="btn btn-secondary" to="/app/features">Full add-on list <ArrowRight size={15} /></Link> : undefined}
      />

      {q.isLoading ? (
        <div className="card"><div className="card-body muted">Loading…</div></div>
      ) : (
        <div className="sol-grid">
          {SOLUTIONS.map((s) => {
            const parts = s.parts.map((k) => byKey.get(k)).filter((f): f is ShopFeature => !!f && (!f.retired || f.on));
            if (!parts.length) return null;
            const allOn = parts.every((f) => f.on || CORE_FEATURES.has(f.key));
            const someOn = parts.some((f) => f.on);
            const from = priceOf(s);
            return (
              <section key={s.key} className={`card sol-card ${allOn ? 'on' : ''}`}>
                <div className="card-body">
                  <div className="sol-head">
                    <span className="sol-icon"><s.icon size={20} /></span>
                    <div className="stack" style={{ gap: 1, minWidth: 0 }}>
                      <h3>{s.name}</h3>
                      <span className="small muted">{s.tagline}</span>
                    </div>
                    {allOn
                      ? <span className="badge badge-green">You have this</span>
                      : someOn ? <span className="badge badge-amber">Part of it is on</span> : null}
                  </div>

                  <p className="sol-about">{s.about}</p>

                  {s.core && (
                    <ul className="sol-list sol-core">
                      {s.core.map((c) => <li key={c}><Check size={14} /> {c} <em>in every plan</em></li>)}
                    </ul>
                  )}

                  <ul className="sol-list">
                    {parts.map((f) => (
                      <li key={f.key} className={f.on ? 'has' : ''}>
                        <Check size={14} />
                        <span>
                          <strong>{f.name}</strong>
                          <span className="sol-sum">{f.summary}</span>
                        </span>
                        <em>{f.on ? 'on' : `${money(Math.min(...f.levels.map((l) => l.monthly)))}/month`}</em>
                      </li>
                    ))}
                  </ul>

                  <div className="sol-foot">
                    {allOn ? (
                      <span className="small muted row" style={{ gap: 6 }}><Sparkles size={14} /> Everything here is turned on.</span>
                    ) : (
                      <>
                        <span className="small muted">{someOn ? 'The rest is' : 'From'} <strong>{money(from)}</strong> a month</span>
                        {me.can('admin')
                          ? <Link className="btn btn-primary btn-sm" to={`/app/features?f=${parts.find((f) => !f.on)?.key ?? parts[0]!.key}`}>See it and buy <ArrowRight size={14} /></Link>
                          : <span className="small muted">Ask the owner to turn it on</span>}
                      </>
                    )}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

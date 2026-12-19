import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, IndianRupee, Phone, Route } from 'lucide-react';
import { EmptyState, StatCard } from '@/components/ui';
import { money } from '@/lib/format';
import { todayISO } from '@/lib/format';
import { useShopUser } from '@/context/AuthContext';
import { useAreas, useCollectors, useSheet, type Loan } from '@/api/lending';
import { Collect } from './Collect';

/**
 * The round for one day: every active loan with money standing against it, with the amount already filled in.
 *
 * This is the screen a collector works from, so it is a list of people and amounts and one button each, not a
 * table of loans. The owner sees the same screen and can look at any collector's round.
 */
export function Today() {
  const { can } = useShopUser();
  const full = can('lending.read');
  const [date, setDate] = useState(todayISO());
  const [collector, setCollector] = useState('');
  const [area, setArea] = useState('');
  const [taking, setTaking] = useState<Loan | null>(null);

  const sheet = useSheet({ date, collector: collector || undefined, area: area || undefined });
  const areas = useAreas();
  const collectors = useCollectors();
  const s = sheet.data;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="stat-grid">
        <StatCard label="Still to collect" value={money(s?.toCollect ?? 0)} icon={Route} tone="amber" foot={`${s?.loans.length ?? 0} ${s?.loans.length === 1 ? 'borrower' : 'borrowers'}`} />
        <StatCard label="Collected" value={money(s?.collected ?? 0)} icon={CheckCircle2} tone="green" foot={`${s?.receipts ?? 0} ${s?.receipts === 1 ? 'receipt' : 'receipts'}`} />
      </div>

      <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="stack small" style={{ gap: 4 }}>
          <span className="muted">Day</span>
          <input className="input" type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} style={{ width: 160 }} />
        </label>
        {full && (
          <label className="stack small" style={{ gap: 4 }}>
            <span className="muted">Collector</span>
            <select className="select" value={collector} onChange={(e) => setCollector(e.target.value)} style={{ width: 180 }}>
              <option value="">Everyone</option>
              {(collectors.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <label className="stack small" style={{ gap: 4 }}>
          <span className="muted">Area</span>
          <select className="select" value={area} onChange={(e) => setArea(e.target.value)} style={{ width: 160 }}>
            <option value="">All areas</option>
            {(areas.data ?? []).map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
          </select>
        </label>
      </div>

      {sheet.isLoading ? (
        <div className="card"><div className="card-body muted">Loading the round…</div></div>
      ) : !s?.loans.length ? (
        <EmptyState
          icon={CheckCircle2}
          title={s && s.receipts > 0 ? 'The round is done' : 'Nothing to collect'}
          text={s && s.receipts > 0
            ? `${money(s.collected)} came in across ${s.receipts} ${s.receipts === 1 ? 'receipt' : 'receipts'}.`
            : 'No instalment has fallen due on this day that has not already been paid.'}
        />
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {s.loans.map((l) => (
            <div key={l.id} className="card mf-round-row">
              <div className="card-body row between" style={{ gap: 12, flexWrap: 'wrap' }}>
                <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <strong>{l.borrowerName}</strong>
                    <span className="small muted">{l.borrowerCode} · {l.areaCode}</span>
                    {l.instalmentsBehind > 0 && <span className="badge badge-red">{l.instalmentsBehind} behind</span>}
                  </div>
                  <div className="small muted">
                    <Link to={`/app/microfinance/loans/${l.id}`}>{l.number}</Link> · {l.loanType} · {money(l.instalment)} each · {money(l.balance)} left
                  </div>
                  {l.borrowerMobile && (
                    <a className="small row" style={{ gap: 5 }} href={`tel:${l.borrowerMobile}`}><Phone size={13} /> {l.borrowerMobile}</a>
                  )}
                </div>
                <div className="row" style={{ gap: 12 }}>
                  <div className="stack" style={{ gap: 0, textAlign: 'right' }}>
                    <strong className="mf-bad" style={{ fontSize: 18 }}>{money(l.overdue + l.penaltyDue)}</strong>
                    <span className="small muted">{l.penaltyDue > 0 ? `incl. ${money(l.penaltyDue)} charges` : 'due now'}</span>
                  </div>
                  <button className="btn btn-primary" onClick={() => setTaking(l)}><IndianRupee size={15} /> Collect</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {taking && <Collect loan={taking} onClose={() => setTaking(null)} />}
    </div>
  );
}

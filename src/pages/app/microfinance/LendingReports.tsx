import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, BarChart3, HandCoins, IndianRupee, Users } from 'lucide-react';
import { EmptyState, StatCard } from '@/components/ui';
import { money, todayISO } from '@/lib/format';
import { useCollectionsReport, useLendingOverview, useOverdueReport } from '@/api/lending';

/** Where the book stands, what is late and what came in. Three questions a lender asks every morning. */
export function LendingReports() {
  const monthStart = `${todayISO().slice(0, 8)}01`;
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(todayISO());

  const ov = useLendingOverview().data;
  const overdue = useOverdueReport().data;
  const coll = useCollectionsReport(from, to).data;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="stat-grid">
        <StatCard label="Out on loan" value={money(ov?.outstanding ?? 0)} icon={HandCoins} tone="blue" foot={`${ov?.activeLoans ?? 0} running loans`} />
        <StatCard label="Overdue" value={money(ov?.overdueAmount ?? 0)} icon={AlertTriangle} tone="red" foot={`${ov?.overdueLoans ?? 0} borrowers behind`} />
        <StatCard label="Collected this month" value={money(ov?.month.collected ?? 0)} icon={IndianRupee} tone="green" />
        <StatCard label="Borrowers" value={ov?.borrowers ?? 0} icon={Users} tone="amber" foot={`${ov?.month.loans ?? 0} new loans this month`} />
      </div>

      <section className="card">
        <div className="card-header"><h3>How late the money is</h3></div>
        <div className="card-body">
          {!overdue?.loans.length ? (
            <p className="muted small" style={{ margin: 0 }}>Nothing is overdue. Every instalment due so far has been paid.</p>
          ) : (
            <>
              <div className="mf-buckets">
                {overdue.buckets.map((b) => (
                  <div key={b.bucket} className="mf-bucket">
                    <span className="small muted">{b.bucket}</span>
                    <strong>{money(b.amount)}</strong>
                    <span className="small muted">{b.loans} {b.loans === 1 ? 'loan' : 'loans'}</span>
                  </div>
                ))}
              </div>
              <div className="table-wrap" style={{ marginTop: 14 }}>
                <table className="table">
                  <thead><tr><th>Loan</th><th>Borrower</th><th>Oldest unpaid</th><th>How late</th><th className="num">Overdue</th><th className="num">Balance</th></tr></thead>
                  <tbody>
                    {overdue.loans.slice(0, 100).map((l) => (
                      <tr key={l.id}>
                        <td><Link to={`/app/microfinance/loans/${l.id}`}>{l.number}</Link></td>
                        <td>{l.borrowerName}<div className="small muted">{l.borrowerCode} · {l.areaCode}</div></td>
                        <td className="small">{l.oldestOverdueDue ?? '—'}</td>
                        <td><span className="badge badge-red">{l.bucket}</span></td>
                        <td className="num mf-bad">{money(l.overdue)}</td>
                        <td className="num">{money(l.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><th colSpan={4}>Total overdue</th><th className="num">{money(overdue.total)}</th><th /></tr></tfoot>
                </table>
              </div>
            </>
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-header row between">
          <h3>What came in</h3>
          <div className="row" style={{ gap: 8 }}>
            <input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} style={{ width: 150 }} />
            <input className="input" type="date" value={to} min={from} max={todayISO()} onChange={(e) => setTo(e.target.value)} style={{ width: 150 }} />
          </div>
        </div>
        <div className="card-body">
          {!coll?.rows.length ? (
            <EmptyState icon={BarChart3} title="Nothing collected in these dates" text="Pick a wider range, or start the round for today." />
          ) : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Day</th><th>Collector</th><th className="num">Receipts</th><th className="num">Principal</th><th className="num">Charges</th><th className="num">Total</th></tr></thead>
              <tbody>
                {coll.rows.map((r, i) => (
                  <tr key={`${r.date}-${r.collector}-${i}`}>
                    <td>{r.date}</td><td>{r.collector}</td>
                    <td className="num">{r.receipts}</td><td className="num">{money(r.principal)}</td>
                    <td className="num">{money(r.penalty)}</td><td className="num"><strong>{money(r.amount)}</strong></td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><th colSpan={5}>Total</th><th className="num">{money(coll.total)}</th></tr></tfoot>
            </table></div>
          )}
        </div>
      </section>
    </div>
  );
}

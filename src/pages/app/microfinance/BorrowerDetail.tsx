import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Phone, UserRound } from 'lucide-react';
import { PageHeader } from '@/components/ui';
import { money } from '@/lib/format';
import { useBorrower } from '@/api/lending';

/** One borrower: who they are, and every loan they have had from this shop. */
export default function BorrowerDetailPage() {
  const { id } = useParams();
  const q = useBorrower(id);
  const b = q.data;

  if (q.isLoading) return <div className="page"><div className="card"><div className="card-body muted">Loading…</div></div></div>;
  if (!b) return (
    <div className="page"><div className="card"><div className="card-body">
      <p>That borrower is not here, or nobody on your round.</p>
      <Link className="btn btn-secondary" to="/app/microfinance?tab=borrowers"><ArrowLeft size={15} /> Back to borrowers</Link>
    </div></div></div>
  );

  const outstanding = b.loans.filter((l) => l.status === 'Active').reduce((s, l) => s + l.balance, 0);

  return (
    <div className="page">
      <PageHeader
        icon={UserRound}
        title={b.name}
        subtitle={<>{b.code} · {b.areaCode}{b.fatherName ? ` · s/o ${b.fatherName}` : ''}</>}
        crumbs={<Link to="/app/microfinance?tab=borrowers">Borrowers</Link>}
        actions={b.mobile ? <a className="btn btn-secondary" href={`tel:${b.mobile}`}><Phone size={15} /> {b.mobile}</a> : undefined}
      />

      <div className="mf-detail-grid">
        <section className="card">
          <div className="card-header"><h3>Who they are</h3></div>
          <div className="card-body mf-figures">
            <div><span>Mobile</span><strong>{b.mobile}</strong></div>
            <div><span>Area</span><strong>{b.areaCode}</strong></div>
            <div><span>Aadhaar</span><strong>{b.aadhaarLast4 ? `•••• •••• ${b.aadhaarLast4}` : 'Not given'}</strong></div>
            <div><span>Identity check</span><strong>{b.status}</strong></div>
            {b.guarantor && <div><span>Guarantor</span><strong>{b.guarantor}</strong></div>}
            {b.address && <div><span>Address</span><strong>{b.address}</strong></div>}
          </div>
        </section>
        <section className="card">
          <div className="card-header"><h3>With this shop</h3></div>
          <div className="card-body mf-figures">
            <div><span>Still owed</span><strong>{money(outstanding)}</strong></div>
            <div><span>Loans taken</span><strong>{b.loans.length}</strong></div>
            <div><span>Running now</span><strong>{b.loans.filter((l) => l.status === 'Active').length}</strong></div>
            <div><span>Written off</span><strong>{b.loans.filter((l) => l.status === 'Written Off').length}</strong></div>
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card-header"><h3>Their loans</h3></div>
        <div className="card-body">
          {!b.loans.length ? <p className="muted small" style={{ margin: 0 }}>No loans yet.</p> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Loan</th><th>Given</th><th>Kind</th><th className="num">Principal</th><th className="num">Balance</th><th className="num">Overdue</th><th>Status</th></tr></thead>
              <tbody>
                {b.loans.map((l) => (
                  <tr key={l.id}>
                    <td><Link to={`/app/microfinance/loans/${l.id}`}><strong>{l.number}</strong></Link></td>
                    <td>{l.borrowDate}</td>
                    <td className="small">{l.loanType}</td>
                    <td className="num">{money(l.principal)}</td>
                    <td className="num">{money(l.balance)}</td>
                    <td className="num">{l.overdue > 0 ? <span className="mf-bad">{money(l.overdue)}</span> : <span className="muted">—</span>}</td>
                    <td>{l.status === 'Active' ? (l.overdue > 0 ? <span className="badge badge-red">Behind</span> : <span className="badge badge-green">On time</span>)
                      : <span className="badge">{l.status}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      </section>
    </div>
  );
}

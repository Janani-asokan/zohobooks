import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Ban, IndianRupee, Loader2, Percent, Undo2 } from 'lucide-react';
import { Field, Modal, PageHeader } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { ApiError } from '@/api/client';
import { money, todayISO } from '@/lib/format';
import { useShopUser } from '@/context/AuthContext';
import { LOAN_SHAPE } from '../../../../shared/lending';
import { addCharge, closeLoan, reverseReceipt, useLendingMut, useLoan, type LoanDetail as Detail } from '@/api/lending';
import { Collect } from './Collect';

/**
 * One loan, whole: what it cost, where the instalments stand, every receipt and every charge.
 *
 * Nothing on this page deletes anything. A receipt taken by mistake is reversed, which leaves both the receipt
 * and the reason in the books, and reopens the loan if that receipt was the one that closed it.
 */
export default function LoanDetailPage() {
  const { id } = useParams();
  const { can } = useShopUser();
  const write = can('lending.write');
  const loan = useLoan(id);
  const [taking, setTaking] = useState(false);
  const [charging, setCharging] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reversing, setReversing] = useState<{ id: string; receiptNo: string } | null>(null);

  const l = loan.data;
  if (loan.isLoading) return <div className="page"><div className="card"><div className="card-body muted">Loading the loan…</div></div></div>;
  if (!l) return (
    <div className="page">
      <div className="card"><div className="card-body">
        <p>That loan is not here, or it is not on your round.</p>
        <Link className="btn btn-secondary" to="/app/microfinance?tab=loans"><ArrowLeft size={15} /> Back to loans</Link>
      </div></div>
    </div>
  );

  const tone = l.status === 'Active' ? (l.overdue > 0 ? 'badge-red' : 'badge-green') : l.status === 'Closed' ? '' : 'badge-red';

  return (
    <div className="page">
      <PageHeader
        icon={IndianRupee}
        title={<>{l.number} <span className={`badge ${tone}`}>{l.status === 'Active' && l.overdue > 0 ? `${l.instalmentsBehind || 1} behind` : l.status}</span></>}
        subtitle={<>{l.borrowerName} · <Link to={`/app/microfinance/borrowers/${l.borrowerId}`}>{l.borrowerCode}</Link> · {l.areaCode}{l.borrowerMobile ? ` · ${l.borrowerMobile}` : ''}</>}
        crumbs={<Link to="/app/microfinance?tab=loans">Loans</Link>}
        actions={l.status === 'Active' ? (
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-primary" onClick={() => setTaking(true)}><IndianRupee size={15} /> Collect</button>
            {write && <button className="btn btn-secondary" onClick={() => setCharging(true)}><Percent size={15} /> Charge</button>}
            {write && <button className="btn btn-secondary" onClick={() => setClosing(true)}><Ban size={15} /> Close</button>}
          </div>
        ) : undefined}
      />

      <div className="mf-detail-grid">
        <section className="card">
          <div className="card-header"><h3>Where it stands</h3></div>
          <div className="card-body mf-figures">
            <div><span>Balance</span><strong>{money(l.balance)}</strong></div>
            <div><span>Repaid</span><strong>{money(l.paid)}</strong></div>
            <div><span>Overdue</span><strong className={l.overdue > 0 ? 'mf-bad' : ''}>{money(l.overdue)}</strong></div>
            <div><span>Late charges owed</span><strong className={l.penaltyDue > 0 ? 'mf-bad' : ''}>{money(l.penaltyDue)}</strong></div>
            <div><span>Instalments paid</span><strong>{l.instalmentsPaid} of {l.periods}</strong></div>
            <div><span>Next after</span><strong>{l.oldestOverdueDue ?? l.maturity}</strong></div>
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h3>What it cost</h3></div>
          <div className="card-body mf-figures">
            <div><span>Signed for</span><strong>{money(l.principal)}</strong></div>
            <div><span>Interest taken upfront</span><strong>{money(l.upfrontInterest)}</strong></div>
            {l.processingFee > 0 && <div><span>Processing fee</span><strong>{money(l.processingFee)}</strong></div>}
            {l.cashRounding > 0 && <div><span>Rounded down</span><strong>{money(l.cashRounding)}</strong></div>}
            <div><span>Handed over</span><strong>{money(l.netDisbursed)}</strong></div>
            <div><span>Real annual cost</span><strong>{l.apr.toFixed(1)}%</strong></div>
            <div><span>Terms</span><strong>{money(l.instalment)} {LOAN_SHAPE[l.loanType].label}</strong></div>
            <div><span>Given on</span><strong>{l.borrowDate}{l.existingLoan ? ' (brought in)' : ''}</strong></div>
            <div><span>Collector</span><strong>{l.collectorName || 'Nobody yet'}</strong></div>
          </div>
        </section>
      </div>

      {l.status === 'Written Off' && (
        <div className="card mf-warn"><div className="card-body row" style={{ gap: 10 }}>
          <AlertTriangle size={18} /><div><strong>Written off.</strong> {l.closureReason}</div>
        </div></div>
      )}

      <section className="card">
        <div className="card-header"><h3>The instalments</h3></div>
        <div className="card-body">
          <div className="mf-schedule">
            {l.schedule.map((r) => (
              <div key={r.n} className={`mf-tick ${r.paid ? 'done' : r.overdue ? 'late' : ''}`} title={`#${r.n} · ${r.due} · ${money(r.amount)}${r.part ? ` (${money(r.part)} paid)` : ''}`}>
                {r.n}
              </div>
            ))}
          </div>
          <p className="small muted" style={{ marginTop: 10 }}>
            Green is paid, red is due and unpaid, grey is still to come. Hover for the date and amount.
          </p>
        </div>
      </section>

      <section className="card">
        <div className="card-header"><h3>Receipts</h3></div>
        <div className="card-body">
          {!l.payments.length ? <p className="muted small" style={{ margin: 0 }}>Nothing collected yet.</p> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Receipt</th><th>Date</th><th>How</th><th className="num">Loan</th><th className="num">Charges</th><th className="num">Total</th><th className="num">Balance after</th><th>By</th><th /></tr></thead>
              <tbody>
                {l.payments.map((p) => (
                  <tr key={p.id} className={p.status === 'Reversed' ? 'mf-reversed' : ''}>
                    <td>{p.receiptNo}{p.status === 'Reversed' && <div className="small mf-bad">Reversed · {p.reversedReason}</div>}</td>
                    <td>{p.date}</td>
                    <td className="small">{p.mode}{p.reference ? <div className="muted">{p.reference}</div> : null}</td>
                    <td className="num">{money(p.principalPart)}</td>
                    <td className="num">{money(p.penaltyPart)}</td>
                    <td className="num"><strong>{money(p.amount)}</strong></td>
                    <td className="num">{money(p.balanceAfter)}</td>
                    <td className="small">{p.collectorName || '—'}</td>
                    <td style={{ textAlign: 'right' }}>
                      {write && p.status === 'Posted' && p.kind !== 'Opening balance' && (
                        <button className="btn btn-secondary btn-sm" onClick={() => setReversing({ id: p.id, receiptNo: p.receiptNo })}><Undo2 size={13} /> Reverse</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      </section>

      {l.charges.length > 0 && (
        <section className="card">
          <div className="card-header"><h3>Charges</h3></div>
          <div className="card-body"><div className="table-wrap"><table className="table">
            <thead><tr><th>Kind</th><th>Instalment</th><th>Reason</th><th>Date</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {l.charges.map((c) => (
                <tr key={c.id}>
                  <td>{c.kind}</td><td>{c.instalment ?? '—'}</td><td className="small">{c.reason || '—'}</td><td>{c.date}</td>
                  <td className="num">{c.kind === 'Penalty waiver' ? `− ${money(c.amount)}` : money(c.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
        </section>
      )}

      {taking && <Collect loan={l} onClose={() => setTaking(false)} />}
      {charging && <ChargeModal loan={l} onClose={() => setCharging(false)} />}
      {closing && <CloseModal loan={l} onClose={() => setClosing(false)} />}
      {reversing && <ReverseModal receipt={reversing} onClose={() => setReversing(null)} />}
    </div>
  );
}

function ChargeModal({ loan, onClose }: { loan: Detail; onClose: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<'Late charge' | 'Penalty' | 'Penalty waiver'>(loan.penaltyDue > 0 ? 'Penalty waiver' : 'Late charge');
  const [amount, setAmount] = useState(String(loan.lateFee || ''));
  const [instalment, setInstalment] = useState(String(loan.schedule.find((s) => s.overdue && !s.paid)?.n ?? ''));
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const save = useLendingMut((b: object) => addCharge(loan.id, b));

  const submit = async () => {
    setErr({}); setError('');
    try {
      await save.mutateAsync({ kind, amount: Number(amount), instalment: kind === 'Late charge' ? Number(instalment) : null, reason, date: todayISO() });
      toast('success', `${kind} of ${money(Number(amount))} recorded`);
      onClose();
    } catch (e) {
      if (e instanceof ApiError) { setError(e.message); setErr(e.details ?? {}); } else setError('Could not record it.');
    }
  };

  return (
    <Modal open onClose={onClose} title="Charge or waive" subtitle={`${loan.number} · ${loan.borrowerName}`}
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={save.isPending} onClick={() => void submit()}>{save.isPending && <Loader2 size={15} className="spin" />} Record</button>
      </>}>
      <div className="stack" style={{ gap: 12 }}>
        <Field label="What is this">
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option>Late charge</option><option>Penalty</option><option>Penalty waiver</option>
          </select>
        </Field>
        {kind === 'Late charge' && (
          <Field label="Which instalment" required hint="A late charge can be raised once per instalment" error={err.instalment}>
            <select className={`select ${err.instalment ? 'invalid' : ''}`} value={instalment} onChange={(e) => setInstalment(e.target.value)}>
              <option value="">Choose…</option>
              {loan.schedule.filter((s) => !s.paid).map((s) => <option key={s.n} value={s.n}>#{s.n} · due {s.due}{s.overdue ? ' · late' : ''}</option>)}
            </select>
          </Field>
        )}
        <Field label="Amount" required error={err.amount}>
          <input className={`input ${err.amount ? 'invalid' : ''}`} type="number" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </Field>
        {kind === 'Penalty waiver' && <p className="small muted" style={{ margin: 0 }}>{money(loan.penaltyDue)} in charges stands unpaid on this loan.</p>}
        <Field label="Reason" error={err.reason}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>
        {error && <div className="login-alert" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}

function CloseModal({ loan, onClose }: { loan: Detail; onClose: () => void }) {
  const toast = useToast();
  const owes = loan.balance > 0.004;
  const [status, setStatus] = useState<'Closed' | 'Written Off'>(owes ? 'Written Off' : 'Closed');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const save = useLendingMut((b: object) => closeLoan(loan.id, b));

  const submit = async () => {
    setError('');
    try {
      const r = await save.mutateAsync({ status, reason });
      toast('success', status === 'Closed' ? `${loan.number} closed` : `${loan.number} written off`, r.writtenOff ? `${money(r.writtenOff)} given up.` : undefined);
      onClose();
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not close the loan.'); }
  };

  return (
    <Modal open onClose={onClose} title="Close this loan" subtitle={`${loan.number} · ${money(loan.balance)} still owed`}
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-danger" disabled={save.isPending || reason.trim().length < 3} onClick={() => void submit()}>
          {save.isPending && <Loader2 size={15} className="spin" />} {status === 'Closed' ? 'Close' : 'Write off'}
        </button>
      </>}>
      <div className="stack" style={{ gap: 12 }}>
        {owes && (
          <div className="card mf-warn"><div className="card-body small">
            {money(loan.balance)} has not been repaid. A loan can only be <strong>closed</strong> once it is fully paid, so this
            would be a <strong>write-off</strong>: the money stays in the books as given up, not as collected.
          </div></div>
        )}
        <Field label="What is happening">
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            {!owes && <option value="Closed">Closed — fully repaid</option>}
            <option value="Written Off">Written off — we are not getting it back</option>
          </select>
        </Field>
        <Field label="Reason" required hint="Kept in the audit log"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus /></Field>
        {error && <div className="login-alert" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}

function ReverseModal({ receipt, onClose }: { receipt: { id: string; receiptNo: string }; onClose: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const save = useLendingMut((r: string) => reverseReceipt(receipt.id, r));

  const submit = async () => {
    setError('');
    try { await save.mutateAsync(reason); toast('success', `${receipt.receiptNo} reversed`, 'The balance is back as it was.'); onClose(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not reverse the receipt.'); }
  };

  return (
    <Modal open onClose={onClose} title={`Reverse ${receipt.receiptNo}`}
      subtitle="The receipt stays in the books, marked as reversed, and the balance goes back."
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-danger" disabled={save.isPending || reason.trim().length < 3} onClick={() => void submit()}>
          {save.isPending && <Loader2 size={15} className="spin" />} Reverse it
        </button>
      </>}>
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Why" required><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} autoFocus
          onKeyDown={(e) => e.key === 'Enter' && reason.trim().length >= 3 && void submit()} /></Field>
        {error && <div className="login-alert" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}

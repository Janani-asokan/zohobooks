import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { HandCoins, Loader2, Plus } from 'lucide-react';
import { EmptyState, Field, Modal, Segmented } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { ApiError } from '@/api/client';
import { money, todayISO } from '@/lib/format';
import { useBankAccounts } from '@/api/hooks';
import { LOAN_SHAPE, LOAN_TYPES, checkTerms, quote, type LoanType } from '../../../../shared/lending';
import { createLoan, useAreas, useBorrowers, useCollectors, useLendingMut, useLoans } from '@/api/lending';

/** Every loan the shop has given, and the form that gives a new one. */
export function LoanList() {
  const [status, setStatus] = useState<'Active' | 'Closed' | 'Written Off' | 'all'>('Active');
  const [area, setArea] = useState('');
  const [overdue, setOverdue] = useState(false);
  const [open, setOpen] = useState(false);
  const areas = useAreas();
  const loans = useLoans({ status: status === 'all' ? undefined : status, area: area || undefined, overdue });

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row between" style={{ gap: 10, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <Segmented value={status} onChange={setStatus} options={[
            { value: 'Active', label: 'Running' }, { value: 'Closed', label: 'Closed' },
            { value: 'Written Off', label: 'Written off' }, { value: 'all', label: 'All' },
          ]} />
          <select className="select" value={area} onChange={(e) => setArea(e.target.value)} style={{ width: 160 }}>
            <option value="">All areas</option>
            {(areas.data ?? []).map((a) => <option key={a.code} value={a.code}>{a.code}</option>)}
          </select>
          <label className="row small" style={{ gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" className="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} /> Behind only
          </label>
        </div>
        <button className="btn btn-primary" onClick={() => setOpen(true)}><Plus size={15} /> Give a loan</button>
      </div>

      {loans.isLoading ? (
        <div className="card"><div className="card-body muted">Loading…</div></div>
      ) : !loans.data?.length ? (
        <EmptyState icon={HandCoins} title="No loans here" text={overdue ? 'Nobody is behind — which is the point.' : 'Give a loan to start the book.'} />
      ) : (
        <div className="card"><div className="table-wrap"><table className="table">
          <thead><tr><th>Loan</th><th>Borrower</th><th>Kind</th><th className="num">Principal</th><th className="num">Instalment</th><th className="num">Balance</th><th className="num">Overdue</th><th>Status</th></tr></thead>
          <tbody>
            {loans.data.map((l) => (
              <tr key={l.id}>
                <td><Link to={`/app/microfinance/loans/${l.id}`}><strong>{l.number}</strong></Link><div className="small muted">{l.borrowDate}</div></td>
                <td>{l.borrowerName}<div className="small muted">{l.borrowerCode} · {l.areaCode}</div></td>
                <td className="small">{l.loanType}<div className="muted">{l.monthlyRate}% a month</div></td>
                <td className="num">{money(l.principal)}</td>
                <td className="num">{money(l.instalment)}</td>
                <td className="num">{money(l.balance)}</td>
                <td className="num">{l.overdue > 0 ? <span className="mf-bad">{money(l.overdue)}</span> : <span className="muted">—</span>}</td>
                <td>
                  {l.status === 'Active' ? (l.overdue > 0 ? <span className="badge badge-red">{l.instalmentsBehind || 1} behind</span> : <span className="badge badge-green">On time</span>)
                    : l.status === 'Closed' ? <span className="badge">Closed</span> : <span className="badge badge-red">Written off</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      )}

      {open && <NewLoan onClose={() => setOpen(false)} />}
    </div>
  );
}

/**
 * Giving a loan.
 *
 * The quote is computed in the browser as the owner types, from the very same shared/lending.ts the server uses,
 * so what they see before pressing the button is what gets saved. The browser's figures are not sent: the server
 * prices the loan again from the terms, and would reject anything else.
 */
function NewLoan({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const borrowers = useBorrowers().data ?? [];
  const collectors = useCollectors().data ?? [];
  const accounts = useBankAccounts().data ?? [];
  const save = useLendingMut((b: object) => createLoan(b));

  const [f, setF] = useState({
    borrowerId: '', loanType: 'Daily 100-Day' as LoanType, principal: '10000', monthlyRate: '3',
    periods: '100', processingFee: '0', borrowDate: todayISO(), collectorId: '',
    disbursementMode: 'Cash' as 'Cash' | 'UPI' | 'Bank Transfer', accountId: '', lateFee: '0', notes: '',
    existingLoan: false, alreadyRepaid: '0',
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  // Changing the kind of loan resets the number of instalments to what that kind normally runs for.
  useEffect(() => { setF((x) => ({ ...x, periods: String(LOAN_SHAPE[x.loanType].periods) })); }, [f.loanType]);

  const terms = {
    loanType: f.loanType, principal: Number(f.principal), monthlyRate: Number(f.monthlyRate),
    periods: Number(f.periods), processingFee: Number(f.processingFee), borrowDate: f.borrowDate,
  };
  const problems = checkTerms(terms);
  const q = useMemo(() => (problems.length ? null : quote(terms)),
    [f.loanType, f.principal, f.monthlyRate, f.periods, f.processingFee, f.borrowDate, problems.length]);

  const submit = async () => {
    setErr({}); setError('');
    if (!f.borrowerId) { setErr({ borrowerId: 'Pick the borrower' }); return; }
    if (problems.length) { setErr(Object.fromEntries(problems.map((p) => [p.field, p.message]))); return; }
    try {
      const l = await save.mutateAsync({
        ...terms, borrowerId: f.borrowerId, collectorId: f.collectorId || null,
        disbursementMode: f.disbursementMode, accountId: f.accountId || null, lateFee: Number(f.lateFee),
        notes: f.notes, existingLoan: f.existingLoan, alreadyRepaid: f.existingLoan ? Number(f.alreadyRepaid) : 0,
      });
      toast('success', `${l.number} given`, `${money(l.netDisbursed)} handed over. ${money(l.instalment)} ${LOAN_SHAPE[l.loanType].label}.`);
      onClose();
    } catch (e) {
      if (e instanceof ApiError) { setError(e.message); setErr(e.details ?? {}); }
      else setError('Could not save the loan.');
    }
  };

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <Modal open onClose={onClose} title="Give a loan" subtitle="Interest and any fee come off before the money is handed over."
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={save.isPending || !q} onClick={() => void submit()}>
          {save.isPending && <Loader2 size={15} className="spin" />} Give {q ? money(q.netDisbursed) : ''}
        </button>
      </>}>
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Borrower" required error={err.borrowerId}>
          <select className={`select ${err.borrowerId ? 'invalid' : ''}`} value={f.borrowerId} onChange={set('borrowerId')} autoFocus>
            <option value="">Choose…</option>
            {borrowers.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name} · {b.mobile}</option>)}
          </select>
        </Field>

        <div className="grid-2">
          <Field label="Kind of loan" required>
            <select className="select" value={f.loanType} onChange={(e) => setF({ ...f, loanType: e.target.value as LoanType })}>
              {LOAN_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Instalments" required hint={LOAN_SHAPE[f.loanType].label} error={err.periods}>
            <input className={`input ${err.periods ? 'invalid' : ''}`} type="number" value={f.periods} onChange={set('periods')}
              disabled={LOAN_SHAPE[f.loanType].fixedPeriods} />
          </Field>
        </div>

        <div className="grid-2">
          <Field label="Loan amount" required error={err.principal}>
            <input className={`input ${err.principal ? 'invalid' : ''}`} type="number" inputMode="decimal" value={f.principal} onChange={set('principal')} />
          </Field>
          <Field label="Rate per month (%)" required error={err.monthlyRate}>
            <input className={`input ${err.monthlyRate ? 'invalid' : ''}`} type="number" step="0.01" value={f.monthlyRate} onChange={set('monthlyRate')} />
          </Field>
        </div>

        <div className="grid-2">
          <Field label="Processing fee" error={err.processingFee}>
            <input className="input" type="number" value={f.processingFee} onChange={set('processingFee')} />
          </Field>
          <Field label="Date given" required error={err.borrowDate}>
            <input className={`input ${err.borrowDate ? 'invalid' : ''}`} type="date" value={f.borrowDate} onChange={set('borrowDate')} />
          </Field>
        </div>

        {/* What the borrower actually gets, and what the money really costs, before anyone signs anything. */}
        {q ? (
          <div className="mf-quote">
            <div><span>Signed for</span><strong>{money(q.principal)}</strong></div>
            <div><span>Interest for {q.termMonths} months</span><strong>− {money(q.upfrontInterest)}</strong></div>
            {q.processingFee > 0 && <div><span>Processing fee</span><strong>− {money(q.processingFee)}</strong></div>}
            {q.cashRounding > 0 && <div><span>Rounded down</span><strong>− {money(q.cashRounding)}</strong></div>}
            <div className="mf-quote-total"><span>Handed over</span><strong>{money(q.netDisbursed)}</strong></div>
            <div><span>Repays</span><strong>{money(q.instalment)} {LOAN_SHAPE[q.loanType].label}</strong></div>
            <div><span>Last instalment</span><strong>{money(q.lastInstalment)} on {q.maturity}</strong></div>
            <div><span>Real annual cost</span><strong>{q.apr.toFixed(1)}%</strong></div>
          </div>
        ) : (
          <div className="card"><div className="card-body small muted">{problems[0]?.message ?? 'Fill in the terms to see what the borrower gets.'}</div></div>
        )}

        <div className="grid-2">
          <Field label="Collector" hint="Whose round this loan is on">
            <select className="select" value={f.collectorId} onChange={set('collectorId')}>
              <option value="">Nobody yet</option>
              {collectors.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.role}</option>)}
            </select>
          </Field>
          <Field label="Late charge" hint="Charged by hand when an instalment is missed">
            <input className="input" type="number" value={f.lateFee} onChange={set('lateFee')} />
          </Field>
        </div>

        <div className="grid-2">
          <Field label="How the money went out">
            <select className="select" value={f.disbursementMode} onChange={(e) => setF({ ...f, disbursementMode: e.target.value as typeof f.disbursementMode, accountId: '' })}>
              <option>Cash</option><option>UPI</option><option>Bank Transfer</option>
            </select>
          </Field>
          {f.disbursementMode !== 'Cash' && (
            <Field label="Out of which account" required error={err.accountId}>
              <select className={`select ${err.accountId ? 'invalid' : ''}`} value={f.accountId} onChange={set('accountId')}>
                <option value="">Choose…</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          )}
        </div>

        <label className="row small" style={{ gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" className="checkbox" checked={f.existingLoan} onChange={(e) => setF({ ...f, existingLoan: e.target.checked })} />
          This loan was already running before we started using Corpus360 Lite
        </label>
        {f.existingLoan && (
          <Field label="Already repaid" required hint="Recorded as an opening receipt, not as money collected today" error={err.alreadyRepaid}>
            <input className="input" type="number" value={f.alreadyRepaid} onChange={set('alreadyRepaid')} />
          </Field>
        )}

        <Field label="Notes"><textarea className="input" rows={2} value={f.notes} onChange={set('notes')} maxLength={500} /></Field>
        {error && <div className="login-alert" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}

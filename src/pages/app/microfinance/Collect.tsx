import { useEffect, useState } from 'react';
import { IndianRupee, Loader2 } from 'lucide-react';
import { Field, Modal } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { ApiError, uuid } from '@/api/client';
import { money } from '@/lib/format';
import { collect, useLendingMut, type Loan } from '@/api/lending';
import { useBankAccounts } from '@/api/hooks';

/**
 * Taking money on the doorstep.
 *
 * Two things matter here and nowhere else in the module. The first is that it must be fast: the amount is filled
 * in with what is actually owed, so the usual collection is one tap. The second is that a collector's phone is
 * often on one bar of signal, so every receipt carries an id of its own; if the request is sent twice the server
 * returns the first receipt instead of taking the money again.
 */
export function Collect({ loan, onClose }: { loan: Loan; onClose: () => void }) {
  const toast = useToast();
  const accounts = useBankAccounts().data ?? [];
  const owed = Number((loan.overdue + loan.penaltyDue).toFixed(2));
  const suggested = owed > 0 ? owed : Math.min(loan.instalment, loan.balance);

  const [amount, setAmount] = useState(String(suggested));
  const [mode, setMode] = useState<'Cash' | 'UPI' | 'Bank Transfer'>('Cash');
  const [accountId, setAccountId] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  // One id per open of this box, so a retry of the same receipt is recognised but the next one is not.
  const [requestId, setRequestId] = useState(() => uuid());
  useEffect(() => { setRequestId(uuid()); }, [loan.id]);

  const take = useLendingMut((body: object) => collect(loan.id, body));

  const amt = Number(amount);
  const bad = !amount || !Number.isFinite(amt) || amt <= 0
    ? 'Enter the amount collected'
    : amt > loan.balance + loan.penaltyDue + 0.004
      ? `At most ${money(loan.balance + loan.penaltyDue)} is owed`
      : '';

  const submit = async () => {
    setError(''); setFieldErr({});
    if (bad) { setFieldErr({ amount: bad }); return; }
    if (mode !== 'Cash' && !accountId) { setFieldErr({ accountId: 'Pick the account the money came into' }); return; }
    try {
      const r = await take.mutateAsync({ amount: amt, mode, accountId: accountId || null, reference, requestId });
      if (r.duplicate) toast('success', `Receipt ${r.receiptNo} was already taken`, 'The earlier one stands — the money was not taken twice.');
      else toast('success', `Receipt ${r.receiptNo} · ${money(r.amount)}`, r.closed ? `${loan.number} is fully repaid and now closed.` : `${money(r.balanceAfter)} left on ${loan.number}.`);
      onClose();
    } catch (e) {
      if (e instanceof ApiError) { setError(e.message); setFieldErr(e.details ?? {}); }
      else setError('Could not save the receipt. Try again.');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Collect from ${loan.borrowerName}`}
      subtitle={`${loan.number} · ${loan.borrowerCode} · ${loan.borrowerMobile}`}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={take.isPending} onClick={() => void submit()}>
            {take.isPending ? <Loader2 size={15} className="spin" /> : <IndianRupee size={15} />} Take {money(amt || 0)}
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        <div className="mf-owed">
          <div><span className="muted small">Instalment</span><strong>{money(loan.instalment)}</strong></div>
          <div><span className="muted small">Overdue</span><strong className={loan.overdue > 0 ? 'mf-bad' : ''}>{money(loan.overdue)}</strong></div>
          {loan.penaltyDue > 0 && <div><span className="muted small">Late charges</span><strong className="mf-bad">{money(loan.penaltyDue)}</strong></div>}
          <div><span className="muted small">Loan balance</span><strong>{money(loan.balance)}</strong></div>
        </div>

        <Field label="Amount collected" required error={fieldErr.amount}>
          <input className={`input ${fieldErr.amount ? 'invalid' : ''}`} type="number" inputMode="decimal" min={1} value={amount}
            onChange={(e) => setAmount(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && void submit()} />
        </Field>
        {/* The three amounts a collector actually takes, so the common case is one tap and no typing. */}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {[['Instalment', Math.min(loan.instalment, loan.balance)], ['Everything owed', owed], ['Close the loan', loan.balance + loan.penaltyDue]]
            .filter(([, v]) => Number(v) > 0)
            .map(([label, v]) => (
              <button key={String(label)} type="button" className="btn btn-secondary btn-sm" onClick={() => setAmount(String(Number(Number(v).toFixed(2))))}>
                {label} · {money(Number(v))}
              </button>
            ))}
        </div>

        <Field label="How it was paid">
          <select className="select" value={mode} onChange={(e) => { setMode(e.target.value as typeof mode); setAccountId(''); }}>
            <option>Cash</option><option>UPI</option><option>Bank Transfer</option>
          </select>
        </Field>
        {mode !== 'Cash' && (
          <Field label="Into which account" required error={fieldErr.accountId}>
            <select className={`select ${fieldErr.accountId ? 'invalid' : ''}`} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Choose…</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
        )}
        {mode !== 'Cash' && (
          <Field label="Reference" hint="UPI reference or cheque number, if there is one">
            <input className="input" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} />
          </Field>
        )}
        {error && <div className="login-alert" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}

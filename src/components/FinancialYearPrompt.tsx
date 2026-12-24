import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { CalendarClock, Check } from 'lucide-react';
import { api } from '@/api/client';
import { useAuth, useShopUser } from '@/context/AuthContext';
import { Modal } from '@/components/ui';
import { sampleNumber, shouldPromptNewYear } from '@/lib/financialYear';
import type { FinancialYear } from '@/api/types';

/*
 * The prompt that appears on the first sign-in of a new financial year.
 *
 * The owner is told plainly what pressing the button does and, just as plainly, what it does not do -- because
 * the honest worry on the 1st of April is "will I lose last year's books", and the answer is no. Nothing is
 * moved, nothing is deleted; next year's papers simply start at number 1.
 *
 * Only someone who can administer the shop sees it. A salesperson signing in first should not be making this
 * decision, and the server refuses them anyway.
 */
export function FinancialYearPrompt() {
  const me = useShopUser();
  const { refresh } = useAuth();
  const fy: FinancialYear | undefined = me.shop.fy;
  // Dismissed for this sign-in only. It is not a notification to clear and forget: until the year is opened,
  // new documents are still being numbered into the old one, so it comes back next time.
  const [putOff, setPutOff] = useState(false);
  const [done, setDone] = useState<{ from: string; to: string } | null>(null);

  const open = useMutation({
    mutationFn: () => api.post<{ from: string; to: string }>('/shop/financial-year/open', {}),
    onSuccess: async (r) => { setDone(r); await refresh(); },
  });

  if (!done && !shouldPromptNewYear(fy, me.can('admin'), putOff)) return null;
  if (!fy) return null;

  if (done) {
    return (
      <Modal open onClose={() => setDone(null)} title={`${done.to} has started`}
        subtitle={`${done.from} is closed. Everything in it is still here.`}
        footer={<button className="btn btn-primary" onClick={() => setDone(null)}>Start working</button>}>
        <p>Invoices, quotes, orders, challans, purchase orders, bills, payments and journals dated in {done.to} now
          begin at number 1 again, with {done.to} in the number so nothing clashes with last year.</p>
        <p className="muted small">{done.from} is on the Financial years list under Settings. Its invoices, its
          customers, its stock and its reports have not moved and have not changed. Search still finds all of it.</p>
      </Modal>
    );
  }

  return (
    <Modal open onClose={() => setPutOff(true)} title={`A new financial year has begun: ${fy.today}`}
      subtitle={`This shop is still working in ${fy.current}.`}
      footer={<>
        <button className="btn" onClick={() => setPutOff(true)}>Not now</button>
        <button className="btn btn-primary" disabled={open.isPending} onClick={() => open.mutate()}>
          {open.isPending ? 'Starting…' : `Start ${fy.today}`}
        </button>
      </>}>
      <p className="row gap" style={{ alignItems: 'flex-start' }}>
        <CalendarClock size={18} className="muted" aria-hidden />
        <span>{fy.current} ran to the 31st of March. Starting {fy.today} sets the document numbers back to 1 for the
          new year, which is what your accountant and a GST audit expect.</span>
      </p>
      <ul className="list-plain small">
        <li><Check size={14} aria-hidden /> Invoices, quotes, orders, challans, purchase orders, bills, payments,
          journals and stock adjustments all start again at 1.</li>
        <li><Check size={14} aria-hidden /> The year goes into the number — {sampleNumber(fy.today)} — so no number
          is ever issued twice.</li>
        <li><Check size={14} aria-hidden /> Nothing is deleted and nothing is moved. {fy.current} stays in your
          books, your reports and your searches exactly as it is.</li>
        <li><Check size={14} aria-hidden /> Customers, items, stock and outstanding balances carry straight over.
          An unpaid invoice from {fy.current} is still unpaid and still chased.</li>
      </ul>
      {open.error ? <p className="error small">{(open.error as Error).message}</p> : null}
      <p className="muted small">If you have invoices still to type in with a March date, you can leave this until
        they are done: anything dated on or before the 31st of March is numbered into {fy.current} whenever you
        enter it. We will ask again next time you sign in.</p>
    </Modal>
  );
}

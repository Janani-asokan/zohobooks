import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Archive, CalendarCheck, CalendarClock, Search } from 'lucide-react';
import { api } from '@/api/client';
import { useAuth, useShopUser } from '@/context/AuthContext';
import { EmptyState } from '@/components/ui';
import type { FinancialYear } from '@/api/types';

/*
 * Financial years: which one the shop is in, which ones it has closed, and the button that moves it on.
 *
 * The word "archive" is used carefully on this page. A closed year is archived in the sense that the shop has
 * finished with it and new papers no longer number into it. It is not archived in the sense of being packed
 * away somewhere else: every invoice, bill, payment and ledger entry from a closed year is still in the same
 * table it always was, still in every list, still in every report covering its dates, and still found by
 * search. Saying otherwise on this page would be a lie the first time somebody looked for an old invoice.
 */
export default function FinancialYears() {
  const me = useShopUser();
  const { refresh } = useAuth();
  const [note, setNote] = useState('');
  const q = useQuery({ queryKey: ['financial-year'], queryFn: () => api.get<FinancialYear>('/shop/financial-year') });
  const open = useMutation({
    mutationFn: () => api.post<{ from: string; to: string }>('/shop/financial-year/open', {}),
    onSuccess: async (r) => { setNote(`${r.to} has started. ${r.from} is closed, and everything in it is still here.`); await refresh(); await q.refetch(); },
  });

  const fy = q.data;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Financial years</h2>
          <p className="muted">India's financial year runs from the 1st of April to the 31st of March. At the turn
            of it, document numbers start again at 1.</p>
        </div>
      </div>

      {q.isLoading ? <div className="card"><p className="muted">Loading…</p></div> : !fy ? null : (
        <>
          <div className="card">
            <h3 className="row gap"><CalendarCheck size={18} aria-hidden /> Working in {fy.current}</h3>
            <p className="muted small">
              {fy.openedOn ? `Opened on ${fy.openedOn}. ` : ''}
              New invoices, quotes, orders, challans, purchase orders, bills, payments, journals and stock
              adjustments are numbered into this year — unless you date one in an earlier year, in which case it is
              numbered into the year it is dated.
            </p>
            {fy.rolloverDue ? (
              <div className="notice notice-warn">
                <p className="row gap"><CalendarClock size={18} aria-hidden />
                  <span><strong>{fy.today} has begun.</strong> This shop is still working in {fy.current}, so new
                    documents are still being numbered into last year.</span></p>
                <ul className="list-plain small">
                  <li>Starting {fy.today} sets every document series back to 1 for the new year.</li>
                  <li>The year is part of the number — INV-{fy.today}-0001 — so no number is issued twice.</li>
                  <li>Nothing is deleted and nothing is moved. {fy.current} stays exactly as it is.</li>
                  <li>Customers, items, stock and unpaid balances carry over untouched.</li>
                </ul>
                {me.can('admin') ? (
                  <button className="btn btn-primary" disabled={open.isPending} onClick={() => open.mutate()}>
                    {open.isPending ? 'Starting…' : `Start ${fy.today}`}
                  </button>
                ) : <p className="small muted">Only the shop owner can start the new year.</p>}
                {open.error ? <p className="error small">{(open.error as Error).message}</p> : null}
              </div>
            ) : (
              <p className="small"><span className="pill pill-ok">Up to date</span> {fy.current} is the year the
                calendar is in. Nothing to do.</p>
            )}
            {note ? <p className="small" role="status">{note}</p> : null}
          </div>

          <div className="card">
            <h3 className="row gap"><Archive size={18} aria-hidden /> Closed years</h3>
            {fy.closed.length === 0 ? (
              <EmptyState icon={Archive} title="No years closed yet"
                text={`${fy.current} is this shop's first financial year on Corpus360 Lite. Once you start the next one, this is where the old ones are listed.`} />
            ) : (
              <table className="table">
                <thead><tr><th>Financial year</th><th>Opened</th><th>Closed</th><th>Its records</th></tr></thead>
                <tbody>
                  {fy.closed.map((c) => (
                    <tr key={c.fy}>
                      <td><strong>{c.fy}</strong></td>
                      <td>{c.openedOn}</td>
                      <td>{c.closedOn}</td>
                      <td className="small muted">All still here</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="small muted row gap" style={{ alignItems: 'flex-start' }}>
              <Search size={16} aria-hidden />
              <span>Closing a year does not move, pack away or delete anything. Every invoice, bill, payment and
                ledger entry from a closed year stays in the same place, appears in every list and report that
                covers its dates, and is still found by searching for its number, a customer or an amount. The only
                thing that changes at the turn of the year is where new numbering starts.</span>
            </p>
          </div>
        </>
      )}
    </div>
  );
}

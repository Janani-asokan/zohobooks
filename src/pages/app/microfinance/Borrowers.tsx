import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Plus, UserRound } from 'lucide-react';
import { EmptyState, Field, Modal, SearchInput } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { ApiError } from '@/api/client';
import { money } from '@/lib/format';
import { createBorrower, useAreas, useBorrowers, useLendingMut, type Borrower } from '@/api/lending';

/**
 * The people the shop lends to.
 *
 * Aadhaar is optional on purpose: a shop often registers somebody who has come without their card, and refusing
 * to write the name down until they fetch it helps nobody. Where it is given it is sealed on the server and only
 * the last four digits ever come back, which is why there is no "view Aadhaar" anywhere on this screen.
 */
export function Borrowers() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [area, setArea] = useState('');
  const [open, setOpen] = useState(false);

  const areas = useAreas();
  const list = useBorrowers({ q, area: area || undefined });

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row between" style={{ gap: 10, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <SearchInput value={q} onChange={setQ} placeholder="Name, mobile or code" />
          <select className="select" value={area} onChange={(e) => setArea(e.target.value)} style={{ width: 170 }}>
            <option value="">All areas</option>
            {(areas.data ?? []).map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
          </select>
        </div>
        <button className="btn btn-primary" onClick={() => setOpen(true)} disabled={!areas.data?.some((a) => a.active)}>
          <Plus size={15} /> Register a borrower
        </button>
      </div>

      {!areas.data?.some((a) => a.active) && (
        <div className="card"><div className="card-body small muted">Add an area under the Areas tab first — every borrower belongs to one, and the code comes from it.</div></div>
      )}

      {list.isLoading ? (
        <div className="card"><div className="card-body muted">Loading…</div></div>
      ) : !list.data?.length ? (
        <EmptyState icon={UserRound} title={q || area ? 'Nobody matches' : 'No borrowers yet'}
          text={q || area ? 'Try a different name, number or area.' : 'Register the first borrower to start lending.'} />
      ) : (
        <div className="card"><div className="table-wrap"><table className="table">
          <thead><tr><th>Code</th><th>Name</th><th>Mobile</th><th>Area</th><th className="num">Live loans</th><th className="num">Outstanding</th><th>Aadhaar</th></tr></thead>
          <tbody>
            {list.data.map((b) => (
              <tr key={b.id}>
                <td><Link to={`/app/microfinance/borrowers/${b.id}`}><strong>{b.code}</strong></Link></td>
                <td>{b.name}{b.fatherName ? <div className="small muted">s/o {b.fatherName}</div> : null}</td>
                <td>{b.mobile}</td>
                <td>{b.areaCode}</td>
                <td className="num">{b.activeLoans ?? 0}</td>
                <td className="num">{money(b.outstanding ?? 0)}</td>
                <td>{b.aadhaarLast4 ? <span className="small muted">•••• {b.aadhaarLast4}</span> : <span className="small muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      )}

      {open && <NewBorrower onClose={() => setOpen(false)} onDone={(b) => { toast('success', `${b.name} registered as ${b.code}`); setOpen(false); }} />}
    </div>
  );
}

function NewBorrower({ onClose, onDone }: { onClose: () => void; onDone: (b: Borrower) => void }) {
  const areas = (useAreas().data ?? []).filter((a) => a.active);
  const [f, setF] = useState({ name: '', fatherName: '', mobile: '', address: '', areaCode: areas[0]?.code ?? '', guarantor: '', aadhaar: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const save = useLendingMut((b: object) => createBorrower(b));

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const submit = async () => {
    setErr({}); setError('');
    try { onDone(await save.mutateAsync(f)); }
    catch (e) {
      if (e instanceof ApiError) { setError(e.message); setErr(e.details ?? {}); }
      else setError('Could not register the borrower.');
    }
  };

  return (
    <Modal open onClose={onClose} title="Register a borrower" subtitle="The code is given automatically from the area."
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={save.isPending} onClick={() => void submit()}>{save.isPending && <Loader2 size={15} className="spin" />} Register</button>
      </>}>
      <div className="stack" style={{ gap: 12 }}>
        <div className="grid-2">
          <Field label="Name" required error={err.name}><input className={`input ${err.name ? 'invalid' : ''}`} value={f.name} onChange={set('name')} autoFocus maxLength={80} /></Field>
          <Field label="Father’s or husband’s name" error={err.fatherName}><input className="input" value={f.fatherName} onChange={set('fatherName')} maxLength={80} /></Field>
        </div>
        <div className="grid-2">
          <Field label="Mobile" required error={err.mobile}>
            <input className={`input ${err.mobile ? 'invalid' : ''}`} inputMode="numeric" value={f.mobile} maxLength={10}
              onChange={(e) => setF({ ...f, mobile: e.target.value.replace(/\D/g, '') })} />
          </Field>
          <Field label="Area" required error={err.areaCode}>
            <select className={`select ${err.areaCode ? 'invalid' : ''}`} value={f.areaCode} onChange={set('areaCode')}>
              {areas.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Address" error={err.address}><textarea className="input" rows={2} value={f.address} onChange={set('address')} maxLength={300} /></Field>
        <Field label="Guarantor" hint="Who stands for this loan, if anyone" error={err.guarantor}>
          <input className="input" value={f.guarantor} onChange={set('guarantor')} maxLength={120} />
        </Field>
        <Field label="Aadhaar number" hint="Optional. Stored encrypted — only the last four digits are ever shown again." error={err.aadhaar}>
          <input className={`input ${err.aadhaar ? 'invalid' : ''}`} inputMode="numeric" value={f.aadhaar} maxLength={14}
            onChange={(e) => setF({ ...f, aadhaar: e.target.value.replace(/[^\d\s]/g, '') })} placeholder="1234 5678 9012" />
        </Field>
        {error && <div className="login-alert" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}

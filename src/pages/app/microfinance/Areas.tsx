import { useState } from 'react';
import { Loader2, MapPin, Plus } from 'lucide-react';
import { EmptyState, Field, Modal } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { ApiError } from '@/api/client';
import { createArea, updateArea, useAreas, useLendingMut } from '@/api/lending';

/**
 * Areas are the streets or wards a round is organised by. A borrower's code is built from the area, so the code
 * tells a collector where the person lives without looking anything up — and an area is therefore never deleted,
 * only closed, since old codes must keep meaning what they meant.
 */
export function Areas() {
  const toast = useToast();
  const areas = useAreas();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  const add = useLendingMut((b: object) => createArea(b));
  const toggle = useLendingMut((v: { code: string; active: boolean }) => updateArea(v.code, { active: v.active }));

  const save = async () => {
    setErr({}); setError('');
    try {
      await add.mutateAsync({ code: code.toUpperCase(), name });
      toast('success', `Area ${code.toUpperCase()} added`);
      setOpen(false); setCode(''); setName('');
    } catch (e) {
      if (e instanceof ApiError) { setError(e.message); setErr(e.details ?? {}); }
      else setError('Could not add the area.');
    }
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row between">
        <p className="muted small" style={{ margin: 0 }}>Borrower codes are built from the area, so BR0007 is the seventh borrower in Bridge Street.</p>
        <button className="btn btn-primary" onClick={() => setOpen(true)}><Plus size={15} /> Add area</button>
      </div>

      {!areas.data?.length ? (
        <EmptyState icon={MapPin} title="No areas yet" text="Add the streets or wards you lend in. Every borrower belongs to one."
          action={<button className="btn btn-primary" onClick={() => setOpen(true)}><Plus size={15} /> Add the first area</button>} />
      ) : (
        <div className="card"><div className="table-wrap"><table className="table">
          <thead><tr><th>Code</th><th>Name</th><th>Status</th><th /></tr></thead>
          <tbody>
            {areas.data.map((a) => (
              <tr key={a.code}>
                <td><strong>{a.code}</strong></td>
                <td>{a.name}</td>
                <td>{a.active ? <span className="badge badge-green">Open</span> : <span className="badge">Closed</span>}</td>
                <td style={{ textAlign: 'right' }}>
                  <button className="btn btn-secondary btn-sm" disabled={toggle.isPending}
                    onClick={() => void toggle.mutateAsync({ code: a.code, active: !a.active }).then(() => toast('success', `${a.code} ${a.active ? 'closed' : 'reopened'}`))}>
                    {a.active ? 'Close' : 'Reopen'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Add an area"
        subtitle="A short code and the name people use for it."
        footer={<>
          <button className="btn btn-secondary" onClick={() => setOpen(false)}>Cancel</button>
          <button className="btn btn-primary" disabled={add.isPending} onClick={() => void save()}>{add.isPending && <Loader2 size={15} className="spin" />} Add area</button>
        </>}>
        <div className="stack" style={{ gap: 12 }}>
          <Field label="Code" required hint="Two to four letters, like BR or NGLR" error={err.code}>
            <input className={`input ${err.code ? 'invalid' : ''}`} value={code} maxLength={4} autoFocus
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} />
          </Field>
          <Field label="Name" required error={err.name}>
            <input className={`input ${err.name ? 'invalid' : ''}`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void save()} />
          </Field>
          {error && <div className="login-alert" role="alert">{error}</div>}
        </div>
      </Modal>
    </div>
  );
}

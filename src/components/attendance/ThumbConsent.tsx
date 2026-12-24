import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Check, FileText, ShieldCheck, UserMinus } from 'lucide-react';
import { api } from '@/api/client';
import { useMut } from '@/api/hooks';
import { Badge, Modal } from '@/components/ui';
import { fmtDate } from '@/lib/format';
import { THUMB_CONSENT_STATEMENT, THUMB_NOTICE } from '../../../shared/thumbConsent';

interface Row {
  userId: string; name: string; agreed: boolean; noticeVersion: string | null; agreedAt: string | null;
  witnessedByName: string; withdrawnAt: string | null; needsAsking: boolean; enrolled: boolean;
}
interface Consents { noticeVersion: string; notice: typeof THUMB_NOTICE; statement: string; purged: number; rows: Row[] }

/**
 * Asking a staff member for their agreement before their fingerprint is taken, and keeping the record.
 *
 * This exists because our own terms promise it. Every shop using fingerprint attendance is told, in writing,
 * that it must get explicit consent from staff — and until now the software happily enrolled anyone without
 * recording a word of it, so no shop could show they had asked. Under the DPDP Act the shop answers for that,
 * not us, which makes a missing record their problem rather than a technicality.
 *
 * The notice is shown in full before the button can be pressed. It is not a tick-box with a link: a person
 * agreeing to have their fingerprint stored should be able to read, on one screen, what happens to it, that
 * they can change their mind, and what happens when they leave.
 */
export function ThumbConsent() {
  const q = useQuery({ queryKey: ['thumb-consents'], queryFn: () => api.get<Consents>('/shop/attendance/consents') });
  const [asking, setAsking] = useState<Row | null>(null);
  const [dropping, setDropping] = useState<Row | null>(null);
  const [note, setNote] = useState('');
  const [read, setRead] = useState(false);

  const agree = useMut((userId: string) => api.post('/shop/attendance/consents', { userId }),
    [['thumb-consents'], ['attendance']], { success: 'Agreement recorded' });
  const withdraw = useMut((v: { userId: string; note: string }) => api.post(`/shop/attendance/consents/${v.userId}/withdraw`, { note: v.note }),
    [['thumb-consents'], ['attendance']], { success: 'Agreement withdrawn and fingerprints deleted' });

  const rows = q.data?.rows ?? [];
  const waiting = rows.filter((r) => !r.agreed || r.needsAsking);

  return (
    <div className="card">
      <div className="card-header">
        <h3 className="row gap"><ShieldCheck size={18} aria-hidden /> Fingerprint consent</h3>
        <span className="small muted">Required by law before a fingerprint is stored</span>
      </div>

      <p className="small muted">
        A fingerprint is personal data and this shop is responsible for it. Before you register anyone, show
        them what is held and record that they agreed. Registering is refused until you do.
      </p>

      {waiting.length > 0 && (
        <div className="notice notice-warn small">
          <strong>{waiting.length} {waiting.length === 1 ? 'person has' : 'people have'} not agreed yet.</strong>{' '}
          {rows.some((r) => r.needsAsking)
            ? 'Some were registered before agreements were kept, so there is no record of what they were shown. Ask them properly — it takes a few seconds.'
            : 'You cannot register their fingerprint until they do.'}
        </div>
      )}

      <table className="table">
        <thead><tr><th>Name</th><th>Agreement</th><th>Fingerprint</th><th /></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.userId}>
              <td><strong>{r.name}</strong></td>
              <td>
                {r.needsAsking ? <Badge tone="amber">Not recorded</Badge>
                  : r.agreed ? <Badge tone="green">Agreed</Badge>
                  : <Badge tone="red">Not asked</Badge>}
                {r.agreed && !r.needsAsking && r.agreedAt && (
                  <div className="small muted">
                    {fmtDate(r.agreedAt)}{r.witnessedByName ? ` · witnessed by ${r.witnessedByName}` : ''}
                  </div>
                )}
              </td>
              <td className="small">{r.enrolled ? 'Registered' : <span className="muted">Not registered</span>}</td>
              <td>
                {r.agreed && !r.needsAsking ? (
                  <button className="link-btn row" style={{ gap: 6 }} onClick={() => { setDropping(r); setNote(''); }}>
                    <UserMinus size={14} /> Withdraw
                  </button>
                ) : (
                  <button className="btn btn-sm btn-primary" onClick={() => { setAsking(r); setRead(false); }}>
                    Show the notice
                  </button>
                )}
              </td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 18 }}>No staff yet.</td></tr>}
        </tbody>
      </table>

      <p className="small muted row gap" style={{ alignItems: 'flex-start' }}>
        <FileText size={16} aria-hidden />
        <span>When someone leaves, their stored fingerprint is deleted automatically. Their attendance records
          stay, because those are your wage and employment records.</span>
      </p>

      {asking && (
        <Modal open onClose={() => setAsking(null)} title={`Read this to ${asking.name}`}
          subtitle="They are agreeing to this, so they should hear or read all of it."
          footer={<>
            <button className="btn" onClick={() => setAsking(null)}>Cancel</button>
            <button className="btn btn-primary" disabled={!read || agree.isPending}
              onClick={() => agree.mutate(asking.userId, { onSuccess: () => setAsking(null) })}>
              {agree.isPending ? 'Recording…' : `${asking.name} agrees`}
            </button>
          </>}>
          <ol className="consent-notice">
            {(q.data?.notice ?? THUMB_NOTICE).map((p) => (
              <li key={p.title}><b>{p.title}</b><span>{p.text}</span></li>
            ))}
          </ol>
          <label className="row gap" style={{ alignItems: 'flex-start', marginTop: 12 }}>
            <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} />
            <span className="small">{q.data?.statement ?? THUMB_CONSENT_STATEMENT}</span>
          </label>
          <p className="small muted">Recorded against your login as the witness, with today’s date.</p>
        </Modal>
      )}

      {dropping && (
        <Modal open onClose={() => setDropping(null)} title={`Withdraw ${dropping.name}’s agreement?`}
          subtitle="Their stored fingerprint is deleted straight away."
          footer={<>
            <button className="btn" onClick={() => setDropping(null)}>Keep it</button>
            <button className="btn btn-danger" disabled={withdraw.isPending}
              onClick={() => withdraw.mutate({ userId: dropping.userId, note }, { onSuccess: () => setDropping(null) })}>
              {withdraw.isPending ? 'Deleting…' : 'Withdraw and delete'}
            </button>
          </>}>
          <ul className="list-plain small">
            <li><Check size={14} aria-hidden /> The stored fingerprint is deleted, not hidden.</li>
            <li><Check size={14} aria-hidden /> Attendance already recorded stays — it is your wage record.</li>
            <li><Check size={14} aria-hidden /> {dropping.name} can agree again later and register afresh.</li>
            <li><Check size={14} aria-hidden /> Until then they punch in the way the shop used before.</li>
          </ul>
          <label className="field">
            <span>Why, in a few words (kept on the record)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300}
              placeholder="Asked to be taken off the scanner" />
          </label>
        </Modal>
      )}
    </div>
  );
}

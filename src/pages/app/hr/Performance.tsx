import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Star } from 'lucide-react';
import { api, fieldErrors } from '@/api/client';
import { useMut } from '@/api/hooks';
import { Field, Modal } from '@/components/ui';
import { quarterOf } from '../../../../shared/people';
import { Avatar, Empty, H, HR_KEY, PersonSelect, niceWhen, todayIst, useEmployees, useOverview } from './common';

interface KeyResult { id: string; title: string; target: number; current: number; unit: string }
interface Objective { id: string; title: string; ownerId: string; ownerName: string; quarter: string; keyResults: KeyResult[]; progress: number; canEdit: boolean }
interface Review { id: string; userId: string; userName: string; reviewerName: string; period: string; rating: number; strengths: string; improve: string; createdAt: string }

function quarters() {
  const now = quarterOf(todayIst());
  const [y, q] = [Number(now.slice(0, 4)), Number(now.slice(6))];
  const out: string[] = [];
  for (let i = -3; i <= 1; i++) { const n = (y * 4 + (q - 1) + i); out.push(`${Math.floor(n / 4)}-Q${(n % 4) + 1}`); }
  return out;
}

export function Objectives() {
  const ov = useOverview();
  const [quarter, setQuarter] = useState(quarterOf(todayIst()));
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const objs = useQuery({ queryKey: ['hr', 'objectives', quarter], queryFn: () => api.get<{ quarter: string; objectives: Objective[] }>(`${H}/objectives?quarter=${quarter}`) });
  const [adding, setAdding] = useState(false);
  const [krFor, setKrFor] = useState<Objective | null>(null);
  const update = useMut((v: { id: string; current: number }) => api.put(`${H}/key-results/${v.id}`, { current: v.current }), [HR_KEY], { success: 'Progress saved' });
  const me = ov.data?.me?.id;
  const list = (objs.data?.objectives ?? []).filter((o) => scope === 'all' || o.ownerId === me);
  return (
    <div>
      <div className="row hr-toolbar">
        <select className="select" style={{ width: 'auto' }} value={quarter} onChange={(e) => setQuarter(e.target.value)} aria-label="Quarter">{quarters().map((q) => <option key={q} value={q}>{q.replace('-', ' ')}</option>)}</select>
        <select className="select" style={{ width: 'auto' }} value={scope} onChange={(e) => setScope(e.target.value as 'mine' | 'all')} aria-label="Whose"><option value="mine">My objectives</option><option value="all">Everyone’s</option></select>
        <span style={{ flex: 1 }} />
        <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={14} /> Add objective</button>
      </div>
      {list.length ? (
        <div className="hrp-board">
          {list.map((o) => (
            <section key={o.id} className="card hrp-card">
              <div className="card-header row"><Avatar name={o.ownerName} size={30} /><div style={{ flex: 1 }}><h3>{o.title}</h3><div className="small muted">{o.ownerName} · {o.quarter.replace('-', ' ')}</div></div><strong className="hrp-pct">{o.progress}%</strong></div>
              <div className="card-body">
                <div className="hrp-progress"><span style={{ width: `${o.progress}%` }} /></div>
                {o.keyResults.length ? (
                  <ul className="hrp-krs">
                    {o.keyResults.map((k) => (
                      <li key={k.id}>
                        <span style={{ flex: 1 }}>{k.title}</span>
                        {o.canEdit ? (
                          <input className="input hrp-kr-input" type="number" min={0} defaultValue={k.current} aria-label={`Progress for ${k.title}`}
                            onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== k.current) update.mutate({ id: k.id, current: v }); }} />
                        ) : <strong>{k.current}</strong>}
                        <span className="small muted">/ {k.target} {k.unit}</span>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>Add key results to measure this objective.</Empty>}
                {o.canEdit && <button className="btn btn-ghost btn-sm" onClick={() => setKrFor(o)}><Plus size={14} /> Key result</button>}
              </div>
            </section>
          ))}
        </div>
      ) : objs.data && <Empty>No objectives for {quarter.replace('-', ' ')} yet.</Empty>}
      {adding && <ObjectiveModal quarter={quarter} onClose={() => setAdding(false)} />}
      {krFor && <KrModal o={krFor} onClose={() => setKrFor(null)} />}
    </div>
  );
}

function ObjectiveModal({ quarter, onClose }: { quarter: string; onClose: () => void }) {
  const ov = useOverview();
  const people = useEmployees();
  const canAssign = !!ov.data && (ov.data.isHr || ov.data.reportees.length > 0);
  const allowed = ov.data?.isHr ? people.data : (people.data ?? []).filter((p) => p.id === ov.data?.me?.id || ov.data?.reportees.some((r) => r.id === p.id));
  const [f, setF] = useState({ title: '', ownerId: '' });
  const save = useMut(() => api.post(`${H}/objectives`, { ...f, quarter }), [HR_KEY], { success: 'Objective added' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title={`Add objective · ${quarter.replace('-', ' ')}`}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Add</button></>}>
      <div className="form-grid">
        <Field label="Objective" required error={err.title} className="span-all"><input className="input" autoFocus value={f.title} maxLength={160} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Grow repeat customers" /></Field>
        {canAssign && <Field label="Owner" error={err.ownerId} className="span-all"><PersonSelect value={f.ownerId} onChange={(v) => setF({ ...f, ownerId: v })} people={allowed} allowNone="Me" /></Field>}
      </div>
    </Modal>
  );
}

function KrModal({ o, onClose }: { o: Objective; onClose: () => void }) {
  const [f, setF] = useState({ title: '', target: '', unit: '' });
  const save = useMut(() => api.post(`${H}/objectives/${o.id}/key-results`, f), [HR_KEY], { success: 'Key result added' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title="Add key result" subtitle={o.title}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Add</button></>}>
      <div className="form-grid">
        <Field label="Key result" required error={err.title} className="span-all"><input className="input" autoFocus value={f.title} maxLength={160} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Repeat bills a month" /></Field>
        <Field label="Target" required error={err.target}><input className="input" type="number" min={0} value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} /></Field>
        <Field label="Unit" error={err.unit}><input className="input" value={f.unit} maxLength={20} onChange={(e) => setF({ ...f, unit: e.target.value })} placeholder="bills, ₹, %" /></Field>
      </div>
    </Modal>
  );
}

export function Reviews() {
  const ov = useOverview();
  const reviews = useQuery({ queryKey: ['hr', 'reviews'], queryFn: () => api.get<Review[]>(`${H}/reviews`) });
  const [adding, setAdding] = useState(false);
  const canReview = !!ov.data && (ov.data.isHr || ov.data.reportees.length > 0);
  return (
    <div>
      <div className="row hr-toolbar"><span className="small muted">Reviews are seen by the person, their manager and HR.</span><span style={{ flex: 1 }} />{canReview && <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={14} /> Write a review</button>}</div>
      {reviews.data?.length ? (
        <div className="hrp-board">
          {reviews.data.map((r) => (
            <section key={r.id} className="card hrp-card">
              <div className="card-header row"><Avatar name={r.userName} size={30} /><div style={{ flex: 1 }}><h3>{r.userName}</h3><div className="small muted">{r.period} · by {r.reviewerName} · {niceWhen(r.createdAt)}</div></div><Stars n={r.rating} /></div>
              <div className="card-body">
                {r.strengths && <><div className="hr-h4">Doing well</div><p className="hrp-pre">{r.strengths}</p></>}
                {r.improve && <><div className="hr-h4">To work on</div><p className="hrp-pre">{r.improve}</p></>}
              </div>
            </section>
          ))}
        </div>
      ) : reviews.data && <Empty>No reviews yet.</Empty>}
      {adding && <ReviewModal onClose={() => setAdding(false)} />}
    </div>
  );
}

const Stars = ({ n }: { n: number }) => <span className="hrp-stars" aria-label={`${n} out of 5`}>{[1, 2, 3, 4, 5].map((i) => <Star key={i} size={16} fill={i <= n ? 'currentColor' : 'none'} />)}</span>;

function ReviewModal({ onClose }: { onClose: () => void }) {
  const ov = useOverview();
  const people = useEmployees();
  const allowed = ov.data?.isHr ? (people.data ?? []).filter((p) => p.id !== ov.data?.me?.id) : (people.data ?? []).filter((p) => ov.data?.reportees.some((r) => r.id === p.id));
  const [f, setF] = useState({ userId: '', period: quarterOf(todayIst()).replace('-', ' '), rating: 3, strengths: '', improve: '' });
  const save = useMut(() => api.post(`${H}/reviews`, f), [HR_KEY], { success: 'Review saved' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title="Write a review" size="lg"
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending || !f.userId} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Save review</button></>}>
      <div className="form-grid">
        <Field label="Employee" required error={err.userId}><PersonSelect value={f.userId} onChange={(v) => setF({ ...f, userId: v })} people={allowed} /></Field>
        <Field label="Period" required error={err.period}><input className="input" value={f.period} maxLength={40} onChange={(e) => setF({ ...f, period: e.target.value })} /></Field>
        <Field label="Overall rating" className="span-all">
          <div className="row" style={{ gap: 4 }}>{[1, 2, 3, 4, 5].map((i) => <button key={i} type="button" className="icon-btn hrp-stars" aria-label={`${i} star${i > 1 ? 's' : ''}`} onClick={() => setF({ ...f, rating: i })}><Star size={20} fill={i <= f.rating ? 'currentColor' : 'none'} /></button>)}</div>
        </Field>
        <Field label="Doing well" className="span-all"><textarea className="input" rows={3} value={f.strengths} maxLength={2000} onChange={(e) => setF({ ...f, strengths: e.target.value })} /></Field>
        <Field label="To work on" className="span-all"><textarea className="input" rows={3} value={f.improve} maxLength={2000} onChange={(e) => setF({ ...f, improve: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

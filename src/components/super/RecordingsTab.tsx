import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Video } from 'lucide-react';
import { api } from '@/api/client';
import { useMut } from '@/api/hooks';
import { EmptyState, Modal } from '@/components/ui';
import { istDay, istTime } from '../../../shared/support';

export interface Recording { id: string; shopId: string; shopName: string; shopPhone: string; userName: string; page: string; note: string; mime: string; size: number; durationS: number; status: 'new' | 'seen' | 'done'; createdAt: string }
export const useRecordings = (status: 'open' | 'done' = 'open') =>
  useQuery({ queryKey: ['platform', 'recordings', status], queryFn: () => api.get<{ counts: { new: number }; recordings: Recording[] }>(`/platform/support/recordings?status=${status}`), refetchInterval: 30_000 });

/** Screen recordings shops sent from Support Hub: watch one, call the shop, mark it handled. */
export function RecordingsTab() {
  const [view, setView] = useState<'open' | 'done'>('open');
  const list = useRecordings(view);
  const [watch, setWatch] = useState<Recording | null>(null);
  const done = useMut((b: { id: string; done: boolean }) => api.post(`/platform/support/recordings/${b.id}/done`, { done: b.done }), [['platform', 'recordings']], { success: 'Updated' });
  const rows = list.data?.recordings ?? [];
  return (
    <>
      <div className="tabs" style={{ marginBottom: 12 }}>
        <button className={view === 'open' ? 'active' : ''} onClick={() => setView('open')}>To look at</button>
        <button className={view === 'done' ? 'active' : ''} onClick={() => setView('done')}>Handled</button>
      </div>
      <div className="card table-wrap">
        {rows.length === 0 ? <EmptyState icon={Video} title="No recordings" text="When a shop records its screen from Support Hub, it appears here." /> : (
          <table className="table">
            <thead><tr><th>When (IST)</th><th>Shop</th><th>From</th><th>Page</th><th>What they said</th><th className="num">Length</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{istDay(r.createdAt)}, {istTime(r.createdAt)} {r.status === 'new' && <span className="badge badge-red">New</span>}</td>
                  <td><strong>{r.shopName}</strong><div className="small muted">{r.shopPhone}</div></td>
                  <td>{r.userName}</td>
                  <td className="small">{r.page || '—'}</td>
                  <td style={{ maxWidth: 320 }}>{r.note || <span className="muted">No note</span>}</td>
                  <td className="num">{Math.floor(r.durationS / 60)}:{String(r.durationS % 60).padStart(2, '0')}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => setWatch(r)}><Video size={14} /> Watch</button>{' '}
                    <button className="btn btn-ghost btn-sm" onClick={() => done.mutate({ id: r.id, done: r.status !== 'done' })}><CheckCircle2 size={14} /> {r.status === 'done' ? 'Reopen' : 'Handled'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Modal open={!!watch} onClose={() => setWatch(null)} title={watch ? `${watch.shopName} · ${watch.userName}` : ''} subtitle={watch?.note || undefined} size="lg">
        {watch && <video src={`/api/platform/support/recordings/${watch.id}/video`} controls autoPlay style={{ width: '100%', maxHeight: '70vh', background: '#000', borderRadius: 8 }} />}
      </Modal>
    </>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Headset, Phone } from 'lucide-react';
import { api } from '@/api/client';
import { Modal } from '@/components/ui';
import { playChime, unlockChime } from '@/lib/chime';
import { istDay, istTime, topicLabel } from '../../../shared/support';

export interface CallbackSummary {
  waiting: number;
  overdue: number;
  latest: Array<{ id: string; shop: string; contactName: string; phone: string; topic: string; message: string; slotStart: string; createdAt: string; source: string }>;
}

const SEEN = 'c360.sa.callbackSeen';
const seenAt = () => { try { return localStorage.getItem(SEEN) ?? ''; } catch { return ''; } };
const markSeen = (t: string) => { try { localStorage.setItem(SEEN, t); } catch { /* private mode */ } };

export const useCallbackSummary = () => useQuery({
  queryKey: ['platform', 'support', 'callbacks', 'summary'],
  queryFn: () => api.get<CallbackSummary>('/platform/support/callbacks/summary'),
  refetchInterval: 20_000,
  refetchIntervalInBackground: true,
});

/**
 * Support bookings can't be missed. The console polls every 20 seconds and, the moment a shop books a call-back slot
 * and writes down its problem, it chimes, throws a pop-up over whatever the staff member is doing with the shop's
 * name, number and message, and — if the browser allows it — shows a desktop notification so it lands even when the
 * console is in another tab. A pill in the top bar keeps the number of waiting call-backs in sight after that.
 */
export function CallbackAlert() {
  const q = useCallbackSummary();
  const navigate = useNavigate();
  const first = useRef(true);
  const [popup, setPopup] = useState<CallbackSummary['latest']>([]);
  const close = useCallback(() => setPopup([]), []);
  const d = q.data;

  // Browsers only play sound after a click somewhere on the page, so take the first one.
  useEffect(() => {
    const on = () => unlockChime();
    window.addEventListener('pointerdown', on, { once: true });
    return () => window.removeEventListener('pointerdown', on);
  }, []);

  useEffect(() => {
    if (!d) return;
    const newest = d.latest[0]?.createdAt ?? '';
    const prev = seenAt();
    // First load on a console that has never seen a booking: take what's there as read rather than alarming someone
    // with a backlog they already know about.
    if (first.current) { first.current = false; if (!prev && newest) { markSeen(newest); return; } }
    if (!newest || newest <= prev) return;
    const fresh = d.latest.filter((c) => c.createdAt > prev);
    markSeen(newest);
    if (!fresh.length) return;
    setPopup(fresh);
    playChime('new');
    const c = fresh[0]!;
    const title = fresh.length > 1 ? `${fresh.length} new support bookings` : `New support booking: ${c.shop}`;
    const body = fresh.length > 1 ? fresh.map((x) => x.shop).join(', ') : `${topicLabel(c.topic)} · ${istDay(c.slotStart)}, ${istTime(c.slotStart)}${c.message ? `\n${c.message}` : ''}`;
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        const n = new Notification(title, { body, tag: 'c360-callback' });
        n.onclick = () => { window.focus(); window.location.assign('/super-admin/support'); };
      } catch { /* notifications can be blocked per site */ }
    }
  }, [d]);

  const open = popup.length > 0;
  return (
    <>
      {d && d.waiting > 0 && (
        <button type="button" className={`lead-pill ${d.overdue ? 'late' : ''}`} onClick={() => navigate('/super-admin/support')}
          title={`${d.waiting} call-back${d.waiting === 1 ? '' : 's'} booked${d.overdue ? ` · ${d.overdue} past their slot` : ''}`}>
          <Headset size={14} /> {d.waiting} call-back{d.waiting === 1 ? '' : 's'}
        </button>
      )}
      <Modal
        open={open}
        onClose={close}
        title={popup.length > 1 ? `${popup.length} new support bookings` : 'New support booking'}
        subtitle="Booked just now from the shop's help desk"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={close}>Dismiss</button>
            <button type="button" className="btn btn-primary" onClick={() => { close(); navigate('/super-admin/support'); }}>
              <Headset size={16} /> Open customer care
            </button>
          </>
        }
      >
        <div className="stack">
          {popup.map((c) => (
            <div key={c.id} className="card" style={{ padding: 14 }}>
              <div className="row" style={{ justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <strong>{c.shop}</strong>
                <span className="badge">{istDay(c.slotStart)}, {istTime(c.slotStart)}</span>
              </div>
              <div className="muted small" style={{ marginTop: 4 }}>
                {c.contactName}
                {c.phone && <> · <a href={`tel:${c.phone}`}><Phone size={12} /> {c.phone}</a></>}
                {' · '}{topicLabel(c.topic)}
              </div>
              {c.message && <p style={{ margin: '8px 0 0', whiteSpace: 'pre-wrap' }}>{c.message}</p>}
            </div>
          ))}
        </div>
      </Modal>
    </>
  );
}

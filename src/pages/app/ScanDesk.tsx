import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Fingerprint, LogIn, LogOut, ShieldAlert, UserPlus } from 'lucide-react';
import { api, ApiError } from '@/api/client';
import { useToast } from '@/context/ToastContext';
import { bridgeCapture, bridgePaired, identifyFinger, type ScannerProbe } from '@/lib/thumbScanner';
import { ScanModal } from './ThumbScanner';
import { istTime } from '../../../shared/support';

/**
 * The scan desk: one computer, one scanner, and the whole shop's attendance.
 *
 * Attendance used to be a page about the person looking at it — sign in, press Check in, sign out. That is the
 * wrong shape for a shop. Seven people come through the door in the same two minutes and share one reader, so
 * the finger has to BE the identity: the reader is asked who this is, the server alternates that person in or
 * out, and the next person steps up. Nobody signs in, nobody picks their own name off a list, and nobody can
 * punch for somebody else, because the only thing that identifies anyone here is their own finger.
 *
 * A finger the shop doesn't know is not an error either. It is almost always a new employee standing at the
 * desk, so the screen offers to register them on the spot rather than sending somebody to a settings page.
 *
 * Nothing about where anyone is standing comes into it: a fingerprint on the shop's own reader already says
 * the person is at the shop, and a location check on top of that only adds another thing to go wrong.
 */

type Punch = {
  markId: string; name: string; kind: 'in' | 'out'; at: string;
  designation: string; department: string; firstIn: string | null; workedMin: number; punches: number;
};
type Desk = { templates: Array<{ thumbId: string; name: string; template: string }>; people: number; staff: number };
type Staff = { id: string; name: string; role: string; active: boolean };

const hhmm = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`;
/** How long a person's own card stays up before the desk is ready for the next finger. */
const CARD_MS = 6000;

export default function ScanDesk({ probe }: { probe: ScannerProbe | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const desk = useQuery({ queryKey: ['attendance', 'desk'], queryFn: () => api.get<Desk>('/shop/attendance/desk') });
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => api.get<Staff[]>('/shop/staff') });
  const [paired, setPaired] = useState<boolean | null>(null);
  const [state, setState] = useState<'idle' | 'reading' | 'checking'>('idle');
  const [last, setLast] = useState<Punch | null>(null);
  const [problem, setProblem] = useState('');
  const [unknown, setUnknown] = useState(false);
  const [enrol, setEnrol] = useState<{ id: string; name: string } | null>(null);
  const today = useRef<Punch[]>([]);
  const running = useRef(false);
  const stopped = useRef(false);

  const ready = probe?.state === 'ready';
  useEffect(() => { void bridgePaired().then(setPaired); }, [probe?.state]);

  /*
   * One reading at a time, over and over, for as long as the desk is open. The capture call itself waits for a
   * finger, so this is not polling: it is the reader holding the door open. A failure backs off for a moment
   * rather than spinning, so an unplugged scanner cannot turn into a thousand calls a minute.
   */
  const loop = useCallback(async () => {
    if (running.current || !ready || paired !== true || !desk.data) return;
    running.current = true;
    stopped.current = false;
    while (!stopped.current) {
      setState('reading');
      try {
        const read = await bridgeCapture(20);
        if (stopped.current) break;
        if (!read) { setProblem('This computer isn’t paired any more. Pair it again in Attendance → Thumb scanner.'); break; }
        setState('checking');
        // Who is this? The comparison runs inside the service on this computer; the templates never go further.
        const thumbId = read.template ? await identifyFinger(read.template, desk.data.templates) : null;
        if (!thumbId) {
          setUnknown(true); setLast(null); setProblem('');
          await new Promise((r) => setTimeout(r, 2500));
          continue;
        }
        const punch = await api.post<Punch>('/shop/attendance/desk/punch', {
          thumbId,
          rd: { serial: read.serial, model: read.model, quality: read.quality, hash: read.hash, connectorId: read.connectorId, ts: read.ts, sig: read.sig },
        });
        setUnknown(false); setProblem(''); setLast(punch);
        today.current = [punch, ...today.current].slice(0, 12);
        void qc.invalidateQueries({ queryKey: ['attendance'] });
        // A pause so the person can read their own name before the next finger is taken.
        await new Promise((r) => setTimeout(r, 1800));
      } catch (e) {
        if (stopped.current) break;
        const msg = e instanceof ApiError ? e.message : (e as Error).message;
        // "No finger was placed" is the reader timing out, which is the normal state of a desk nobody is at.
        if (!/no finger/i.test(msg)) { setProblem(msg); setLast(null); }
        await new Promise((r) => setTimeout(r, /no finger/i.test(msg) ? 200 : 2500));
      }
    }
    running.current = false;
    setState('idle');
  }, [ready, paired, desk.data, qc]);

  useEffect(() => {
    void loop();
    return () => { stopped.current = true; };
  }, [loop]);

  // The card clears itself, so the desk is never left showing the last person's name to the next one.
  useEffect(() => {
    if (!last) return;
    const t = setTimeout(() => setLast(null), CARD_MS);
    return () => clearTimeout(t);
  }, [last]);

  if (!ready) {
    return (
      <section className="card card-body desk-wait">
        <Fingerprint size={28} className="muted" />
        <div>
          <h3 style={{ margin: 0 }}>Check in on the shop’s scanner</h3>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            This business marks attendance by fingerprint. Place your finger on the reader at the shop’s desk —
            there is nothing to sign in to and no button to press. If you are setting the desk up, open
            <strong> Thumb scanner</strong> above: it says what this computer still needs.
          </p>
        </div>
      </section>
    );
  }

  if (paired === false) {
    return (
      <section className="card card-body desk-wait">
        <ShieldAlert size={28} className="ss-bad" />
        <div>
          <h3 style={{ margin: 0 }}>Pair this computer first</h3>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            A fingerprint only counts once the server can tell it came from this shop’s own scanner. Open
            <strong> Thumb scanner</strong> above and press <strong>Pair this computer</strong>. It takes a second
            and is asked for once.
          </p>
        </div>
      </section>
    );
  }

  const none = (desk.data?.people ?? 0) === 0;
  const withoutFinger = (staff.data ?? []).filter((s) => s.active);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className={`card card-body desk${last ? ` desk-${last.kind}` : ''}`}>
        {last ? (
          <div className="desk-hit">
            <div className={`desk-badge ${last.kind}`}>{last.kind === 'in' ? <LogIn size={30} /> : <LogOut size={30} />}</div>
            <div>
              <h2 style={{ margin: 0 }}>{last.name}</h2>
              <p className="muted" style={{ margin: '2px 0 0' }}>
                {[last.designation, last.department].filter(Boolean).join(' · ') || 'Staff'}
              </p>
              <p className="desk-when">
                <strong>{last.kind === 'in' ? 'Checked in' : 'Checked out'}</strong> at {istTime(last.at)}
                {last.kind === 'out' && last.workedMin > 0 ? ` · ${hhmm(last.workedMin)} today` : ''}
                {last.punches > 1 ? ` · punch ${last.punches} today` : ''}
              </p>
            </div>
          </div>
        ) : unknown ? (
          <div className="desk-hit">
            <div className="desk-badge unknown"><UserPlus size={30} /></div>
            <div>
              <h2 style={{ margin: 0 }}>This finger isn’t registered yet</h2>
              <p className="muted" style={{ margin: '2px 0 6px' }}>
                Register it now and this person can punch from the next scan. It takes three presses of the same finger.
              </p>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {withoutFinger.slice(0, 8).map((s) => (
                  <button key={s.id} className="btn btn-secondary btn-sm" onClick={() => { stopped.current = true; setEnrol({ id: s.id, name: s.name }); }}>
                    <UserPlus size={14} /> {s.name}
                  </button>
                ))}
              </div>
              <p className="small muted" style={{ margin: '8px 0 0' }}>Pick whose finger it is. The desk carries on afterwards.</p>
            </div>
          </div>
        ) : (
          <div className="desk-idle">
            <div className={`desk-ring${state === 'checking' ? ' is-busy' : ''}`}>
              <Fingerprint size={46} />
            </div>
            <h2 style={{ margin: 0 }}>Place your finger on the scanner</h2>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              {state === 'checking'
                ? 'Reading…'
                : none
                  ? 'No fingerprints are registered yet. Open Thumb scanner above and register your staff — it is one tap each.'
                  : `Anyone can punch here — ${desk.data?.people ?? 0} of ${desk.data?.staff ?? 0} staff are registered. The first scan of the day checks you in; the next one checks you out.`}
            </p>
            {problem && <p className="small" style={{ color: 'var(--danger)', marginTop: 10 }}>{problem}</p>}
          </div>
        )}
      </section>

      {today.current.length > 0 && (
        <section className="card card-body">
          <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Just now at this desk</h3>
          <ul className="desk-log">
            {today.current.map((p) => (
              <li key={p.markId}>
                <CheckCircle2 size={15} className={p.kind === 'in' ? 'ss-ok' : 'muted'} />
                <strong>{p.name}</strong>
                <span className={`att-kind ${p.kind}`}>{p.kind === 'in' ? 'In' : 'Out'}</span>
                <span className="small muted">{istTime(p.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* The same three-press registration the owner uses, opened straight from the desk. */}
      {enrol && (
        <ScanModal who={enrol.name} userId={enrol.id} mine={false} onClose={() => {
          setEnrol(null); setUnknown(false);
          void qc.invalidateQueries({ queryKey: ['attendance', 'desk'] }).then(() => { stopped.current = false; void loop(); });
          toast('info', 'Back at the scan desk', 'Place a finger to punch.');
        }} />
      )}
    </div>
  );
}

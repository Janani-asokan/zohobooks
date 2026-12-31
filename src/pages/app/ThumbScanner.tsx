import { useCallback, useEffect, useRef, useState } from 'react';
import { ThumbConsent } from '@/components/attendance/ThumbConsent';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, Fingerprint, Loader2, MessageSquareText, MonitorSmartphone, Plus, ShieldCheck, Trash2, X, XCircle } from 'lucide-react';
import { api, ApiError } from '@/api/client';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Badge, EmptyState, Field, Modal, Toggle } from '@/components/ui';
import { PUBLIC_ORIGIN } from '@/lib/platform';
import { bridgePaired, ENROL_MIN_QUALITY, ENROL_WEAK_QUALITY, enrolRead, pairBridge, sameFinger, type ScannerProbe, type ScannerState } from '@/lib/thumbScanner';
import { STAFF_ROLES } from '../../../shared/permissions';
import ScannerSetup from '@/components/ScannerSetup';

type Kiosk = { id: string; label: string; branch: string | null; createdAt: string; lastSeenAt: string | null };
type Connector = { id: string; label: string; createdAt: string; lastSeenAt: string | null; serial: string | null };
type Thumb = { id: string; userId: string; name: string; scannerId: string; finger: string; hasTemplate: boolean };
type Staff = { id: string; name: string; role: string; active: boolean };
type SmsSet = { on: boolean; to: string; available: boolean; sendsTo: string };
const ago = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'Never');

const FINGERS = ['Right thumb', 'Left thumb', 'Right index', 'Left index'];
/** How many impressions of one finger we keep. Three is the usual number, and it is what makes matching hold up. */
const NEEDED = 3;

/**
 * Attendance → Thumb scanner.
 *
 * The whole screen is built around one sentence: pick the person, put the finger on the glass. Everything that
 * used to stand between a shop and that — a mode to choose, a kiosk to create, a six-digit code to carry to
 * another device — is either gone or folded away, because none of it is needed when the reader is plugged into
 * the computer the owner is already sitting at.
 */
export function ThumbScanner({ canManage }: { canManage: boolean }) {
  const [probe, setProbe] = useState<ScannerProbe | null>(null);
  // useCallback, or ScannerSetup's polling effect restarts on every render of this page.
  const onProbe = useCallback((p: ScannerProbe) => setProbe(p), []);
  const ready = probe?.state === 'ready';
  return (
    <>
      {/*
        Everything below needs a working scanner, so the state of the scanner comes first: it looks by itself,
        says which single thing is missing, and moves on when that is fixed.
      */}
      <ScannerSetup onProbe={onProbe} />
      {/*
        Consent comes before the register, because registering is refused without it. Putting it after the list
        of fingers would have the owner discover the rule only once the scan is already refused.
      */}
      {canManage && <ThumbConsent />}
      {canManage ? <ScannerAdmin ready={ready} state={probe?.state} /> : <MyFinger ready={ready} state={probe?.state} />}
    </>
  );
}

/* ---------------------------------------------------------------- the scan itself */

/**
 * The one screen a shop actually judges us on. It shows the finger being read — a scanner that draws over the
 * print as it works, the way every other attendance machine does — rather than a spinner and a word. The
 * template is sealed on the server the moment it arrives; there is no Save to press.
 */
export function ScanModal({ who, userId, mine, onClose }: { who: string; userId: string; mine: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [finger, setFinger] = useState(FINGERS[0]!);
  const [phase, setPhase] = useState<'reading' | 'saving' | 'done' | 'error'>('reading');
  const [taken, setTaken] = useState<string[]>([]);
  const [hint, setHint] = useState('');
  const [note, setNote] = useState('');
  const [best, setBest] = useState<number | null>(null);
  const [round, setRound] = useState(0);
  /*
   * How many presses in a row the reader has turned down, and the bar they are being held to. Some fingers
   * never reach the bar we ask for, and the screen used to answer every one of those presses with the same
   * request to try again, for ever. After a few, the person is offered the choice of keeping a weaker press.
   * The bar lives in a ref because the loop below reads it between presses, and a button has to be able to
   * move it while that loop is running.
   */
  const [misses, setMisses] = useState(0);
  const [bestMiss, setBestMiss] = useState(0);
  const [lowered, setLowered] = useState(false);
  const barRef = useRef(ENROL_MIN_QUALITY);

  /*
   * One run of this effect is one whole registration: collect the presses, then save them. It is keyed on the
   * round rather than on the phase, because the phase changes partway through -- and an effect that restarts on
   * its own phase tears its loop down between sending the templates and hearing back, leaving the screen saying
   * "Saving" for ever. The stop flag, not a guard ref, is what keeps two loops off one reader: React runs an
   * effect twice on mount in development, and a ref would block the run that counts.
   */
  useEffect(() => {
    if (phase !== 'reading') return;
    let stop = false;
    void (async () => {
      const got: string[] = [];
      let top = 0;
      let turnedDown = 0;
      let bestTurnedDown = 0;
      while (!stop && got.length < NEEDED) {
        const r = await enrolRead(12, barRef.current);
        if (stop) return;
        if (!r.ok) {
          if (!r.retry) { setPhase('error'); setNote(r.message); return; }
          // Only a press the reader actually read and judged too faint counts against them; a timeout or a
          // finger that never landed says nothing about how clear their print is.
          if (r.quality !== undefined) {
            turnedDown += 1;
            setMisses(turnedDown);
            // The clearest of the presses we turned down. Offering to keep a fainter one is only worth doing
            // when one of them was actually within reach; otherwise the button refuses too, which is worse
            // than not offering it.
            bestTurnedDown = Math.max(bestTurnedDown, r.quality);
            setBestMiss(bestTurnedDown);
          }
          if (r.message) setHint(r.message);
          continue;
        }
        turnedDown = 0;
        bestTurnedDown = 0;
        setMisses(0);
        setBestMiss(0);
        // Two impressions of two different fingers make someone the scanner knows half the time, which reads
        // as a faulty reader rather than a mixed-up registration.
        if (got.length) {
          const same = await sameFinger(r.template!, got[0]!);
          if (stop) return;
          if (same === false) {
            setHint(`That looks like a different finger. Use the same ${finger.toLowerCase()} for all ${NEEDED} presses.`);
            continue;
          }
        }
        got.push(r.template!);
        top = Math.max(top, r.quality ?? 0);
        setTaken([...got]);
        setBest(top);
        setHint(got.length < NEEDED ? 'Good. Lift the finger right off, then place it again — slightly differently each time.' : '');
      }
      if (stop) return;
      setPhase('saving');
      try {
        await api.post('/shop/attendance/thumbs/scan', { userId, finger, templates: got, quality: top });
        if (stop) return;
        setPhase('done');
        await qc.invalidateQueries({ queryKey: ['attendance'] });
      } catch (e) {
        if (stop) return;
        setPhase('error');
        setNote(e instanceof ApiError ? e.message : (e as Error).message);
      }
    })();
    return () => { stop = true; };
    // phase is read, not watched, for the reason above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round, finger, userId, qc]);

  const again = () => { setTaken([]); setHint(''); setNote(''); setBest(null); setPhase('reading'); setRound((n) => n + 1); };

  return (
    <Modal
      open
      onClose={onClose}
      title={mine ? 'Register my fingerprint' : `Register ${who}\u2019s fingerprint`}
      footer={phase === 'done' || phase === 'error'
        ? <><button className="btn btn-secondary" onClick={again}>Start again</button><button className="btn btn-primary" onClick={() => { onClose(); if (phase === 'done') toast('success', `${mine ? 'Your' : `${who}\u2019s`} fingerprint is registered`); }}>Done</button></>
        : <button className="btn btn-secondary" onClick={onClose}>Cancel</button>}
    >
      <div className="fp-scan">
        <div className={`fp-art is-${phase}`} aria-hidden>
          <Fingerprint size={92} strokeWidth={1.1} />
          {phase === 'reading' && <span className="fp-sweep" />}
          {phase === 'saving' && <Loader2 className="fp-badge spin" size={26} />}
          {phase === 'done' && <CheckCircle2 className="fp-badge ok" size={28} />}
          {phase === 'error' && <XCircle className="fp-badge bad" size={28} />}
        </div>

        {/* Three presses, and which one we are on. Without this the second request to place the same finger
            looks like the first one having failed. */}
        {(phase === 'reading' || phase === 'saving') && (
          <div className="fp-steps" aria-label={`Press ${Math.min(taken.length + 1, NEEDED)} of ${NEEDED}`}>
            {Array.from({ length: NEEDED }, (_, i) => (
              <span key={i} className={`fp-dot ${i < taken.length ? 'is-got' : i === taken.length ? 'is-now' : ''}`} />
            ))}
          </div>
        )}

        <p className="fp-say" role="status">
          {phase === 'reading' && (taken.length === 0
            ? `Place the ${finger.toLowerCase()} on the scanner`
            : `Place the same finger again \u2014 press ${taken.length + 1} of ${NEEDED}`)}
          {phase === 'saving' && 'Saving\u2026'}
          {phase === 'done' && 'Fingerprint saved'}
          {phase === 'error' && 'That didn\u2019t work'}
        </p>

        <p className="small muted fp-sub">
          {phase === 'reading' && (hint || `We take ${NEEDED} presses so the finger is recognised however it lands on the glass. Press flat and hold still for a second.`)}
          {phase === 'saving' && 'Keeping all three presses.'}
          {phase === 'done' && <>
            {mine ? 'You' : who} can punch in at the scanner now. {NEEDED} presses kept{best !== null ? `, best read ${best} out of 100` : ''}.
            {best !== null && best < ENROL_MIN_QUALITY && <> This is a fainter print than we would like, so a punch may need a second press. Registering again on a day the finger is less dry is worth a try.</>}
          </>}
          {phase === 'error' && note}
        </p>

        {/*
          * The way out of a finger that will not reach the bar. It appears only after three presses have been
          * turned down, so nobody is nudged towards a weaker registration before trying properly, and it says
          * what the trade-off is rather than just lowering the bar quietly.
          */}
        {phase === 'reading' && misses >= 3 && !lowered && bestMiss >= ENROL_WEAK_QUALITY && (
          <div className="fp-weak">
            <button type="button" className="btn btn-sm" onClick={() => { barRef.current = ENROL_WEAK_QUALITY; setLowered(true); setMisses(0); setHint('Press again and we will keep it, even if it reads faint.'); }}>
              Keep a fainter press
            </button>
            <p className="small muted" style={{ marginTop: 6 }}>
              Some fingers never read {ENROL_MIN_QUALITY} out of 100 — dry skin and years of work both wear the
              ridges down. A fainter print still works; punches may just need a second press now and then.
            </p>
          </div>
        )}

        {/* Nothing close to usable has come off this finger, so wiping it again is not the advice to give. */}
        {phase === 'reading' && misses >= 3 && bestMiss > 0 && bestMiss < ENROL_WEAK_QUALITY && (
          <p className="small muted fp-weak">
            This finger is not reading at all well — the clearest press so far was {bestMiss} out of 100.
            {taken.length === 0
              ? ' Try another finger from the list below; a thumb worn smooth often registers where an index finger will not.'
              : ' Cancel and start again on a different finger; a thumb worn smooth often registers where an index finger will not.'}
          </p>
        )}

        {phase === 'reading' && taken.length === 0 && (
          <label className="fp-finger small muted">
            Finger
            <select className="select" value={finger} onChange={(e) => setFinger(e.target.value)}>
              {FINGERS.map((f) => <option key={f}>{f}</option>)}
            </select>
          </label>
        )}
      </div>
    </Modal>
  );
}

/**
 * What to do when the reader is not on this computer. It is deliberately a dead end with two doors rather than a
 * third mode on the main screen: almost every shop registers at the desk, and the rest should not pay for it.
 */
function NoReaderModal({ who, userId, state, onClose }: { who: string; userId: string; state?: ScannerState; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [scannerId, setScannerId] = useState('');
  const [typing, setTyping] = useState(false);
  const [elsewhere, setElsewhere] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast('error', e instanceof ApiError ? e.message : (e as Error).message); } finally { setBusy(false); } };
  /*
   * What is actually in the way, in the shop's own words. This modal used to open on a six-digit kiosk code
   * whatever the reason was -- including "Chrome has not been asked yet", which is one button, and "the driver
   * is not installed", which is one download. Shops read that code as the only way in and told us registering
   * was complicated. It is the rarest way in, so it is now the last thing on the screen, behind a link.
   */
  const why: Record<string, string> = {
    ask: 'Chrome has not been allowed to reach the scanner yet. Close this and press “Allow this page to use the scanner” at the top of the page — then Register works straight away.',
    blocked: 'Chrome has this page blocked from reaching the scanner, and it does not ask twice once it has been refused. Close this and press “Try the scanner anyway” in the panel at the top — that often gets straight through. If it does not, the same panel has the two clicks that clear it in Chrome’s site settings.',
    'no-bridge': 'The fingerprint service isn’t installed on this computer yet. Close this and download it at the top of the page — it takes about a minute.',
    'no-driver': 'The Mantra driver isn’t installed on this computer yet. Close this and download it at the top of the page.',
    'no-device': 'No scanner is plugged into this computer. Plug the MFS100 into any USB socket and the page will notice by itself.',
  };
  const reason = (state && why[state]) || 'The scanner isn’t reachable from this computer yet. The panel at the top of the page says what is missing.';

  return (
    <Modal open onClose={onClose} title="The scanner isn’t ready on this computer"
      footer={<button className="btn btn-primary" onClick={() => { onClose(); void qc.invalidateQueries({ queryKey: ['attendance'] }); }}>Close</button>}>
      {code ? (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>At the kiosk, tap <strong>Register a thumb</strong>, type this code, then {who} places their finger on the scanner. Good for 15 minutes, once.</p>
          <div className="mono" style={{ fontSize: 40, fontWeight: 700, letterSpacing: 10, textAlign: 'center', padding: 10 }}>{code}</div>
        </>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          <p style={{ margin: 0 }}>{reason}</p>
          <p className="small muted" style={{ margin: 0 }}>
            Once the panel at the top says <strong>Scanner ready</strong>, press <strong>Register</strong> next to {who === 'you' ? 'your name' : who} and put the finger on the glass. There is nothing to type and no code to carry.
          </p>
          {elsewhere ? (
            <div className="stack" style={{ gap: 10, borderTop: '1px solid var(--ink-100, #e6e6e6)', paddingTop: 12 }}>
              <p className="small" style={{ margin: 0 }}>The reader is on a tablet by the door, not on this computer. Get a one-time code and type it there.</p>
              <button className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void run(async () => {
                const r = await api.post<{ code: string }>('/shop/attendance/thumbs/enrol-code', { userId, finger: FINGERS[0] });
                setCode(r.code);
              })}>{busy && <Loader2 size={15} className="spin" />} Get a code for the door kiosk</button>
              {typing ? (
                <div className="stack" style={{ gap: 8 }}>
                  <Field label="Scanner ID" hint="Only for older scanners that type an ID, like a barcode reader">
                    <input className="input mono" value={scannerId} autoFocus onChange={(e) => setScannerId(e.target.value.trim())} placeholder="e.g. 7" />
                  </Field>
                  <button className="btn btn-primary btn-sm" disabled={busy || !scannerId} onClick={() => void run(async () => {
                    await api.post('/shop/attendance/thumbs', { userId, scannerId, finger: FINGERS[0] });
                    toast('success', 'Linked'); await qc.invalidateQueries({ queryKey: ['attendance'] }); onClose();
                  })}>Link it</button>
                </div>
              ) : (
                <a href="#" className="small muted" onClick={(e) => { e.preventDefault(); setTyping(true); }}>My scanner types an ID instead</a>
              )}
            </div>
          ) : (
            <a href="#" className="small muted" onClick={(e) => { e.preventDefault(); setElsewhere(true); }}>The reader is on another device, not this computer</a>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ---------------------------------------------------------------- my own finger */

/** Everyone who is not running attendance: one button, their own finger. */
function MyFinger({ ready, state }: { ready: boolean; state?: ScannerState }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const myId = me?.kind === 'user' ? me.user.id : '';
  const myName = me?.kind === 'user' ? me.user.name : '';
  const thumbs = useQuery({ queryKey: ['attendance', 'thumbs'], queryFn: () => api.get<Thumb[]>('/shop/attendance/thumbs') });
  const [scan, setScan] = useState(false);
  const [noReader, setNoReader] = useState(false);
  const mine = thumbs.data ?? [];
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card card-body">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0 }}><Fingerprint size={18} /> My fingerprint</h3>
            <p className="small muted" style={{ margin: '4px 0 0' }}>Register once and punch in at the shop’s scanner — no phone, no password.</p>
          </div>
          <button className="btn btn-primary" disabled={!myId} onClick={() => (ready ? setScan(true) : setNoReader(true))}>
            <Fingerprint size={16} /> {mine.length ? 'Add another finger' : 'Register my fingerprint'}
          </button>
        </div>
        {mine.length ? (
          <ul className="fp-list" style={{ marginTop: 12 }}>
            {mine.map((t) => (
              <li key={t.id}>
                <CheckCircle2 size={16} className="ss-ok" />
                <span className="strong">{t.finger || 'Thumb'}</span>
                <span className="small muted">{t.hasTemplate ? 'Saved' : t.scannerId}</span>
                <button className="icon-btn" title="Remove" onClick={() => void (async () => {
                  await api.del(`/shop/attendance/thumbs/${t.id}`);
                  await qc.invalidateQueries({ queryKey: ['attendance'] });
                  toast('info', 'Finger removed');
                })()}><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        ) : <EmptyState icon={Fingerprint} title="No finger registered yet" text="Register a finger to punch in at the shop’s scanner." />}
      </section>
      {scan && <ScanModal who={myName} userId={myId} mine onClose={() => setScan(false)} />}
      {noReader && <NoReaderModal who="you" userId={myId} state={state} onClose={() => setNoReader(false)} />}
    </div>
  );
}

/* ---------------------------------------------------------------- the shop's register */

/** Whoever runs attendance: the staff list with a finger against each name, and the punch SMS switch. */
function ScannerAdmin({ ready, state }: { ready: boolean; state?: ScannerState }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const isOwner = me?.kind === 'user' && me.user.role === 'Owner';
  const thumbs = useQuery({ queryKey: ['attendance', 'thumbs'], queryFn: () => api.get<Thumb[]>('/shop/attendance/thumbs') });
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => api.get<Staff[]>('/shop/staff') });
  const sms = useQuery({ queryKey: ['attendance', 'sms'], queryFn: () => api.get<SmsSet>('/shop/attendance/sms') });
  const [scan, setScan] = useState<{ id: string; name: string } | null>(null);
  const [noReader, setNoReader] = useState<{ id: string; name: string } | null>(null);
  const [smsTo, setSmsTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [adding, setAdding] = useState(false);
  const people = (staff.data ?? []).filter((s) => s.active);
  const byUser = new Map<string, Thumb[]>();
  for (const t of thumbs.data ?? []) byUser.set(t.userId, [...(byUser.get(t.userId) ?? []), t]);
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast('error', e instanceof ApiError ? e.message : (e as Error).message); } finally { setBusy(false); } };
  const saveSms = (on: boolean, to = sms.data?.to ?? '') => run(async () => {
    await api.put('/shop/attendance/sms', { on, to }); setSmsTo(null);
    await qc.invalidateQueries({ queryKey: ['attendance'] });
    toast('success', on ? 'Punch SMS on' : 'Punch SMS off');
  });
  const open = (p: Staff) => (ready ? setScan({ id: p.id, name: p.name }) : setNoReader({ id: p.id, name: p.name }));
  /**
   * Turns this computer into the punch screen in one press. Creating a kiosk, naming it and carrying its link to
   * another tab was the step shops gave up on, and none of it is needed when the reader is on this desk.
   */
  const openPunchHere = async () => {
    setOpening(true);
    try {
      const made = await api.post<{ key: string }>('/shop/attendance/kiosks', { label: `This computer · ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` });
      await qc.invalidateQueries({ queryKey: ['attendance'] });
      window.open(`${PUBLIC_ORIGIN}/kiosk#k=${made.key}`, '_blank', 'noopener');
    } catch (e) { toast('error', e instanceof ApiError ? e.message : (e as Error).message); } finally { setOpening(false); }
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card card-body">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'flex-start' }}>
          <div style={{ minWidth: 240, flex: 1 }}>
          <h3 style={{ margin: 0 }}><Fingerprint size={18} /> Staff fingerprints</h3>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            {ready
              ? 'Press Register next to a name and have that person put a finger on the scanner. That is the whole thing — nothing to type, nothing to save.'
              : 'Connect the scanner to this computer (see above) and registering becomes one tap per person.'}
          </p>
          </div>
          {/* The punch screen on this very computer. Staff queue at the reader that is already plugged in here;
              there is nothing to name, no link to carry and no second device to set up. */}
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {/* A shop registering fingerprints is usually meeting its register for the first time, and the
                person standing at the desk is often not on it yet. Sending them to Settings → Team and back
                was the step they wrote to us about. */}
            <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={15} /> Add a person</button>
            <button className="btn btn-secondary" disabled={!ready || opening} onClick={() => void openPunchHere()}>
              {opening ? <Loader2 size={15} className="spin" /> : <MonitorSmartphone size={15} />} Open the punch screen here
            </button>
          </div>
        </div>
        {people.length ? (
          <ul className="fp-list" style={{ marginTop: 12 }}>
            {people.map((p) => {
              const got = byUser.get(p.id) ?? [];
              return (
                <li key={p.id}>
                  {got.length ? <CheckCircle2 size={16} className="ss-ok" /> : <Fingerprint size={16} className="muted" />}
                  <span className="strong">{p.name}</span>
                  <span className="small muted">{p.role}</span>
                  {/* One chip per finger, each with its own cross. Three bare bins in a row told nobody which
                      finger they were about to delete. */}
                  <span className="fp-state">
                    {got.length ? got.map((t) => (
                      <span key={t.id} className="fp-chip">
                        {t.finger || 'Thumb'}
                        <button className="fp-x" title={`Remove ${p.name}’s ${(t.finger || 'thumb').toLowerCase()}`} disabled={busy} onClick={() => void run(async () => {
                          await api.del(`/shop/attendance/thumbs/${t.id}`);
                          await qc.invalidateQueries({ queryKey: ['attendance'] });
                        })}><X size={13} /></button>
                      </span>
                    )) : <span className="small muted">Not registered</span>}
                  </span>
                  <button className={`btn btn-sm ${got.length ? 'btn-ghost' : 'btn-primary'}`} onClick={() => open(p)}>
                    <Fingerprint size={14} /> {got.length ? 'Add' : 'Register'}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : <EmptyState icon={Fingerprint} title="No one on the register yet" text="Press “Add a person” to put your first employee on the attendance register, then register their finger." />}
      </section>

      <section className="card card-body">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div><h3 style={{ margin: 0 }}><MessageSquareText size={18} /> SMS me when staff punch in or out</h3>
            <p className="small muted" style={{ margin: '4px 0 0' }}>Every punch sends an SMS like “Vignesh punched IN at 09:05 AM”. Counts toward your daily SMS limit.</p></div>
          {sms.data && (sms.data.available
            ? <Toggle checked={sms.data.on} disabled={!isOwner || busy || !/^[6-9]\d{9}$/.test(sms.data.sendsTo)} onChange={(v) => saveSms(v)} label={sms.data.on ? 'On' : 'Off'} />
            : <Badge tone="gray">Not available yet</Badge>)}
        </div>
        {sms.data?.available && (
          <div className="small" style={{ marginTop: 10 }}>
            {/^[6-9]\d{9}$/.test(sms.data.sendsTo)
              ? <>Sends to <strong>+91 {sms.data.sendsTo}</strong>{!sms.data.to && ' (your mobile)'}. </>
              : <span style={{ color: 'var(--red-600, #b3261e)' }}>Add your mobile number first (Settings → Team → your row), or a number below. </span>}
            {isOwner && (smsTo === null
              ? <a href="#" onClick={(e) => { e.preventDefault(); setSmsTo(sms.data?.to ?? ''); }}>Send to another number</a>
              : <span className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <input className="input" inputMode="tel" style={{ width: 180 }} value={smsTo} onChange={(e) => setSmsTo(e.target.value)} placeholder="Empty = my mobile" />
                  <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => saveSms(sms.data!.on, smsTo)}>Save</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setSmsTo(null)}>Cancel</button>
                </span>)}
            {!isOwner && <span className="muted">Only the owner can change this.</span>}
          </div>
        )}
        {sms.data && !sms.data.available && <p className="small muted" style={{ margin: '8px 0 0' }}>The SMS template is being approved. This switch appears as soon as it’s ready.</p>}
      </section>

      {/* Folded away on purpose: a shop with the reader on this desk never needs a kiosk, and the shops that do
          know they do. It used to be the first thing on the page, which made the simple case look complicated. */}
      <Connectors ready={ready} />
      <Kiosks />

      {adding && <AddPersonModal onClose={() => setAdding(false)} onAdded={(p) => { setAdding(false); if (ready) setScan(p); }} />}
      {scan && <ScanModal who={scan.name} userId={scan.id} mine={false} onClose={() => setScan(null)} />}
      {noReader && <NoReaderModal who={noReader.name} userId={noReader.id} state={state} onClose={() => setNoReader(null)} />}
    </div>
  );
}

/**
 * Puts a new person on the attendance register without leaving this page, and goes straight on to their finger.
 *
 * Only a name is required. An email address is not: plenty of the people a shop marks in -- a cleaner, a
 * driver, a boy at the counter -- have no address and no reason to sign in, and making one up for them is
 * busywork that was turning owners away from the register entirely. When the address is left out the server
 * parks one that can never receive mail, and the person exists as an attendance identity only. A mobile number
 * is worth having, because it is what lets them sign in by OTP later if the shop ever wants that.
 */
function AddPersonModal({ onClose, onAdded }: { onClose: () => void; onAdded: (p: { id: string; name: string }) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<string>('Sales Staff');
  const [email, setEmail] = useState('');
  const [wantsLogin, setWantsLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = { name: name.trim(), role, branchId: null, phone: phone.trim() };
      if (wantsLogin && email.trim()) body.email = email.trim();
      const u = await api.post<{ id: string; name: string }>('/shop/staff', body);
      await qc.invalidateQueries({ queryKey: ['staff'] });
      await qc.invalidateQueries({ queryKey: ['attendance'] });
      toast('success', `${u.name} is on the register`, 'Now place their finger on the scanner.');
      onAdded({ id: u.id, name: u.name });
    } catch (e) { toast('error', e instanceof ApiError ? e.message : (e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Add a person" subtitle="Someone who marks attendance at this shop."
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !name.trim()} onClick={() => void save()}>
          {busy && <Loader2 size={15} className="spin" />} Add and register the finger
        </button></>}>
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Name"><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Vignesh R" /></Field>
        <Field label="Mobile" hint="Optional. Used for punch alerts and for signing in by OTP later.">
          <input className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10 digits" />
        </Field>
        <Field label="Role">
          <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            {STAFF_ROLES.map((r) => <option key={r}>{r}</option>)}
          </select>
        </Field>
        {wantsLogin ? (
          <Field label="Email" hint="They will be asked to set a password the first time they sign in.">
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
          </Field>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            No email needed — this person only marks attendance.{' '}
            <a href="#" onClick={(e) => { e.preventDefault(); setWantsLogin(true); }}>They also need a login</a>
          </p>
        )}
      </div>
    </Modal>
  );
}

/**
 * Paired computers: the ones whose fingerprint readings the server treats as proof.
 *
 * Why this exists at all. A reading that arrives from a browser is, to the server, only something a browser
 * said — a serial number and a hash are as easy to type as to read from a scanner. Pairing gives the service on
 * this computer a key of its own, which it uses to sign every reading. The server checks the signature, so
 * "fingerprint required" can no longer be walked around by anyone who knows how to open the developer tools.
 *
 * Why it is one button. The owner never sees or carries the code: the page asks the server for one and hands it
 * straight to the service running on this same computer. Nothing to copy, nothing to type.
 */
function Connectors({ ready }: { ready: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['attendance', 'connectors'], queryFn: () => api.get<Connector[]>('/shop/attendance/connectors') });
  const [paired, setPaired] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void bridgePaired().then(setPaired); }, [list.data]);

  const pair = async () => {
    setBusy(true);
    try {
      const { code } = await api.post<{ code: string }>('/shop/attendance/connectors/code', {
        label: `This computer · ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`,
      });
      const r = await pairBridge(code);
      if (!r.ok) { toast('error', 'Could not pair this computer', r.message); return; }
      setPaired(true);
      await qc.invalidateQueries({ queryKey: ['attendance'] });
      toast('success', 'This computer is paired', 'Its fingerprint readings now count as verified attendance.');
    } catch (e) { toast('error', e instanceof ApiError ? e.message : (e as Error).message); } finally { setBusy(false); }
  };

  const rows = list.data ?? [];
  return (
    <section className="card card-body">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'flex-start' }}>
        <div style={{ minWidth: 240, flex: 1 }}>
          <h3 style={{ margin: 0 }}><ShieldCheck size={18} /> Computers that may verify fingerprints</h3>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            A check-in only counts as a fingerprint check-in when the reading is signed by a computer you have
            paired. Pair the computer the scanner is plugged into — once, and it stays paired.
          </p>
        </div>
        {paired
          ? <Badge tone="green"><CheckCircle2 size={14} /> This computer is paired</Badge>
          : <button className="btn btn-primary" disabled={!ready || busy} onClick={() => void pair()}>
            {busy ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />} Pair this computer
          </button>}
      </div>
      {!ready && !paired && (
        <p className="small muted" style={{ marginTop: 8 }}>Connect the scanner to this computer first (see above), then pair it.</p>
      )}
      {rows.length > 0 && (
        <div className="stack" style={{ gap: 8, marginTop: 12 }}>
          {rows.map((k) => (
            <div key={k.id} className="row between small" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span><strong>{k.label}</strong>{k.serial ? <span className="muted"> · scanner {k.serial}</span> : null} <span className="muted">· last read {ago(k.lastSeenAt)}</span></span>
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void (async () => {
                setBusy(true);
                try {
                  await api.del(`/shop/attendance/connectors/${k.id}`);
                  await qc.invalidateQueries({ queryKey: ['attendance'] });
                  setPaired(await bridgePaired());
                  toast('info', `${k.label} removed`, 'Readings from that computer no longer count as verified.');
                } catch (e) { toast('error', e instanceof ApiError ? e.message : (e as Error).message); } finally { setBusy(false); }
              })()}><Trash2 size={14} /> Remove</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** A second device — a tablet by the door — that staff punch at. Optional, and most shops never open this. */
function Kiosks() {
  const qc = useQueryClient();
  const toast = useToast();
  const kiosks = useQuery({ queryKey: ['attendance', 'kiosks'], queryFn: () => api.get<Kiosk[]>('/shop/attendance/kiosks') });
  const [add, setAdd] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const list = kiosks.data ?? [];
  return (
    <details className="card card-body" open={list.length > 0}>
      <summary style={{ cursor: 'pointer' }}>
        <strong><MonitorSmartphone size={16} style={{ verticalAlign: -3, marginRight: 6 }} />A tablet by the door (optional)</strong>
        <span className="small muted"> — only if staff punch at a second device instead of at this computer</span>
      </summary>
      <p className="small muted" style={{ margin: '10px 0 0' }}>A tablet or PC at the entrance with its own scanner plugged in. Staff place a thumb to punch in or out; no phone, no password.</p>
      <div className="stack" style={{ gap: 8, marginTop: 10 }}>
        {list.map((k) => (
          <div key={k.id} className="row between small" style={{ flexWrap: 'wrap', gap: 8 }}>
            <span><strong>{k.label}</strong>{k.branch ? ` · ${k.branch}` : ''} <span className="muted">· last used {ago(k.lastSeenAt)}</span></span>
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void (async () => {
              setBusy(true);
              try { await api.del(`/shop/attendance/kiosks/${k.id}`); await qc.invalidateQueries({ queryKey: ['attendance'] }); toast('info', `${k.label} removed`, 'That device can’t mark attendance any more.'); } finally { setBusy(false); }
            })()}><Trash2 size={14} /> Remove</button>
          </div>
        ))}
        <button className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setAdd('')}><Plus size={15} /> Add a tablet</button>
      </div>

      <Modal open={add !== null} onClose={() => setAdd(null)} title="Add a tablet" subtitle="Name the device at the door."
        footer={<><button className="btn btn-secondary" onClick={() => setAdd(null)}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !add?.trim()} onClick={() => void (async () => {
            setBusy(true);
            try {
              const r = await api.post<{ key: string }>('/shop/attendance/kiosks', { label: add });
              setAdd(null); setLink(`${PUBLIC_ORIGIN}/kiosk#k=${r.key}`);
              await qc.invalidateQueries({ queryKey: ['attendance'] });
            } catch (e) { toast('error', (e as ApiError).message); } finally { setBusy(false); }
          })()}>{busy && <Loader2 size={15} className="spin" />} Create the link</button></>}>
        <Field label="Name"><input className="input" autoFocus value={add ?? ''} onChange={(e) => setAdd(e.target.value)} placeholder="e.g. Front door tablet" /></Field>
      </Modal>

      <Modal open={!!link} onClose={() => setLink('')} title="Open this link on the tablet" subtitle="Open it once in Chrome on that device. It stays set up there. Anyone with this link can mark attendance on it, so keep it to yourself."
        footer={<button className="btn btn-primary" onClick={() => { void navigator.clipboard?.writeText(link); toast('success', 'Link copied'); }}><Copy size={15} /> Copy link</button>}>
        <div className="mono small" style={{ wordBreak: 'break-all', background: 'var(--ink-50)', padding: 12, borderRadius: 10 }}>{link}</div>
        <p className="small muted">This link is shown only now. If you lose it, remove the tablet and add it again.</p>
      </Modal>
    </details>
  );
}

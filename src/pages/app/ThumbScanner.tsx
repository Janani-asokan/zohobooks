import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, Fingerprint, Loader2, MessageSquareText, MonitorSmartphone, Plus, Trash2, X, XCircle } from 'lucide-react';
import { api, ApiError } from '@/api/client';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Badge, EmptyState, Field, Modal, Toggle } from '@/components/ui';
import { PUBLIC_ORIGIN } from '@/lib/platform';
import { mantraDriver, type ScanHit, type ScannerProbe } from '@/lib/thumbScanner';
import ScannerSetup from '@/components/ScannerSetup';

type Kiosk = { id: string; label: string; branch: string | null; createdAt: string; lastSeenAt: string | null };
type Thumb = { id: string; userId: string; name: string; scannerId: string; finger: string; hasTemplate: boolean };
type Staff = { id: string; name: string; role: string; active: boolean };
type SmsSet = { on: boolean; to: string; available: boolean; sendsTo: string };
const ago = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'Never');

const FINGERS = ['Right thumb', 'Left thumb', 'Right index', 'Left index'];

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
      {canManage ? <ScannerAdmin ready={ready} /> : <MyFinger ready={ready} />}
    </>
  );
}

/* ---------------------------------------------------------------- the scan itself */

/**
 * The one screen a shop actually judges us on. It shows the finger being read — a scanner that draws over the
 * print as it works, the way every other attendance machine does — rather than a spinner and a word. The
 * template is sealed on the server the moment it arrives; there is no Save to press.
 */
function ScanModal({ who, userId, mine, onClose }: { who: string; userId: string; mine: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [finger, setFinger] = useState(FINGERS[0]!);
  const [phase, setPhase] = useState<'waiting' | 'saving' | 'done' | 'error'>('waiting');
  const [note, setNote] = useState('');
  const [quality, setQuality] = useState<number | null>(null);

  useEffect(() => {
    if (phase !== 'waiting') return;
    let used = false;
    const stop = mantraDriver.listen((hit: ScanHit) => {
      if (used || !hit.template) return;
      used = true;
      setPhase('saving');
      setQuality(hit.quality ?? null);
      void (async () => {
        try {
          await api.post('/shop/attendance/thumbs/scan', { userId, finger, template: hit.template, quality: hit.quality });
          setPhase('done');
          // A weak read still registers, but it is the reason punching in feels slow later, so it is said now.
          const weak = (hit.quality !== undefined && hit.quality < 60) || (hit.nfiq !== undefined && hit.nfiq >= 4);
          setNote(weak ? 'That read was on the weak side. If punching in feels slow, scan the same finger again.' : '');
          await qc.invalidateQueries({ queryKey: ['attendance'] });
        } catch (e) {
          setPhase('error');
          setNote(e instanceof ApiError ? e.message : (e as Error).message);
        }
      })();
    }, (m) => { setPhase('error'); setNote(m); });
    return () => { used = true; stop(); };
  }, [phase, finger, userId, qc]);

  const again = () => { setPhase('waiting'); setNote(''); setQuality(null); };

  return (
    <Modal
      open
      onClose={onClose}
      title={mine ? 'Register my fingerprint' : `Register ${who}’s fingerprint`}
      footer={phase === 'done' || phase === 'error'
        ? <><button className="btn btn-secondary" onClick={again}>Scan again</button><button className="btn btn-primary" onClick={() => { onClose(); if (phase === 'done') toast('success', `${mine ? 'Your' : `${who}’s`} fingerprint is registered`); }}>Done</button></>
        : <button className="btn btn-secondary" onClick={onClose}>Cancel</button>}
    >
      <div className="fp-scan">
        <div className={`fp-art is-${phase}`} aria-hidden>
          <Fingerprint size={92} strokeWidth={1.1} />
          {phase === 'waiting' && <span className="fp-sweep" />}
          {phase === 'saving' && <Loader2 className="fp-badge spin" size={26} />}
          {phase === 'done' && <CheckCircle2 className="fp-badge ok" size={28} />}
          {phase === 'error' && <XCircle className="fp-badge bad" size={28} />}
        </div>

        <p className="fp-say" role="status">
          {phase === 'waiting' && `Place the ${finger.toLowerCase()} on the scanner`}
          {phase === 'saving' && 'Reading…'}
          {phase === 'done' && 'Fingerprint saved'}
          {phase === 'error' && 'That didn’t work'}
        </p>

        <p className="small muted fp-sub">
          {phase === 'waiting' && 'Press flat and hold still for a second. It saves by itself — nothing to press.'}
          {phase === 'saving' && 'Keep the finger on the glass.'}
          {phase === 'done' && <>{mine ? 'You' : who} can punch in at the scanner now.{quality !== null ? ` Read quality ${quality} out of 100.` : ''}</>}
          {phase === 'error' && note}
        </p>
        {phase === 'done' && note && <p className="small fp-weak">{note}</p>}

        {phase === 'waiting' && (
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
function NoReaderModal({ who, userId, onClose }: { who: string; userId: string; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [scannerId, setScannerId] = useState('');
  const [typing, setTyping] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast('error', e instanceof ApiError ? e.message : (e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal open onClose={onClose} title="The scanner isn’t on this computer"
      footer={<button className="btn btn-secondary" onClick={() => { onClose(); void qc.invalidateQueries({ queryKey: ['attendance'] }); }}>Close</button>}>
      {code ? (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>At the kiosk, tap <strong>Register a thumb</strong>, type this code, then {who} places their finger on the scanner. Good for 15 minutes, once.</p>
          <div className="mono" style={{ fontSize: 40, fontWeight: 700, letterSpacing: 10, textAlign: 'center', padding: 10 }}>{code}</div>
        </>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          <p className="small" style={{ margin: 0 }}>
            Plug the MFS100 into <strong>this</strong> computer and the panel at the top of the page will pick it up — then registering is one tap. If the reader lives on a tablet by the door instead, use a one-time code.
          </p>
          <button className="btn btn-secondary" disabled={busy} onClick={() => void run(async () => {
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
      )}
    </Modal>
  );
}

/* ---------------------------------------------------------------- my own finger */

/** Everyone who is not running attendance: one button, their own finger. */
function MyFinger({ ready }: { ready: boolean }) {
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
      {noReader && <NoReaderModal who="you" userId={myId} onClose={() => setNoReader(false)} />}
    </div>
  );
}

/* ---------------------------------------------------------------- the shop's register */

/** Whoever runs attendance: the staff list with a finger against each name, and the punch SMS switch. */
function ScannerAdmin({ ready }: { ready: boolean }) {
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

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card card-body">
        <div>
          <h3 style={{ margin: 0 }}><Fingerprint size={18} /> Staff fingerprints</h3>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            {ready
              ? 'Press Register next to a name and have that person put a finger on the scanner. That is the whole thing — nothing to type, nothing to save.'
              : 'Connect the scanner to this computer (see above) and registering becomes one tap per person.'}
          </p>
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
        ) : <EmptyState icon={Fingerprint} title="No staff yet" text="Add your staff in Settings → Team, then register their fingerprints here." />}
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
      <Kiosks />

      {scan && <ScanModal who={scan.name} userId={scan.id} mine={false} onClose={() => setScan(null)} />}
      {noReader && <NoReaderModal who={noReader.name} userId={noReader.id} onClose={() => setNoReader(null)} />}
    </div>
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

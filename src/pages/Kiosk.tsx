import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Fingerprint, KeyRound, Loader2, LogIn, LogOut, Maximize, XCircle } from 'lucide-react';
import { API_BASE } from '@/lib/platform';
import { DRIVERS, driverByKey, ENROL_MIN_QUALITY, type ScanHit } from '@/lib/thumbScanner';
import { heldPunches, holdPunch, newPunchRef, onPunchQueueChange, sendHeldPunches, type HeldPunch } from '@/lib/attendanceQueue';
import { playChime, unlockChime } from '@/lib/chime';
import { isNetworkError } from '@/lib/offlineQueue';
import '@/styles/kiosk.css';

/**
 * The attendance kiosk: opened once on the shop's tablet or PC with the kiosk link (…/kiosk#k=ak_…), which is kept on
 * this device. It is not signed in as anyone: the kiosk key can only punch staff in / out and enrol a finger with the
 * owner's code. Big, glanceable, works with the scanner and no mouse.
 */
const KEY = 'c360.kiosk.key';
const DRIVER = 'c360.kiosk.driver';
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* */ } } };

async function call<T>(key: string, path: string, body?: object): Promise<T> {
  const r = await fetch(`${API_BASE}/api/kiosk${path}`, {
    method: body ? 'POST' : 'GET', credentials: 'omit',
    headers: { 'X-Kiosk-Key': key, 'X-Requested-With': 'ledgerly', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? 'Something went wrong. Try again.'), { status: r.status, code: j.code });
  return j as T;
}

/**
 * Which way the punch goes when there is no internet to ask. The tablet looks at what it has already held for this
 * finger today: nothing yet means IN, an IN means OUT, and so on. When the queue is sent the server checks the same
 * thing against the real register, so a punch the tablet could not see is still ordered correctly.
 */
async function nextKindOffline(fingerKey: string, kioskKey: string): Promise<'in' | 'out'> {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const mine = (await heldPunches(kioskKey))
    .filter((p) => p.where === 'kiosk' && (p.body as { thumbId?: string }).thumbId === fingerKey
      && new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(p.madeAt)) === today);
  return mine.length && mine[mine.length - 1]!.kind === 'in' ? 'out' : 'in';
}

/** A dead connection (worth holding the punch for) as opposed to the server refusing it. */
const offlineError = (e: unknown) => {
  const st = (e as { status?: number }).status;
  return st === undefined || st === 0 || st === 502 || st === 503 || st === 504 || st === 408 || isNetworkError(e);
};

type Info = { label: string; shop: string; branch: string | null; enrolled: number; templates: Array<{ thumbId: string; name: string; template: string }> };
type Punch = { name: string; kind: 'in' | 'out'; at: string; designation: string; department: string; firstIn: string | null; workedMin: number; punches: number };
type Result = { ok: boolean; title: string; sub: string; kind?: 'in' | 'out'; who?: Punch };

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const hhmm = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

export default function Kiosk() {
  const [key, setKey] = useState<string | null>(() => {
    const fromLink = /[#&]k=(ak_[A-Za-z0-9_-]+)/.exec(window.location.hash)?.[1];
    if (fromLink) { store.set(KEY, fromLink); history.replaceState(null, '', window.location.pathname); return fromLink; }
    return store.get(KEY);
  });
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(new Date());
  const [enrol, setEnrol] = useState<{ code: string; waiting: boolean } | null>(null);
  const enrolRef = useRef(enrol);
  enrolRef.current = enrol;
  const [driverKey, setDriverKey] = useState(() => store.get(DRIVER));
  // Punches this tablet is holding because the broadband was down.
  const [held, setHeld] = useState<HeldPunch[]>([]);
  const driver = driverByKey(driverKey);
  const [scannerError, setScannerError] = useState('');
  const infoRef = useRef(info);
  infoRef.current = info;
  const clearTimer = useRef<number>();

  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(t); }, []);
  const load = useCallback(() => {
    if (!key) return;
    call<Info>(key, '/me').then((i) => { setInfo(i); setError(''); }).catch((e: Error & { status?: number }) => { setError(e.message); if (e.status === 401) { store.set(KEY, null); setKey(null); } });
    void sendHeldPunches(key, { kioskKey: key }).catch(() => undefined);
  }, [key]);
  useEffect(() => { load(); const t = setInterval(load, 5 * 60_000); return () => clearInterval(t); }, [load]);

  const show = (r: Result) => {
    setResult(r);
    // The sound an access reader is expected to make: a rising chime when the punch is taken, a low double buzz
    // when it is refused. Someone at the door knows which without reading the screen.
    playChime(r.ok ? 'accept' : 'reject');
    window.clearTimeout(clearTimer.current);
    clearTimer.current = window.setTimeout(() => setResult(null), r.ok ? 4000 : 6000);
    try { navigator.vibrate?.(r.ok ? 80 : [60, 60, 60]); } catch { /* */ }
  };

  // Show what is waiting, and keep trying to send it: when the connection returns, every 30 seconds while any are
  // held, and whenever the queue changes. A tablet left alone all day still empties itself.
  useEffect(() => {
    if (!key) return;
    const refresh = () => { void heldPunches(key).then(setHeld); };
    refresh();
    const off = onPunchQueueChange(refresh);
    const send = () => { void sendHeldPunches(key, { kioskKey: key }).then(refresh).catch(() => undefined); };
    window.addEventListener('online', send);
    const t = window.setInterval(send, 30_000);
    return () => { off(); window.removeEventListener('online', send); window.clearInterval(t); };
  }, [key]);

  const onHit = useCallback(async (hit: ScanHit) => {
    if (!key || busy) return;
    setBusy(true);
    try {
      setScannerError('');
      const e = enrolRef.current;
      const gallery = infoRef.current?.templates ?? [];
      if (e?.waiting) {
        if (hit.template && driver.match && (await driver.match(hit.template, gallery))) throw new Error('This finger is already registered.');
        const r = await call<{ name: string }>(key, '/enrol', { code: e.code, scannerId: hit.scannerId, template: hit.template });
        setEnrol(null); load();
        // A faint print registers happily and then fails every morning, so say so now while it can be redone.
        const weak = (hit.quality !== undefined && hit.quality < ENROL_MIN_QUALITY) || (hit.nfiq !== undefined && hit.nfiq >= 4);
        const grade = hit.quality !== undefined ? ` Read strength ${hit.quality} out of 100.` : '';
        show({ ok: true, title: `${r.name}, your thumb is registered`,
          sub: weak
            ? `${grade.trim()} That is on the weak side — if punching in is slow, register again with a cleaner, flatter press.`
            : `Next time, just place it on the scanner to punch in or out.${grade}` });
      } else {
        let body: object = hit;
        if (hit.template) {
          const thumbId = driver.match ? await driver.match(hit.template, gallery) : null;
          if (!thumbId) throw new Error('This finger isn’t registered. Ask the owner to add it in Attendance → Thumb scanner.');
          body = { thumbId };
        }
        const madeAt = new Date();
        // Its own ref, made before the send: if the reply is lost on the way back, the tablet sends the very same
        // punch again and the server saves it once.
        const ref = newPunchRef();
        try {
          const r = await call<Punch>(key, '/punch', { ...body, clientRef: ref, madeAt: madeAt.toISOString() });
          show({ ok: true, kind: r.kind, who: r, title: r.kind === 'in' ? `Welcome, ${r.name}` : `Bye, ${r.name}`,
            sub: `Punched ${r.kind === 'in' ? 'IN' : 'OUT'} at ${clock(r.at)}` });
        } catch (err) {
          if (!offlineError(err)) throw err;
          // The broadband is down. The finger was matched here on the tablet, so the person is known: punch them
          // and hold it. Nobody is turned away at the door because a router rebooted.
          const thumbId = (body as { thumbId?: string }).thumbId ?? null;
          const named = thumbId ? infoRef.current?.templates.find((t) => t.thumbId === thumbId)?.name : undefined;
          const who = named ?? 'Your punch';
          const kind = await nextKindOffline(thumbId ?? JSON.stringify(body), key);
          await holdPunch({ ref, where: 'kiosk', shopId: key, who, kind, madeAt: madeAt.toISOString(), body: { ...body } as Record<string, unknown> });
          show({ ok: true, kind, title: named ? (kind === 'in' ? `Welcome, ${named}` : `Bye, ${named}`) : 'Punch saved',
            sub: `Punched ${kind === 'in' ? 'IN' : 'OUT'} at ${clock(madeAt.toISOString())} · no internet, saved on this tablet and sent when it is back` });
        }
      }
    } catch (err) {
      show({ ok: false, title: 'Not marked', sub: (err as Error).message });
    } finally { setBusy(false); }
  }, [key, busy, load, driver]);

  useEffect(() => {
    if (!key) return;
    setScannerError('');
    return driver.listen((h) => void onHit(h), (m) => setScannerError(m));
  }, [key, driver, onHit]);

  // Browsers only allow sound after someone has touched the page; the kiosk is touched when it is set up.
  useEffect(() => {
    const on = () => { unlockChime(); };
    window.addEventListener('pointerdown', on);
    window.addEventListener('keydown', on);
    on();
    return () => { window.removeEventListener('pointerdown', on); window.removeEventListener('keydown', on); };
  }, []);

  if (!key) {
    return (
      <div className="kiosk kiosk-setup">
        <KeyRound size={42} />
        <h1>Set up this attendance kiosk</h1>
        <p>On the owner’s phone or computer, open <strong>Attendance → Thumb scanner</strong>, tap <strong>Add kiosk</strong>, and open the kiosk link on this tablet or PC.</p>
        {error && <p className="kiosk-err">{error}</p>}
      </div>
    );
  }
  return (
    <div className={`kiosk ${result ? (result.ok ? (result.kind === 'out' ? 'is-out' : 'is-ok') : 'is-bad') : ''}`}>
      <header className="kiosk-top">
        <div><strong>{info?.shop ?? '…'}</strong>{info?.branch ? ` · ${info.branch}` : ''}<div className="kiosk-sub">{info?.label}</div></div>
        <div className="kiosk-clock">{now.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}<div className="kiosk-sub">{now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
      </header>
      <main className="kiosk-main" aria-live="assertive">
        {result ? (
          <>
            {result.who ? <div className="kiosk-face" aria-hidden="true">{initials(result.who.name)}</div>
              : result.ok ? (result.kind === 'out' ? <LogOut size={120} /> : result.kind === 'in' ? <LogIn size={120} /> : <CheckCircle2 size={120} />) : <XCircle size={120} />}
            <h1>{result.title}</h1>
            {result.who?.designation && <p className="kiosk-role">{result.who.designation}{result.who.department ? ` · ${result.who.department}` : ''}</p>}
            <p>{result.sub}</p>
            {result.who && (
              <dl className="kiosk-day">
                {result.who.firstIn && <div><dt>First in</dt><dd>{clock(result.who.firstIn)}</dd></div>}
                <div><dt>{result.who.kind === 'in' ? 'So far today' : 'Today'}</dt><dd>{hhmm(result.who.workedMin)}</dd></div>
                <div><dt>Punches</dt><dd>{result.who.punches}</dd></div>
              </dl>
            )}
          </>
        ) : enrol?.waiting ? (
          <>
            <Fingerprint size={140} className="kiosk-pulse" />
            <h1>Place the new thumb on the scanner</h1>
            <p>Enrolling with code {enrol.code}. <button className="kiosk-link" onClick={() => setEnrol(null)}>Cancel</button></p>
          </>
        ) : (
          <>
            {busy ? <Loader2 size={140} className="spin" /> : <Fingerprint size={140} className="kiosk-pulse" />}
            <h1>{driver.hint}</h1>
            <p>to punch in or out</p>
            {error && <p className="kiosk-err">{error}</p>}
            {scannerError && <p className="kiosk-err">{scannerError}</p>}
          </>
        )}
      </main>
      <footer className="kiosk-foot">
        {enrol && !enrol.waiting ? (
          <form className="kiosk-enrol" onSubmit={(e) => { e.preventDefault(); if (/^\d{6}$/.test(enrol.code)) setEnrol({ ...enrol, waiting: true }); }}>
            <input inputMode="numeric" maxLength={6} autoFocus placeholder="6-digit code from the owner" value={enrol.code} onChange={(e) => setEnrol({ code: e.target.value.replace(/\D/g, ''), waiting: false })} />
            <button type="submit" disabled={!/^\d{6}$/.test(enrol.code)}>Next</button>
            <button type="button" className="kiosk-link" onClick={() => setEnrol(null)}>Cancel</button>
          </form>
        ) : !enrol && (
          <>
            <span>
              {info ? `${info.enrolled} thumb${info.enrolled === 1 ? '' : 's'} registered` : ''}
              {held.length > 0 && <strong style={{ marginLeft: 10 }}>· {held.length} punch{held.length === 1 ? '' : 'es'} waiting to send</strong>}
            </span>
            <span className="row" style={{ gap: 14 }}>
              <select className="kiosk-select" aria-label="Scanner type" value={driver.key} onChange={(e) => { store.set(DRIVER, e.target.value); setDriverKey(e.target.value); }}>
                {DRIVERS.map((d) => <option key={d.key} value={d.key}>{d.name}</option>)}
              </select>
              <button className="kiosk-link" onClick={() => setEnrol({ code: '', waiting: false })}>Register a thumb</button>
              <button className="kiosk-link" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => {})} title="Full screen"><Maximize size={16} /></button>
            </span>
          </>
        )}
      </footer>
    </div>
  );
}

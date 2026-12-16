import '@/styles/attendance.css';
import { ThumbScanner } from './ThumbScanner';
import { Dashboard, Holidays, LeaveTracker, Reports, ShiftsSetup, Summary, TeamToday } from './HrTabs';
import { useSearchParams } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Camera, CheckCircle2, CloudOff, Fingerprint, ImagePlus, Loader2, LocateFixed, LogIn, LogOut, MapPin, PenLine, RotateCcw, ScanLine, Smartphone, Trash2, UserRound } from 'lucide-react';
import { api, apiHeaders, type ApiError } from '@/api/client';
import { useMut } from '@/api/hooks';
import { useToast } from '@/context/ToastContext';
import { Badge, EmptyState, Field, Modal, PageHeader } from '@/components/ui';
import { getPosition, type Fix } from '@/lib/geo';
import { API_BASE, IS_APP } from '@/lib/platform';
import { biometricSupported, createDeviceKey, deviceLabel, signWithDevice } from '@/lib/webauthn';
import { rdAvailable, rdCapture, type RdCapture, type RdDevice } from '@/lib/rdService';
import { dropPunch, heldPunches, holdPunch, newPunchRef, onPunchQueueChange, type HeldPunch } from '@/lib/attendanceQueue';
import { isNetworkError } from '@/lib/offlineQueue';
import { useShopUser } from '@/context/AuthContext';
import { hoursText, type DaySummary } from '../../../shared/attendance';
import { istTime } from '../../../shared/support';

interface MarkRow { id: string; userId: string; userName: string; kind: 'in' | 'out'; day: string; at: string; lat: number | null; lng: number | null; accuracy: number | null; distanceM: number | null; outside: boolean; hasSelfie: boolean; method: 'biometric' | 'selfie' | 'location' | 'manual' | 'thumb' | 'rd'; manual: boolean; note: string; deviceLabel: string | null; late?: boolean }
interface Me {
  level: 'manual' | 'face' | 'biometric' | 'thumb'; needs: { selfie: boolean; biometric: boolean }; canManage: boolean; reportees: number; day: string; state: 'in' | 'out'; marks: MarkRow[];
  branch: { id: string; name: string; located: boolean; radiusM: number } | null;
  devices: Array<{ id: string; credentialId: string; label: string; createdAt: string; lastUsedAt: string | null }>;
  role: string; business: string;
}
const METHOD: Record<MarkRow['method'], string> = { biometric: 'Fingerprint', selfie: 'Selfie', location: 'Location', manual: 'By hand', thumb: 'Thumb scanner', rd: 'Fingerprint scanner' };

type Tab = 'me' | 'dash' | 'team' | 'summary' | 'reports' | 'leave' | 'holidays' | 'shifts' | 'thumb';
const LEGACY: Record<string, Tab> = { today: 'team', month: 'summary', places: 'shifts', regularization: 'summary' };

/**
 * Staff attendance and HR: check in / out (location, selfie, fingerprint), the team today, the attendance summary,
 * leave, holidays, and for managers the shifts, leave types and thumb-scanner kiosk. The tab is in the address
 * (?tab=leave) so guides and links can open it.
 */
export default function Attendance() {
  const me = useQuery({ queryKey: ['attendance', 'me'], queryFn: () => api.get<Me>('/shop/attendance/me') });
  const [params, setParams] = useSearchParams();
  const d = me.data;
  const approver = !!d && (d.canManage || d.reportees > 0);
  const tabs: Array<[Tab, string]> = [
    ['me', 'Check in'],
    // The whole shop at a glance: only for someone who may see everybody's attendance in the first place.
    ...(d?.canManage ? [['dash', 'Dashboard']] as Array<[Tab, string]> : []),
    ...(approver ? [['team', d!.canManage ? 'Team today' : 'My team']] as Array<[Tab, string]> : []),
    ['summary', 'Attendance summary'],
    // Every report is whole-shop data, so it follows the same permission as the register.
    ...(d?.canManage ? [['reports', 'Reports']] as Array<[Tab, string]> : []),
    ['leave', 'Leave tracker'], ['holidays', 'Holidays'],
    ...(d?.canManage ? [['shifts', 'Shifts & setup']] as Array<[Tab, string]> : []),
    // Registering a finger is each person's own business, so this tab is there for everyone. It shows the
    // whole scanner setup to whoever manages attendance, and just your own fingers to everybody else.
    ['thumb', d?.canManage ? 'Thumb scanner' : 'My fingerprint'],
  ];
  const asked = params.get('tab') ?? 'me';
  const want = (LEGACY[asked] ?? asked) as Tab;
  const tab: Tab = tabs.some(([k]) => k === want) ? want : 'me';
  const go = (t: string) => setParams(t === 'me' ? {} : { tab: t }, { replace: true });
  return (
    <div className="page">
      <PageHeader title="Attendance" subtitle={d ? `${d.level === 'biometric' ? 'Fingerprint / face unlock, selfie and location' : d.level === 'face' ? 'Selfie and location' : 'Location'} at every check-in · shifts, leave and holidays` : ' '} />
      {d && (
        <div className="tabs hr-tabs" role="tablist" style={{ marginBottom: 16 }}>
          {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => go(k)}>{l}</button>)}
        </div>
      )}
      {/* The team board and the shop's setup sit behind one permission. Without it the tabs simply were not there,
          which reads as a broken page: say which role is signed in, in which business, and what to do. */}
      {d && !d.canManage && (
        <div className="card card-body hr-why" style={{ marginBottom: 16 }}>
          <strong>You can check in and register your own finger. The whole shop’s attendance isn’t shown for your role.</strong>
          <p className="small muted" style={{ margin: '6px 0 0' }}>
            You are signed in as <strong>{d.role}</strong> in <strong>{d.business || 'this business'}</strong>. Checking
            in, your own summary, leave, holidays and <strong>My fingerprint</strong> are all yours to use. Everyone
            else’s check-ins and the “Shifts &amp; setup” tab need the <strong>Staff attendance</strong> permission.
            {' '}An Owner always has it — if you own another business, switch to it with the business name at the top of
            the page. Otherwise this business’s owner can tick <strong>Staff attendance</strong> for your role under{' '}
            <strong>Settings → Users &amp; roles → Roles &amp; permissions</strong>.
          </p>
        </div>
      )}
      {!d ? <div className="skeleton" style={{ height: 240 }} />
        : tab === 'me' ? <MyAttendance me={d} />
        : tab === 'dash' ? <Dashboard goTab={go} />
        : tab === 'team' ? <TeamToday goTab={go}>{d.canManage && <><h3 className="hr-h" style={{ marginTop: 24 }}>Register and proof</h3><Today /></>}</TeamToday>
        : tab === 'summary' ? <Summary canSeeOthers={approver} />
        : tab === 'reports' ? <Reports />
        : tab === 'leave' ? <LeaveTracker canManage={d.canManage} goTab={go} />
        : tab === 'holidays' ? <Holidays canManage={d.canManage} />
        : tab === 'shifts' ? <ShiftsSetup places={<Places />} />
        : <ThumbScanner canManage={d.canManage} />}
    </div>
  );
}

/* ---------- My attendance ---------- */

/** Punches this phone is still holding, so they are never silently invisible to the person who made them. */
function WaitingPunches() {
  const shopId = useShopUser().shop.id;
  const [held, setHeld] = useState<HeldPunch[]>([]);
  const load = () => { void heldPunches(shopId).then(setHeld); };
  useEffect(() => { load(); return onPunchQueueChange(load); }, [shopId]);
  if (!held.length) return null;
  const stuck = held.filter((p) => p.status === 'failed');
  return (
    <section className={`card card-body att-waiting${stuck.length ? ' warn' : ''}`}>
      <h3 style={{ margin: '0 0 6px' }}><CloudOff size={17} style={{ verticalAlign: -3, marginRight: 6 }} />Waiting to send</h3>
      <p className="small muted" style={{ marginTop: 0 }}>
        {stuck.length
          ? 'These couldn’t be saved. Ask the owner to mark the time by hand on the register.'
          : 'Kept on this phone because there was no internet. They go out by themselves when it is back, and count for the time you made them.'}
      </p>
      <ul className="att-marks">
        {held.map((p) => (
          <li key={p.ref}>
            <span className={`att-kind ${p.kind}`}>{p.kind === 'in' ? 'In' : 'Out'}</span>
            <strong>{istTime(p.madeAt)}</strong>
            <span className="small muted">{new Date(p.madeAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
            {p.status === 'failed'
              ? <Badge tone="red">{p.lastError ?? 'Refused'}</Badge>
              : <Badge tone="amber">{p.status === 'sending' ? 'Sending…' : 'Waiting'}</Badge>}
          </li>
        ))}
      </ul>
      <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <button className="btn btn-secondary btn-sm" onClick={() => window.dispatchEvent(new Event('c360:sync-now'))}><RotateCcw size={14} /> Try now</button>
        {stuck.map((p) => (
          <button key={p.ref} className="btn btn-ghost btn-sm" onClick={() => window.confirm('Remove this punch from the phone? It will not be saved anywhere.') && void dropPunch(p.ref)}>
            <Trash2 size={14} /> Remove the {p.kind === 'in' ? 'check-in' : 'check-out'} at {istTime(p.madeAt)}
          </button>
        ))}
      </div>
    </section>
  );
}

function MyAttendance({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const [canBio, setCanBio] = useState<boolean | null>(null);
  useEffect(() => { void biometricSupported().then(setCanBio); }, []);
  const lastIn = [...me.marks].reverse().find((m) => m.kind === 'in');
  const thisDevice = me.devices.length > 0; // a key is per device; the browser picks the one it holds
  return (
    <div className="att-grid">
      <section className="card card-body att-hero">
        <div className={`att-state ${me.state}`}>
          <span className="att-dot" />
          {me.state === 'in' ? <>Checked in since <strong>{istTime(lastIn!.at)}</strong></> : me.marks.length ? <>Checked out at <strong>{istTime(me.marks[me.marks.length - 1]!.at)}</strong></> : <>Not checked in yet today</>}
        </div>
        <button className={`btn btn-lg ${me.state === 'in' ? 'btn-secondary' : 'btn-primary'} att-go`} onClick={() => setOpen(true)}>
          {me.state === 'in' ? <><LogOut size={18} /> Check out</> : <><LogIn size={18} /> Check in</>}
        </button>
        <ul className="att-needs small muted">
          <li><MapPin size={14} /> Your location{me.branch?.located ? ` (within ${me.branch.radiusM} m of ${me.branch.name})` : ''}</li>
          {me.needs.selfie && <li><Camera size={14} /> A selfie</li>}
          {me.needs.biometric && <li><Fingerprint size={14} /> Your fingerprint or face unlock{canBio === false ? ' (not on this device: your selfie is used and the owner can see that)' : ''}</li>}
        </ul>
        {me.marks.length > 0 && (
          <ul className="att-marks">
            {me.marks.map((m) => (
              <li key={m.id}>
                <span className={`att-kind ${m.kind}`}>{m.kind === 'in' ? 'In' : 'Out'}</span>
                <strong>{istTime(m.at)}</strong>
                <span className="small muted">{METHOD[m.method]}{m.distanceM !== null ? ` · ${m.distanceM} m from shop` : ''}</span>
                {m.outside && <Badge tone="amber">Away from shop</Badge>}
                {m.late && <Badge tone="gray">Sent later</Badge>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <WaitingPunches />
      {me.needs.biometric && <Devices me={me} canBio={canBio} hasKey={thisDevice} />}
      {open && <CheckModal me={me} canBio={!!canBio} onClose={() => setOpen(false)} />}
    </div>
  );
}

function Devices({ me, canBio, hasKey }: { me: Me; canBio: boolean | null; hasKey: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const remove = useMut((id: string) => api.del(`/shop/attendance/devices/${id}`), [['attendance']], { success: 'Device removed' });
  const setUp = async () => {
    setBusy(true);
    try {
      const o = await api.post<Parameters<typeof createDeviceKey>[0]>('/shop/attendance/devices/options');
      await api.post('/shop/attendance/devices', { ...(await createDeviceKey(o)), label: deviceLabel() });
      toast('success', 'Fingerprint set up', 'Check in on this device with your fingerprint or face unlock.');
      await qc.invalidateQueries({ queryKey: ['attendance'] });
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className="card card-body">
      <h3 style={{ margin: '0 0 6px' }}><Fingerprint size={17} style={{ verticalAlign: -3, marginRight: 6 }} />Fingerprint / face unlock</h3>
      <p className="small muted" style={{ marginTop: 0 }}>Uses this phone’s or laptop’s own screen lock. Your fingerprint never leaves the device; we only get a signed “yes, it’s them”.</p>
      {canBio === false ? (
        <p className="small">{IS_APP ? 'The phone app can’t use fingerprint yet. Open corpus360lite.com in Chrome on this phone to set it up, or check in here with a selfie.' : 'This device or browser has no fingerprint or face unlock. Your selfie will be used instead.'}</p>
      ) : (
        <button className="btn btn-primary btn-sm" disabled={busy || canBio === null} onClick={setUp}>{busy ? <Loader2 size={14} className="spin" /> : <Fingerprint size={14} />} {hasKey ? 'Set up another device' : 'Set up on this device'}</button>
      )}
      <RdDeviceLine />
      {me.devices.length > 0 && (
        <ul className="att-devices">
          {me.devices.map((d) => (
            <li key={d.id}><Smartphone size={15} /> <span>{d.label}<span className="small muted"> · added {new Date(d.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}{d.lastUsedAt ? `, last used ${new Date(d.lastUsedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}</span></span>
              <button className="icon-btn" aria-label={`Remove ${d.label}`} onClick={() => window.confirm(`Remove ${d.label}? You can set it up again.`) && remove.mutate(d.id)}><Trash2 size={15} /></button></li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Says whether a fingerprint scanner (Mantra MFS100 / MFS110 and the like) is plugged into this computer. */
function RdDeviceLine() {
  const [dev, setDev] = useState<RdDevice | null | undefined>(undefined);
  useEffect(() => { void rdAvailable().then(setDev); }, []);
  if (!dev) return null;
  return (
    <p className="small" style={{ margin: '10px 0 0', display: 'flex', gap: 8, alignItems: 'center' }}>
      <ScanLine size={15} /> <span><strong>{dev.model}</strong> fingerprint scanner is connected to this computer{dev.serial ? ` (${dev.serial})` : ''}. Use it at check-in instead of this device’s own fingerprint.</span>
    </p>
  );
}

/** Check in / out: location starts at once, then the selfie and the fingerprint, as the shop's level needs. */
function CheckModal({ me, canBio, onClose }: { me: Me; canBio: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const shopId = useShopUser().shop.id;
  const kind = me.state === 'in' ? 'out' : 'in';
  const [fix, setFix] = useState<Fix | null>(null);
  const [geoErr, setGeoErr] = useState('');
  const [skipGeo, setSkipGeo] = useState(false);
  const [selfie, setSelfie] = useState('');
  const [scan, setScan] = useState<RdCapture | null>(null);
  const [busy, setBusy] = useState(false);
  const locate = () => { setGeoErr(''); setFix(null); getPosition(20000, 0).then(setFix).catch((e: Error) => setGeoErr(e.message)); };
  useEffect(locate, []);
  const useBio = me.needs.biometric && canBio && me.devices.length > 0;
  // A fingerprint scanner on this computer stands in for the device's own fingerprint or face unlock.
  const bioMissing = me.needs.biometric && canBio && me.devices.length === 0 && !scan;
  // Location is wanted at every check-in, but a phone with it switched off must not be a dead end: the check-in goes
  // through with the reason written on it, which the owner sees on the register.
  const locationReady = !!fix || (skipGeo && !!geoErr);
  const ready = locationReady && (!me.needs.selfie || !!selfie) && !bioMissing;
  const submit = async () => {
    setBusy(true);
    const madeAt = new Date();
    // Its own ref, made before the send: if the reply is lost we send the very same punch again, and the server
    // saves it once.
    const ref = newPunchRef();
    const body = {
      kind, lat: fix?.lat, lng: fix?.lng, accuracy: fix?.accuracy ?? 0, selfie: selfie || undefined,
      noLocation: fix ? undefined : (geoErr || 'This device couldn’t give a location'),
      rd: scan ?? undefined,
      noBiometric: me.needs.biometric && !useBio && !scan ? 'unsupported' : undefined,
    };
    try {
      let assertion;
      if (useBio && !scan) assertion = await signWithDevice(await api.post('/shop/attendance/challenge'));
      await api.post('/shop/attendance/mark', { ...body, assertion, clientRef: ref, madeAt: madeAt.toISOString() });
      toast('success', kind === 'in' ? 'Checked in' : 'Checked out', istTime(madeAt));
      await qc.invalidateQueries({ queryKey: ['attendance'] });
      onClose();
    } catch (e) {
      // No internet, or it dropped mid-send. Keep the punch on this phone with the time it was made at and send it
      // when the connection returns, rather than making someone stand at the gate waiting for a signal.
      // The fingerprint signature is deliberately left out: its challenge is only good for a moment, so a held
      // punch goes without one and the owner sees it was sent late.
      if (isNetworkError(e)) {
        await holdPunch({
          ref, where: 'me', shopId, who: 'me', kind, madeAt: madeAt.toISOString(),
          body: { ...body, noBiometric: me.needs.biometric ? 'unsupported' : undefined },
        });
        toast('info', kind === 'in' ? 'Checked in, waiting to send' : 'Checked out, waiting to send',
          `${istTime(madeAt)} · kept on this phone. It goes out by itself when the internet is back, and counts for this time.`);
        await qc.invalidateQueries({ queryKey: ['attendance'] });
        onClose();
        return;
      }
      toast('error', (e as ApiError).message);
    } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={kind === 'in' ? 'Check in' : 'Check out'} subtitle={me.branch?.name}
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!ready || busy} onClick={submit}>
          {busy ? <Loader2 size={15} className="spin" /> : useBio && !scan ? <Fingerprint size={15} /> : <CheckCircle2 size={15} />} {useBio && !scan ? 'Confirm with fingerprint' : kind === 'in' ? 'Check in' : 'Check out'}
        </button>
      </>}>
      <div className={`att-step${geoErr && !skipGeo ? ' warn' : ''}`}>
        <LocateFixed size={16} />
        {fix ? <span>Location found <span className="muted small">(±{fix.accuracy} m)</span></span>
          : geoErr ? (
            <span>
              <span style={{ color: 'var(--danger)' }}>{geoErr}</span>
              {skipGeo
                ? <span className="small muted" style={{ display: 'block', marginTop: 6 }}>Going ahead without a location. The owner sees why on the register.</span>
                : (
                  <span className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    <button className="btn btn-secondary btn-sm" onClick={locate}><LocateFixed size={14} /> Try again</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setSkipGeo(true)}>Carry on without it</button>
                  </span>
                )}
            </span>
          ) : <span className="muted"><Loader2 size={14} className="spin" /> Finding your location…</span>}
      </div>
      {me.needs.selfie && <SelfieCam value={selfie} onChange={setSelfie} />}
      <RdStep scan={scan} onScan={setScan} needed={me.needs.biometric && (!canBio || me.devices.length === 0)} />
      {bioMissing && <div className="att-step warn"><AlertTriangle size={16} /> Set up fingerprint on this device first (below the Check in button), or use a fingerprint scanner.</div>}
      {me.needs.biometric && !canBio && !scan && <div className="att-step muted small"><Fingerprint size={16} /> This device can’t check your fingerprint, so your selfie is used. The owner sees this.</div>}
    </Modal>
  );
}

/**
 * A UIDAI registered fingerprint scanner (Mantra MFS100 / MFS110 and the like) plugged into this computer. It is offered when
 * one is found, and takes the place of the device's own fingerprint or face unlock on PCs that have none.
 */
function RdStep({ scan, onScan, needed }: { scan: RdCapture | null; onScan: (c: RdCapture) => void; needed: boolean }) {
  const [dev, setDev] = useState<RdDevice | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void rdAvailable().then((d) => setDev(d)); }, []);
  if (dev === undefined || dev === null) return null;
  const go = async () => {
    setBusy(true); setErr('');
    try { onScan(await rdCapture()); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className={`att-step${scan ? '' : needed ? ' warn' : ''}`} style={{ flexWrap: 'wrap' }}>
      <ScanLine size={16} />
      {scan ? (
        <span>Finger read on <strong>{scan.model}</strong>{scan.quality ? <span className="muted small"> · quality {scan.quality}</span> : null}</span>
      ) : (
        <span>
          <strong>{dev.model}</strong> is connected. {needed ? 'Place your finger on it to check in.' : 'You can confirm with it instead of a selfie.'}
          {' '}<button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void go()}>{busy ? <Loader2 size={14} className="spin" /> : <Fingerprint size={14} />} {busy ? 'Reading…' : 'Scan finger'}</button>
          {err && <span className="small" style={{ display: 'block', color: 'var(--danger)', marginTop: 4 }}>{err}</span>}
        </span>
      )}
    </div>
  );
}

/** Front camera preview; Take photo keeps a small JPEG (about 480 px wide). A phone that won't open its camera can pick a photo instead. */
function SelfieCam({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState('');
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (value) return;
    let stream: MediaStream | null = null;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t open the camera.');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 } }, audio: false });
        if (video.current) { video.current.srcObject = stream; await video.current.play(); setOn(true); }
      } catch (e) {
        if ((e as DOMException).name === 'AbortError') return; // the preview restarted (e.g. Retake); not a problem
        const n = (e as DOMException).name;
        setErr(n === 'NotAllowedError' ? 'Camera is blocked. Allow the camera for this app in its settings, or take the photo with your camera and choose it below.'
          : n === 'NotFoundError' || n === 'NotReadableError' ? 'No camera is available on this device. Choose a photo instead.'
            : (e as Error).message || 'Couldn’t open the camera.');
      }
    })();
    return () => { stream?.getTracks().forEach((t) => t.stop()); setOn(false); };
  }, [value]);
  /** Shrinks whatever the camera or the picker gives us to about 480 px wide and keeps it as a small JPEG. */
  const shrink = (src: CanvasImageSource, w0: number, h0: number, mirror: boolean) => {
    const w = 480; const h = Math.round((h0 / w0) * w);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d')!;
    if (mirror) { ctx.translate(w, 0); ctx.scale(-1, 1); }
    ctx.drawImage(src, 0, 0, w, h);
    setErr('');
    onChange(c.toDataURL('image/jpeg', 0.72));
  };
  const take = () => { const v = video.current; if (v?.videoWidth) shrink(v, v.videoWidth, v.videoHeight, true); };
  const pick = (f: File | undefined) => {
    if (!f) return;
    const img = new Image();
    img.onload = () => { shrink(img, img.naturalWidth, img.naturalHeight, false); URL.revokeObjectURL(img.src); };
    img.onerror = () => setErr('That file isn’t a photo. Please choose another.');
    img.src = URL.createObjectURL(f);
  };
  return (
    <div className="att-cam">
      {value ? <img src={value} alt="Your selfie" /> : <video ref={video} playsInline muted aria-label="Camera preview" />}
      {err && <div className="small" style={{ color: 'var(--danger)' }}>{err}</div>}
      <input ref={file} type="file" accept="image/*" capture="user" hidden onChange={(e) => pick(e.target.files?.[0])} />
      {value ? <button className="btn btn-secondary btn-sm" onClick={() => onChange('')}><RotateCcw size={14} /> Retake</button> : (
        <span className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button className="btn btn-primary btn-sm" disabled={!on} onClick={take}><Camera size={14} /> Take selfie</button>
          <button className="btn btn-secondary btn-sm" onClick={() => file.current?.click()}><ImagePlus size={14} /> Choose a photo</button>
        </span>
      )}
    </div>
  );
}

/* ---------- Register (attendance.manage) ---------- */

type Person = { id: string; name: string; role: string; active: boolean } & DaySummary & { marks: MarkRow[] };
const STATUS: Record<DaySummary['status'], [string, string]> = { in: ['In now', 'green'], present: ['Came', 'blue'], absent: ['Not in', 'gray'] };

/** A selfie from the API (the phone app signs requests with a token, so a plain <img src> can't load it). */
function Selfie({ id, size = 44 }: { id: string; size?: number }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let u = '';
    fetch(`${API_BASE}/api/shop/attendance/marks/${id}/selfie`, { headers: apiHeaders(false), credentials: IS_APP ? 'omit' : 'same-origin' })
      .then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b) { u = URL.createObjectURL(b); setUrl(u); } }).catch(() => undefined);
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [id]);
  return url ? <a href={url} target="_blank" rel="noreferrer"><img className="att-selfie" src={url} alt="Selfie" width={size} height={size} /></a> : <span className="att-selfie empty" style={{ width: size, height: size }}><UserRound size={16} /></span>;
}

function Today() {
  const [day, setDay] = useState(() => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10));
  const q = useQuery({ queryKey: ['attendance', 'day', day], queryFn: () => api.get<{ day: string; people: Person[] }>(`/shop/attendance/day?date=${day}`), refetchInterval: 60_000 });
  const [hand, setHand] = useState<Person | null>(null);
  const people = q.data?.people ?? [];
  const counts = { in: people.filter((p) => p.status === 'in').length, came: people.filter((p) => p.status !== 'absent').length };
  return (
    <>
      <div className="row" style={{ gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
        <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} style={{ width: 170 }} aria-label="Day" />
        <span className="small muted">{counts.came} of {people.length} came · {counts.in} in now</span>
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Staff</th><th>Status</th><th>In</th><th>Out</th><th className="num">Hours</th><th>Proof</th><th /></tr></thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td className="strong">{p.name}<div className="small muted">{p.role}</div></td>
                <td><Badge tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge>{p.open && p.status !== 'in' && <div className="small" style={{ color: 'var(--amber-700)' }}>No check-out</div>}</td>
                <td>{p.firstIn ? istTime(p.firstIn) : '—'}</td>
                <td>{p.lastOut ? istTime(p.lastOut) : '—'}</td>
                <td className="num">{p.minutes ? hoursText(p.minutes) : '—'}</td>
                <td>
                  <div className="att-proof">
                    {p.marks.filter((m) => m.hasSelfie).slice(-2).map((m) => <Selfie key={m.id} id={m.id} />)}
                    {p.marks.map((m) => (
                      <span key={m.id} className="small" title={m.note}>
                        {m.kind === 'in' ? 'In' : 'Out'} {istTime(m.at)}: {METHOD[m.method]}
                        {m.lat !== null && <> · <a href={`https://maps.google.com/?q=${m.lat},${m.lng}`} target="_blank" rel="noreferrer">map</a></>}
                        {m.outside && <Badge tone="amber">{m.distanceM} m away</Badge>}
                        {m.note.startsWith('No fingerprint') && <Badge tone="gray">no fingerprint</Badge>}
                      </span>
                    ))}
                  </div>
                </td>
                <td><button className="btn btn-ghost btn-sm" onClick={() => setHand(p)}><PenLine size={14} /> Mark</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {q.data && people.length === 0 && <EmptyState icon={UserRound} title="No staff" text="Add staff in Settings → Users to take their attendance." />}
      </div>
      {hand && <ManualMark person={hand} day={day} onClose={() => setHand(null)} />}
    </>
  );
}

function ManualMark({ person, day, onClose }: { person: Person; day: string; onClose: () => void }) {
  const [kind, setKind] = useState<'in' | 'out'>(person.status === 'in' ? 'out' : 'in');
  const [time, setTime] = useState(() => new Date(Date.now() + 330 * 60_000).toISOString().slice(11, 16));
  const [note, setNote] = useState('');
  const save = useMut((b: object) => api.post('/shop/attendance/manual', b), [['attendance']], { success: 'Marked' });
  return (
    <Modal open onClose={onClose} title={`Mark ${person.name}`} subtitle="Kept as marked by hand, with your name and the reason"
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={note.trim().length < 3 || save.isPending} onClick={() => save.mutate({ userId: person.id, kind, at: `${day}T${time}:00+05:30`, note }, { onSuccess: onClose })}>Save</button></>}>
      <div className="segmented" style={{ marginBottom: 12 }}>
        <button className={kind === 'in' ? 'active' : ''} onClick={() => setKind('in')}>Check in</button>
        <button className={kind === 'out' ? 'active' : ''} onClick={() => setKind('out')}>Check out</button>
      </div>
      <div className="form-grid">
        <Field label="Time (India)"><input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
        <Field label="Why by hand?" required className="span-all"><input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Forgot phone, phone not working…" /></Field>
      </div>
    </Modal>
  );
}

interface Place { id: string; name: string; primary: boolean; lat: number | null; lng: number | null; radiusM: number }

function Places() {
  const q = useQuery({ queryKey: ['attendance', 'branches'], queryFn: () => api.get<Place[]>('/shop/attendance/branches') });
  return (
    <>
      <p className="small muted" style={{ marginTop: 0 }}>Set where each shop or warehouse is. Check-ins further away than the distance you set are flagged “Away from shop”. Stand inside the shop and tap <strong>Use my location</strong>.</p>
      <div className="stack">{(q.data ?? []).map((p) => <PlaceRow key={p.id} p={p} />)}</div>
    </>
  );
}

function PlaceRow({ p }: { p: Place }) {
  const toast = useToast();
  const [f, setF] = useState({ lat: p.lat, lng: p.lng, radiusM: p.radiusM });
  const [busy, setBusy] = useState(false);
  const save = useMut((b: object) => api.put(`/shop/attendance/branches/${p.id}`, b), [['attendance']], { success: `${p.name} saved` });
  const here = async () => { setBusy(true); try { const x = await getPosition(20000, 0); setF({ ...f, lat: x.lat, lng: x.lng }); toast('info', 'Location found', `±${x.accuracy} m. Tap Save to keep it.`); } catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); } };
  return (
    <section className="card card-body">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <strong>{p.name}{p.primary && <span className="small muted"> · main</span>}</strong>
        {f.lat !== null ? <a className="small" href={`https://maps.google.com/?q=${f.lat},${f.lng}`} target="_blank" rel="noreferrer">See on map</a> : <span className="small muted">Not set</span>}
      </div>
      <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={here}>{busy ? <Loader2 size={14} className="spin" /> : <LocateFixed size={14} />} Use my location</button>
        <Field label="Allowed distance (m)"><input className="input" type="number" min={20} max={5000} value={f.radiusM} onChange={(e) => setF({ ...f, radiusM: Number(e.target.value) })} style={{ width: 120 }} /></Field>
        <button className="btn btn-primary btn-sm" disabled={save.isPending || f.radiusM < 20} onClick={() => save.mutate(f)}>Save</button>
        {f.lat !== null && <button className="btn btn-ghost btn-sm" onClick={() => save.mutate({ lat: null, lng: null, radiusM: f.radiusM }, { onSuccess: () => setF({ ...f, lat: null, lng: null }) })}>Clear</button>}
      </div>
    </section>
  );
}

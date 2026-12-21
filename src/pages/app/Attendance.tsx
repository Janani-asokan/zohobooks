import '@/styles/attendance.css';
import { ThumbScanner } from './ThumbScanner';
import { Dashboard, Holidays, LeaveTracker, Reports, ShiftsSetup, Summary, TeamToday } from './HrTabs';
import { useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CloudOff, Fingerprint, Loader2, LocateFixed, LogIn, LogOut, MapPin, PenLine, RotateCcw, ScanLine, Trash2, UserRound } from 'lucide-react';
import { api, apiHeaders, type ApiError } from '@/api/client';
import { useMut } from '@/api/hooks';
import { useToast } from '@/context/ToastContext';
import { Badge, EmptyState, Field, Modal, PageHeader } from '@/components/ui';
import { getPosition, type Fix } from '@/lib/geo';
import { API_BASE, IS_APP } from '@/lib/platform';
import { rdAvailable, rdCapture, type RdCapture, type RdDevice } from '@/lib/rdService';
import { bridgeCapture, bridgePaired, probeScanner, type ScannerProbe, type SignedCapture } from '@/lib/thumbScanner';
import ScannerSetup from '@/components/ScannerSetup';
import ScanDesk from './ScanDesk';

/** What the check-in screen got from a scanner: signed by a paired computer, or not. */
type Reading = RdCapture | SignedCapture;
import { dropPunch, heldPunches, holdPunch, newPunchRef, onPunchQueueChange, type HeldPunch } from '@/lib/attendanceQueue';
import { isNetworkError } from '@/lib/offlineQueue';
import { useShopUser } from '@/context/AuthContext';
import { hoursText, type DaySummary } from '../../../shared/attendance';
import { istTime } from '../../../shared/support';

interface MarkRow { id: string; userId: string; userName: string; kind: 'in' | 'out'; day: string; at: string; lat: number | null; lng: number | null; accuracy: number | null; distanceM: number | null; outside: boolean; hasSelfie: boolean; method: 'biometric' | 'selfie' | 'location' | 'manual' | 'thumb' | 'rd'; manual: boolean; note: string; deviceLabel: string | null; late?: boolean; verified?: boolean }
interface Me {
  level: 'manual' | 'biometric' | 'thumb'; needs: { selfie: boolean; biometric: boolean; fingerprint: boolean }; enrolled: boolean; canManage: boolean; reportees: number; day: string; state: 'in' | 'out'; marks: MarkRow[];
  /** Whether anyone has ever answered "how does this shop mark attendance?". False means never asked. */
  methodChosen: boolean; fingersOf: number; staffCount: number;
  branch: { id: string; name: string; located: boolean; radiusM: number } | null;
  devices: Array<{ id: string; credentialId: string; label: string; createdAt: string; lastUsedAt: string | null }>;
  role: string; business: string;
}
const METHOD: Record<MarkRow['method'], string> = { biometric: 'Fingerprint', selfie: 'Selfie', location: 'Location', manual: 'By hand', thumb: 'Thumb scanner', rd: 'Fingerprint scanner' };
/*
 * What the punch is honestly called. A fingerprint punch is only named as one when the server could prove the
 * reading came from the shop's punch screen or a paired scanner computer; anything else is marked as
 * unverified rather than being shown as a biometric check-in it was not.
 */
const methodLabel = (m: MarkRow) =>
  (m.method === 'thumb' || m.method === 'rd') && m.verified === false ? `${METHOD[m.method]} (not verified)` : METHOD[m.method];

type Tab = 'me' | 'dash' | 'team' | 'summary' | 'reports' | 'leave' | 'holidays' | 'shifts' | 'thumb';
const LEGACY: Record<string, Tab> = { today: 'team', month: 'summary', places: 'shifts', regularization: 'summary' };

/**
 * Staff attendance and HR: check in / out (location and fingerprint), the team today, the attendance summary,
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
      <PageHeader title="Attendance" subtitle={d ? `${d.level === 'thumb' ? 'Every check-in is a fingerprint on the shop\u2019s scanner' : d.methodChosen ? 'Check-in by hand, with location' : 'Choose how this shop marks attendance'} · shifts, leave and holidays` : ' '} />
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
        : tab === 'me' ? <CheckInTab me={d} />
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

/**
 * The Check in tab, which is two completely different screens depending on how the shop marks attendance.
 *
 * Where the owner has turned the fingerprint on, the shop has one reader and everybody shares it, so this is
 * the scan desk: no sign-in, no button, no location — a finger says who you are and whether you are arriving
 * or leaving. Where attendance is manual, it stays the personal check-in it always was.
 */
function CheckInTab({ me }: { me: Me }) {
  const [probe, setProbe] = useState<ScannerProbe | null>(null);
  const [choosing, setChoosing] = useState(false);

  /*
   * The question comes before the button, once.
   *
   * Every shop read 'manual' until somebody changed it, and the switch lived on a settings tab. So a shop that
   * had bought a reader, installed it and registered fingers was still handing its staff a Check in button that
   * asked for nothing but their location -- which is not attendance, it is a tap. The shop was never asked;
   * it was defaulted. An owner who has not answered yet is asked here, on the screen they are already on,
   * instead of being given the weaker of the two and left to find the other.
   */
  if (me.canManage && !me.methodChosen) return <MethodChooser me={me} />;

  if (!me.needs.fingerprint) {
    return (
      <>
        {/* Always a way back to the question. A shop that chose manual in its first week and bought a reader in
            its second should not have to go looking for the setting again. */}
        {me.canManage && (
          <section className="card card-body att-method-note">
            <MapPin size={16} className="muted" />
            <p className="small" style={{ margin: 0, flex: 1 }}>
              This shop marks attendance <strong>by hand</strong>: anyone signed in can press Check in, and only
              their location is recorded. A fingerprint proves who was there.
            </p>
            <button className="btn btn-secondary btn-sm" onClick={() => setChoosing(true)}>
              <Fingerprint size={14} /> Use the fingerprint scanner
            </button>
          </section>
        )}
        {choosing && <MethodModal me={me} onClose={() => setChoosing(false)} />}
        <MyAttendance me={me} />
      </>
    );
  }
  return (
    <>
      {/* The same setup panel as the Thumb scanner tab: whoever opens the desk sees what this computer still
          needs, with both downloads, instead of a dead screen. */}
      {me.canManage && <ScannerSetup onProbe={setProbe} />}
      {me.canManage
        ? <ScanDesk probe={probe} />
        : (
          <section className="card card-body desk-wait">
            <Fingerprint size={28} className="muted" />
            <div>
              <h3 style={{ margin: 0 }}>Check in on the shop’s scanner</h3>
              <p className="small muted" style={{ margin: '4px 0 0' }}>
                This business marks attendance by fingerprint. Place your finger on the reader at the shop’s
                desk — there is nothing to sign in to and no button to press. Your fingerprint has to be
                registered once: open <strong>My fingerprint</strong> above, or ask the owner.
              </p>
            </div>
          </section>
        )}
      <WaitingPunches />
    </>
  );
}

/** Sets the shop's method and reloads everything that depends on it. */
function useSetMethod() {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const set = async (method: 'manual' | 'thumb') => {
    setBusy(true);
    try {
      await api.put('/shop/attendance/method', { method });
      await qc.invalidateQueries({ queryKey: ['attendance'] });
      toast('success', method === 'thumb' ? 'Fingerprint check-in is on' : 'Attendance stays manual',
        method === 'thumb' ? 'A punch now has to come from a finger on the shop’s reader.' : 'You can switch to the scanner at any time.');
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); }
  };
  return { set, busy };
}

/** The two choices, side by side, in the words a shopkeeper would use. */
function MethodCards({ me, busy, onPick }: { me: Me; busy: boolean; onPick: (m: 'manual' | 'thumb') => void }) {
  return (
    <div className="att-methods">
      <button className="att-method pick" disabled={busy} onClick={() => onPick('thumb')}>
        <Fingerprint size={22} />
        <strong>Fingerprint only</strong>
        <span className="small muted">
          Staff place a finger on the shop’s MFS100. The person is identified by the print, so nobody can mark
          anybody else in, and a tap from a phone across town does nothing. Several people queue at one reader,
          one after another.
        </span>
        <span className="small att-method-meta">
          {me.fingersOf ? `${me.fingersOf} of ${me.staffCount} already registered` : 'Needs a USB reader on this computer'}
        </span>
      </button>
      <button className="att-method" disabled={busy} onClick={() => onPick('manual')}>
        <MapPin size={22} />
        <strong>By hand, with location</strong>
        <span className="small muted">
          Each person signs in and presses Check in on their own phone or computer. Their location is recorded
          if the device offers it. Quick to start, but it only proves a phone was somewhere — not who held it.
        </span>
        <span className="small att-method-meta">No hardware needed</span>
      </button>
    </div>
  );
}

/** Asked once, in place of the check-in button, before this shop has marked anybody. */
function MethodChooser({ me }: { me: Me }) {
  const { set, busy } = useSetMethod();
  return (
    <section className="card card-body">
      <h3 style={{ margin: 0 }}>How does this shop mark attendance?</h3>
      <p className="small muted" style={{ margin: '4px 0 14px' }}>
        Asked once. You can change it later from this page, and nothing already recorded is affected.
      </p>
      <MethodCards me={me} busy={busy} onPick={set} />
      {busy && <p className="small muted" style={{ margin: '10px 0 0' }}><Loader2 size={14} className="spin" /> Saving…</p>}
    </section>
  );
}

/** The same question again, for a shop that is changing its mind. */
function MethodModal({ me, onClose }: { me: Me; onClose: () => void }) {
  const { set, busy } = useSetMethod();
  return (
    <Modal open onClose={onClose} title="How does this shop mark attendance?"
      footer={<button className="btn btn-secondary" onClick={onClose}>Cancel</button>}>
      <MethodCards me={me} busy={busy} onPick={(m) => void set(m).then(onClose)} />
    </Modal>
  );
}

function MyAttendance({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const lastIn = [...me.marks].reverse().find((m) => m.kind === 'in');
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
          {me.needs.fingerprint && (
            <li style={me.enrolled ? undefined : { color: 'var(--amber-700)' }}>
              <Fingerprint size={14} /> Your fingerprint on the shop’s scanner
              {me.enrolled ? '' : ' — register it first under “My fingerprint”'}
            </li>
          )}
          <li><MapPin size={14} /> Your location{me.branch?.located ? ` (within ${me.branch.radiusM} m of ${me.branch.name})` : ''}</li>
        </ul>
        {me.marks.length > 0 && (
          <ul className="att-marks">
            {me.marks.map((m) => (
              <li key={m.id}>
                <span className={`att-kind ${m.kind}`}>{m.kind === 'in' ? 'In' : 'Out'}</span>
                <strong>{istTime(m.at)}</strong>
                <span className="small muted">{methodLabel(m)}{m.distanceM !== null ? ` · ${m.distanceM} m from shop` : ''}</span>
                {m.outside && <Badge tone="amber">Away from shop</Badge>}
                {m.late && <Badge tone="gray">Sent later</Badge>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <WaitingPunches />
      {open && <CheckModal me={me} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Check in / out: the location starts on its own, and the shop's fingerprint reader is offered if one is there. */
function CheckModal({ me, onClose }: { me: Me; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const shopId = useShopUser().shop.id;
  const kind = me.state === 'in' ? 'out' : 'in';
  const [fix, setFix] = useState<Fix | null>(null);
  const [geoErr, setGeoErr] = useState('');
  const [scan, setScan] = useState<Reading | null>(null);
  const [busy, setBusy] = useState(false);
  const locate = () => { setGeoErr(''); setFix(null); getPosition(20000, 0).then(setFix).catch((e: Error) => setGeoErr(e.message)); };
  useEffect(locate, []);
  // Location is wanted at every check-in, but it must never be a dead end: a blocked or missing fix lets the
  // punch through with the reason written on it, which the owner sees on the register. Nobody is kept standing
  // at the door arguing with a browser permission.
  const locationReady = !!fix || !!geoErr;
  // Where the owner has turned the fingerprint on, the button stays off until a finger has actually been read on
  // the scanner. The server refuses such a punch anyway; this is so nobody presses a button that cannot work.
  const ready = locationReady && (!me.needs.fingerprint || !!scan);
  const submit = async () => {
    setBusy(true);
    const madeAt = new Date();
    // Its own ref, made before the send: if the reply is lost we send the very same punch again, and the server
    // saves it once.
    const ref = newPunchRef();
    const body = {
      kind, lat: fix?.lat, lng: fix?.lng, accuracy: fix?.accuracy ?? 0,
      noLocation: fix ? undefined : (geoErr || 'This device couldn’t give a location'),
      rd: scan ?? undefined,
    };
    try {
      await api.post('/shop/attendance/mark', { ...body, clientRef: ref, madeAt: madeAt.toISOString() });
      toast('success', kind === 'in' ? 'Checked in' : 'Checked out', istTime(madeAt));
      await qc.invalidateQueries({ queryKey: ['attendance'] });
      onClose();
    } catch (e) {
      // No internet, or it dropped mid-send. Keep the punch on this phone with the time it was made at and send it
      // when the connection returns, rather than making someone stand at the gate waiting for a signal.
      // The signed reading is kept with it. The server checks that signature in full when the punch finally
      // arrives and only allows its age to match how long the device waited, so a shop that requires a
      // fingerprint still gets its held punches — marked as sent late, as they always were.
      if (isNetworkError(e)) {
        await holdPunch({
          ref, where: 'me', shopId, who: 'me', kind, madeAt: madeAt.toISOString(),
          body: { ...body },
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
          {busy ? <Loader2 size={15} className="spin" /> : <CheckCircle2 size={15} />} {kind === 'in' ? 'Check in' : 'Check out'}
        </button>
      </>}>
      <div className={`att-step${geoErr ? ' warn' : ''}`}>
        <LocateFixed size={16} />
        {fix ? <span>Location found <span className="muted small">(±{fix.accuracy} m)</span></span>
          : geoErr ? (
            <span>
              <span style={{ color: 'var(--danger)' }}>{geoErr}</span>
              <span className="small muted" style={{ display: 'block', marginTop: 6 }}>You can still {kind === 'in' ? 'check in' : 'check out'} — the owner sees on the register that there was no location.</span>
              <span className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-secondary btn-sm" onClick={locate}><LocateFixed size={14} /> Try again</button>
              </span>
            </span>
          ) : <span className="muted"><Loader2 size={14} className="spin" /> Finding your location…</span>}
      </div>
      <RdStep scan={scan} onScan={setScan} needed={me.needs.fingerprint} enrolled={me.enrolled} />
    </Modal>
  );
}

/**
 * A UIDAI registered fingerprint scanner (Mantra MFS100 / MFS110 and the like) plugged into this computer. It is offered when
 * one is found, and takes the place of the device's own fingerprint or face unlock on PCs that have none.
 */
function RdStep({ scan, onScan, needed, enrolled = true }: { scan: Reading | null; onScan: (c: Reading) => void; needed: boolean; enrolled?: boolean }) {
  const [dev, setDev] = useState<RdDevice | null | undefined>(undefined);
  /*
   * Two services can read a finger on this computer: our own bridge, which signs what it reads once the computer
   * is paired, and the vendor's RD Service, which cannot sign anything. The bridge is asked first, because a
   * signed reading is the only kind the server will accept where the owner has made the fingerprint compulsory.
   */
  const [bridge, setBridge] = useState<{ model: string; paired: boolean } | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void (async () => {
      const p = await probeScanner();
      if (p.state === 'ready' && p.service === 'corpus360') {
        setBridge({ model: [p.make, p.model].filter(Boolean).join(' ') || 'Fingerprint scanner', paired: await bridgePaired() });
        setDev(null);
        return;
      }
      setBridge(null);
      setDev(await rdAvailable());
    })();
  }, []);
  // The finger is required here, so a missing reader or an unregistered finger has to be said out loud rather
  // than leaving the person pressing a button that will be refused.
  if (needed && !enrolled) {
    return (
      <div className="att-step warn" style={{ flexWrap: 'wrap' }}>
        <Fingerprint size={16} />
        <span>
          <strong>Register your fingerprint first.</strong>
          <span className="small muted" style={{ display: 'block', marginTop: 4 }}>
            This business checks people in on its fingerprint scanner. Open the <strong>My fingerprint</strong> tab to
            register yours, or ask the owner to mark you in by hand today.
          </span>
        </span>
      </div>
    );
  }
  if ((dev === undefined || bridge === undefined) && needed) return <div className="att-step"><ScanLine size={16} /><span className="muted"><Loader2 size={14} className="spin" /> Looking for the fingerprint scanner…</span></div>;
  if (dev === null && bridge === null && needed) {
    return (
      <div className="att-step warn" style={{ flexWrap: 'wrap' }}>
        <ScanLine size={16} />
        <span>
          <strong>No fingerprint scanner found on this device.</strong>
          <span className="small muted" style={{ display: 'block', marginTop: 4 }}>
            Check in at the computer or tablet the shop’s reader is plugged into. If the reader is broken, the owner
            can mark you in by hand from <strong>Team today</strong>.
          </span>
        </span>
      </div>
    );
  }
  if (!bridge && (dev === undefined || dev === null)) return null;
  const model = bridge ? bridge.model : dev!.model;
  const go = async () => {
    setBusy(true); setErr('');
    try {
      // A signed reading if this computer can give one; otherwise the plain reading, which is saved and shown
      // as unverified rather than passed off as proof.
      const signed = bridge ? await bridgeCapture() : null;
      onScan(signed ?? await rdCapture());
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className={`att-step${scan ? '' : needed ? ' warn' : ''}`} style={{ flexWrap: 'wrap' }}>
      <ScanLine size={16} />
      {scan ? (
        <span>
          Finger read on <strong>{scan.model}</strong>{scan.quality ? <span className="muted small"> · quality {scan.quality}</span> : null}
          {!('sig' in scan) && needed ? <span className="small" style={{ display: 'block', color: 'var(--danger)', marginTop: 4 }}>This reading isn’t signed, so it can’t be accepted. Ask the owner to pair this computer in Attendance → Thumb scanner.</span> : null}
        </span>
      ) : (
        <span>
          <strong>{model}</strong> is connected. {needed ? 'Place your finger on it to check in.' : 'You can confirm with it instead of this device’s own fingerprint.'}
          {bridge && !bridge.paired && needed ? <span className="small muted" style={{ display: 'block', marginTop: 4 }}>This computer isn’t paired yet, so its readings can’t be accepted. The owner pairs it once in <strong>Attendance → Thumb scanner</strong>.</span> : null}
          {' '}<button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void go()}>{busy ? <Loader2 size={14} className="spin" /> : <Fingerprint size={14} />} {busy ? 'Reading…' : 'Scan finger'}</button>
          {err && <span className="small" style={{ display: 'block', color: 'var(--danger)', marginTop: 4 }}>{err}</span>}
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
                        {m.kind === 'in' ? 'In' : 'Out'} {istTime(m.at)}: {methodLabel(m)}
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

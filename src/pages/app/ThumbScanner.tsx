import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Fingerprint, Loader2, MessageSquareText, MonitorSmartphone, Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/api/client';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Badge, EmptyState, Field, Modal, Toggle } from '@/components/ui';
import { PUBLIC_ORIGIN } from '@/lib/platform';

type Kiosk = { id: string; label: string; branch: string | null; createdAt: string; lastSeenAt: string | null };
type Thumb = { id: string; userId: string; name: string; scannerId: string; finger: string; hasTemplate: boolean };
type Staff = { id: string; name: string; role: string; active: boolean };
type SmsSet = { on: boolean; to: string; available: boolean; sendsTo: string };
const ago = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'Never');

/**
 * Attendance → Thumb scanner. Everyone gets this tab, because registering a finger is something each person does
 * for themselves. Whoever manages attendance sees the whole thing — kiosks, the shop's register of fingers and the
 * punch SMS switch — and everybody else sees their own fingers and can add or remove them.
 */
export function ThumbScanner({ canManage }: { canManage: boolean }) {
  return canManage ? <ScannerAdmin /> : <MyFinger />;
}

/** Register my own finger: the one thing every signed-in person can do here, whatever their role. */
function MyFinger() {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const myId = me?.kind === 'user' ? me.user.id : '';
  const myName = me?.kind === 'user' ? me.user.name : '';
  const thumbs = useQuery({ queryKey: ['attendance', 'thumbs'], queryFn: () => api.get<Thumb[]>('/shop/attendance/thumbs') });
  const [add, setAdd] = useState<{ scannerId: string; finger: string; mode: 'id' | 'kiosk' } | null>(null);
  const [code, setCode] = useState<{ code: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['attendance'] });
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast('error', e instanceof ApiError ? e.message : (e as Error).message); } finally { setBusy(false); } };
  const save = () => run(async () => {
    if (!add) return;
    if (add.mode === 'kiosk') {
      const r = await api.post<{ code: string; name: string }>('/shop/attendance/thumbs/enrol-code', { userId: myId, finger: add.finger });
      setAdd(null); setCode(r);
    } else {
      await api.post('/shop/attendance/thumbs', { userId: myId, scannerId: add.scannerId, finger: add.finger });
      setAdd(null); toast('success', 'Your finger is registered'); await refresh();
    }
  });
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card card-body">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div><h3 style={{ margin: 0 }}><Fingerprint size={18} /> My fingerprint</h3>
            <p className="small muted" style={{ margin: '4px 0 0' }}>Register your finger once and you can punch in and out at the shop’s thumb scanner — no phone, no password. You can add up to a few fingers and remove them yourself.</p></div>
          <button className="btn btn-primary btn-sm" disabled={!myId} onClick={() => setAdd({ scannerId: '', finger: 'Right thumb', mode: 'kiosk' })}><Plus size={15} /> Register my finger</button>
        </div>
        {thumbs.data?.length ? (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="table"><thead><tr><th>Finger</th><th>Where it is stored</th><th /></tr></thead>
              <tbody>{thumbs.data.map((t) => (
                <tr key={t.id}><td className="strong">{t.finger || 'Thumb'}</td><td className="mono">{t.hasTemplate ? 'Stored on kiosk' : t.scannerId}</td>
                  <td className="num"><button className="icon-btn" title="Remove" disabled={busy} onClick={() => void run(async () => { await api.del(`/shop/attendance/thumbs/${t.id}`); await refresh(); toast('info', 'Finger removed'); })}><Trash2 size={15} /></button></td></tr>
              ))}</tbody></table>
          </div>
        ) : <EmptyState icon={Fingerprint} title="No finger registered yet" text="Register a finger to punch in at the shop’s thumb scanner." />}
      </section>

      <Modal open={!!add} onClose={() => setAdd(null)} title="Register my finger"
        footer={<><button className="btn btn-secondary" onClick={() => setAdd(null)}>Cancel</button><button className="btn btn-primary" disabled={busy || (add?.mode === 'id' && !add.scannerId.trim())} onClick={save}>{busy && <Loader2 size={15} className="spin" />} {add?.mode === 'kiosk' ? 'Get my code' : 'Link my finger'}</button></>}>
        {add && (
          <div className="stack" style={{ gap: 12 }}>
            <Field label="Finger"><select className="select" value={add.finger} onChange={(e) => setAdd({ ...add, finger: e.target.value })}>{['Right thumb', 'Left thumb', 'Right index', 'Left index'].map((f) => <option key={f}>{f}</option>)}</select></Field>
            <div className="segmented">
              <button type="button" className={add.mode === 'kiosk' ? 'active' : ''} onClick={() => setAdd({ ...add, mode: 'kiosk' })}>Register on the kiosk</button>
              <button type="button" className={add.mode === 'id' ? 'active' : ''} onClick={() => setAdd({ ...add, mode: 'id' })}>I have the scanner’s ID</button>
            </div>
            {add.mode === 'id'
              ? <Field label="Scanner ID" hint="The number your scanner gave this finger when you saved it on the scanner"><input className="input mono" value={add.scannerId} onChange={(e) => setAdd({ ...add, scannerId: e.target.value.trim() })} placeholder="e.g. 7" /></Field>
              : <p className="small muted" style={{ margin: 0 }}>You’ll get a 6-digit code. At the kiosk tap <strong>Register a thumb</strong>, type the code, then place your finger on the scanner.</p>}
          </div>
        )}
      </Modal>

      <Modal open={!!code} onClose={() => { setCode(null); void refresh(); }} title={`Your code${myName ? `, ${myName}` : ''}`} subtitle="Valid for 15 minutes, once."
        footer={<button className="btn btn-primary" onClick={() => { setCode(null); void refresh(); }}>Done</button>}>
        <div style={{ fontSize: 40, fontWeight: 700, letterSpacing: 10, textAlign: 'center', padding: 10 }} className="mono">{code?.code}</div>
        <p className="small muted">At the kiosk: tap <strong>Register a thumb</strong> → type this code → place your finger on the scanner.</p>
      </Modal>
    </div>
  );
}

/** Kiosks (tablet / PC with the USB scanner), the shop's register of fingers, and the punch SMS switch. */
function ScannerAdmin() {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const isOwner = me?.kind === 'user' && me.user.role === 'Owner';
  const kiosks = useQuery({ queryKey: ['attendance', 'kiosks'], queryFn: () => api.get<Kiosk[]>('/shop/attendance/kiosks') });
  const thumbs = useQuery({ queryKey: ['attendance', 'thumbs'], queryFn: () => api.get<Thumb[]>('/shop/attendance/thumbs') });
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => api.get<Staff[]>('/shop/staff') });
  const sms = useQuery({ queryKey: ['attendance', 'sms'], queryFn: () => api.get<SmsSet>('/shop/attendance/sms') });
  const [newKiosk, setNewKiosk] = useState<{ label: string } | null>(null);
  const [link, setLink] = useState('');
  const [add, setAdd] = useState<{ userId: string; scannerId: string; finger: string; mode: 'id' | 'kiosk' } | null>(null);
  const [code, setCode] = useState<{ code: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [smsTo, setSmsTo] = useState<string | null>(null);
  const people = (staff.data ?? []).filter((s) => s.active && !('linked' in s));
  const refresh = () => qc.invalidateQueries({ queryKey: ['attendance'] });
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast('error', e instanceof ApiError ? e.message : (e as Error).message); } finally { setBusy(false); } };

  const makeKiosk = () => run(async () => {
    const r = await api.post<{ key: string }>('/shop/attendance/kiosks', { label: newKiosk!.label });
    setNewKiosk(null); setLink(`${PUBLIC_ORIGIN}/kiosk#k=${r.key}`); await refresh();
  });
  const saveThumb = () => run(async () => {
    if (!add) return;
    if (add.mode === 'kiosk') {
      const r = await api.post<{ code: string; name: string }>('/shop/attendance/thumbs/enrol-code', { userId: add.userId, finger: add.finger });
      setAdd(null); setCode(r);
    } else {
      await api.post('/shop/attendance/thumbs', { userId: add.userId, scannerId: add.scannerId, finger: add.finger });
      setAdd(null); toast('success', 'Thumb linked'); await refresh();
    }
  });
  const saveSms = (on: boolean, to = sms.data?.to ?? '') => run(async () => {
    await api.put('/shop/attendance/sms', { on, to }); setSmsTo(null); await refresh();
    toast('success', on ? 'Punch SMS on' : 'Punch SMS off');
  });

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card card-body">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div><h3 style={{ margin: 0 }}><MonitorSmartphone size={18} /> Kiosks</h3>
            <p className="small muted" style={{ margin: '4px 0 0' }}>A tablet or PC by the door with the USB / Type-C thumb scanner plugged in. Staff place their thumb to punch in or out; no phone or password needed.</p></div>
          <button className="btn btn-primary btn-sm" onClick={() => setNewKiosk({ label: '' })}><Plus size={15} /> Add kiosk</button>
        </div>
        <div className="stack" style={{ gap: 8, marginTop: 12 }}>
          {(kiosks.data ?? []).map((k) => (
            <div key={k.id} className="row between small" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span><strong>{k.label}</strong>{k.branch ? ` · ${k.branch}` : ''} <span className="muted">· last used {ago(k.lastSeenAt)}</span></span>
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run(async () => { await api.del(`/shop/attendance/kiosks/${k.id}`); await refresh(); toast('info', `${k.label} removed`, 'That device can’t mark attendance any more.'); })}><Trash2 size={14} /> Remove</button>
            </div>
          ))}
          {kiosks.data?.length === 0 && <span className="small muted">No kiosk yet.</span>}
        </div>
      </section>

      <section className="card card-body">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div><h3 style={{ margin: 0 }}><Fingerprint size={18} /> Whose thumb is whose</h3>
            <p className="small muted" style={{ margin: '4px 0 0' }}>Register each person’s thumb once. Scanners that store fingers themselves show an ID for each one: link it here. Others register the thumb on the kiosk with a one-time code.</p></div>
          <button className="btn btn-primary btn-sm" disabled={!people.length} onClick={() => setAdd({ userId: people[0]?.id ?? '', scannerId: '', finger: 'Right thumb', mode: 'kiosk' })}><Plus size={15} /> Register a thumb</button>
        </div>
        {thumbs.data?.length ? (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="table"><thead><tr><th>Staff</th><th>Finger</th><th>Scanner ID</th><th /></tr></thead>
              <tbody>{thumbs.data.map((t) => (
                <tr key={t.id}><td>{t.name}</td><td className="muted">{t.finger || '—'}</td><td className="mono">{t.hasTemplate ? 'Stored on kiosk' : t.scannerId}</td>
                  <td className="num"><button className="icon-btn" title="Remove" disabled={busy} onClick={() => void run(async () => { await api.del(`/shop/attendance/thumbs/${t.id}`); await refresh(); })}><Trash2 size={15} /></button></td></tr>
              ))}</tbody></table>
          </div>
        ) : <EmptyState icon={Fingerprint} title="No thumbs registered" text="Register each staff member’s thumb to use the scanner." />}
      </section>

      <section className="card card-body">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div><h3 style={{ margin: 0 }}><MessageSquareText size={18} /> SMS me when staff punch in or out</h3>
            <p className="small muted" style={{ margin: '4px 0 0' }}>Every punch (thumb scanner, phone check-in or marked by hand) sends an SMS like “Vignesh punched IN at 09:05 AM”. Counts toward your daily SMS limit.</p></div>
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

      <Modal open={!!newKiosk} onClose={() => setNewKiosk(null)} title="Add a kiosk" subtitle="Name the tablet or PC where the thumb scanner is plugged in."
        footer={<><button className="btn btn-secondary" onClick={() => setNewKiosk(null)}>Cancel</button><button className="btn btn-primary" disabled={busy || !newKiosk?.label.trim()} onClick={makeKiosk}>{busy && <Loader2 size={15} className="spin" />} Create kiosk link</button></>}>
        <Field label="Name"><input className="input" autoFocus value={newKiosk?.label ?? ''} onChange={(e) => setNewKiosk({ label: e.target.value })} placeholder="e.g. Front door tablet" /></Field>
      </Modal>

      <Modal open={!!link} onClose={() => setLink('')} title="Open this link on the kiosk" subtitle="Open it once in Chrome on the tablet or PC with the scanner. It stays set up there. Anyone with this link can mark attendance on that device, so share it only with yourself."
        footer={<button className="btn btn-primary" onClick={() => { void navigator.clipboard?.writeText(link); toast('success', 'Link copied'); }}><Copy size={15} /> Copy link</button>}>
        <div className="mono small" style={{ wordBreak: 'break-all', background: 'var(--ink-50)', padding: 12, borderRadius: 10 }}>{link}</div>
        <p className="small muted">Tip: on the kiosk, tap the full-screen button at the bottom right. This link is shown only now; if you lose it, remove the kiosk and add it again.</p>
      </Modal>

      <Modal open={!!add} onClose={() => setAdd(null)} title="Register a thumb"
        footer={<><button className="btn btn-secondary" onClick={() => setAdd(null)}>Cancel</button><button className="btn btn-primary" disabled={busy || !add?.userId || (add.mode === 'id' && !add.scannerId.trim())} onClick={saveThumb}>{busy && <Loader2 size={15} className="spin" />} {add?.mode === 'kiosk' ? 'Get code for the kiosk' : 'Link thumb'}</button></>}>
        {add && (
          <div className="stack" style={{ gap: 12 }}>
            <Field label="Staff member"><select className="select" value={add.userId} onChange={(e) => setAdd({ ...add, userId: e.target.value })}>{people.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.role}</option>)}</select></Field>
            <Field label="Finger"><select className="select" value={add.finger} onChange={(e) => setAdd({ ...add, finger: e.target.value })}>{['Right thumb', 'Left thumb', 'Right index', 'Left index'].map((f) => <option key={f}>{f}</option>)}</select></Field>
            <div className="segmented">
              <button type="button" className={add.mode === 'kiosk' ? 'active' : ''} onClick={() => setAdd({ ...add, mode: 'kiosk' })}>Register on the kiosk</button>
              <button type="button" className={add.mode === 'id' ? 'active' : ''} onClick={() => setAdd({ ...add, mode: 'id' })}>I have the scanner’s ID</button>
            </div>
            {add.mode === 'id'
              ? <Field label="Scanner ID" hint="The number your scanner gave this finger when you saved it on the scanner"><input className="input mono" value={add.scannerId} onChange={(e) => setAdd({ ...add, scannerId: e.target.value.trim() })} placeholder="e.g. 7" /></Field>
              : <p className="small muted" style={{ margin: 0 }}>You’ll get a 6-digit code. On the kiosk tap <strong>Register a thumb</strong>, type the code, and the person places their thumb on the scanner.</p>}
          </div>
        )}
      </Modal>

      <Modal open={!!code} onClose={() => { setCode(null); void refresh(); }} title={`Code for ${code?.name ?? ''}`} subtitle="Valid for 15 minutes, once."
        footer={<button className="btn btn-primary" onClick={() => { setCode(null); void refresh(); }}>Done</button>}>
        <div style={{ fontSize: 40, fontWeight: 700, letterSpacing: 10, textAlign: 'center', padding: 10 }} className="mono">{code?.code}</div>
        <p className="small muted">On the kiosk: tap <strong>Register a thumb</strong> → type this code → {code?.name} places their thumb on the scanner.</p>
      </Modal>
    </div>
  );
}

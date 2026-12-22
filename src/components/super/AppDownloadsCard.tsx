import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Fingerprint, Loader2, Smartphone, Trash2, Upload, MonitorDown } from 'lucide-react';
import { api } from '@/api/client';
import { Badge, Field } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import type { AppsInfo } from '@/components/AppDownloads';
import { WINDOWS_DOWNLOAD } from '@/lib/platform';

const readBase64 = (f: File) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
  r.onerror = () => rej(r.error); r.readAsDataURL(f);
});

/**
 * Super admin → Configuration → Apps on the website. The Windows installer is built with the server. The Android app:
 * upload each new .apk here (it is kept in the database, so server updates never lose it) and, once the app is live
 * on Google Play, paste its link: the website then sends Android phones to the Play Store.
 */
export function AppDownloadsCard() {
  const q = useQuery({ queryKey: ['platform', 'app-downloads'], queryFn: () => api.get<AppsInfo>('/platform/app-downloads') });
  const qc = useQueryClient();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState('');
  const [play, setPlay] = useState<string | null>(null);
  const a = q.data?.android;
  const save = async (what: string, body: Record<string, unknown>, ok: string, which: 'android' | 'bridge' | 'driver' | 'scanner-photo' = 'android') => {
    setBusy(what);
    try {
      await api.put(`/platform/app-downloads/${which}`, body);
      await qc.invalidateQueries({ queryKey: ['platform', 'app-downloads'] });
      qc.invalidateQueries({ queryKey: ['public', 'apps'] });
      // The home page reads the same thing, so a new photo shows there without a reload.
      qc.invalidateQueries({ queryKey: ['public-apps'] });
      toast('success', ok);
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(''); }
  };
  const b = q.data?.bridge;
  const d = q.data?.driver;
  const [driverLink, setDriverLink] = useState<string | null>(null);
  const bridgeRef = useRef<HTMLInputElement>(null);
  const driverRef = useRef<HTMLInputElement>(null);
  const photoRefs = useRef<Record<number, HTMLInputElement | null>>({});
  /** A caption is asked for once, when the photo goes up: the home page prints it under the picture. */
  const uploadPhoto = async (slot: number, f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return toast('error', 'Choose a JPEG, PNG or WebP photo');
    if (f.size > 2_500_000) return toast('error', 'That photo is over 2.5 MB', 'Export it smaller, or save it as JPEG.');
    const caption = window.prompt('A short caption for this photo (optional), e.g. “Mantra MFS100 on the shop counter”', '') ?? '';
    await save(`photo-${slot}`, { slot, fileBase64: await readBase64(f), fileName: f.name, caption }, 'Photo is on the home page', 'scanner-photo');
    const el = photoRefs.current[slot]; if (el) el.value = '';
  };
  /*
   * Mantra's own driver, where we are allowed to hand it out. A shop that has to go and find it on the maker's
   * site is a shop that gives up halfway, so serving the file ourselves is always the better of the two — the
   * link below stays as the fallback for when we may not.
   */
  const uploadDriver = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.(exe|zip)$/i.test(f.name)) return toast('error', 'Choose the driver .exe or the .zip Mantra gives you');
    await save('driver-upload', { fileBase64: await readBase64(f), fileName: f.name }, `${f.name} is now served from the website`, 'driver');
    if (driverRef.current) driverRef.current.value = '';
  };
  /*
   * The fingerprint bridge is built on a Windows machine by GitHub Actions, not with the server, so it cannot
   * ride along in the server image the way the desktop app does. It is uploaded here, and shops are offered it
   * from Attendance -> Thumb scanner the moment their computer turns out not to have it.
   */
  const uploadBridge = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.exe$/i.test(f.name)) return toast('error', 'Choose the .exe file', 'Unzip the artifact first: GitHub gives it to you as a .zip.');
    await save('bridge-upload', { fileBase64: await readBase64(f), fileName: f.name }, `${f.name} is now on the website`, 'bridge');
    if (bridgeRef.current) bridgeRef.current.value = '';
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.apk$/i.test(f.name)) return toast('error', 'Choose the .apk file', 'The .aab file is for the Play Console; phones install the .apk.');
    await save('upload', { fileBase64: await readBase64(f), fileName: f.name }, `${f.name} is now on the website`);
    if (fileRef.current) fileRef.current.value = '';
  };
  return (
    <section className="card">
      <div className="card-header">
        <div className="row" style={{ gap: 14 }}>
          <span className="stat-icon tone-sage"><Smartphone size={19} /></span>
          <div>
            <h3>Apps on the website</h3>
            <p>“Download for Windows” and “Get the Android app” on the home page and in every shop’s account menu.</p>
          </div>
        </div>
        {a && <Badge tone={a.playUrl || a.apk ? 'green' : 'amber'}>{a.playUrl ? 'Android: Play Store' : a.apk ? `Android ${a.apk.version || 'app'}` : 'Android: not added'}</Badge>}
      </div>
      <div className="card-body stack" style={{ gap: 14 }}>
        <div className="small"><MonitorDown size={14} style={{ verticalAlign: -2 }} /> <strong>Windows:</strong> built with every server update, nothing to do. <a href={WINDOWS_DOWNLOAD} download>Download to check</a></div>
        <div className="small">
          <Smartphone size={14} style={{ verticalAlign: -2 }} /> <strong>Android app file:</strong>{' '}
          {a?.apk ? <>Corpus360 Lite {a.apk.version} · {(a.apk.bytes / 1_048_576).toFixed(1)} MB · <a href={a.apk.url} download>download to check</a></> : <span className="muted">none yet. Upload the signed .apk so visitors can install it.</span>}
        </div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <input ref={fileRef} type="file" accept=".apk,application/vnd.android.package-archive" hidden onChange={(e) => void upload(e.target.files?.[0])} />
          <button className="btn btn-secondary" disabled={!!busy} onClick={() => fileRef.current?.click()}>{busy === 'upload' ? <Loader2 size={15} className="spin" /> : <Upload size={15} />} {a?.apk ? 'Upload a new version (.apk)' : 'Upload the app (.apk)'}</button>
          {a?.apk && <button className="btn btn-ghost" disabled={!!busy} onClick={() => window.confirm('Take the Android app file off the website?') && void save('remove', { removeFile: true }, 'Android app file removed')}><Trash2 size={15} /> Remove file</button>}
        </div>
        <div className="small" style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
          <Fingerprint size={14} style={{ verticalAlign: -2 }} /> <strong>Fingerprint setup (Windows):</strong>{' '}
          {b
            ? <>{b.version || 'build'} · {(b.bytes / 1_048_576).toFixed(1)} MB · <a href={b.url} download>download to check</a></>
            : <span className="muted">none yet. Shops cannot use a thumb scanner until this is published.</span>}
          <div className="muted" style={{ marginTop: 4 }}>
            Built by GitHub Actions → <em>Fingerprint bridge</em> → Artifacts. Unzip it and upload the .exe here.
          </div>
        </div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <input ref={bridgeRef} type="file" accept=".exe,application/octet-stream" hidden onChange={(e) => void uploadBridge(e.target.files?.[0])} />
          <button className="btn btn-secondary" disabled={!!busy} onClick={() => bridgeRef.current?.click()}>{busy === 'bridge-upload' ? <Loader2 size={15} className="spin" /> : <Upload size={15} />} {b ? 'Upload a new fingerprint setup (.exe)' : 'Upload the fingerprint setup (.exe)'}</button>
          {b && <button className="btn btn-ghost" disabled={!!busy} onClick={() => window.confirm('Take the fingerprint setup off the website? Shops will not be able to set up a thumb scanner until it is back.') && void save('bridge-remove', { removeFile: true }, 'Fingerprint setup removed', 'bridge')}><Trash2 size={15} /> Remove</button>}
        </div>
        {/* Mantra moved their driver download once and left our button on a 404. The address lives here now, so
            it can be put right in a minute without waiting for a release. */}
        <div className="small" style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
          <Fingerprint size={14} style={{ verticalAlign: -2 }} /> <strong>Scanner driver (Mantra MFS100):</strong>{' '}
          {d
            ? d.hosted
              ? <>a file we serve · {(d.bytes / 1_048_576).toFixed(1)} MB · <a href={d.url} download>download to check</a></>
              : <><a href={d.url} target="_blank" rel="noreferrer">{d.url}</a> — open it now and then to be sure it still works.</>
            : <span className="muted">not set. Shops are told to ask support, rather than being sent to a page that may have moved.</span>}
        </div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <input ref={driverRef} type="file" accept=".exe,.zip" hidden onChange={(e) => void uploadDriver(e.target.files?.[0])} />
          <button className="btn btn-secondary" disabled={!!busy} onClick={() => driverRef.current?.click()}>
            {busy === 'driver-upload' ? <Loader2 size={15} className="spin" /> : <Upload size={15} />} {d?.hosted ? 'Upload a new driver (.exe or .zip)' : 'Upload the driver (.exe or .zip)'}
          </button>
          {d?.hosted && <button className="btn btn-ghost" disabled={!!busy} onClick={() => window.confirm('Take the driver off the website? Shops will be sent to Mantra’s page instead, if one is set.') && void save('driver-remove', { removeFile: true }, 'Driver removed', 'driver')}><Trash2 size={15} /> Remove</button>}
        </div>

        {/*
          Photographs of the scanner for the home page. A drawing tells a shopkeeper nothing about what will
          arrive in the box; until a photograph is here the site shows its illustration and says so, rather
          than a stock picture of hardware that is not ours.
        */}
        <div className="divider" />
        <div className="small strong">Photos of the fingerprint scanner (home page)</div>
        <div className="small muted">
          Three slots. The first is the big picture; the other two sit beside it. Photograph the device you
          recommend — on its own, in a hand, and plugged into a PC. JPEG, PNG or WebP, up to 2.5&nbsp;MB.
        </div>
        <div className="row" style={{ gap: 14, flexWrap: 'wrap', marginTop: 4 }}>
          {[1, 2, 3].map((slot) => {
            const photo = (q.data?.scannerPhotos ?? []).find((x) => x.slot === slot);
            return (
              <div key={slot} className="stack" style={{ gap: 6, width: 180 }}>
                <div style={{ height: 120, borderRadius: 10, border: '1px dashed var(--ink-200,#d4d7db)', display: 'grid', placeItems: 'center', overflow: 'hidden', background: 'var(--ink-50,#f6f7f8)' }}>
                  {photo
                    ? <img src={photo.url} alt={photo.caption || `Scanner photo ${slot}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : <span className="small muted">Photo {slot}</span>}
                </div>
                <input ref={(el) => { photoRefs.current[slot] = el; }} type="file" accept="image/jpeg,image/png,image/webp" hidden
                  onChange={(e) => void uploadPhoto(slot, e.target.files?.[0])} />
                <button className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => photoRefs.current[slot]?.click()}>
                  {busy === `photo-${slot}` ? <Loader2 size={14} className="spin" /> : <Upload size={14} />} {photo ? 'Replace' : 'Upload'}
                </button>
                {photo && <button className="btn btn-ghost btn-sm" disabled={!!busy}
                  onClick={() => window.confirm(`Remove photo ${slot} from the home page?`) && void save(`photo-${slot}`, { slot, removeFile: true }, 'Photo removed', 'scanner-photo')}><Trash2 size={14} /> Remove</button>}
              </div>
            );
          })}
        </div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="Mantra’s driver download page" hint="The driver is Mantra’s to give out, not ours. Paste their current page here and the Attendance setup screen links to it.">
            <input className="input" style={{ width: 420, maxWidth: '100%' }} placeholder="https://…" value={driverLink ?? (d && !d.hosted ? d.url : '')} onChange={(e) => setDriverLink(e.target.value)} />
          </Field>
          <button className="btn btn-secondary" disabled={!!busy || driverLink === null || driverLink === (d && !d.hosted ? d.url : '')}
            onClick={() => void save('driver-link', { linkUrl: (driverLink ?? '').trim() }, (driverLink ?? '').trim() ? 'Driver link saved' : 'Driver link removed', 'driver').then(() => setDriverLink(null))}>
            {busy === 'driver-link' && <Loader2 size={15} className="spin" />} Save link
          </button>
        </div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="Google Play link (once the app is live there)" hint="Android phones then go to the Play Store, which keeps the app updated by itself.">
            <input className="input" style={{ width: 420, maxWidth: '100%' }} placeholder="https://play.google.com/store/apps/details?id=in.corpus360.lite" value={play ?? a?.playUrl ?? ''} onChange={(e) => setPlay(e.target.value)} />
          </Field>
          <button className="btn btn-secondary" disabled={!!busy || play === null || play === (a?.playUrl ?? '')} onClick={() => void save('play', { playUrl: (play ?? '').trim() }, (play ?? '').trim() ? 'Play Store link saved' : 'Play Store link removed').then(() => setPlay(null))}>
            {busy === 'play' && <Loader2 size={15} className="spin" />} Save link
          </button>
        </div>
      </div>
    </section>
  );
}

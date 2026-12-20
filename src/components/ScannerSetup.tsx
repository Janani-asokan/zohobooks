import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Download, Fingerprint, Loader2, RefreshCw, ShieldAlert, Usb, XCircle } from 'lucide-react';
import { api } from '@/api/client';
import { probeScanner, testScan, type ScannerProbe, type ScannerState } from '@/lib/thumbScanner';
import { isNativeApp } from '@/lib/native';
import ScannerGuide from './ScannerGuide';
import { BookOpen } from 'lucide-react';

/**
 * Attendance → Thumb scanner → the setup panel at the top.
 *
 * This screen exists so that nobody has to be told how any of this works. It looks for the scanner the moment it
 * opens, says which one of four things is missing in a sentence, and keeps looking in the background — so when
 * the shop installs what's missing, the screen moves on by itself rather than waiting to be told.
 *
 * A browser cannot reach a USB fingerprint reader, so there is one install, once, per computer. That is not
 * something we can engineer away, and the honest thing is to make it a single download rather than pretend.
 */

interface AppsInfo {
  bridge: { url: string; version: string; bytes: number } | null;
  /** Where the scanner maker's driver comes from: a file we serve, or their own page. Null when neither is set. */
  driver: { url: string; hosted: boolean; version: string; bytes: number } | null;
}

const LOOK_AGAIN_MS = 4000;

/** How a state reads at a glance: what colour, and whether the shop has to do something. */
const TONE: Record<ScannerState, { icon: typeof Usb; tone: 'ok' | 'warn' | 'bad'; title: string }> = {
  ready: { icon: CheckCircle2, tone: 'ok', title: 'Scanner ready' },
  'no-device': { icon: Usb, tone: 'warn', title: 'Plug in the scanner' },
  'no-driver': { icon: Download, tone: 'warn', title: 'One more piece to install' },
  'no-bridge': { icon: Download, tone: 'warn', title: 'Set this computer up once' },
  blocked: { icon: ShieldAlert, tone: 'bad', title: 'Chrome is blocking the scanner' },
};

export default function ScannerSetup({ onReady, onProbe }: { onReady?: (p: ScannerProbe) => void; onProbe?: (p: ScannerProbe) => void }) {
  const [probe, setProbe] = useState<ScannerProbe | null>(null);
  const [testing, setTesting] = useState(false);
  const [guide, setGuide] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const wasReady = useRef(false);

  // Only ever a computer: a scanner plugs into a PC, never into the phone app.
  const phone = isNativeApp();

  const { data: apps } = useQuery({
    queryKey: ['public-apps'],
    queryFn: () => api.get<AppsInfo>('/public/apps'),
    enabled: !phone,
    staleTime: 5 * 60_000,
  });

  const look = useCallback(async () => {
    const p = await probeScanner();
    setProbe(p);
    // Whatever is underneath needs to know too: registering a finger looks completely different when the
    // reader is on this desk than when it isn't.
    onProbe?.(p);
    // Announce the moment it starts working, so whatever is underneath can carry on without being clicked.
    if (p.state === 'ready' && !wasReady.current) { wasReady.current = true; onReady?.(p); }
    if (p.state !== 'ready') wasReady.current = false;
    return p;
  }, [onReady, onProbe]);

  /*
   * Keeps looking while the shop is installing something. The point is that nobody has to come back and press
   * a button: they install the driver, plug the scanner in, and this screen has already moved on.
   */
  useEffect(() => {
    if (phone) return;
    let stop = false;
    let timer = 0;
    const tick = async () => {
      const p = await look().catch(() => null);
      if (stop) return;
      // Once it works there is nothing left to wait for, so the polling stops rather than running all day.
      if (p?.state === 'ready') return;
      timer = window.setTimeout(tick, LOOK_AGAIN_MS);
    };
    void tick();
    return () => { stop = true; window.clearTimeout(timer); };
  }, [look, phone]);

  if (phone) return null;

  const runTest = async () => {
    setTesting(true); setTest(null);
    try { setTest(await testScan()); } finally { setTesting(false); }
  };

  if (!probe) {
    return (
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-body row" style={{ gap: 10, alignItems: 'center' }}>
          <Loader2 size={16} className="spin" /> <span className="muted">Looking for a fingerprint scanner on this computer…</span>
        </div>
      </div>
    );
  }

  const { icon: Icon, tone, title } = TONE[probe.state];

  return (
    <div className="card scanner-setup" style={{ marginBottom: 18 }}>
      <div className="card-body">
        <div className="row ss-row" style={{ gap: 12, alignItems: 'flex-start' }}>
          <Icon size={20} className={`ss-${tone}`} aria-hidden />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 style={{ margin: '0 0 2px', fontSize: 15 }}>{title}</h3>
            <p className="muted small" style={{ margin: 0 }}>{probe.message}</p>

            {probe.state === 'ready' && (probe.model || probe.serial) && (
              <p className="muted small" style={{ margin: '6px 0 0' }}>
                {[probe.make, probe.model].filter(Boolean).join(' ')}
                {probe.serial ? ` · serial ${probe.serial}` : ''}
              </p>
            )}

            {probe.state === 'no-bridge' && (
              <div style={{ marginTop: 12 }}>
                {apps?.bridge ? (
                  <>
                    <a className="btn btn-primary" href={apps.bridge.url} download>
                      <Download size={15} /> Download the setup ({Math.round(apps.bridge.bytes / 1024 / 1024 * 10) / 10} MB)
                    </a>
                    <p className="muted small" style={{ margin: '10px 0 0' }}>
                      Run the file and say <strong>Yes</strong> to Windows. Nothing to choose, and nothing to start
                      afterwards — it comes on with the computer. This page carries on by itself when it is done.
                    </p>
                    <p className="muted small" style={{ margin: '6px 0 0' }}>
                      {/* Said before they meet it, because an unexpected red warning is what makes people give up. */}
                      Windows may say <em>“Windows protected your PC”</em> because the file is new. Click
                      <strong> More info</strong>, then <strong>Run anyway</strong>.
                    </p>
                  </>
                ) : (
                  <p className="muted small" style={{ margin: 0 }}>
                    The setup file hasn’t been published yet. Please contact Corpus360 Lite support.
                  </p>
                )}
              </div>
            )}

            {probe.state === 'no-driver' && (
              <div style={{ marginTop: 12 }}>
                {/* The address is set in Super admin, not written into the page: Mantra moved their download
                    once already and left this button on a 404, which is the worst thing a setup step can do. */}
                {apps?.driver ? (
                  <>
                    <a className="btn btn-primary" href={apps.driver.url} {...(apps.driver.hosted ? { download: true } : { target: '_blank', rel: 'noreferrer' })}>
                      <Download size={15} /> Get the Mantra driver
                      {apps.driver.hosted && apps.driver.bytes ? ` (${Math.round(apps.driver.bytes / 1024 / 1024 * 10) / 10} MB)` : ''}
                    </a>
                    <p className="muted small" style={{ margin: '10px 0 0' }}>
                      {apps.driver.hosted
                        ? <>Run the file and say <strong>Yes</strong> to Windows, then come back to this page.</>
                        : <>This one comes from Mantra, the people who make the scanner — only they are allowed to
                           give it out. Install <strong>MFS100 Driver</strong>, then come back to this page.</>}
                    </p>
                  </>
                ) : (
                  <p className="muted small" style={{ margin: 0 }}>
                    The scanner needs Mantra’s own <strong>MFS100 Driver</strong> for Windows, which only Mantra may
                    give out. Please ask Corpus360 Lite support for the current download — we would rather send you
                    nothing than send you to a page that has moved.
                  </p>
                )}
              </div>
            )}

            {probe.state === 'blocked' && (
              <p className="muted small" style={{ margin: '10px 0 0' }}>
                Chrome asks before a website may reach anything on your own computer. Click the icon at the left of
                the address bar, turn on access to local devices, then reload this page.
              </p>
            )}

            {probe.state === 'ready' && (
              <div style={{ marginTop: 12 }}>
                <button className="btn" onClick={runTest} disabled={testing}>
                  {testing ? <Loader2 size={15} className="spin" /> : <Fingerprint size={15} />}
                  {testing ? ' Place your finger on the scanner…' : ' Test the scanner'}
                </button>
                {test && (
                  <p className={`small ${test.ok ? 'ss-ok' : 'ss-bad'}`} style={{ margin: '10px 0 0' }}>
                    {test.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />} {test.message}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="stack ss-actions" style={{ gap: 6 }}>
            <button className="btn btn-ghost" onClick={() => { setTest(null); void look(); }} title="Look again">
              <RefreshCw size={14} /> Check again
            </button>
            {/* Every state, not only the broken ones: someone setting a second computer up wants the pictures too. */}
            <button className="btn btn-ghost" onClick={() => setGuide(true)}>
              <BookOpen size={14} /> Show me, step by step
            </button>
          </div>
        </div>

        {/* For support, not for the shop: the service's own words, which say more than the sentence above. */}
        {probe.detail && probe.state !== 'ready' && (
          <details style={{ marginTop: 12 }}>
            <summary className="muted small" style={{ cursor: 'pointer' }}>Technical detail</summary>
            <p className="muted small" style={{ margin: '6px 0 0', wordBreak: 'break-word' }}>{probe.detail}</p>
          </details>
        )}
      </div>
      <ScannerGuide open={guide} onClose={() => setGuide(false)} />
    </div>
  );
}

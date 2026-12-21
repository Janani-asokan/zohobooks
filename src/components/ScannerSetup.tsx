import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, CheckCircle2, Circle, Download, Fingerprint, Loader2, RefreshCw, ShieldAlert, Usb, XCircle } from 'lucide-react';
import { api } from '@/api/client';
import { probeScanner, testScan, type ScannerProbe, type ScannerState } from '@/lib/thumbScanner';
import { isNativeApp } from '@/lib/native';
import ScannerGuide from './ScannerGuide';

/**
 * Attendance → Thumb scanner → the setup panel at the top.
 *
 * This screen exists so that nobody has to be told how any of this works. It looks for the scanner the moment it
 * opens, says which one of four things is missing in a sentence, and keeps looking in the background — so when
 * the shop installs what's missing, the screen moves on by itself rather than waiting to be told.
 *
 * A browser cannot reach a USB fingerprint reader, so there is one install, once, per computer. That is not
 * something we can engineer away, and the honest thing is to make it a single download rather than pretend.
 *
 * Why the three steps are always on screen, ticked off as they are met, rather than one instruction at a time:
 * a shop that is told only its next problem has no idea how long the road is, and a shop that meets a problem we
 * did not predict — Chrome refusing to let the page reach this computer, most of all — was left with a red box
 * and no download in sight. Both files are now one click away whatever the page can or cannot see.
 */

interface AppsInfo {
  bridge: { url: string; version: string; bytes: number } | null;
  /** Where the scanner maker's driver comes from: a file we serve, or their own page. Null when neither is set. */
  driver: { url: string; hosted: boolean; version: string; bytes: number } | null;
}

const LOOK_AGAIN_MS = 4000;
const mb = (bytes: number) => (bytes ? ` (${Math.round(bytes / 1024 / 1024 * 10) / 10} MB)` : '');

/** How a state reads at a glance: what colour, and whether the shop has to do something. */
const TONE: Record<ScannerState, { icon: typeof Usb; tone: 'ok' | 'warn' | 'bad'; title: string }> = {
  ready: { icon: CheckCircle2, tone: 'ok', title: 'Scanner ready' },
  'no-device': { icon: Usb, tone: 'warn', title: 'Plug in the scanner' },
  'no-driver': { icon: Download, tone: 'warn', title: 'One more piece to install' },
  'no-bridge': { icon: Download, tone: 'warn', title: 'Set this computer up once' },
  blocked: { icon: ShieldAlert, tone: 'bad', title: 'Chrome is blocking the scanner' },
};

/**
 * What each of the three steps is at this moment: done, to do now, or still to come.
 *
 * `blocked` is the awkward one. Chrome refusing the page access to this computer tells us nothing about what is
 * installed on it, so nothing is claimed either way — both installs are offered, because doing them while Chrome
 * is being sorted out wastes nobody's time.
 */
type StepState = 'done' | 'now' | 'later' | 'unknown';
function steps(state: ScannerState): { service: StepState; driver: StepState; plug: StepState } {
  switch (state) {
    case 'ready': return { service: 'done', driver: 'done', plug: 'done' };
    case 'no-device': return { service: 'done', driver: 'done', plug: 'now' };
    case 'no-driver': return { service: 'done', driver: 'now', plug: 'later' };
    case 'no-bridge': return { service: 'now', driver: 'later', plug: 'later' };
    default: return { service: 'unknown', driver: 'unknown', plug: 'unknown' };
  }
}

function StepMark({ state }: { state: StepState }) {
  if (state === 'done') return <CheckCircle2 size={16} className="ss-ok" aria-label="Done" />;
  return <Circle size={16} className={state === 'now' ? 'ss-warn' : 'muted'} aria-hidden />;
}

export default function ScannerSetup({ onReady, onProbe }: { onReady?: (p: ScannerProbe) => void; onProbe?: (p: ScannerProbe) => void }) {
  const [probe, setProbe] = useState<ScannerProbe | null>(null);
  const [testing, setTesting] = useState(false);
  const [guide, setGuide] = useState<false | number>(false);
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
  const st = steps(probe.state);
  const ready = probe.state === 'ready';

  return (
    <div className="card scanner-setup" style={{ marginBottom: 18 }}>
      <div className="card-body">
        <div className="row ss-row" style={{ gap: 12, alignItems: 'flex-start' }}>
          <Icon size={20} className={`ss-${tone}`} aria-hidden />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 style={{ margin: '0 0 2px', fontSize: 15 }}>{title}</h3>
            <p className="muted small" style={{ margin: 0 }}>{probe.message}</p>

            {ready && (probe.model || probe.serial) && (
              <p className="muted small" style={{ margin: '6px 0 0' }}>
                {[probe.make, probe.model].filter(Boolean).join(' ')}
                {probe.serial ? ` · serial ${probe.serial}` : ''}
              </p>
            )}

            {/* Chrome's own permission, which no download can fix — so it is said first, with its picture. */}
            {probe.state === 'blocked' && (
              <div className="ss-blocked" style={{ marginTop: 10 }}>
                <ol className="ss-chrome small">
                  <li>Click the icon at the <strong>left of the address bar</strong> (a slider or a shield, next to <em>corpus360lite.com</em>).</li>
                  <li>Turn on <strong>Local network devices</strong> (older Chrome says <em>Insecure content</em> or <em>Site settings</em>).</li>
                  <li>Reload this page. Nothing is lost.</li>
                </ol>
                <button className="btn btn-secondary btn-sm" onClick={() => setGuide(0)}>
                  <BookOpen size={14} /> Show me this in pictures
                </button>
              </div>
            )}

            {/* The three things a computer needs, always visible, so the road is never a surprise and the two
                downloads are one click away even when the page cannot see this computer at all. */}
            {!ready && (
              <ol className="ss-steps" style={{ marginTop: 14 }}>
                <li>
                  <StepMark state={st.service} />
                  <div>
                    <strong>Install the Corpus360 Lite fingerprint service</strong>
                    <p className="small muted">One small file, once per computer. It is what lets this page talk to a USB scanner — a website cannot reach one by itself. It starts with Windows afterwards; there is nothing to open.</p>
                    {apps?.bridge ? (
                      <>
                        <a className={`btn ${st.service === 'now' || st.service === 'unknown' ? 'btn-primary' : 'btn-secondary'} btn-sm`} href={apps.bridge.url} download>
                          <Download size={14} /> Download the service{mb(apps.bridge.bytes)}
                        </a>
                        <p className="small muted" style={{ margin: '6px 0 0' }}>
                          {/* Said before they meet it, because an unexpected red warning is what makes people give up. */}
                          Run it and say <strong>Yes</strong> to Windows. If Windows says <em>“Windows protected your PC”</em>, click <strong>More info</strong>, then <strong>Run anyway</strong>.
                        </p>
                      </>
                    ) : (
                      <p className="small muted">The setup file hasn’t been published yet. Please contact Corpus360 Lite support.</p>
                    )}
                  </div>
                </li>
                <li>
                  <StepMark state={st.driver} />
                  <div>
                    <strong>Install the Mantra MFS100 driver</strong>
                    <p className="small muted">The scanner’s own Windows driver, from the people who make it. Run it, keep clicking <strong>Next</strong> and then <strong>Install</strong> — nothing on those screens needs changing.</p>
                    {/* The address is set in Super admin, not written into the page: Mantra moved their download
                        once already and left this button on a 404, which is the worst thing a setup step can do. */}
                    {apps?.driver ? (
                      <a className={`btn ${st.driver === 'now' ? 'btn-primary' : 'btn-secondary'} btn-sm`} href={apps.driver.url}
                        {...(apps.driver.hosted ? { download: true } : { target: '_blank', rel: 'noreferrer' })}>
                        <Download size={14} /> Download the driver{apps.driver.hosted ? mb(apps.driver.bytes) : ''}
                      </a>
                    ) : (
                      <p className="small muted">
                        The driver hasn’t been published here yet. Ask Corpus360 Lite support for the current
                        file — we would rather send you nothing than send you to a page that has moved.
                      </p>
                    )}
                  </div>
                </li>
                <li>
                  <StepMark state={st.plug} />
                  <div>
                    <strong>Plug the scanner into a USB socket</strong>
                    <p className="small muted">Any socket on this computer. A light comes on in the scanner’s window — nothing to switch on, and no battery. This page notices by itself.</p>
                  </div>
                </li>
              </ol>
            )}

            {ready && (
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
            <button className="btn btn-ghost" onClick={() => setGuide(probe.state === 'blocked' ? 0 : 1)}>
              <BookOpen size={14} /> Show me, step by step
            </button>
          </div>
        </div>

        {/* For support, not for the shop: the service's own words, which say more than the sentence above. */}
        {probe.detail && !ready && (
          <details style={{ marginTop: 12 }}>
            <summary className="muted small" style={{ cursor: 'pointer' }}>Technical detail</summary>
            <p className="muted small" style={{ margin: '6px 0 0', wordBreak: 'break-word' }}>{probe.detail}</p>
          </details>
        )}
      </div>
      <ScannerGuide open={guide !== false} start={guide === false ? 0 : guide} onClose={() => setGuide(false)} />
    </div>
  );
}

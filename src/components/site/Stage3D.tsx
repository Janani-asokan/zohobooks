/**
 * The gate in front of the 3D hero.
 *
 * The page must be useful before it is impressive, so nothing here blocks the first paint. The flat stage
 * renders immediately as part of the main bundle; the WebGL scene is a separate chunk that is only asked for
 * once three questions have been answered yes:
 *
 *   1. Can this browser make a WebGL context at all?
 *   2. Is the machine likely to enjoy it — enough cores and memory, a real pointer or a reasonably modern
 *      phone, not a device that has told us it prefers less motion, and not a saver data connection?
 *   3. Is the hero actually on screen?
 *
 * Any no leaves the flat stage in place, which is a composed, lit, dimensional thing in its own right rather
 * than an apology. Nobody sees a blank box, a spinner, or a layout shift: the flat stage and the canvas
 * occupy exactly the same square, and the canvas fades in over it.
 */
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { BrandMark } from '@/components/Logo';
import { FileText, Boxes, Receipt, Landmark, Fingerprint } from 'lucide-react';

const BrandScene = lazy(() => import('./webgl/BrandScene'));

type Quality = 'high' | 'low' | 'none';

/** What this machine should be asked to draw. Cheap, synchronous, and run once. */
function judgeDevice(): Quality {
  if (typeof window === 'undefined') return 'none';
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 'none';

  // Save-Data is an explicit request not to download things we can live without.
  const conn = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData) return 'none';
  if (conn?.effectiveType && /(^|-)2g$/.test(conn.effectiveType)) return 'none';

  // A context that cannot be created, or one the browser hands back as software-rendered, is a no.
  try {
    const probe = document.createElement('canvas');
    const gl = (probe.getContext('webgl2') || probe.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return 'none';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    if (/swiftshader|llvmpipe|software/i.test(renderer)) return 'none';
  } catch {
    return 'none';
  }

  const cores = navigator.hardwareConcurrency ?? 4;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4;
  if (cores <= 2 || mem <= 2) return 'none';
  if (cores <= 4 || mem <= 4 || window.innerWidth < 760) return 'low';
  return 'high';
}

/**
 * The flat stage: what everyone sees first, and what a phone, a locked-down browser or someone who asked for
 * less motion keeps. It is the same composition as the 3D scene — mark at the upper left, dashboard behind,
 * module cards at different depths — built from CSS transforms, so the page reads the same either way.
 */
function FlatStage() {
  return (
    <div className="d3-flat" aria-hidden="true">
      <div className="d-glow orange" style={{ left: '12%', top: '30%', width: '46%', height: '46%' }} />
      <div className="d-glow lime" style={{ right: '8%', top: '8%', width: '34%', height: '34%' }} />
      <div className="d3-flat-dash d-glass-dark d-lit">
        <span className="d3-flat-bar"><i /><i /><i /><b>Dashboard · Sunrise Traders</b></span>
        <div className="d3-flat-kpis">
          {[['Sales', '₹12.8L'], ['Collected', '₹10.9L'], ['Invoices', '1,482'], ['Stock', '₹6.4L']].map(([l, v]) => (
            <span key={l}><small>{l}</small><b>{v}</b></span>
          ))}
        </div>
        <svg viewBox="0 0 320 90" className="d3-flat-chart" preserveAspectRatio="none">
          <path d="M0 74 L29 68 L58 61 L87 65 L116 48 L145 52 L174 38 L203 41 L232 27 L261 31 L290 16 L320 10 L320 90 L0 90Z" />
          <polyline points="0,74 29,68 58,61 87,65 116,48 145,52 174,38 203,41 232,27 261,31 290,16 320,10" />
        </svg>
      </div>
      {([
        [FileText, 'Invoices', 'GST-ready', 'f1'],
        [Boxes, 'Stock', 'Per warehouse', 'f2'],
        [Receipt, 'GST returns', 'GSTR-1 · 3B', 'f3'],
        [Landmark, 'Accounts', 'P&L · Balance', 'f4'],
        [Fingerprint, 'Attendance', 'Thumb scanner', 'f5'],
      ] as const).map(([Icon, title, sub, cls], i) => (
        <div key={title} className={`d3-flat-tile d-glass-dark d-lit d-float ${cls}`} style={{ ['--d-float-delay' as string]: `${i * 0.7}s` }}>
          <span><Icon size={15} /></span>
          <b>{title}</b>
          <small>{sub}</small>
        </div>
      ))}
      <div className="d3-flat-mark d-float" style={{ ['--d-float-delay' as string]: '0.3s' }}>
        <BrandMark size={66} title="Corpus360 Lite" />
      </div>
    </div>
  );
}

/**
 * The brand mark in real 3D, for the sign-in pages: the same gate and the same chunk as the hero, drawing the
 * mark alone. If anything says no, the flat SVG mark stays exactly where it was and nothing is lost.
 */
export function Mark3D({ size = 84 }: { size?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [quality, setQuality] = useState<Quality>('none');
  const [active, setActive] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => setQuality(judgeDevice()), 0);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el || quality === 'none') return;
    const io = new IntersectionObserver(([e]) => setActive(!!e?.isIntersecting), { rootMargin: '120px' });
    io.observe(el);
    return () => io.disconnect();
  }, [quality]);

  return (
    <div ref={box} className={`d3-mark ${ready ? 'is-3d' : ''}`}>
      <span className="d3-mark-flat"><BrandMark size={size} title="Corpus360 Lite" /></span>
      {quality !== 'none' && (
        <span className="d3-mark-gl">
          <Suspense fallback={null}>
            <Mount onReady={() => setReady(true)}>
              <BrandScene active={active} quality={quality} variant="mark" />
            </Mount>
          </Suspense>
        </span>
      )}
    </div>
  );
}

export default function Stage3D({ className = '' }: { className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [quality, setQuality] = useState<Quality>('none');
  const [active, setActive] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // Judged after paint, so the decision never sits on the critical path.
  useEffect(() => {
    const id = window.setTimeout(() => setQuality(judgeDevice()), 0);
    return () => window.clearTimeout(id);
  }, []);

  // Only draw while the hero is on screen.
  useEffect(() => {
    const el = box.current;
    if (!el || quality === 'none') return;
    const io = new IntersectionObserver(([e]) => setActive(!!e?.isIntersecting), { rootMargin: '120px' });
    io.observe(el);
    return () => io.disconnect();
  }, [quality]);

  // A WebGL context can be lost at any time (a laptop switching GPUs, a tab backgrounded too long). Falling
  // back to the flat stage is better than leaving a dead black rectangle on the page.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onLost = () => setFailed(true);
    el.addEventListener('webglcontextlost', onLost as EventListener, true);
    return () => el.removeEventListener('webglcontextlost', onLost as EventListener, true);
  }, []);

  const use3d = quality !== 'none' && !failed;

  return (
    <div ref={box} className={`d3-stage ${className} ${ready ? 'is-3d' : ''}`}>
      <FlatStage />
      {use3d && (
        <div className="d3-canvas" onTransitionEnd={undefined}>
          <Suspense fallback={null}>
            <Mount onReady={() => setReady(true)}>
              <BrandScene active={active} quality={quality} />
            </Mount>
          </Suspense>
        </div>
      )}
    </div>
  );
}

/** Tells the parent the canvas has mounted, which is what cross-fades the flat stage out. */
function Mount({ onReady, children }: { onReady: () => void; children: React.ReactNode }) {
  useEffect(() => {
    // Two frames: one for the canvas to exist, one for it to have drawn something.
    const id = requestAnimationFrame(() => requestAnimationFrame(onReady));
    return () => cancelAnimationFrame(id);
  }, [onReady]);
  return <>{children}</>;
}

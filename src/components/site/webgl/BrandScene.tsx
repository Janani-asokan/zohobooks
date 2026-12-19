/**
 * The Corpus360 Lite hero, in real 3D.
 *
 * This module is the only place WebGL is used, and it is loaded on its own chunk, after first paint, only on a
 * machine that can run it. Everything in `src/components/site/Stage3D.tsx` exists to decide whether to ask for
 * it; this file assumes the answer was yes.
 *
 * What is in the scene, and why each thing is here rather than being a decorative blob:
 *   - the Corpus360 mark, extruded from the same geometry the flat logo uses, so it is the brand in three
 *     dimensions and not a generic cube;
 *   - a floating dashboard, painted from the product's own sample figures (paintPanels.ts) rather than drawn
 *     as grey rectangles;
 *   - four module panels — invoice, stock, attendance, GST returns — each a different screen, because the
 *     brief was explicit that every module should not share one visual;
 *   - a few abstract brand objects to give the composition depth between the panels.
 *
 * Deliberately NOT used: shadow maps (a blurred radial plane costs a fraction and reads the same at this
 * scale), transmission materials (they re-render the scene per frame), post-processing, and any loaded model.
 * There is no .glb to download; the geometry is a few hundred vertices built at run time.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { paintAttendance, paintDashboard, paintInvoice, paintReturns, paintStock } from './paintPanels';

const ORANGE = '#f97316';
const ORANGE_LIT = '#ff7a33';
const ORANGE_DEEP = '#d9480f';
const LIME = '#7ed957';
const EMERALD = '#34c48f';

/* ---------------------------------------------------------------- geometry */

/** A rounded rectangle as a flat shape, for extruding into a slab or a badge. */
function roundedShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/**
 * The open "C" of the mark: an annulus with a gap on the right.
 *
 * The angles come from the flat logo's own path (src/components/logoC.ts) — the gap spans -38° to +38° about
 * the centre, so the ring covers the other 284°. Taking them from the artwork rather than eyeballing them is
 * what keeps the 3D mark and the 2D one recognisably the same shape.
 */
function ringShape(outer: number, inner: number): THREE.Shape {
  const a = (38 * Math.PI) / 180;
  const s = new THREE.Shape();
  s.absarc(0, 0, outer, a, -a + Math.PI * 2, false);
  s.lineTo(Math.cos(-a) * inner, Math.sin(-a) * inner);
  s.absarc(0, 0, inner, -a + Math.PI * 2, a, true);
  s.closePath();
  return s;
}

/* ------------------------------------------------------------------ pieces */

/** The mark: a badge stood on its corner, the open C cut across it, a disc and the arrow leaving it. */
function BrandMark3D({ position, scale = 1 }: { position: [number, number, number]; scale?: number }) {
  const group = useRef<THREE.Group>(null);

  const badge = useMemo(() => new THREE.ExtrudeGeometry(roundedShape(1.34, 1.34, 0.28), { depth: 0.2, bevelEnabled: true, bevelSize: 0.045, bevelThickness: 0.045, bevelSegments: 4, curveSegments: 14 }), []);
  const ring = useMemo(() => new THREE.ExtrudeGeometry(ringShape(0.52, 0.363), { depth: 0.07, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 40 }), []);
  useEffect(() => () => { badge.dispose(); ring.dispose(); }, [badge, ring]);

  useFrame((state) => {
    if (!group.current) return;
    const t = state.clock.elapsedTime;
    // A slow, shallow turn either side of square-on. It never spins: a spinning logo reads as a loading
    // spinner, and the brief asked for controlled motion.
    group.current.rotation.y = Math.sin(t * 0.32) * 0.3;
    group.current.rotation.x = Math.sin(t * 0.24) * 0.1;
    group.current.position.y = position[1] + Math.sin(t * 0.52) * 0.09;
  });

  return (
    <group ref={group} position={position} scale={scale}>
      {/* the badge, stood on its corner like the flat mark */}
      <mesh geometry={badge} rotation={[0, 0, Math.PI / 4]} castShadow={false}>
        <meshStandardMaterial color={ORANGE} emissive={ORANGE_DEEP} emissiveIntensity={0.22} roughness={0.28} metalness={0.22} />
      </mesh>
      {/* the open C, proud of the badge face */}
      <mesh geometry={ring} position={[0, 0, 0.2]}>
        <meshStandardMaterial color="#ffffff" roughness={0.22} metalness={0.05} />
      </mesh>
      {/* the disc in the middle */}
      <mesh position={[0, 0, 0.23]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.238, 0.238, 0.09, 36]} />
        <meshStandardMaterial color={ORANGE_LIT} emissive={ORANGE} emissiveIntensity={0.3} roughness={0.3} metalness={0.2} />
      </mesh>
      {/* the arrow leaving the disc, at the gap in the C */}
      <mesh position={[0.46, -0.1, 0.26]} rotation={[Math.PI / 2, 0, -Math.PI / 2.6]}>
        <coneGeometry args={[0.1, 0.2, 18]} />
        <meshStandardMaterial color="#ffffff" roughness={0.25} />
      </mesh>
    </group>
  );
}

/** A screen hanging in space: a canvas texture on a slightly thick, slightly rounded slab. */
function Panel({
  texture,
  position,
  rotation = [0, 0, 0],
  width,
  float = 1,
  phase = 0,
  rim,
}: {
  texture: THREE.Texture;
  position: [number, number, number];
  rotation?: [number, number, number];
  width: number;
  float?: number;
  phase?: number;
  rim?: string;
}) {
  const g = useRef<THREE.Group>(null);
  const img = texture.image as HTMLCanvasElement;
  const height = width * (img.height / img.width);

  const slab = useMemo(() => new THREE.ExtrudeGeometry(roundedShape(width + 0.03, height + 0.03, 0.06), { depth: 0.04, bevelEnabled: false, curveSegments: 6 }), [width, height]);
  const bezel = useMemo(() => new THREE.ExtrudeGeometry(roundedShape(width + 0.075, height + 0.075, 0.07), { depth: 0.004, bevelEnabled: false, curveSegments: 6 }), [width, height]);
  useEffect(() => () => { slab.dispose(); bezel.dispose(); }, [slab, bezel]);

  useFrame((state) => {
    if (!g.current) return;
    const t = state.clock.elapsedTime;
    g.current.position.y = position[1] + Math.sin(t * 0.4 + phase) * 0.07 * float;
    g.current.position.x = position[0] + Math.cos(t * 0.28 + phase) * 0.03 * float;
  });

  return (
    <group ref={g} position={position} rotation={rotation}>
      {/* A lit edge just proud of the body, so the panel catches the key light the way a glass slab would. */}
      {rim && (
        <mesh geometry={bezel} position={[0, 0, -0.044]}>
          <meshBasicMaterial color={rim} transparent opacity={0.3} toneMapped={false} />
        </mesh>
      )}
      {/* The body, seen edge-on as a real thickness. It ends behind the screen rather than level with it:
          two surfaces at the same depth fight for the same pixels and tear into a dither pattern. */}
      <mesh geometry={slab} position={[0, 0, -0.04]}>
        <meshStandardMaterial color="#13284a" roughness={0.45} metalness={0.15} />
      </mesh>
      {/* the screen itself, a hair in front of the body */}
      <mesh position={[0, 0, 0.006]}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** The pool of light a floating object throws on the floor behind it. Cheaper than a shadow map, reads the same. */
function Pool({ position, scale, colour, opacity = 0.5 }: { position: [number, number, number]; scale: number; colour: string; opacity?: number }) {
  const texture = useMemo(() => {
    const el = document.createElement('canvas');
    el.width = el.height = 128;
    const c = el.getContext('2d')!;
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(el);
    return t;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <mesh position={position} scale={scale}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial map={texture} color={colour} transparent opacity={opacity} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </mesh>
  );
}

/** Abstract brand objects: they fill the space between panels and give the eye something to judge depth by. */
function Accents() {
  const torus = useRef<THREE.Mesh>(null);
  const ico = useRef<THREE.Mesh>(null);
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    if (torus.current) { torus.current.rotation.x = t * 0.18; torus.current.rotation.y = t * 0.12; }
    if (ico.current) { ico.current.rotation.y = -t * 0.16; ico.current.position.y = 1.52 + Math.sin(t * 0.45) * 0.12; }
  });
  return (
    <>
      <mesh ref={torus} position={[-0.78, 1.62, 0.7]}>
        <torusGeometry args={[0.22, 0.062, 14, 40]} />
        <meshStandardMaterial color={EMERALD} roughness={0.25} metalness={0.5} emissive={EMERALD} emissiveIntensity={0.18} />
      </mesh>
      <mesh ref={ico} position={[2.28, 1.52, -1.0]}>
        <icosahedronGeometry args={[0.34, 0]} />
        <meshStandardMaterial color={LIME} wireframe transparent opacity={0.65} toneMapped={false} />
      </mesh>
      <mesh position={[0.62, -1.62, 0.95]}>
        <sphereGeometry args={[0.13, 20, 20]} />
        <meshStandardMaterial color={ORANGE_LIT} emissive={ORANGE} emissiveIntensity={0.5} roughness={0.3} />
      </mesh>
      <mesh position={[1.05, 1.62, 0.5]}>
        <sphereGeometry args={[0.08, 16, 16]} />
        <meshStandardMaterial color={LIME} emissive={LIME} emissiveIntensity={0.6} roughness={0.4} />
      </mesh>
    </>
  );
}

/* ------------------------------------------------------------------- scene */

/**
 * The sign-in variant: the mark alone, lit, with nothing else in the frame.
 *
 * The sign-in page already carries the module tiles and the sales copy around it, so repeating the dashboard
 * composition there would be noise. What it was missing was a brand object with real depth at the centre, and
 * that is all this adds.
 */
function MarkOnly() {
  const root = useRef<THREE.Group>(null);
  const target = useRef({ x: 0, y: 0 });
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    target.current.x = (e.pointer.x || 0) * 0.3;
    target.current.y = (e.pointer.y || 0) * 0.2;
  };
  useFrame((_, dt) => {
    if (!root.current) return;
    const k = Math.min(1, dt * 3);
    root.current.rotation.y += (target.current.x - root.current.rotation.y) * k;
    root.current.rotation.x += (-target.current.y - root.current.rotation.x) * k;
  });
  return (
    <>
      <ambientLight intensity={1.05} />
      <directionalLight position={[-4, 5, 5]} intensity={1.6} />
      <directionalLight position={[4, -2, 2]} intensity={0.4} color={EMERALD} />
      <pointLight position={[-1.2, 0.6, 2]} intensity={7} distance={8} color={ORANGE} />
      <pointLight position={[1.6, 1.4, -1]} intensity={4} distance={7} color={LIME} />
      <mesh position={[0, 0, -3]} onPointerMove={onMove} visible={false}>
        <planeGeometry args={[30, 20]} />
        <meshBasicMaterial />
      </mesh>
      <Pool position={[0, -0.15, -1.4]} scale={3.4} colour={ORANGE} opacity={0.16} />
      <group ref={root}>
        <BrandMark3D position={[0, 0, 0]} scale={1.06} />
      </group>
    </>
  );
}

function Composition({ quality }: { quality: 'high' | 'low' }) {
  const root = useRef<THREE.Group>(null);
  const { size } = useThree();
  const narrow = size.width < 860;

  // One texture per panel, built once. Linear filtering and a modest anisotropy keep them readable at an angle
  // without the memory a mipmapped 4K texture would take.
  const textures = useMemo(() => {
    const make = (el: HTMLCanvasElement) => {
      const t = new THREE.CanvasTexture(el);
      t.colorSpace = THREE.SRGBColorSpace;
      t.minFilter = THREE.LinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      t.anisotropy = 4;
      return t;
    };
    return {
      dash: make(paintDashboard(quality === 'high' ? 1 : 0.7)),
      invoice: make(paintInvoice()),
      stock: make(paintStock()),
      attendance: make(paintAttendance()),
      returns: make(paintReturns()),
    };
  }, [quality]);

  // Textures hold GPU memory; without this a route change would leak one set per visit.
  useEffect(() => () => { for (const t of Object.values(textures)) { (t.image as HTMLCanvasElement).width = 0; t.dispose(); } }, [textures]);

  // The pointer moves the whole composition a few degrees, which is what sells the depth: the panels shift
  // against each other by different amounts because they are at different distances.
  const target = useRef({ x: 0, y: 0 });
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    target.current.x = (e.pointer.x || 0) * 0.16;
    target.current.y = (e.pointer.y || 0) * 0.1;
  };
  useFrame((_, dt) => {
    if (!root.current) return;
    const k = Math.min(1, dt * 3.2);
    root.current.rotation.y += (target.current.x - root.current.rotation.y) * k;
    root.current.rotation.x += (-target.current.y - root.current.rotation.x) * k;
  });

  const s = narrow ? 0.74 : 1.04;

  return (
    <>
      {/* Three-point lighting, warm key from the upper left to match the page's shadow direction. */}
      <ambientLight intensity={0.95} />
      <directionalLight position={[-5, 6, 6]} intensity={1.5} color="#ffffff" />
      <directionalLight position={[5, -2, 3]} intensity={0.45} color={EMERALD} />
      <pointLight position={[-1.6, 0.4, 2.4]} intensity={9} distance={9} color={ORANGE} />
      {quality === 'high' && <pointLight position={[2.6, 2.2, -1.5]} intensity={6} distance={8} color={LIME} />}

      {/* A plane across the whole frame so the pointer is tracked even between objects. */}
      <mesh position={[0, 0, -3]} onPointerMove={onMove} visible={false}>
        <planeGeometry args={[40, 24]} />
        <meshBasicMaterial />
      </mesh>

      <group ref={root} scale={s} position={[0, -0.12, 0]}>
        <Pool position={[0.1, -0.1, -2.4]} scale={8} colour="#1d4ed8" opacity={0.12} />
        <Pool position={[-1.2, -0.5, -1.5]} scale={4.4} colour={ORANGE} opacity={0.3} />
        <Pool position={[1.5, 1.0, -1.9]} scale={3.8} colour={LIME} opacity={0.16} />

        {/* The dashboard anchors the middle. Everything else overlaps it rather than drifting out to the edges
            of the frame, where the canvas would clip it on a narrower window. */}
        <Panel texture={textures.dash} position={[0.3, 0.12, 0]} rotation={[0.035, -0.26, 0.01]} width={3.3} float={0.7} rim="#ffffff" />

        {/* the modules, each a different screen, stepping forward out of the dashboard */}
        <Panel texture={textures.invoice} position={[-1.46, -0.18, 1.05]} rotation={[0.02, 0.34, -0.04]} width={1.1} phase={1.1} rim={EMERALD} />
        <Panel texture={textures.attendance} position={[1.6, -0.78, 0.9]} rotation={[0.03, -0.4, 0.04]} width={1.02} phase={2.3} rim={LIME} />
        {quality === 'high' && <Panel texture={textures.stock} position={[2.08, 1.02, -0.3]} rotation={[-0.02, -0.34, -0.035]} width={0.95} phase={3.4} rim={EMERALD} />}
        {quality === 'high' && <Panel texture={textures.returns} position={[-1.92, -1.28, 0.35]} rotation={[0.04, 0.3, 0.03]} width={0.88} phase={4.2} rim={ORANGE} />}

        <BrandMark3D position={[-1.5, 1.22, 1.5]} scale={(narrow ? 0.72 : 0.82)} />
        {quality === 'high' && <Accents />}
      </group>
    </>
  );
}

/**
 * The canvas. `active` comes from the viewport observer outside: when the hero scrolls away the frame loop
 * stops dead, so a visitor reading the pricing section further down is not paying for a scene nobody is
 * looking at.
 */
export default function BrandScene({ active, quality, variant = 'full' }: { active: boolean; quality: 'high' | 'low'; variant?: 'full' | 'mark' }) {
  const [dpr, setDpr] = useState<number>(() => Math.min(window.devicePixelRatio || 1, quality === 'high' ? 1.8 : 1.25));
  // If the first frames come in slow, drop the resolution rather than the frame rate. Measured once, early.
  const checked = useRef(false);
  const onCreated = ({ gl }: { gl: THREE.WebGLRenderer }) => {
    gl.setClearAlpha(0);
    if (checked.current) return;
    checked.current = true;
    const t0 = performance.now();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (performance.now() - t0 > 46) setDpr((d) => Math.min(d, 1));
      }),
    );
  };

  return (
    <Canvas
      dpr={dpr}
      frameloop={active ? 'always' : 'never'}
      camera={{ position: [0, 0, variant === 'mark' ? 4.2 : 5.5], fov: 38, near: 0.1, far: 40 }}
      gl={{ antialias: quality === 'high', alpha: true, powerPreference: 'high-performance', stencil: false, depth: true }}
      onCreated={onCreated}
      style={{ width: '100%', height: '100%', display: 'block', pointerEvents: 'auto' }}
    >
      {variant === 'mark' ? <MarkOnly /> : <Composition quality={quality} />}
    </Canvas>
  );
}

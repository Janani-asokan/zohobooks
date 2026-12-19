import { useEffect, useRef } from 'react';
import { FileText, Boxes, Receipt, Landmark, Fingerprint } from 'lucide-react';
import { Mark3D } from '@/components/site/Stage3D';

/**
 * The brand, standing in space.
 *
 * The sign-in page used to show a flat photograph beside the form. This replaces it with the mark itself raised off
 * the page, with the modules a shop actually uses floating around it on glass tiles. Nothing here is a picture of the
 * product: the tiles name the real modules, so the panel says what the thing does rather than decorating the page.
 *
 * It is drawn with CSS 3D transforms and the SVG mark we already ship — no WebGL, no extra kilobytes of library, and
 * it degrades to a still arrangement wherever motion is unwelcome.
 *
 * Motion rules, in order:
 *   - Anyone who asked their device for less motion gets the arrangement with nothing moving at all.
 *   - A touch screen has no pointer to follow, so it gets the slow bob and no tilt.
 *   - A mouse tilts the whole scene a few degrees towards the pointer, which is what makes it read as depth.
 */

/** The tiles, in the order they are laid out around the mark. `cls` places each one in the stylesheet. */
const TILES = [
  { cls: 'bs-t1', icon: FileText, label: 'Invoices', note: 'GST-ready' },
  { cls: 'bs-t2', icon: Boxes, label: 'Stock', note: 'Per warehouse' },
  { cls: 'bs-t3', icon: Receipt, label: 'GST returns', note: 'GSTR-1 · 3B' },
  { cls: 'bs-t4', icon: Landmark, label: 'Accounts', note: 'P&L · Balance' },
  { cls: 'bs-t5', icon: Fingerprint, label: 'Attendance', note: 'Thumb scanner' },
] as const;

export function BrandStage() {
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    // No pointer to follow, or motion was turned down: leave the scene where the stylesheet put it.
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let frame = 0;
    let want: [number, number] | null = null;
    const apply = () => {
      frame = 0;
      if (!want) return;
      el.style.setProperty('--mx', want[0].toFixed(3));
      el.style.setProperty('--my', want[1].toFixed(3));
    };
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      // -1 .. 1 from the middle of the panel, so the tilt is symmetric either side.
      want = [(e.clientX - r.left) / r.width * 2 - 1, (e.clientY - r.top) / r.height * 2 - 1];
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const leave = () => { want = [0, 0]; if (!frame) frame = requestAnimationFrame(apply); };

    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    el.classList.add('bs-live');
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="brand-stage" ref={stage} aria-hidden>
      <div className="bs-scene">
        <div className="bs-glow" />
        <div className="bs-core">
          <div className="bs-core-face"><Mark3D size={84} /></div>
          <div className="bs-core-shadow" />
        </div>
        {TILES.map(({ cls, icon: Icon, label, note }) => (
          <div key={label} className={`bs-tile ${cls}`}>
            <span className="bs-tile-icon"><Icon size={16} /></span>
            <span className="bs-tile-text">
              <strong>{label}</strong>
              <em>{note}</em>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

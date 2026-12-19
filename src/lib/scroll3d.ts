/**
 * The scroll and pointer engine behind the dimensional layer.
 *
 * Every animated element on the marketing pages is driven from here, by *one* IntersectionObserver and *one*
 * requestAnimationFrame loop, rather than by a per-element listener or an animation library. The reason is the
 * brief's own: a page can be rich and still be fast, but only if the cost does not grow with the number of
 * things moving. Thirty parallax elements here cost one rAF callback, not thirty.
 *
 * Three things are published onto the elements themselves, and the stylesheet does the rest:
 *   --d-in   0 → 1   how far into view the element has come (a one-way entrance)
 *   --d-p    0 → 1   where it sits in its pass across the viewport (for parallax and tilt)
 *   .d-seen          set once, the first time it is seen
 *
 * The loop runs only while something is actually on screen. An empty viewport cancels it, so a page scrolled
 * past its animated sections costs nothing at all.
 */

type Tracked = { el: HTMLElement; parallax: boolean };

const tracked = new Map<Element, Tracked>();
let io: IntersectionObserver | null = null;
let raf = 0;
let visible = 0;

const reduced = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** 0 at the bottom edge of the viewport, 1 at the top: where this element is in its pass across the screen. */
function progress(el: HTMLElement): number {
  const r = el.getBoundingClientRect();
  const h = window.innerHeight || 1;
  const p = 1 - (r.top + r.height * 0.5) / (h + r.height * 0.5);
  return p < 0 ? 0 : p > 1 ? 1 : p;
}

function frame() {
  raf = 0;
  if (!visible) return; // nothing on screen: stop burning frames until the observer wakes us
  for (const { el, parallax } of tracked.values()) {
    if (!parallax || !el.classList.contains('d-on')) continue;
    el.style.setProperty('--d-p', progress(el).toFixed(4));
  }
  raf = requestAnimationFrame(frame);
}

function wake() {
  if (!raf && visible) raf = requestAnimationFrame(frame);
}

function observer(): IntersectionObserver {
  if (io) return io;
  io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const el = e.target as HTMLElement;
        const was = el.classList.contains('d-on');
        if (e.isIntersecting && !was) {
          visible++;
          el.classList.add('d-on', 'd-seen');
          el.classList.remove('d-paused');
        } else if (!e.isIntersecting && was) {
          visible--;
          el.classList.remove('d-on');
          // Off-screen CSS animations are paused rather than left running behind the fold.
          el.classList.add('d-paused');
        }
      }
      wake();
    },
    // A little margin at the bottom so an entrance has started by the time the element is properly in view.
    { rootMargin: '-6% 0px -6% 0px', threshold: 0 },
  );
  return io;
}

/** Start driving one element. Returns the function that stops it. */
export function track(el: HTMLElement): () => void {
  if (reduced()) {
    // The composition stays; only the movement goes. Marking it seen means nothing is left invisible.
    el.classList.add('d-seen');
    return () => {};
  }
  const parallax = el.hasAttribute('data-d-drift') || el.hasAttribute('data-d-lay');
  tracked.set(el, { el, parallax });
  observer().observe(el);
  return () => {
    if (el.classList.contains('d-on')) visible--;
    observer().unobserve(el);
    tracked.delete(el);
  };
}

/**
 * Watch a container and drive every `[data-d-*]` inside it, including ones React adds later. One call per page
 * section rather than one hook per element.
 */
export function trackTree(root: HTMLElement): () => void {
  const stops = new Map<Element, () => void>();
  const scan = () => {
    for (const el of root.querySelectorAll<HTMLElement>('[data-d-rise],[data-d-present],[data-d-drift],[data-d-lay]')) {
      if (!stops.has(el)) stops.set(el, track(el));
    }
  };
  scan();
  const mo = new MutationObserver(scan);
  mo.observe(root, { childList: true, subtree: true });
  return () => {
    mo.disconnect();
    for (const stop of stops.values()) stop();
    stops.clear();
  };
}

/**
 * Pointer parallax for one element: writes --d-mx / --d-my in the range -1 … 1.
 *
 * Only on a device with a real pointer — a tilt that answers a finger tap is a flicker, not an effect — and
 * never under reduced motion. The move handler stores the target and a rAF applies it, so a fast mouse cannot
 * force more than one write per frame, and the value eases towards the pointer instead of snapping to it.
 */
export function pointerTilt(el: HTMLElement, strength = 1): () => void {
  if (typeof window === 'undefined') return () => {};
  if (reduced()) return () => {};
  if (!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return () => {};

  let want: [number, number] = [0, 0];
  let have: [number, number] = [0, 0];
  let id = 0;
  let live = false;

  const step = () => {
    // Ease towards the pointer. A fifth of the remaining distance each frame reads as weight without lag.
    have = [have[0] + (want[0] - have[0]) * 0.12, have[1] + (want[1] - have[1]) * 0.12];
    el.style.setProperty('--d-mx', (have[0] * strength).toFixed(4));
    el.style.setProperty('--d-my', (have[1] * strength).toFixed(4));
    const settled = Math.abs(want[0] - have[0]) < 0.001 && Math.abs(want[1] - have[1]) < 0.001;
    id = settled && !live ? 0 : requestAnimationFrame(step);
  };

  const move = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    want = [((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1];
    live = true;
    if (!id) id = requestAnimationFrame(step);
  };
  const leave = () => {
    want = [0, 0];
    live = false;
    if (!id) id = requestAnimationFrame(step);
  };

  el.addEventListener('pointermove', move);
  el.addEventListener('pointerleave', leave);
  return () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerleave', leave);
    if (id) cancelAnimationFrame(id);
  };
}

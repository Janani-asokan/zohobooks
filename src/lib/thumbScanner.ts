/**
 * USB / Type-C thumb (fingerprint) scanners at the attendance kiosk.
 *
 * Every scanner is wrapped in a small driver with the same shape, so the kiosk screen doesn't care which one is
 * plugged in. A driver either tells us WHICH enrolled finger it saw (scanners that match prints themselves), or hands
 * over a template that the kiosk matches against the shop's enrolled templates.
 *
 * Built in now:
 *  - "keyboard": scanners (or their utility) that type the finger's ID followed by Enter, like a barcode scanner.
 *    No driver to install: works on a Windows PC, a Mac and an Android tablet over USB / Type-C (OTG).
 * Next, per model (added when the shop's exact scanner is known): vendor drivers such as Mantra MFS100/110, Startek
 * FM220, SecuGen or Morpho, which need the maker's Windows service or Android SDK to read the finger.
 */

export interface ScanHit {
  scannerId?: string;
  template?: string;
  /** How strong the read was, 0-100, when the scanner says. Shown while registering a finger. */
  quality?: number;
  /** How usable the print is, 1 (best) to 5 (poor): the standard NFIQ grade, when the scanner says. */
  nfiq?: number;
}
export interface ThumbDriver {
  key: string;
  name: string;
  /** Short help shown on the kiosk while waiting. */
  hint: string;
  /** What has to be installed on the kiosk device, shown when the scanner can't be reached. */
  setup?: string;
  /** Starts listening; calls onHit for each finger read. Returns a stop function. */
  listen(onHit: (hit: ScanHit) => void, onError: (message: string) => void): () => void;
  /** Template scanners: which of the enrolled templates (if any) is the same finger. */
  match?(probe: string, gallery: Array<{ thumbId: string; template: string }>): Promise<string | null>;
}

/**
 * Keyboard-type scanners: characters typed very fast (a person can't type 4+ keys under ~60 ms each) and ended by
 * Enter are a scan. Slow typing is ignored, so a person can't punch someone else in by typing their ID.
 */
export const keyboardDriver: ThumbDriver = {
  key: 'keyboard',
  name: 'USB scanner (types the ID)',
  hint: 'Place your thumb on the scanner',
  listen(onHit) {
    let buf = '';
    let last = 0;
    let fast = true;
    const onKey = (e: KeyboardEvent) => {
      const t = (e.target as HTMLElement | null)?.tagName;
      if (t === 'INPUT' || t === 'TEXTAREA') return;
      const now = performance.now();
      if (now - last > 400) { buf = ''; fast = true; }
      else if (now - last > 60) fast = false;
      last = now;
      if (e.key === 'Enter') {
        const id = buf.trim();
        buf = '';
        if (id.length >= 1 && fast && /^[A-Za-z0-9_-]{1,40}$/.test(id)) { e.preventDefault(); onHit({ scannerId: id }); }
        return;
      }
      if (e.key.length === 1) buf += e.key;
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  },
};

/*
 * Mantra MFS100 / MFS110 (and scanners with the same "MFS100 client service"): the most common ₹2,000 USB scanners in
 * India. On the Windows PC, Mantra's free "MFS100 Driver" + "MFS100 Client Service" (from download.mantratecapp.com)
 * runs a small local web service at localhost:8004 that this page talks to. The scanner gives an ISO fingerprint
 * template; the kiosk matches it against the shop's enrolled templates with the same service, so no fingerprint image
 * is ever stored or sent.
 */
const MANTRA_BASES = ['http://localhost:8004/mfs100/', 'https://localhost:8003/mfs100/', 'http://127.0.0.1:8004/mfs100/'];
let mantraBase: string | null = null;
/**
 * Whether what answered can look a finger up against the whole gallery in one call. Our own bridge
 * (bridge/windows) can, because the loop runs inside it; Mantra's service cannot, and gets the 1:1 batches.
 */
let mantraIdentify = false;
/** The address of the reader service on this PC (it differs by version); found once, then remembered. */
async function findMantra(): Promise<string> {
  if (mantraBase) return mantraBase;
  for (const b of MANTRA_BASES) {
    try {
      const r = await fetch(b + 'info', { signal: AbortSignal.timeout(3000) });
      mantraIdentify = await r.clone().json().then((j: { Identify?: boolean }) => !!j.Identify).catch(() => false);
      mantraBase = b;
      return b;
    } catch { /* next */ }
  }
  throw new Error('not found');
}
async function mantra<T>(path: string, body?: object, timeoutMs = 20_000): Promise<T> {
  const base = await findMantra();
  const r = await fetch(base + path, {
    method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json; charset=utf-8' } : {},
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs),
  });
  return r.json() as Promise<T>;
}
type MantraCapture = { ErrorCode: string; ErrorDescription?: string; IsoTemplate?: string; Quality?: number; Nfiq?: number };

export const mantraDriver: ThumbDriver = {
  key: 'mantra',
  name: 'Mantra MFS100 / MFS110 (Windows)',
  hint: 'Place your thumb on the scanner',
  setup: 'Start the Corpus360 fingerprint bridge on this PC (or Mantra’s own “MFS100 Client Service”), plug the scanner in, then reload this page.',
  listen(onHit, onError) {
    let stopped = false;
    let failures = 0;
    const loop = async () => {
      while (!stopped) {
        try {
          const r = await mantra<MantraCapture>('capture', { Quality: 60, TimeOut: 10 }, 15_000);
          failures = 0;
          if (stopped) return;
          if (r.ErrorCode === '0' && r.IsoTemplate) { onHit({ template: r.IsoTemplate, quality: r.Quality, nfiq: r.Nfiq }); await new Promise((res) => setTimeout(res, 2500)); }
          else if (!/time ?out|-1140/i.test(`${r.ErrorCode} ${r.ErrorDescription ?? ''}`)) {
            onError(r.ErrorDescription || `Scanner error ${r.ErrorCode}`); await new Promise((res) => setTimeout(res, 3000));
          }
        } catch {
          if (stopped) return;
          mantraBase = null;
          if (++failures === 1 || failures % 10 === 0) onError(`Can’t reach the scanner. ${mantraDriver.setup}`);
          await new Promise((res) => setTimeout(res, 5000));
        }
      }
    };
    void loop();
    return () => { stopped = true; };
  },
  /*
   * The service verifies one pair at a time, so a shop with 60 staff could mean 60 round trips before a match.
   * Two things keep a punch quick: the server hands the gallery over most-recently-seen first, so the people who
   * punch all day are tried first; and the trips go out in small batches rather than one after another. The first
   * batch that holds a match wins, and the rest are never asked for.
   */
  async match(probe, gallery) {
    // Our own bridge compares the whole gallery inside one call, where a comparison costs microseconds instead of
    // a web request. A shop with sixty staff goes from sixty round trips to one.
    if (mantraIdentify) {
      try {
        const r = await mantra<{ ErrorCode: string; Status?: boolean; ThumbId?: string | null }>(
          'identify', { ProbTemplate: probe, Gallery: gallery.map((g) => ({ ThumbId: g.thumbId, Template: g.template })) }, 15_000);
        if (r.ErrorCode === '0') return r.Status && r.ThumbId ? r.ThumbId : null;
      } catch { mantraIdentify = false; /* fall back to asking one pair at a time */ }
    }
    const BATCH = 6;
    for (let i = 0; i < gallery.length; i += BATCH) {
      const batch = gallery.slice(i, i + BATCH);
      const hits = await Promise.all(batch.map(async (g) => {
        try {
          const r = await mantra<{ ErrorCode: string; Status?: boolean }>('verify', { ProbTemplate: probe, GalleryTemplate: g.template, BioType: 'FMR' }, 8000);
          return r.ErrorCode === '0' && r.Status ? g.thumbId : null;
        } catch { return null; }
      }));
      const hit = hits.find(Boolean);
      if (hit) return hit;
    }
    return null;
  },
};

export const DRIVERS: ThumbDriver[] = [keyboardDriver, mantraDriver];
export const driverByKey = (k: string | null | undefined) => DRIVERS.find((d) => d.key === k) ?? keyboardDriver;

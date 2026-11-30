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

export interface ScanHit { scannerId?: string; template?: string }
export interface ThumbDriver {
  key: string;
  name: string;
  /** Short help shown on the kiosk while waiting. */
  hint: string;
  /** Starts listening; calls onHit for each finger read. Returns a stop function. */
  listen(onHit: (hit: ScanHit) => void, onError: (message: string) => void): () => void;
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

export const DRIVERS: ThumbDriver[] = [keyboardDriver];
export const driverByKey = (k: string | null | undefined) => DRIVERS.find((d) => d.key === k) ?? keyboardDriver;

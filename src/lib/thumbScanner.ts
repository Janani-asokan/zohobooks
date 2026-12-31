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

import { PUBLIC_ORIGIN } from './platform';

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
  setup: 'Start the Corpus360 Lite fingerprint bridge on this PC (or Mantra’s own “MFS100 Client Service”), plug the scanner in, then reload this page.',
  listen(onHit, onError) {
    let stopped = false;
    let failures = 0;
    const loop = async () => {
      while (!stopped) {
        try {
          const r = await mantra<MantraCapture>('capture', { Quality: READ_FLOOR, TimeOut: 10 }, 15_000);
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

/* ===================== Is the scanner working on this computer? ===================== */

/**
 * The four things that have to be true before a finger can be read, and which one isn't.
 *
 *  ready      everything is in place
 *  no-device  our service and Mantra's driver are both here, but no scanner is plugged in
 *  no-driver  our service is running; Mantra's driver has not been installed
 *  no-bridge  nothing answered at all -- our service isn't installed, or Chrome refused the call
 *  blocked    Chrome is refusing this page access to this computer, and the viewer has said no
 *  ask        Chrome will ask the viewer first, and has not been asked yet -- one button away from ready
 *
 * They are kept apart on purpose. "It isn't working" sends a shopkeeper round in circles; "the scanner is
 * unplugged" does not.
 */
export type ScannerState = 'ready' | 'no-device' | 'no-driver' | 'no-bridge' | 'blocked' | 'ask';

export interface ScannerProbe {
  state: ScannerState;
  /** Which service answered: ours, or Mantra's own client service if the shop already had it. */
  service?: 'corpus360' | 'mantra';
  make?: string;
  model?: string;
  serial?: string;
  /** One sentence for the shop, already in plain words. */
  message: string;
  /** What the service itself said, kept for support rather than for the screen. */
  detail?: string;
}

interface MantraInfo {
  ErrorCode?: string; ErrorDescription?: string;
  Bridge?: string; BridgeVersion?: string;
  DriverInstalled?: boolean; DeviceReady?: boolean; Identify?: boolean;
  Make?: string; Model?: string; SerialNo?: string;
}

/**
 * Chrome 142 and later make a public page ask the viewer before it may reach anything on their own computer.
 * When the answer is a flat no, every call fails exactly as if nothing were installed -- so the permission is
 * read first where the browser will say, to keep the shop from reinstalling software that is already there.
 * Browsers without the permission simply don't answer, which is not an error.
 */
async function localAccess(): Promise<'granted' | 'prompt' | 'denied' | 'unknown'> {
  try {
    const perms = (navigator as unknown as { permissions?: { query(d: { name: string }): Promise<PermissionStatus> } }).permissions;
    if (!perms?.query) return 'unknown';
    for (const name of ['local-network-access', 'loopback-network-access']) {
      try {
        const s = await perms.query({ name });
        return s.state as 'granted' | 'prompt' | 'denied';
      } catch { /* this browser doesn't know that permission; try the other */ }
    }
  } catch { /* permissions API unavailable */ }
  return 'unknown';
}

/**
 * Tells the caller when Chrome changes its mind, so the screen can move on without being clicked. Returns a
 * stop function, and does nothing at all in a browser with no such permission.
 */
export async function watchLocalAccess(onChange: () => void): Promise<() => void> {
  try {
    const perms = (navigator as unknown as { permissions?: { query(d: { name: string }): Promise<PermissionStatus> } }).permissions;
    if (!perms?.query) return () => {};
    for (const name of ['local-network-access', 'loopback-network-access']) {
      try {
        const st = await perms.query({ name });
        const h = () => onChange();
        st.addEventListener('change', h);
        return () => st.removeEventListener('change', h);
      } catch { /* try the other name */ }
    }
  } catch { /* no permissions API */ }
  return () => {};
}

/**
 * Looks for the scanner, now. Never throws. Forgets anything it found before, so it is also the right call to
 * make after the shop has installed something, to see whether that fixed it.
 */
export async function probeScanner(opts: { gesture?: boolean } = {}): Promise<ScannerProbe> {
  mantraBase = null;
  mantraIdentify = false;

  /*
   * Ask the browser before touching this computer, not after.
   *
   * Chrome only shows its "allow local devices?" box for a request the viewer themselves set off. A request
   * this page makes on its own -- the four-second look that keeps the screen up to date -- is refused on the
   * spot, and enough of those refusals latch the permission shut for the whole site. That is what put shops in
   * front of a red "Chrome is blocking the scanner" box they could not clear: this page had spent the
   * permission for them, in the background, before they had ever seen it.
   *
   * So: while the answer is still "it will ask", nothing is fetched until a finger is actually on a button.
   */
  const access = await localAccess();
  /*
   * Denied, and nobody asked us to look: say so and touch nothing.
   *
   * Denied with a finger on a button is a different case, and the one that stranded this shop. Chrome does not
   * ask twice once it has been refused, so a stored "denied" cannot be talked out of -- but it can be wrong.
   * It is remembered per profile and per site, it survives the reader being installed afterwards, and some
   * builds answer for a permission they do not actually enforce. Refusing to try leaves the owner with a red
   * box and no way to prove it wrong. So when the press is theirs, we try the scanner for real, and only call
   * it blocked if the attempt itself fails.
   */
  if (access === 'denied' && !opts.gesture) {
    return {
      state: 'blocked',
      message: 'Chrome has this page blocked from reaching the scanner on this computer. Press the button below and we will try anyway \u2014 and if Chrome really is holding it, the steps to clear it are there too.',
    };
  }
  if (access === 'prompt' && !opts.gesture) {
    return {
      state: 'ask',
      message: 'Chrome asks before a website may talk to a device on your own computer. Press the button and choose Allow \u2014 once per computer.',
    };
  }

  let info: MantraInfo | null = null;
  try {
    info = await mantra<MantraInfo>('info', undefined, 4000);
  } catch {
    if (await localAccess() === 'denied') {
      return {
        state: 'blocked',
        message: 'Chrome blocked this page from reaching the scanner, and it will not ask again by itself once it has been refused. Clearing it takes two clicks \u2014 the steps are below.',
      };
    }
    return {
      state: 'no-bridge',
      message: 'The Corpus360 Lite fingerprint service isn\u2019t running on this computer yet. Install it once and this page will find the scanner by itself.',
    };
  }

  const service = info.Bridge === 'corpus360' ? 'corpus360' : 'mantra';
  const detail = info.ErrorDescription || undefined;
  const name = [info.Make, info.Model].filter(Boolean).join(' ').trim();

  // Our own service answers these two, so it can say which piece is missing. Mantra's cannot, and an error from
  // it means the reader is not readable -- which from the shop's side is the same as unplugged.
  if (info.DriverInstalled === false) {
    return {
      state: 'no-driver',
      service,
      detail,
      message: 'The scanner’s driver isn’t installed yet. Install Mantra’s MFS100 driver, then come back — this page will carry on by itself.',
    };
  }
  if (info.ErrorCode !== '0' || info.DeviceReady === false) {
    return {
      state: 'no-device',
      service,
      detail,
      message: 'No scanner is plugged in. Connect the MFS100 to a USB port on this computer — this page will notice it.',
    };
  }

  return {
    state: 'ready',
    service,
    detail,
    make: info.Make,
    model: info.Model,
    serial: info.SerialNo,
    message: name ? `${name} is connected and ready.` : 'The fingerprint scanner is connected and ready.',
  };
}

/**
 * A real scan, used by setup to prove the whole chain works rather than only that something answered. It asks
 * for a finger and reports what came back; the template is thrown away, because the point is the proof, not
 * the print.
 */
export async function testScan(timeoutSec = 15): Promise<{ ok: boolean; quality?: number; nfiq?: number; message: string }> {
  try {
    const r = await mantra<{ ErrorCode: string; ErrorDescription?: string; IsoTemplate?: string; Quality?: number; Nfiq?: number }>(
      'capture', { Quality: READ_FLOOR, TimeOut: timeoutSec }, (timeoutSec + 5) * 1000);
    if (r.ErrorCode === '0' && r.IsoTemplate) {
      return { ok: true, quality: r.Quality, nfiq: r.Nfiq, message: `Read a finger clearly (quality ${r.Quality ?? '—'} out of 100).` };
    }
    if (/time ?out|-1140/i.test(`${r.ErrorCode} ${r.ErrorDescription ?? ''}`)) {
      return { ok: false, message: 'No finger was placed on the scanner. Try again and hold your finger flat on the glass.' };
    }
    return { ok: false, message: r.ErrorDescription || `The scanner reported error ${r.ErrorCode}.` };
  } catch {
    return { ok: false, message: 'Lost contact with the scanner. Check it is plugged in, then try again.' };
  }
}

/* ===================== A reading the server can believe ===================== */

/**
 * A signed capture from our own bridge, for the check-in screen.
 *
 * Everything a page says about a scanner is, from the server's side, just something a page said: a serial and a
 * hash are as easy to invent as to read. So a shop pairs each scanner computer once (Attendance → Thumb
 * scanner), after which the bridge holds a secret and signs every reading it takes. The page carries the
 * signature across but cannot make one, which is what turns "the page claims a finger was read" into "this
 * shop's scanner read a finger, less than two minutes ago".
 *
 * Returns null when nothing signed can be had — no bridge, not paired, or the vendor's own service answered
 * instead. The caller then falls back to the plain RD reading, which is recorded and shown as unverified.
 */
export interface SignedCapture { serial: string; model: string; quality: number; hash: string; connectorId: string; ts: number; sig: string;
  /** The ISO template of this very reading, for the desk to ask who it belongs to. Never sent to the server. */
  template?: string }

export async function bridgeCapture(timeoutSec = 20): Promise<SignedCapture | null> {
  try {
    const r = await mantra<MantraCapture & { Hash?: string; ConnectorId?: string; Ts?: number; Sig?: string; SerialNo?: string; Model?: string }>(
      'capture', { Quality: READ_FLOOR, TimeOut: timeoutSec, Sign: true }, (timeoutSec + 5) * 1000);
    if (r.ErrorCode !== '0') {
      if (/time ?out|-1140/i.test(`${r.ErrorCode} ${r.ErrorDescription ?? ''}`)) {
        throw new Error('No finger was read. Place your finger flat on the scanner and hold it still.');
      }
      throw new Error(r.ErrorDescription || `The scanner reported error ${r.ErrorCode}.`);
    }
    if (!r.Hash || !r.ConnectorId || !r.Ts || !r.Sig) return null;
    return {
      serial: r.SerialNo || 'unknown', model: r.Model || 'Fingerprint scanner', quality: Number(r.Quality) || 0,
      hash: r.Hash, connectorId: r.ConnectorId, ts: Number(r.Ts), sig: r.Sig, template: r.IsoTemplate,
    };
  } catch (e) {
    // A real scanner complaint (no finger, dirty glass) is worth showing; "nothing answered" is not, because the
    // caller has a second way to read the finger.
    if (e instanceof Error && !/fetch|network|abort|timeout exceeded/i.test(e.message)) throw e;
    return null;
  }
}

/**
 * Which of the shop's enrolled fingers this reading is, or null for nobody we know. The comparison happens in
 * the service on this computer — a browser cannot compare two fingerprint templates, and the templates never
 * leave the machine they were matched on.
 */
export async function identifyFinger(template: string, gallery: Array<{ thumbId: string; template: string }>): Promise<string | null> {
  return mantraDriver.match ? mantraDriver.match(template, gallery) : null;
}

/** Hands the bridge a pairing code so it can collect its signing secret. The secret never reaches this page. */
export async function pairBridge(code: string): Promise<{ ok: boolean; message: string }> {
  try {
    // Where the bridge should go to spend the code: this very Corpus360, so a shop on its own server works too.
    const r = await mantra<{ ErrorCode?: string; ErrorDescription?: string; Paired?: boolean }>('pair', { Code: code, Base: PUBLIC_ORIGIN }, 20_000);
    if (r.Paired || r.ErrorCode === '0') return { ok: true, message: 'This computer is paired. Its fingerprint readings now count as verified.' };
    return { ok: false, message: r.ErrorDescription || 'The bridge could not pair with that code.' };
  } catch {
    return { ok: false, message: 'The Corpus360 Lite fingerprint service didn’t answer on this computer. Install it, then try again.' };
  }
}

/** Is this computer already paired? Read from the bridge's own /info. */
export async function bridgePaired(): Promise<boolean> {
  try {
    const r = await mantra<MantraInfo & { Paired?: boolean }>('info', undefined, 4000);
    return !!r.Paired;
  } catch { return false; }
}

/* ===================== Registering a finger, properly ===================== */

/**
 * Registering used to take one reading and keep it. One reading is one way a finger happened to land on the
 * glass that morning -- a little to the left, pressed a little harder -- and every punch afterwards was matched
 * against that single impression. Three readings of the same finger cover far more of the print, so the person
 * is recognised whichever way they put their hand down.
 *
 * It also changes what a poor reading means. The reader is asked for a low floor here and the quality is judged
 * on this side, so instead of refusing and saying it did not work, the screen can say what was wrong with that
 * press and wait for the next one.
 */
export interface EnrolRead {
  /** A template worth keeping. */
  ok: boolean;
  template?: string;
  quality?: number;
  nfiq?: number;
  /** True when this is worth another try rather than a reason to stop: nothing placed, or placed poorly. */
  retry: boolean;
  message: string;
}

/**
 * The reading we ask for at registration. It was 60, which turned out to be more than a good many real fingers
 * ever give -- dry skin and years of work both wear the ridges down -- and shops were left pressing the same
 * thumb over and over at 54 and 57. Asking for 50 registers most of those people first time; anything fainter
 * is still offered as a choice rather than taken quietly.
 */
export const ENROL_MIN_QUALITY = 50;
/*
 * The lowest we will keep at all, once the person has tried for a while and asked us to take what they have.
 * Plenty of real fingers -- dry, worn thin by work, or simply older -- never read 60 on any press, and a bar
 * with nothing behind it meant those people could not be registered at all: the screen asked for the same
 * finger again for as long as they were willing to keep pressing. A weaker print is worth having, so long as
 * it is their choice and they are told it may take a second try at the scanner.
 */
export const ENROL_WEAK_QUALITY = 45;

/*
 * What the reader itself is told to accept anywhere a finger is being recognised.
 *
 * This is not the matching threshold -- the server decides who a print belongs to. It only decides whether the
 * reader hands us an image at all, and it has to sit at or below the faintest print we are willing to register.
 * It did not: the scanner desk asked the reader for 60 and the signed capture for 55, so somebody registered at
 * 48 would have been enrolled perfectly well and then stood at the scanner every morning with nothing
 * happening at all -- no refusal, no message, just a reader that never reported a finger. A marginal press now
 * reaches the server, which either recognises it or says so.
 */
const READ_FLOOR = ENROL_WEAK_QUALITY;

export async function enrolRead(timeoutSec = 12, minQuality = ENROL_MIN_QUALITY): Promise<EnrolRead> {
  let r: { ErrorCode: string; ErrorDescription?: string; IsoTemplate?: string; Quality?: number; Nfiq?: number };
  try {
    // A low floor on the reader's side so a weak press still comes back and can be talked about, instead of
    // being refused with a message nobody can act on.
    r = await mantra('capture', { Quality: 25, TimeOut: timeoutSec }, (timeoutSec + 5) * 1000);
  } catch {
    mantraBase = null;
    return { ok: false, retry: false, message: 'Lost contact with the scanner. Check it is plugged in, then try again.' };
  }
  if (/time ?out|-1140/i.test(`${r.ErrorCode} ${r.ErrorDescription ?? ''}`)) {
    return { ok: false, retry: true, message: '' };
  }
  if (r.ErrorCode !== '0' || !r.IsoTemplate) {
    return { ok: false, retry: true, message: r.ErrorDescription || 'That press didn’t read. Place the finger flat on the glass and hold still.' };
  }
  const q = r.Quality ?? 0;
  if (q < minQuality) {
    return {
      ok: false, retry: true, quality: q, nfiq: r.Nfiq,
      message: `That press read ${q} out of 100 — not clear enough to keep. Wipe the finger and the glass, press flat over the middle of the window, and hold still for a second.`,
    };
  }
  return { ok: true, retry: false, template: r.IsoTemplate, quality: q, nfiq: r.Nfiq, message: '' };
}

/**
 * Is this the same finger as the one already taken? Registering a left thumb on top of a right one makes a
 * person who is recognised half the time, which looks like the scanner being unreliable. Null means the reader
 * could not say, and the caller should let it pass rather than block on a question it cannot answer.
 */
export async function sameFinger(a: string, b: string): Promise<boolean | null> {
  try {
    const r = await mantra<{ ErrorCode: string; Status?: boolean }>('verify', { ProbTemplate: a, GalleryTemplate: b, BioType: 'FMR' }, 10_000);
    return r.ErrorCode === '0' ? !!r.Status : null;
  } catch { return null; }
}

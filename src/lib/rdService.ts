import { isNativeApp } from './native';

/**
 * UIDAI Registered Device ("RD Service") fingerprint scanners — the Mantra MFS110 / MFS100 L1 and the same family
 * from Startek, Morpho and Precision — plugged into the shop's Windows PC.
 *
 * The scanner's own software runs a tiny web server on this PC (ports 11100 upwards). A page asks it three things,
 * each with its own HTTP method:
 *   RDSERVICE  → is it installed and ready, and which paths to use for the rest
 *   DEVICEINFO → make, model and the scanner's serial number
 *   CAPTURE    → read a finger now
 *
 * What a capture gives back is encrypted for UIDAI: nobody else, us included, can read the fingerprint or tell whose
 * finger it is. So it is used for what it can honestly prove — that a live finger was placed on this exact registered
 * scanner at this moment — which is what a check-in by a person who is already signed in needs. Matching one finger
 * against the whole staff list (the kiosk, where nobody signs in) needs templates, which only the vendor's own client
 * service gives; that is `mantraDriver` in thumbScanner.ts.
 *
 * `http://127.0.0.1` is treated as a safe address by browsers, so an https page may talk to it.
 */

export interface RdDevice { base: string; capturePath: string; info: string; model: string; serial: string }
export interface RdCapture { serial: string; model: string; quality: number; hash: string }

/**
 * Ports the RD Service may sit on. The spec allows 11100-11120, but every scanner in the shops we see answers in the
 * first few, so only those are asked, all at once: a long walk up the range fills the browser log with refusals.
 */
const PORTS = [11100, 11101, 11102, 11103, 11104, 11105];
const xml = (t: string) => new DOMParser().parseFromString(t, 'text/xml');
const attr = (doc: Document, tag: string, name: string) => doc.getElementsByTagName(tag)[0]?.getAttribute(name) ?? '';
/** DEVICEINFO puts the serial in <additional_info><Param name="srno" value="…"/>. */
function param(doc: Document, name: string): string {
  for (const p of Array.from(doc.getElementsByTagName('Param'))) if (p.getAttribute('name') === name) return p.getAttribute('value') ?? '';
  return '';
}

async function call(url: string, method: string, body?: string, ms = 5000): Promise<string> {
  const r = await fetch(url, {
    method, body,
    headers: body ? { 'Content-Type': 'text/xml; charset=utf-8' } : undefined,
    signal: AbortSignal.timeout(ms),
  });
  return r.text();
}

let found: RdDevice | null = null;
/** No scanner on this computer: asked once, then taken as settled until the page is opened again. */
let searched: Promise<RdDevice> | null = null;

/** Which of the ports answers RDSERVICE first. All are asked together so a computer with no scanner costs one round. */
async function firstPort(): Promise<{ base: string; doc: Document }> {
  const tries = PORTS.map(async (port) => {
    const base = `http://127.0.0.1:${port}`;
    const doc = xml(await call(base + '/', 'RDSERVICE', undefined, 2500));
    if (!attr(doc, 'RDService', 'status')) throw new Error('not an RD Service');
    return { base, doc };
  });
  return Promise.any(tries).catch(() => {
    throw new Error('No fingerprint scanner found on this computer. Plug in the scanner and install its RD Service, then try again.');
  });
}

/**
 * Finds the scanner on this PC and reads its model and serial. Remembered until it stops answering.
 * Throws with a message the shopkeeper can act on.
 */
export async function findRdDevice(force = false): Promise<RdDevice> {
  if (found && !force) return found;
  if (searched && !force) return searched;
  searched = (async () => {
    const { base, doc } = await firstPort();
    const status = attr(doc, 'RDService', 'status');
    const info = attr(doc, 'RDService', 'info');
    if (status.toUpperCase() !== 'READY') throw new Error(`The fingerprint scanner says “${status}”. Plug it in, open the RD Service once, then try again.`);
    // The service lists its own paths; fall back to the usual ones when it doesn't.
    let capturePath = '/rd/capture'; let infoPath = '/rd/info';
    for (const i of Array.from(doc.getElementsByTagName('Interface'))) {
      const id = (i.getAttribute('id') ?? '').toUpperCase(); const path = i.getAttribute('path') ?? '';
      if (id === 'CAPTURE' && path) capturePath = path;
      if (id === 'DEVICEINFO' && path) infoPath = path;
    }
    let model = ''; let serial = '';
    try {
      const d = xml(await call(base + infoPath, 'DEVICEINFO', undefined, 4000));
      model = param(d, 'mi') || attr(d, 'DeviceInfo', 'mi') || '';
      serial = param(d, 'srno') || param(d, 'SerialNo') || '';
    } catch { /* some versions answer DEVICEINFO only right after a capture */ }
    found = { base, capturePath, info, model: model || info.split(',')[0] || 'Fingerprint scanner', serial };
    return found;
  })();
  return searched;
}

/**
 * Is a scanner plugged in? Never throws — for deciding whether to offer the option at all. A scanner is wired to a
 * computer, never to a phone, so the phone app doesn't go looking.
 */
export const rdAvailable = async (): Promise<RdDevice | null> => (isNativeApp() ? null : findRdDevice().catch(() => null));

const PID_OPTIONS =
  '<?xml version="1.0"?><PidOptions ver="1.0">'
  + '<Opts fCount="1" fType="0" iCount="0" iType="0" pCount="0" pType="0" format="0" pidVer="2.0" timeout="20000" posh="UNKNOWN" env="P" />'
  + '</PidOptions>';

/** Errors the RD Service returns, in words a shopkeeper understands. */
function captureError(code: string, info: string): string {
  if (code === '700' || /timeout/i.test(info)) return 'No finger was read. Place your finger flat on the scanner and hold it still.';
  if (code === '720' || /device not ready|not connected/i.test(info)) return 'The scanner isn’t ready. Unplug it, plug it back in, then try again.';
  if (code === '730' || /capture.*fail/i.test(info)) return 'The scan didn’t come through. Wipe the glass, then try again.';
  return info || `The scanner reported error ${code}.`;
}

/**
 * Reads a finger now. Resolves with the scanner's serial and a fingerprint of the capture (never the capture itself,
 * which stays on this PC). Rejects with a message to show the person.
 */
export async function rdCapture(): Promise<RdCapture> {
  const dev = await findRdDevice();
  let text: string;
  try {
    text = await call(dev.base + dev.capturePath, 'CAPTURE', PID_OPTIONS, 30_000);
  } catch {
    found = null; searched = null;
    throw new Error('Lost contact with the fingerprint scanner. Check that it is plugged in, then try again.');
  }
  const doc = xml(text);
  const code = attr(doc, 'Resp', 'errCode');
  const info = attr(doc, 'Resp', 'errInfo');
  if (code !== '0') throw new Error(captureError(code, info));
  const data = doc.getElementsByTagName('Data')[0]?.textContent ?? '';
  const hmac = doc.getElementsByTagName('Hmac')[0]?.textContent ?? '';
  if (!data) throw new Error('The scanner sent an empty reading. Please try again.');
  const serial = param(doc, 'srno') || dev.serial;
  const model = param(doc, 'mi') || dev.model;
  return {
    serial: serial || 'unknown',
    model: model || 'Fingerprint scanner',
    quality: Number(attr(doc, 'Resp', 'qScore')) || 0,
    hash: await sha256Hex(data + hmac),
  };
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

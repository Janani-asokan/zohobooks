/**
 * Punches kept on the device when there is no internet.
 *
 * A salesman at a site with no signal, or the shop tablet when the broadband is down, must still be able to punch.
 * The punch is written to this device (IndexedDB, which survives closing the browser or restarting the machine)
 * and sent when the connection comes back. Three things make that safe to count for pay:
 *
 *   - every punch carries the time it was made at, so it lands on the day it was worked, not the day it was sent;
 *   - every punch carries its own ref, so a lost reply or a second tab never punches somebody in twice;
 *   - the server marks anything that did not arrive live, so the owner can always see which punches were held.
 *
 * Selfies are kept with the punch, so a shop on "Selfie + location" is not stopped by a dead connection.
 */
import { api, ApiError } from '@/api/client';
import { isNetworkError } from '@/lib/offlineQueue';
import { API_BASE } from '@/lib/platform';

export type PunchWhere = 'me' | 'kiosk';

export interface HeldPunch {
  ref: string;
  where: PunchWhere;
  /** The business this punch belongs to; the kiosk's is its key, so one device can serve one kiosk. */
  shopId: string;
  /** Who it is for, for the list on screen. The server decides from the login or the finger, never from this. */
  who: string;
  kind: 'in' | 'out';
  madeAt: string;
  body: Record<string, unknown>;
  status: 'waiting' | 'sending' | 'failed' | 'sent';
  attempts: number;
  lastError?: string;
  sentAt?: string;
}

const DB = 'c360-attendance';
const STORE = 'punches';
let dbp: Promise<IDBDatabase> | null = null;
const open = () => (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'ref' }); };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => { dbp = null; reject(r.error); };
}));
const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
};

const listeners = new Set<() => void>();
const changed = () => { listeners.forEach((f) => f()); try { localStorage.setItem('c360.punch.ping', String(Date.now())); } catch { /* private mode */ } };
/** Re-render when the held punches change, in this tab or another one. */
export function onPunchQueueChange(fn: () => void) {
  listeners.add(fn);
  const storage = (e: StorageEvent) => { if (e.key === 'c360.punch.ping') fn(); };
  window.addEventListener('storage', storage);
  return () => { listeners.delete(fn); window.removeEventListener('storage', storage); };
}

/** A new punch ref: time first so they sort, then random. Never reused. */
export function newPunchRef() {
  const rnd = crypto.getRandomValues(new Uint8Array(9));
  return `pn-${Date.now().toString(36)}-${Array.from(rnd, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 14)}`;
}

export const allPunches = async (): Promise<HeldPunch[]> => ((await tx('readonly', (s) => s.getAll())) as HeldPunch[]).sort((a, b) => a.madeAt.localeCompare(b.madeAt));
export const savePunch = async (p: HeldPunch) => { await tx('readwrite', (s) => s.put(p)); changed(); };
export const dropPunch = async (ref: string) => { await tx('readwrite', (s) => s.delete(ref)); changed(); };

/** Punches on this device that have not reached the server yet. */
export async function heldPunches(shopId?: string): Promise<HeldPunch[]> {
  try { return (await allPunches()).filter((p) => p.status !== 'sent' && (!shopId || p.shopId === shopId)); } catch { return []; }
}

/** Keep a punch that could not be sent. The screen can tell the person they are checked in. */
export async function holdPunch(p: Omit<HeldPunch, 'ref' | 'status' | 'attempts'> & { ref?: string }): Promise<HeldPunch> {
  const held: HeldPunch = { ...p, ref: p.ref ?? newPunchRef(), status: 'waiting', attempts: 0 };
  await savePunch(held);
  return held;
}

/** The server refused this punch for good (a rule, not the network), so trying again cannot help. */
const refusedForGood = (e: unknown) => e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 408 && e.status !== 429;

/** The kiosk has no login, so it sends its key rather than a cookie (the same call Kiosk.tsx makes). */
async function sendKiosk(key: string, body: Record<string, unknown>) {
  const r = await fetch(`${API_BASE}/api/kiosk/punch`, {
    method: 'POST', credentials: 'omit',
    headers: { 'X-Kiosk-Key': key, 'X-Requested-With': 'ledgerly', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error ?? 'Something went wrong. Try again.', j.code ?? 'error');
  return j;
}

let running: Promise<{ sent: HeldPunch[]; failed: HeldPunch[] }> | null = null;

/**
 * Sends this device's held punches, oldest first, so a day reads in the order it was worked. Sent punches are kept
 * a day so the person can see what happened, then cleared. Only one send runs at a time per tab.
 *
 * `kioskKey` is given on the kiosk, where there is no login; the punch then goes to the kiosk's own endpoint.
 */
export function sendHeldPunches(shopId: string, opts: { kioskKey?: string; retry?: string } = {}) {
  return (running ??= (async () => {
    const sent: HeldPunch[] = [];
    const failed: HeldPunch[] = [];
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return { sent, failed };
      const now = Date.now();
      for (const p of await allPunches()) {
        if (p.status === 'sent') { if (p.sentAt && now - Date.parse(p.sentAt) > 86_400_000) await dropPunch(p.ref); continue; }
        if (p.shopId !== shopId) continue; // another business or kiosk on this device: sent when that one is open
        if (p.status === 'failed' && opts.retry !== p.ref) continue;
        if (p.where === 'kiosk' && !opts.kioskKey) continue;
        await savePunch({ ...p, status: 'sending' });
        try {
          const body = { ...p.body, clientRef: p.ref, madeAt: p.madeAt };
          if (p.where === 'kiosk') await sendKiosk(opts.kioskKey!, body);
          else await api.post('/shop/attendance/mark', body, { timeoutMs: 20_000 });
          const done: HeldPunch = { ...p, status: 'sent', attempts: p.attempts + 1, sentAt: new Date().toISOString(), lastError: undefined };
          await savePunch(done);
          sent.push(done);
        } catch (e) {
          if (refusedForGood(e)) {
            // The server will not take it however often we ask: show it to the person instead of retrying for ever.
            const bad: HeldPunch = { ...p, status: 'failed', attempts: p.attempts + 1, lastError: (e as Error).message };
            await savePunch(bad);
            failed.push(bad);
            continue;
          }
          // Still offline, the server is waking up, or the login expired: leave it waiting and stop for now, so the
          // rest of the queue keeps its order.
          await savePunch({
            ...p, status: 'waiting', attempts: p.attempts + 1,
            lastError: e instanceof ApiError && e.status === 401 ? 'Sign in again to send this punch' : undefined,
          });
          break;
        }
      }
      return { sent, failed };
    } finally {
      running = null;
    }
  })());
}

export { isNetworkError };

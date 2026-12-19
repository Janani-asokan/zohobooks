import crypto from 'node:crypto';
import { config } from '../config';

/*
 * Aadhaar numbers at rest.
 *
 * A lender records a borrower's Aadhaar because a borrower with no shop and no card is otherwise hard to tell
 * apart from a borrower with the same name in the next street. It is also, under the DPDP Act, about as sensitive
 * as a number gets, and the UIDAI's own rules forbid keeping it where it can simply be read.
 *
 * So the number itself is sealed with AES-256-GCM under AADHAAR_KEY, which lives in the environment and not in
 * Postgres. Three things are stored:
 *
 *   aadhaar_enc    the sealed number, as JSON, which only the server with the key can open
 *   aadhaar_hash   a keyed hash, which finds the same number twice without revealing it
 *   aadhaar_last4  the last four digits, which is all any screen, report or receipt ever shows
 *
 * The whole number is never sent to a browser. A stolen database, a restored backup or a careless `SELECT *`
 * yields four digits and two blobs.
 */

/** The sealed form, stored in the jsonb column. */
export interface SealedAadhaar { v: 1; iv: string; tag: string; ct: string }

function key(): Buffer | null {
  const raw = config.aadhaarKey.trim();
  if (!raw) return null;
  const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  return buf.length === 32 ? buf : null;
}

export const aadhaarKeyReady = () => key() !== null;
/** Set but unusable, which is a different problem from not set at all, and worth saying so. */
export const aadhaarKeyMalformed = () => config.aadhaarKey.trim() !== '' && key() === null;

/*
 * The Verhoeff check digit, which every real Aadhaar number carries as its twelfth digit. Catching a mistyped
 * number here saves a lender from lending against a number that belongs to nobody.
 */
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/** True for twelve digits that pass the Verhoeff check and do not start with 0 or 1, as UIDAI numbers never do. */
export function validAadhaar(digits: string) {
  if (!/^[2-9]\d{11}$/.test(digits)) return false;
  let c = 0;
  const rev = digits.split('').reverse();
  for (let i = 0; i < rev.length; i++) c = D[c]![P[i % 8]![Number(rev[i])]!]!;
  return c === 0;
}

/** Strips spaces and hyphens, which is how people write the number down. */
export const normalizeAadhaar = (raw: string) => raw.replace(/[\s-]/g, '');

export class AadhaarKeyMissing extends Error {}

export function sealAadhaar(digits: string): { enc: SealedAadhaar; hash: string; last4: string } {
  const k = key();
  if (!k) {
    throw new AadhaarKeyMissing(config.aadhaarKey.trim()
      ? 'AADHAAR_KEY is not a 32-byte key (64 hex characters, or base64), so Aadhaar numbers cannot be stored until it is fixed.'
      : 'AADHAAR_KEY is not set, so Aadhaar numbers cannot be stored. Generate one with: openssl rand -hex 32');
  }
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(digits, 'utf8'), c.final()]);
  return {
    enc: { v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') },
    // Keyed, so the same number hashes the same way for us and to nothing useful for anyone without the key. A
    // plain SHA-256 of a twelve-digit number is guessable by trying every number, which is why the key is in it.
    hash: crypto.createHmac('sha256', k).update(digits).digest('hex'),
    last4: digits.slice(-4),
  };
}

/** The keyed hash on its own, to look for a number without storing it. */
export function aadhaarHash(digits: string) {
  const k = key();
  if (!k) throw new AadhaarKeyMissing('AADHAAR_KEY is not set.');
  return crypto.createHmac('sha256', k).update(digits).digest('hex');
}

/**
 * Opens a sealed number. Used only where the whole number is genuinely needed — an export the owner asked for,
 * say — never to fill a screen. Returns null for a blob that will not open, so one bad row cannot break a list.
 */
export function openAadhaar(enc: unknown): string | null {
  const k = key();
  if (!k || !enc || typeof enc !== 'object') return null;
  const s = enc as Partial<SealedAadhaar>;
  if (s.v !== 1 || !s.iv || !s.tag || !s.ct) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(s.iv, 'base64'));
    d.setAuthTag(Buffer.from(s.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(s.ct, 'base64')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

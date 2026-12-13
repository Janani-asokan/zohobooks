import crypto from 'node:crypto';
import { config } from '../config';

/**
 * Fingerprint templates at rest.
 *
 * A template is not a picture of a finger, but it is still biometric data about a named person, and under the DPDP
 * Act it is ours to protect. So it never sits in the database in the clear: it is sealed with AES-256-GCM under a
 * key that lives in the environment (BIOMETRIC_KEY), not in Postgres. A stolen database dump, a restored backup or
 * a careless `SELECT *` therefore yields nothing a finger can be matched against.
 *
 * The sealed blob is [12-byte IV][16-byte GCM tag][ciphertext]. GCM authenticates as well as encrypts, so a
 * template that has been altered in the database fails to open rather than matching something unexpected.
 *
 * attendance_thumbs.template_v says which rows are sealed: 0 is a plaintext row from before this was added, 1 is
 * sealed. Reads handle both, so nobody has to re-enrol; writes always seal.
 */
export const BIOMETRIC_V_PLAIN = 0;
export const BIOMETRIC_V_GCM = 1;

const IV = 12;
const TAG = 16;

/** The 32-byte key, or null when none is configured. Accepts 64 hex characters or base64. */
function key(): Buffer | null {
  const raw = config.biometricKey.trim();
  if (!raw) return null;
  const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  return buf.length === 32 ? buf : null;
}

export const biometricKeyReady = () => key() !== null;
/** True when a key is set but unusable, so the server can say which of the two problems it has. */
export const biometricKeyMalformed = () => config.biometricKey.trim() !== '' && key() === null;

/**
 * Seals a template for storage. Throws when no key is configured: storing a fingerprint in the clear is not a
 * sensible fallback, and failing here is loud, early and fixable (set BIOMETRIC_KEY) rather than silent.
 */
export function sealTemplate(plain: Buffer): { blob: Buffer; version: number } {
  const k = key();
  if (!k) {
    throw new Error(config.biometricKey.trim()
      ? 'BIOMETRIC_KEY is not a 32-byte key (64 hex characters, or base64). Fingerprints cannot be stored until it is fixed.'
      : 'BIOMETRIC_KEY is not set, so fingerprints cannot be stored. Generate one with: openssl rand -hex 32');
  }
  const iv = crypto.randomBytes(IV);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return { blob: Buffer.concat([iv, c.getAuthTag(), body]), version: BIOMETRIC_V_GCM };
}

/**
 * Opens a stored template. Version 0 rows are returned as they are, so shops enrolled before this change keep
 * working. A sealed row that will not open (wrong key, altered bytes) returns null rather than throwing: one bad
 * row must not stop a kiosk matching everybody else's finger.
 */
export function openTemplate(blob: Buffer | null, version: number): Buffer | null {
  if (!blob) return null;
  if (version === BIOMETRIC_V_PLAIN) return blob;
  const k = key();
  if (!k || blob.length <= IV + TAG) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', k, blob.subarray(0, IV));
    d.setAuthTag(blob.subarray(IV, IV + TAG));
    return Buffer.concat([d.update(blob.subarray(IV + TAG)), d.final()]);
  } catch {
    return null;
  }
}

import { query } from '../db';
import { config } from '../config';

/**
 * The platform's own API keys — Anthropic for the assistant, Brevo for outgoing email — set in Super admin.
 *
 * Why these are not simply environment variables any more. A key has to be replaceable: ours was exposed in a
 * screenshot, and it stayed live for weeks because replacing it meant an SSH session, a file edit and a
 * restart. The awkwardness was the whole reason the exposure lasted. Rotating a key is now typing the new one
 * into a form, and it takes effect on the next request without restarting anything.
 *
 * The environment variables keep working and remain the fallback, so a server configured today is untouched.
 *
 * These values never leave the server. The API returns only the last four characters and whether a key is set,
 * the way the MSG91 key in this same row already works.
 */
export interface StoredSecrets { anthropicKey?: string; brevoKey?: string }

export async function storedSecrets(): Promise<StoredSecrets> {
  const [r] = await query<{ secrets: StoredSecrets | null }>('SELECT secrets FROM platform_config WHERE id = 1')
    .catch(() => [] as Array<{ secrets: StoredSecrets | null }>);
  return r?.secrets ?? {};
}

/**
 * Copies whatever is stored over the values read from the environment at boot.
 *
 * Done this way, rather than by making every reader asynchronous, because `config.ai.apiKey` and
 * `config.mail.brevoKey` are read from a dozen synchronous places including the mailer, and turning all of
 * them async to look up a value that changes once a year would be a large change for no gain. This runs at
 * startup and again after each save, so the running process always holds the current key.
 */
export async function applyStoredSecrets(): Promise<void> {
  const s = await storedSecrets().catch(() => ({} as StoredSecrets));
  if (s.anthropicKey) config.ai.apiKey = s.anthropicKey;
  if (s.brevoKey) config.mail.brevoKey = s.brevoKey;
}

/** The last four characters, which is enough to tell two keys apart and useless to anyone who sees it. */
const tail = (v: string) => (v ? `…${v.slice(-4)}` : '');

/** What Super admin shows: never a key, only whether there is one, where it came from and its last four. */
export async function secretsStatus() {
  const s = await storedSecrets();
  const one = (stored: string | undefined, env: string) => ({
    set: !!(stored || env),
    source: stored ? ('settings' as const) : env ? ('env' as const) : null,
    tail: tail(stored || env),
  });
  return {
    anthropic: one(s.anthropicKey, process.env.ANTHROPIC_API_KEY ?? ''),
    brevo: one(s.brevoKey, process.env.BREVO_API_KEY ?? ''),
  };
}

/**
 * Saves a new key. An empty string means "leave this one alone", so the form can be submitted to change one
 * key without re-typing the other; clearing a key is a separate, explicit action.
 */
export async function saveSecret(which: 'anthropic' | 'brevo', value: string | null): Promise<void> {
  const cur = await storedSecrets();
  const key = which === 'anthropic' ? 'anthropicKey' : 'brevoKey';
  const next = { ...cur };
  if (value === null) delete next[key];
  else next[key] = value;
  await query('UPDATE platform_config SET secrets = $1, updated_at = now() WHERE id = 1', [JSON.stringify(next)]);
  // Clearing puts the environment's value back in charge, so the whole config is rebuilt rather than patched.
  config.ai.apiKey = next.anthropicKey || (process.env.ANTHROPIC_API_KEY ?? '');
  config.mail.brevoKey = next.brevoKey || (process.env.BREVO_API_KEY ?? '');
}

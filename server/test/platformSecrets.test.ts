import { beforeAll, afterEach, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';
import { config } from '../src/config';
import { applyStoredSecrets, saveSecret, secretsStatus } from '../src/services/platformSecrets';

/**
 * The platform's own API keys, set in Super admin.
 *
 * These exist because a key that can only be replaced over SSH does not get replaced: one of ours was exposed
 * and stayed live for weeks. So what is guarded here is that rotation actually works end to end, and that the
 * key itself never travels back to a browser -- a settings page that shows you the key is a second place for
 * it to leak from.
 */
let admin: Awaited<ReturnType<typeof login>>;
const envAi = process.env.ANTHROPIC_API_KEY;
const envMail = process.env.BREVO_API_KEY;

beforeAll(async () => {
  await freshDb();
  admin = await login('admin@ledgerly.in', 'admin123');
});
afterEach(async () => {
  await query('UPDATE platform_config SET secrets = NULL WHERE id = 1');
  process.env.ANTHROPIC_API_KEY = envAi; process.env.BREVO_API_KEY = envMail;
  await applyStoredSecrets();
});

describe('The platform’s API keys', () => {
  it('replaces a key without a restart, and the new one is what the code reads', async () => {
    const before = config.ai.apiKey;
    const r = await admin.put('/api/platform/secrets').send({ which: 'anthropic', value: 'sk-ant-rotated-0000-abcd' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // The process is using it already: this is the whole point of being able to rotate it here.
    expect(config.ai.apiKey).toBe('sk-ant-rotated-0000-abcd');
    expect(config.ai.apiKey).not.toBe(before);
    // And a fresh process would pick the same one up.
    config.ai.apiKey = 'something-else';
    await applyStoredSecrets();
    expect(config.ai.apiKey).toBe('sk-ant-rotated-0000-abcd');
  });

  it('never sends a key back, only its last four characters', async () => {
    await admin.put('/api/platform/secrets').send({ which: 'brevo', value: 'xkeysib-secret-value-9876' });
    const r = await admin.get('/api/platform/secrets');
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain('xkeysib-secret-value-9876');
    expect(JSON.stringify(r.body)).not.toContain('secret-value');
    expect(r.body.brevo).toMatchObject({ set: true, source: 'settings', tail: '…9876' });
  });

  it('falls back to the server’s own key when ours is cleared', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-from-the-server';
    await saveSecret('anthropic', 'sk-ant-from-settings');
    expect(config.ai.apiKey).toBe('sk-ant-from-settings');
    expect((await secretsStatus()).anthropic.source).toBe('settings');
    await saveSecret('anthropic', null);
    expect(config.ai.apiKey).toBe('sk-ant-from-the-server');
    expect((await secretsStatus()).anthropic.source).toBe('env');
  });

  it('will not take a key that is obviously not one, and will not let a shop near any of this', async () => {
    expect((await admin.put('/api/platform/secrets').send({ which: 'anthropic', value: 'short' })).status).toBe(400);
    expect((await admin.put('/api/platform/secrets').send({ which: 'nope', value: 'aaaaaaaaaa' })).status).toBe(400);
    const owner = await login('owner@shop.com', 'owner123');
    expect((await owner.get('/api/platform/secrets')).status).toBe(401);
  });

  it('records the change without recording the key', async () => {
    await admin.put('/api/platform/secrets').send({ which: 'brevo', value: 'xkeysib-audit-check-5555' });
    const [row] = await query("SELECT details FROM audit_log WHERE entity = 'platform_config' ORDER BY at DESC LIMIT 1");
    expect(JSON.stringify(row?.details ?? {})).not.toContain('xkeysib-audit-check-5555');
    expect(row.details).toMatchObject({ secret: 'brevo', action: 'replaced' });
  });
});

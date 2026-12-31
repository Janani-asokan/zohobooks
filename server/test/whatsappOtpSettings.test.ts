import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';
import { query } from '../src/db';

/**
 * Super admin → Configuration → WhatsApp. The save accepts five things about the sign-in code: the widget ID,
 * whether it is on, the retry channel, whether the code travels by widget or by an approved template, and which
 * template that is. Everything saved has to come back, because the form fills itself from what it reads: a field
 * the read leaves out arrives as undefined, which empties the box on screen and -- for the template -- took the
 * whole page down with it.
 */
beforeAll(async () => {
  await freshDb();
  // WhatsApp refuses to save until MSG91 has a key; it is the same one SMS uses.
  await query(`UPDATE platform_config SET sms = jsonb_build_object('authKey', 'k-test', 'templateId', 't-1', 'enabled', false) WHERE id = 1`);
  await query("UPDATE super_admins SET must_change_password = false WHERE email = 'admin@ledgerly.in'");
});

const settings = {
  integratedNumber: '919840012345',
  pay: { name: '', lang: '', enabled: false, vars: [] },
  otp: { widgetId: 'abc123', enabled: true, retryChannel: 'whatsapp', mode: 'template', template: { name: 'corpus_360_authentication_otp', lang: 'en' } },
};

describe('the WhatsApp sign-in code settings', () => {
  it('give back everything they were given, on the save and on the next read', async () => {
    const s = await login('admin@ledgerly.in', 'admin123');
    const saved = await s.put('/api/platform/whatsapp').send(settings);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    for (const body of [saved.body, (await s.get('/api/platform/whatsapp')).body]) {
      expect(body.otp.widgetId).toBe('abc123');
      expect(body.otp.enabled).toBe(true);
      expect(body.otp.retryChannel, 'the retry channel was not read back').toBe('whatsapp');
      expect(body.otp.mode, 'the choice between widget and template was not read back').toBe('template');
      expect(body.otp.template, 'the template was not read back at all').toEqual({ name: 'corpus_360_authentication_otp', lang: 'en' });
    }
  });
});

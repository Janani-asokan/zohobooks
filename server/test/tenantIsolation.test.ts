import { query } from '../src/db';
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb } from './helpers';

/*
 * Every table that holds one shop's data must be fenced off by the database itself.
 *
 * Postgres row-level security does that: `withTenant` sets app.shop_id for the transaction, and the policy on
 * each table confines every statement to that shop. It is FORCE ROW LEVEL SECURITY rather than plain ENABLE,
 * which matters -- the owner of a table is exempt from its own policies otherwise, and the application
 * connects as the role that owns them. Without FORCE the fence would be there and open.
 *
 * Some tables carry shop_id and still cannot live behind the policy, because they are read on paths where no
 * shop is known yet: signing in (which shop comes from the user), a payment gateway calling back, a public
 * share link, a kiosk identifying itself by device token, and the platform console, which is meant to see
 * every shop. Those are listed here one by one. The point of the list is that it is explicit: a table added
 * later cannot quietly join it, and whoever adds one has to say which side of the fence it belongs on.
 */
const NO_POLICY_ON_PURPOSE: Record<string, string> = {
  users: 'read while signing in, before the shop is known',
  user_shops: 'maps a person to their shops, so it cannot be scoped to one',
  role_permissions: 'read while building the session, before app.shop_id is set',
  shop_features: 'the subscription gate reads it before the tenant transaction opens',
  subscription_payments: 'written by the payment gateway callback, which has no session',
  public_links: 'opened by a share link, with nobody signed in',
  shared_files: 'the same, for an emailed or shared report',
  sales_leads: 'captured from the public site',
  attendance_kiosks: 'a kiosk identifies itself by device token, not by a user',
  attendance_connectors: 'the fingerprint bridge does the same',
  attendance_pair_codes: 'read while a device is being paired, before it belongs to anyone',
  wa_conversations: 'written by the WhatsApp callback, which has no session',
  email_log: 'platform-wide delivery log, read across shops in the console',
  api_calls: 'platform-wide call log, the same',
  message_sends: 'what became of each text sent: a sign-in code goes out before anyone is signed in, and the delivery report arrives with no session',
  ai_usage: 'platform-wide AI usage, the same',
  ai_topups: 'platform-wide AI top-up requests, the same',
};

describe('tenant isolation', () => {
  beforeAll(async () => { await freshDb(); });

  it('fences off every table of shop data, and forces the fence on its owner', async () => {
    const rows = await query<{ table: string; rls: boolean; forced: boolean; policies: number }>(`
      SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      WHERE c.relkind = 'r' AND EXISTS (
        SELECT 1 FROM information_schema.columns col
        WHERE col.table_schema = 'public' AND col.table_name = c.relname AND col.column_name = 'shop_id')
      ORDER BY 1`);

    // If this ever came back empty the check below would pass by having nothing to look at.
    expect(rows.length, 'no tables with a shop_id column were found').toBeGreaterThan(90);

    const open = rows
      .filter((t) => !NO_POLICY_ON_PURPOSE[t.table])
      .filter((t) => !t.rls || !t.forced || t.policies === 0)
      .map((t) => `${t.table} (rls ${t.rls}, forced ${t.forced}, ${t.policies} policies)`);
    expect(open, 'these hold one shop’s data with nothing in the database keeping another shop out').toEqual([]);
  });

  it('keeps the list of exceptions honest', async () => {
    // An exception for a table that no longer exists, or that has since been fenced off, is misleading.
    const rows = await query<{ table: string; forced: boolean; policies: number }>(`
      SELECT c.relname AS table, c.relforcerowsecurity AS forced, (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public' WHERE c.relkind = 'r'`);
    const byName = new Map(rows.map((r) => [r.table, r]));
    for (const [name, why] of Object.entries(NO_POLICY_ON_PURPOSE)) {
      expect(byName.has(name), `${name} is listed as an exception but there is no such table`).toBe(true);
      expect(why.length, `say why ${name} is an exception`).toBeGreaterThan(20);
      const t = byName.get(name)!;
      expect(t.forced && t.policies > 0, `${name} is fenced off after all -- take it off the list`).toBe(false);
    }
  });
});

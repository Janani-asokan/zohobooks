import { beforeAll, describe, expect, it } from 'vitest';
import { query, withTenant } from '../src/db';
import { activateFeature } from '../src/services/features';
import { chartOfAccounts, ledgerEntries } from '../src/services/ledger';
import { app, freshDb, login, today } from './helpers';

/*
 * Double-entry, voucher by voucher.
 *
 * The books already had a test that the trial balance ties, but only in total. A total says the books are wrong
 * without saying which entry is wrong, and it says nothing at all about a kind of transaction the demo data
 * happens not to contain. These check every voucher the ledger produces, one at a time, and name the one that
 * fails.
 */
let owner: Awaited<ReturnType<typeof login>>;
let shopId: string;

const LONG_AGO = '2000-01-01';

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  shopId = String((await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id);
  await withTenant(shopId, (db) => activateFeature(db, shopId, 'accounting', { level: 'standard', source: 'complimentary', endsOn: null, note: 'test' }, 'test'));
}, 120_000);

const book = () => withTenant(shopId, (db) => ledgerEntries(db, shopId, today(), LONG_AGO));
const r2 = (n: number) => Math.round(n * 100) / 100;

describe('every voucher in the book', () => {
  it('has its debits equal to its credits, and says which one does not', async () => {
    const entries = await book();
    expect(entries.length, 'the demo book is empty, so this proves nothing').toBeGreaterThan(5);
    for (const e of entries) {
      const debit = r2(e.lines.reduce((s, l) => s + l.debit, 0));
      const credit = r2(e.lines.reduce((s, l) => s + l.credit, 0));
      expect(Math.abs(debit - credit), `${e.source} ${e.number || e.sourceId} (${e.description}) is out by ${r2(debit - credit)}`).toBeLessThan(0.005);
    }
  });

  it('has at least two lines, each one-sided', async () => {
    for (const e of await book()) {
      expect(e.lines.length, `${e.source} ${e.number} has ${e.lines.length} line(s)`).toBeGreaterThan(1);
      for (const l of e.lines) {
        // A line carrying both a debit and a credit is a posting someone built wrong; it hides inside a voucher
        // that still ties, so no total would ever show it.
        expect(l.debit > 0 && l.credit > 0, `${e.source} ${e.number}: ${l.account} is both debited and credited`).toBe(false);
        expect(l.debit >= 0 && l.credit >= 0, `${e.source} ${e.number}: ${l.account} has a negative amount`).toBe(true);
      }
    }
  });

  it('posts only to accounts the chart of accounts actually has', async () => {
    // A posting to a key that is not in the chart is dropped from the trial balance, so the money simply
    // disappears from the reports. This is the check a total cannot make.
    const coa = await withTenant(shopId, (db) => chartOfAccounts(db, shopId));
    const unknown = new Map<string, string>();
    for (const e of await book()) for (const l of e.lines) if (!coa.has(l.account)) unknown.set(l.account, `${e.source} ${e.number || e.sourceId}`);
    expect([...unknown].map(([a, v]) => `${a} (posted by ${v})`), 'accounts posted to but missing from the chart').toEqual([]);
  });

  it('covers the kinds of transaction a shop actually makes', async () => {
    // If the demo book stops containing one of these, the checks above quietly stop testing it.
    const sources = new Set((await book()).map((e) => e.source));
    // The demo book has no manual journal in it -- that one is made and checked below.
    for (const s of ['opening', 'invoice', 'stock']) expect([...sources], `the book has no ${s} to check`).toContain(s);
    expect(sources.size, 'the book draws on fewer kinds of transaction than it used to').toBeGreaterThanOrEqual(5);
  });
});

describe('the book after today’s work', () => {
  it('still balances once a manual journal is posted', async () => {
    const before = (await book()).length;

    // A manual journal: the one voucher a human types by hand, so the one most able to be wrong. The accounts
    // are read from the shop's own chart rather than named here, so the test follows a renamed account.
    const accounts: Array<{ key: string; type: string; archived?: boolean }> = (await owner.get('/api/shop/accounting/accounts')).body;
    const expense = accounts.find((a) => a.type === 'expense' && !a.archived)!;
    const cash = accounts.find((a) => a.key === 'cash')!;
    expect(expense?.key, 'the chart has no expense account to post to').toBeTruthy();

    const j = await owner.post('/api/shop/accounting/journals').send({
      date: today(), reference: 'TEST-J1', notes: 'Something paid for in cash',
      lines: [{ account: expense.key, debit: 5000, credit: 0, description: 'Paid out' }, { account: cash.key, debit: 0, credit: 5000, description: 'From the cash box' }],
    });
    expect(j.status, JSON.stringify(j.body)).toBe(200);

    const entries = await book();
    expect(entries.length).toBeGreaterThan(before);
    for (const e of entries) {
      const d = r2(e.lines.reduce((s, l) => s + l.debit, 0));
      const c = r2(e.lines.reduce((s, l) => s + l.credit, 0));
      expect(Math.abs(d - c), `${e.source} ${e.number || e.sourceId} (${e.description}) is out by ${r2(d - c)}`).toBeLessThan(0.005);
    }

    // And the report a shop's accountant looks at agrees.
    const tb = (await owner.get(`/api/shop/accounting/trial-balance?asOf=${today()}`)).body;
    expect(tb.totalDebit).toBeCloseTo(tb.totalCredit, 2);
  });

  it('refuses a journal that does not balance, rather than posting it', async () => {
    const accounts: Array<{ key: string; type: string; archived?: boolean }> = (await owner.get('/api/shop/accounting/accounts')).body;
    const expense = accounts.find((a) => a.type === 'expense' && !a.archived)!;
    const r = await owner.post('/api/shop/accounting/journals').send({
      date: today(), reference: 'TEST-BAD', notes: 'Does not balance',
      lines: [{ account: expense.key, debit: 5000, credit: 0, description: '' }, { account: 'cash', debit: 0, credit: 4000, description: '' }],
    });
    expect(r.status, 'an unbalanced journal was accepted').toBe(400);
    const tb = (await owner.get(`/api/shop/accounting/trial-balance?asOf=${today()}`)).body;
    expect(tb.totalDebit).toBeCloseTo(tb.totalCredit, 2);
  });
});

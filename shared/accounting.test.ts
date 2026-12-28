import { describe, expect, it } from 'vitest';
import { ACCOUNT_SUBTYPES, BANK_CATEGORIES, debitNormal, LENDING_ACCOUNTS, SYSTEM_ACCOUNTS } from './accounting';

/*
 * The chart of accounts is a list, not a calculation, so nothing fails loudly when it goes wrong: a repeated
 * key quietly shadows an account, a repeated code puts two names on one line of a trial balance, and a
 * banking category pointing at an account that does not exist posts into nowhere. These guards are cheap and
 * the ledger is not a place to find out later.
 */
const ALL = [...SYSTEM_ACCOUNTS, ...LENDING_ACCOUNTS];
const repeats = (xs: string[]) => [...new Set(xs.filter((v, i) => xs.indexOf(v) !== i))];

describe('the chart of accounts holds together', () => {
  it('has no repeated key and no repeated code', () => {
    expect(repeats(ALL.map((a) => a.key))).toEqual([]);
    expect(repeats(ALL.map((a) => a.code))).toEqual([]);
  });

  it('gives every account a four-digit code and a subtype its type allows', () => {
    for (const a of ALL) {
      expect(a.code, `${a.key} code`).toMatch(/^\d{4}$/);
      expect(ACCOUNT_SUBTYPES[a.type].map((s) => s.id), `${a.key} subtype`).toContain(a.subtype);
      expect(a.name.trim(), `${a.key} name`).not.toBe('');
      expect(a.description.trim(), `${a.key} description`).not.toBe('');
    }
  });

  it('points every banking category at an account that exists', () => {
    const keys = new Set(ALL.map((a) => a.key));
    for (const c of BANK_CATEGORIES) {
      // exp:/bank:/acc: accounts are made as they are needed; a bare key must already be in the chart.
      if (c.account.includes(':')) expect(c.account, c.name).toMatch(/^(exp|bank|acc):.+/);
      else expect(keys.has(c.account), `${c.name} posts to ${c.account}, which is not an account`).toBe(true);
    }
  });

  it('knows which side each kind of account grows on', () => {
    expect(debitNormal('asset')).toBe(true);
    expect(debitNormal('expense')).toBe(true);
    expect(debitNormal('liability')).toBe(false);
    expect(debitNormal('income')).toBe(false);
    expect(debitNormal('equity')).toBe(false);
  });
});

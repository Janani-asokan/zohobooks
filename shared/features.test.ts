import { describe, expect, it } from 'vitest';
import { AI_PRICES, aiCost, capacityOf, CORE_FEATURES, FEATURES, featureByKey, featureForApi, featureForPage, hasFeature, offeredTo, USD_PER_CREDIT, yearlyFromMonthly } from './features';

/*
 * The catalogue decides what a paying shop can open and what it is charged. The file's own header said "the tests
 * check that every entry is consistent"; there were no tests. These are them.
 */
describe('the feature catalogue is consistent', () => {
  it('has one entry per key, each with at least one level', () => {
    const keys = FEATURES.map((f) => f.key);
    expect(new Set(keys).size, 'a feature key is used twice').toBe(keys.length);
    for (const f of FEATURES) {
      expect(f.levels.length, `${f.key} has no levels`).toBeGreaterThan(0);
      const lk = f.levels.map((l) => l.key);
      expect(new Set(lk).size, `${f.key} repeats a level key`).toBe(lk.length);
      for (const l of f.levels) expect(l.description.trim(), `${f.key}/${l.key} has no description`).not.toBe('');
    }
  });

  it('prices every level it offers, and nothing it does not', () => {
    for (const f of FEATURES) {
      const levels = f.levels.map((l) => l.key);
      // A level with no price is one a shop can pick and be charged nothing for.
      for (const l of levels) expect(f.defaultMonthly[l], `${f.key}/${l} has no price`).toBeGreaterThan(0);
      expect(Object.keys(f.defaultMonthly).sort(), `${f.key} prices a level it does not have`).toEqual([...levels].sort());
      if (f.defaultCredits) {
        expect(f.group, `${f.key} grants AI credits but is not an AI feature`).toBe('AI');
        expect(Object.keys(f.defaultCredits).sort()).toEqual([...levels].sort());
      }
    }
  });

  it('keeps capacity add-ons to capacity, and names their size the way capacityOf reads it', () => {
    for (const f of FEATURES.filter((x) => x.capacity)) {
      // They add stores or businesses, not screens, so they must not unlock paths of their own.
      expect(f.api, `${f.key} unlocks API paths`).toEqual([]);
      expect(f.pages, `${f.key} unlocks pages`).toEqual([]);
      for (const l of f.levels) expect(capacityOf({ [f.key]: l.key }, f.key), `${f.key}/${l.key}`).toBeGreaterThan(0);
    }
    expect(capacityOf({ extra_stores: 'plus3' }, 'extra_stores')).toBe(3);
    expect(capacityOf({}, 'extra_stores')).toBe(0);
    expect(capacityOf({ extra_stores: 'standard' }, 'extra_stores')).toBe(0);
  });

  it('anchors every path rule, so one feature does not unlock another’s screens', () => {
    for (const f of FEATURES) for (const re of [...f.api, ...f.pages]) expect(re.source.startsWith('^'), `${f.key}: ${re}`).toBe(true);
  });

  it('leaves core billing off the add-on list, whatever a shop has stored', () => {
    for (const k of CORE_FEATURES) expect(offeredTo({}).map((f) => f.key)).not.toContain(k);
    for (const k of CORE_FEATURES) expect(offeredTo({ [k]: 'standard' }).map((f) => f.key)).not.toContain(k);
  });
});

describe('whether a shop has a feature', () => {
  it('says yes to core billing even for a shop with nothing', () => {
    for (const k of CORE_FEATURES) expect(hasFeature({}, k)).toBe(true);
  });

  it('says no to an add-on the shop does not have', () => {
    expect(hasFeature({}, 'lending')).toBe(false);
    expect(hasFeature({ lending: 'standard' }, 'lending')).toBe(true);
  });

  it('compares levels in the order the catalogue lists them', () => {
    expect(hasFeature({ ai: 'standard' }, 'ai', 'standard')).toBe(true);
    expect(hasFeature({ ai: 'standard' }, 'ai', 'plus')).toBe(false);
    expect(hasFeature({ ai: 'plus' }, 'ai', 'standard')).toBe(true);
  });

  it('fails shut when either level is not one this feature has', () => {
    // Comparing positions alone answered true when either was unknown, so a gate with the level misspelled or
    // renamed opened the paid level to every shop instead of none.
    expect(hasFeature({ ai: 'standard' }, 'ai', 'Plus')).toBe(false);
    expect(hasFeature({ ai: 'standard' }, 'ai', 'enterprise')).toBe(false);
    expect(hasFeature({ ai: 'pro' }, 'ai', 'standard')).toBe(false);
    expect(hasFeature({ ai: 'pro' }, 'ai', 'ghost')).toBe(false);
    expect(hasFeature({ lending: 'standard' }, 'nonexistent_feature', 'standard')).toBe(false);
  });
});

describe('which feature a path belongs to', () => {
  it('finds the feature behind a page and an API path', () => {
    expect(featureForApi('/lending/borrowers')?.key).toBe('lending');
    expect(featureForPage('/app/microfinance')?.key).toBe('lending');
    expect(featureForApi('/customers')).toBeUndefined();          // core billing needs no add-on
    expect(featureForPage('/app/sales/invoices')).toBeUndefined();
  });

  it('keeps the field summary with field staff, not with AI', () => {
    // Both rules match /ai/field-summary and the answer is whichever entry comes first, so the order of the
    // catalogue is load-bearing. Reordering it would quietly move this path onto the AI add-on.
    expect(featureForApi('/ai/field-summary')?.key).toBe('field');
    expect(FEATURES.findIndex((f) => f.key === 'field')).toBeLessThan(FEATURES.findIndex((f) => f.key === 'ai'));
  });

  it('leaves the AI paths a shop needs without the add-on alone', () => {
    // The health score and the daily plan are core; they only call AI when the shop has the feature.
    for (const p of ['/ai/status', '/ai/briefing', '/ai/usage', '/ai/topup']) expect(featureForApi(p), p).toBeUndefined();
    expect(featureForApi('/ai/ask')?.key).toBe('ai');
  });
});

describe('what AI usage costs', () => {
  it('charges per million tokens, in credits of a fixed size', () => {
    const { usd, credits } = aiCost('claude-sonnet-5', { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(usd).toBeCloseTo(2, 10);
    expect(credits).toBeCloseTo(2 / USD_PER_CREDIT, 6);
    expect(aiCost('claude-sonnet-5', { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }).usd).toBe(0);
  });

  it('reads a dated model id as its family', () => {
    const dated = aiCost('claude-sonnet-5-20260514', { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(dated.usd).toBeCloseTo(aiCost('claude-sonnet-5', { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }).usd, 10);
  });

  it('never charges an unknown model less than the dearest it knows', () => {
    // The fallback used to be one named model that was not the dearest on cached reads, so an unlisted model
    // doing cache-heavy work -- most of what an assistant does -- was counted at a quarter of the true cost.
    for (const kind of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) {
      const u = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, [kind]: 1_000_000 };
      const unknown = aiCost('a-model-we-have-never-heard-of', u).usd;
      for (const known of Object.keys(AI_PRICES)) expect(unknown, `${kind} on ${known}`).toBeGreaterThanOrEqual(aiCost(known, u).usd - 1e-12);
    }
  });
});

describe('paying for a year', () => {
  it('gives two months free', () => {
    expect(yearlyFromMonthly(99)).toBe(990);
    for (const f of FEATURES) for (const l of f.levels) {
      const m = f.defaultMonthly[l.key]!;
      expect(yearlyFromMonthly(m), `${f.key}/${l.key}`).toBe(m * 10);
      expect(yearlyFromMonthly(m)).toBeLessThan(m * 12);
    }
  });
  it('knows every key it lists', () => {
    for (const f of FEATURES) expect(featureByKey(f.key)?.name).toBe(f.name);
    expect(featureByKey('nope')).toBeUndefined();
  });
});

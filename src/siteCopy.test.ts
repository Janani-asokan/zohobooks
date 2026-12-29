import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CORE_FEATURES, FEATURES, featureByKey } from '../shared/features';

/*
 * What the public pages promise about price has to be what we actually charge.
 *
 * The biometric section told visitors that "shifts, leave and field visits are optional add-ons from Rs 49 a
 * month". Shifts and leave are not add-ons at all -- attendance is a core feature, so they come with every
 * plan -- and the one add-on it did name, field visits, costs Rs 199. The figure quoted, 49, is the price of
 * recurring invoices, which has nothing to do with staff. A visitor could have bought expecting a quarter of
 * the real price.
 *
 * Prices live in one place and the copy in another, so nothing tied the two together. These checks do.
 */
const SITE = ['pages/Landing.tsx', 'pages/Pricing.tsx', 'components/site'];
const SRC = new URL('.', import.meta.url).pathname;

const priceOf = (key: string) => Math.min(...Object.values(featureByKey(key)!.defaultMonthly));

/** The cheapest thing a shop can actually buy: core features are already on, so they are not add-ons. */
const cheapestAddon = Math.min(
  ...FEATURES.filter((f) => f.available && !f.retired && !CORE_FEATURES.has(f.key)).flatMap((f) => Object.values(f.defaultMonthly)),
);

function copy(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const add = (p: string) => {
    if (statSync(p).isDirectory()) for (const n of readdirSync(p)) add(join(p, n));
    else if (/\.tsx$/.test(p)) out.push([p.replace(SRC, ''), readFileSync(p, 'utf8')]);
  };
  for (const s of SITE) add(join(SRC, s));
  return out;
}

describe('what the public pages say about price', () => {
  it('quotes only figures we really charge', () => {
    /*
     * Only "a month" claims are checked. The pages are full of other rupee figures -- sample invoices and
     * dashboards drawn into the artwork -- and those are illustrations, not prices.
     */
    const prices = new Set(FEATURES.flatMap((f) => Object.values(f.defaultMonthly)));
    const wrong: string[] = [];
    for (const [file, text] of copy())
      for (const m of text.matchAll(/₹([\d,]+)\s*a month/g)) {
        const n = Number(m[1]!.replace(/,/g, ''));
        if (!prices.has(n)) wrong.push(`₹${n} a month (in ${file}) is not the price of anything`);
      }
    expect(wrong).toEqual([]);
  });

  it('starts the add-ons at the price of the cheapest one', () => {
    const landing = readFileSync(join(SRC, 'pages/Landing.tsx'), 'utf8');
    const quoted = [...landing.matchAll(/add-?ons?[^.]*?from ₹([\d,]+) a month/gi)].map((m) => Number(m[1]!.replace(/,/g, '')));
    expect(quoted.length, 'the "add-ons from Rs X a month" line has moved or changed wording').toBeGreaterThan(0);
    for (const q of quoted) expect(q, 'the page undercuts or overstates the cheapest add-on').toBe(cheapestAddon);
  });

  it('prices field visits at what field visits costs', () => {
    const kit = readFileSync(join(SRC, 'components/site/BiometricKit.tsx'), 'utf8');
    const m = /field visits is a paid add-on, from ₹([\d,]+) a month/.exec(kit);
    expect(m, 'the field-visits price claim has moved or changed wording').not.toBeNull();
    expect(Number(m![1]!.replace(/,/g, ''))).toBe(priceOf('field'));
    // And it must not call anything core an add-on, which is how the old line went wrong.
    // 'pos' is core but has no catalogue row of its own, so there is no name to look for.
    for (const key of CORE_FEATURES) {
      const name = featureByKey(key)?.name;
      if (name) expect(kit, `${name} is a core feature and must not be called an add-on`).not.toMatch(new RegExp(`${name}[^.]*paid add-on`, 'i'));
    }
  });
});

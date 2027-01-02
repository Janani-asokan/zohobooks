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

/*
 * The rest of what the public pages assert about the product, added after an outside bug report found four
 * published contradictions in one afternoon: /privacy named Razorpay, the privacy policy and the billing
 * policy named PayU, and the security policy allowed only Cashfree — the gateway we actually use. The pricing
 * page sold "P&L and balance sheet" inside every plan while they are a ₹199 add-on. The home page marked
 * shifts, holidays and leave as an add-on although attendance is core. And a note to ourselves, "A photograph
 * of the device goes here", had been shipped to customers.
 *
 * Each of those is a sentence in one file disagreeing with a fact kept in another, which is exactly the kind
 * of thing that rots quietly between releases. So they are checked here rather than trusted.
 */
const POLICY_SRC = join(SRC, 'pages/policyDocs.ts');
const publicCopy = () => [...copy(), ['pages/policyDocs.ts', readFileSync(POLICY_SRC, 'utf8')] as [string, string],
  ['pages/Legal.tsx', readFileSync(join(SRC, 'pages/Legal.tsx'), 'utf8')] as [string, string]];

describe('what the public pages say about the product', () => {
  it('names one payment gateway, and it is the one we integrate', () => {
    const wrong: string[] = [];
    for (const [file, text] of publicCopy()) {
      for (const name of ['Razorpay', 'PayU']) {
        if (text.includes(name)) wrong.push(`${file} still tells customers we use ${name}`);
      }
    }
    expect(wrong).toEqual([]);
    // And the real one is named where money is discussed, so the pages are not simply silent.
    const billing = readFileSync(POLICY_SRC, 'utf8');
    expect(billing, 'no published page says who handles card and UPI details').toMatch(/Cashfree/);
  });

  it('never marks a core feature as an add-on in the module list', () => {
    const landing = readFileSync(join(SRC, 'pages/Landing.tsx'), 'utf8');
    // ax('...') is how the module list flags one line as an add-on.
    const flagged = [...landing.matchAll(/ax\('([^']+)'\)/g)].map((m) => m[1]!);
    const coreWords = [/shift/i, /holiday/i, /\bleave\b/i, /daily register/i, /counter billing/i];
    for (const line of flagged) {
      for (const w of coreWords) {
        expect(w.test(line), `"${line}" is marked an add-on, but attendance and POS come with every plan`).toBe(false);
      }
    }
  });

  it('does not sell an add-on’s reports as part of every plan', () => {
    const pricing = readFileSync(join(SRC, 'pages/Pricing.tsx'), 'utf8');
    const core = /const CORE = \[([\s\S]*?)\];/.exec(pricing);
    expect(core, 'the list of what every plan includes has moved').not.toBeNull();
    // "Full accounting" is a paid add-on, so its headline reports cannot also be in the base list.
    for (const claim of [/balance sheet/i, /trial balance/i, /chart of accounts/i, /\bledger\b/i]) {
      expect(claim.test(core![1]!), `every plan is advertised as including "${claim.source}", which is in the ${featureByKey('accounting')!.name} add-on`).toBe(false);
    }
  });

  it('every module the pricing page sells appears in the "every module" list', () => {
    const landing = readFileSync(join(SRC, 'pages/Landing.tsx'), 'utf8');
    /*
     * The list speaks to shopkeepers, so it says "More than one godown" rather than "Advanced inventory".
     * Matching on catalogue names would force the copy to read like a price sheet, so each module names the
     * wording that counts as mentioning it. A module with no entry here fails too: that is the point — a new
     * add-on cannot be sold without someone deciding how the home page says it.
     */
    const SAYS: Record<string, RegExp> = {
      quotes_orders: /Quotes, sales orders/i,
      recurring: /Recurring invoices/i,
      offers_loyalty: /Offers and loyalty/i,
      purchases: /Purchases/i,
      inventory_plus: /More than one godown/i,
      accounting: /Chart of accounts/i,
      tally: /Export to Tally/i,
      field: /Field visits/i,
      hr: /HR & people|HR &amp; people/i,
      ai: /Ask about your business/i,
      lending: /Microfinance/i,
    };
    const sold = FEATURES.filter((f) => f.available && !f.retired && !CORE_FEATURES.has(f.key) && !/^extra_/.test(f.key));
    const unmapped = sold.filter((f) => !SAYS[f.key]).map((f) => f.key);
    expect(unmapped, 'a module is sold that nobody has decided how to describe on the home page').toEqual([]);
    const missing = sold.filter((f) => !SAYS[f.key]!.test(landing)).map((f) => f.name);
    expect(missing, 'the home page calls itself "every module" but leaves these out').toEqual([]);
  });

  it('ships no notes to ourselves', () => {
    const bad: string[] = [];
    for (const [file, text] of publicCopy()) {
      for (const m of text.matchAll(/>([^<>{}]{0,80}(?:goes here|lorem ipsum|placeholder text|TODO|FIXME|coming soon\.\.\.)[^<>{}]{0,40})</gi)) {
        bad.push(`${file}: "${m[1]!.trim()}"`);
      }
    }
    expect(bad, 'placeholder copy is live on the website').toEqual([]);
  });
});

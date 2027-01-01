import { describe, expect, it } from 'vitest';
import { canonicalState, checkGstin, gstinCheckDigit, GSTIN_RE, hsnNote, INDIAN_STATES, isInterState, stateCode, stateFromCode, STATE_CODES } from './gst';

/*
 * GST is what this product is for, and none of this was covered. The one that matters most is isInterState:
 * it is a single boolean, and it decides between CGST + SGST and IGST on every bill a shop issues.
 */
describe('state codes', () => {
  it('holds every current code once, and none of the retired ones', () => {
    const codes = Object.values(STATE_CODES);
    expect(new Set(codes).size, 'a code is used twice').toBe(codes.length);
    for (const c of codes) expect(c).toMatch(/^\d{2}$/);
    // 25 (old Daman and Diu) and 28 (old Andhra Pradesh) were merged away and must not come back.
    expect(codes).not.toContain('25');
    expect(codes).not.toContain('28');
    expect(STATE_CODES['Dadra and Nagar Haveli and Daman and Diu']).toBe('26');
    expect(STATE_CODES['Andhra Pradesh']).toBe('37');
    expect(STATE_CODES.Ladakh).toBe('38');
  });

  it('goes from a name to a code and back again', () => {
    for (const s of INDIAN_STATES) expect(stateFromCode(stateCode(s)), s).toBe(s);
    expect(stateCode('Nowhere')).toBe('');
    expect(stateFromCode('99')).toBe('');
  });
});

describe('whether a sale crosses a state line', () => {
  it('is false within a state and true across one', () => {
    expect(isInterState('Kerala', 'Kerala')).toBe(false);
    expect(isInterState('Kerala', 'Tamil Nadu')).toBe(true);
  });

  it('does not charge IGST on a local sale because the state was written differently', () => {
    // A state reaches us as a dropdown name, as the two digits in front of a GSTIN, and as whatever somebody
    // typed into a spreadsheet. Compared as plain strings those were three different states, and a customer
    // saved as "33" or "tamil nadu" was charged IGST on a sale down the road.
    expect(isInterState('Tamil Nadu', '33')).toBe(false);
    expect(isInterState('33', 'Tamil Nadu')).toBe(false);
    expect(isInterState('Tamil Nadu', 'tamil nadu')).toBe(false);
    expect(isInterState('Tamil Nadu', '  Tamil Nadu  ')).toBe(false);
    // And genuinely different states stay different in every form.
    expect(isInterState('Tamil Nadu', '32')).toBe(true);
    expect(isInterState('Kerala', 'karnataka')).toBe(true);
  });

  it('treats a missing state as not crossing a line, rather than guessing', () => {
    expect(isInterState('', 'Kerala')).toBe(false);
    expect(isInterState('Kerala', '')).toBe(false);
  });

  it('keeps a place it cannot recognise as a different place', () => {
    // Emptying an unknown value would quietly read as "same state" and charge the wrong tax.
    expect(canonicalState('Sri Lanka')).toBe('Sri Lanka');
    expect(isInterState('Kerala', 'Sri Lanka')).toBe(true);
    expect(canonicalState('  ')).toBe('');
  });
});

describe('reading a GSTIN without going online', () => {
  it('works out the check digit the way the GST portal does', () => {
    // The example GSTIN published in GSTN's own documentation.
    expect(gstinCheckDigit('27AAPFU0939F1ZV')).toBe('V');
    expect(checkGstin('27AAPFU0939F1ZV').status).toBe('ok');
    expect(checkGstin('07AAACC1206D1ZI').status).toBe('ok');
  });

  it('says what it found, and says what is wrong when something is', () => {
    const ok = checkGstin('27AAPFU0939F1ZV');
    expect(ok.state).toBe('Maharashtra');
    expect(ok.pan).toBe('AAPFU0939F');
    expect(ok.holder).toBe('Partnership firm / LLP');
    expect(ok.partyType).toBe('Business');

    expect(checkGstin('27AAPFU0939F1Z9').status).toBe('typo');     // one character out
    expect(checkGstin('99AAPFU0939F1ZV').status).toBe('bad');      // not an Indian state
    expect(checkGstin('27AAPFU0939F1Z').status).toBe('bad');       // too short
    expect(checkGstin('').status).toBe('bad');
    for (const g of ['27AAPFU0939F1Z9', '99AAPFU0939F1ZV', '', 'rubbish']) expect(checkGstin(g).message).not.toBe('');
  });

  it('reads a proprietor as an individual and a company as a business', () => {
    expect(checkGstin('27AAPPU0939F1ZV').partyType).toBe('Individual');
    expect(checkGstin('27AAPCU0939F1ZV').partyType).toBe('Business');
  });

  it('accepts lower case and surrounding space, as people paste it', () => {
    expect(checkGstin('  27aapfu0939f1zv  ').status).toBe('ok');
  });

  it('matches a GSTIN to the state it claims', () => {
    expect(GSTIN_RE.test('27AAPFU0939F1ZV')).toBe(true);
    expect(GSTIN_RE.test('27AAPFU0939F1AV')).toBe(false);   // the 14th character must be Z
  });
});

describe('a nudge about the HSN or SAC code', () => {
  it('says nothing when there is nothing to say', () => {
    expect(hsnNote('', 'Goods')).toBeNull();
    expect(hsnNote('1234', 'Goods')).toBeNull();
    expect(hsnNote('998314', 'Services')).toBeNull();
  });
  it('points out the wrong length and the wrong kind', () => {
    expect(hsnNote('123', 'Goods')).toMatch(/4, 6 or 8/);
    expect(hsnNote('1234', 'Services')).toMatch(/start with 99/);
    expect(hsnNote('998314', 'Goods')).toMatch(/for services/);
  });
});

/*
 * The forms offer a dropdown, so these arrive from the other doors: an imported customer list, a Tally
 * export, a column somebody typed. "TN" and "TAMILNADU" are Tamil Nadu however they are written, and getting
 * that wrong is not cosmetic -- the comparison decides between CGST + SGST and IGST, so a customer in the
 * same state as the shop is billed as an interstate sale and the shop's GSTR-1 reports a supply that never
 * crossed a border.
 */
describe('a state written the way a spreadsheet writes it', () => {
  it('recognises the two-letter codes people actually type', () => {
    expect(canonicalState('TN')).toBe('Tamil Nadu');
    expect(canonicalState('kl')).toBe('Kerala');
    expect(canonicalState('MH')).toBe('Maharashtra');
    expect(canonicalState('WB')).toBe('West Bengal');
    expect(canonicalState('TS')).toBe('Telangana');
  });

  it('does not mind spacing, case or punctuation', () => {
    for (const written of ['tamilnadu', 'TAMIL NADU', 'Tamil-Nadu', '  tamil  nadu  ']) {
      expect(canonicalState(written), `“${written}” was not read as Tamil Nadu`).toBe('Tamil Nadu');
    }
    expect(canonicalState('Jammu & Kashmir')).toBe('Jammu and Kashmir');
  });

  it('accepts the names these places used to go by', () => {
    expect(canonicalState('Orissa')).toBe('Odisha');
    expect(canonicalState('Pondicherry')).toBe('Puducherry');
    expect(canonicalState('Uttaranchal')).toBe('Uttarakhand');
    expect(canonicalState('New Delhi')).toBe('Delhi');
  });

  it('bills a customer in the shop’s own state as a local sale, however they wrote it', () => {
    expect(isInterState('Tamil Nadu', canonicalState('TN'))).toBe(false);
    expect(isInterState('Tamil Nadu', canonicalState('tamilnadu'))).toBe(false);
    // And a real interstate sale is still interstate.
    expect(isInterState('Tamil Nadu', canonicalState('KA'))).toBe(true);
  });

  it('still leaves somewhere it cannot place alone, rather than reading it as the shop’s own state', () => {
    expect(canonicalState('Singapore')).toBe('Singapore');
    expect(isInterState('Tamil Nadu', canonicalState('Singapore'))).toBe(true);
  });
});

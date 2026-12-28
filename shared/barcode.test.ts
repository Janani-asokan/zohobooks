import { describe, expect, it } from 'vitest';
import { barcodeKey, DEFAULT_GENERATOR, ean13CheckDigit, findByCode, isGs1Prefix, isValidEan13, newShopBarcode, nextCode, sameBarcode, skuBarcode } from './barcode';

describe('matching a scanned code to an item', () => {
  it('matches the same box however the scanner sent it', () => {
    expect(sameBarcode('012345678905', '12345678905')).toBe(true);   // UPC-A with and without its leading zero
    expect(sameBarcode('8901030865278', ' 8901030865278\r\n')).toBe(true);
    expect(sameBarcode('abc-123', 'ABC-123')).toBe(true);
    expect(sameBarcode('8901030865278', '8901030865279')).toBe(false);
  });

  it('never matches on an empty code', () => {
    // Otherwise every item with no barcode would answer to an empty scan.
    expect(sameBarcode('', '')).toBe(false);
    expect(sameBarcode(null, undefined)).toBe(false);
    expect(sameBarcode('  ', '')).toBe(false);
    expect(barcodeKey(null)).toBe('');
  });

  it('keeps a code that is all zeros from vanishing', () => {
    expect(barcodeKey('0')).toBe('0');
    expect(barcodeKey('0000')).toBe('0');
  });

  it('looks at the barcode first, then an old one, then the SKU', () => {
    const items = [
      { id: 'a', barcode: '8901030865278', sku: 'SOAP-1', aliases: [] as string[] },
      { id: 'b', barcode: '8901030865285', sku: 'SOAP-2', aliases: ['8901030865278'] },
      { id: 'c', barcode: null, sku: '12345', aliases: [] as string[] },
    ];
    // The item that carries the code now wins over one that merely used to.
    expect(findByCode(items, '8901030865278')?.id).toBe('a');
    expect(findByCode(items, '8901030865285')?.id).toBe('b');
    expect(findByCode(items, '12345')?.id).toBe('c');
    expect(findByCode(items, '0012345')?.id).toBe('c');
    expect(findByCode(items, 'nothing')).toBeUndefined();
  });
});

describe('EAN-13', () => {
  it('works out the check digit the way the standard does', () => {
    // Barcodes published as examples of the standard.
    expect(ean13CheckDigit('590123412345')).toBe(7);
    expect(isValidEan13('5901234123457')).toBe(true);
    expect(ean13CheckDigit('400638133393')).toBe(1);
    expect(isValidEan13('4006381333931')).toBe(true);
  });

  it('turns down anything that is not thirteen right digits', () => {
    expect(isValidEan13('5901234123450')).toBe(false);   // one digit out
    expect(isValidEan13('590123412345')).toBe(false);    // twelve
    expect(isValidEan13('59012341234567')).toBe(false);  // fourteen
    expect(isValidEan13('59012341234A7')).toBe(false);
  });
});

describe('making a code for an item that has none', () => {
  it('stays inside the range kept for a shop’s own use', () => {
    const taken = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const code = newShopBarcode(taken);
      expect(code[0], code).toBe('2');          // the in-store range, so it cannot clash with a maker's
      expect(isValidEan13(code), code).toBe(true);
    }
    expect(taken.size).toBe(50);                // every one of them different
  });

  it('does not hand out a code the shop already uses', () => {
    const fixed = '2' + '0'.repeat(11);
    const taken = new Set([barcodeKey(fixed + ean13CheckDigit(fixed))]);
    let calls = 0;
    const code = newShopBarcode(taken, () => { calls++; return calls <= 11 ? 0 : 0.5; });
    expect(barcodeKey(code)).not.toBe([...taken][0]);
    expect(isValidEan13(code)).toBe(true);
  });

  it('numbers a series and keeps going when it runs past its width', () => {
    const taken = new Set<string>();
    const state = { next: 1 };
    const s = { ...DEFAULT_GENERATOR, mode: 'series' as const, prefix: 'C', digits: 4 };
    expect(nextCode(s, { sku: '' }, taken, state)).toBe('C0001');
    expect(nextCode(s, { sku: '' }, taken, state)).toBe('C0002');
    state.next = 10000;
    expect(nextCode(s, { sku: '' }, taken, state)).toBe('C10000');   // wider rather than wrong
  });

  it('uses the SKU when asked, and falls back to the series when it cannot', () => {
    const taken = new Set<string>();
    const state = { next: 1 };
    const s = { ...DEFAULT_GENERATOR, mode: 'sku' as const, prefix: 'C', digits: 4 };
    expect(nextCode(s, { sku: 'soap 1' }, taken, state)).toBe('SOAP-1');
    expect(nextCode(s, { sku: 'soap 1' }, taken, state)).toBe('C0001');   // the SKU is taken now
    expect(nextCode(s, { sku: '' }, taken, state)).toBe('C0002');         // no SKU at all
    expect(skuBarcode('a b  c')).toBe('A-B-C');
    expect(skuBarcode('x'.repeat(40)).length).toBe(30);
  });

  it('will not invent a GS1 number without the shop’s own prefix', () => {
    const s = { ...DEFAULT_GENERATOR, mode: 'gs1' as const, gs1Prefix: '' };
    expect(() => nextCode(s, { sku: '' }, new Set(), { next: 1 })).toThrow(/GS1 company prefix/);
    expect(isGs1Prefix('89012')).toBe(false);      // too short to be issued
    expect(isGs1Prefix('890123')).toBe(true);
    expect(isGs1Prefix('8901234567890')).toBe(false);
  });

  it('builds a real EAN-13 under a GS1 prefix', () => {
    const taken = new Set<string>();
    const state = { next: 1 };
    const s = { ...DEFAULT_GENERATOR, mode: 'gs1' as const, gs1Prefix: '890123' };
    const a = nextCode(s, { sku: '' }, taken, state);
    const b = nextCode(s, { sku: '' }, taken, state);
    expect(a.startsWith('890123')).toBe(true);
    expect(isValidEan13(a)).toBe(true);
    expect(isValidEan13(b)).toBe(true);
    expect(a).not.toBe(b);
  });
});

import { describe, expect, it } from 'vitest';
import { isWeighed, parseScale, qtyFromReading } from './scale';

/* What the scale says becomes the quantity on the bill, so a misread here is money off a customer. */
describe('reading a weighing scale', () => {
  it('reads each format the shop’s scales actually send', () => {
    expect(parseScale('ST,GS,+  1.250kg')).toEqual({ kg: 1.25, stable: true });
    expect(parseScale('   1.250 kg')).toEqual({ kg: 1.25, stable: true });
    expect(parseScale('W:0001.250')).toEqual({ kg: 1.25, stable: true });
    expect(parseScale('+001250')).toEqual({ kg: 1.25, stable: true });
  });

  it('does not read half a kilo as half a tonne', () => {
    // The gram formats are a fixed-width field padded with zeros, and the padding is the tell -- not the size.
    // Going by size alone, every weight under a kilo came back as that many KILOS: "+000500" read as 500 kg.
    // At a grocery counter, where most of what is weighed is under a kilo, that is a bill a thousand times over.
    expect(parseScale('+000500')!.kg).toBe(0.5);
    expect(parseScale('+000250')!.kg).toBe(0.25);
    expect(parseScale('+000100')!.kg).toBe(0.1);
    expect(parseScale('+000999')!.kg).toBe(0.999);
    expect(parseScale('+000050')!.kg).toBe(0.05);
    expect(parseScale('0001250')!.kg).toBe(1.25);
    expect(parseScale('+012500')!.kg).toBe(12.5);
  });

  it('leaves an unpadded number as it was sent', () => {
    // A platform scale sending "500" means 500 kg, so a bare number is not second-guessed.
    expect(parseScale('500')!.kg).toBe(500);
    expect(parseScale('1.250')!.kg).toBe(1.25);
    expect(parseScale('+1250')!.kg).toBe(1.25);   // unpadded but too big to be a kg reading
  });

  it('knows the units it is given', () => {
    expect(parseScale('750 g')!.kg).toBe(0.75);
    expect(parseScale('750gm')!.kg).toBe(0.75);
    expect(parseScale('2.5 lb')!.kg).toBeCloseTo(1.134, 3);
    expect(parseScale('0.000 kg')!.kg).toBe(0);
    expect(parseScale('-0.100 kg')!.kg).toBe(-0.1);    // tare
  });

  it('says when the scale has not settled', () => {
    expect(parseScale('US,GS,+  1.250kg')!.stable).toBe(false);
    expect(parseScale('1.250 kg motion')!.stable).toBe(false);
    expect(parseScale('? 1.250 kg')!.stable).toBe(false);
    expect(parseScale('ST,GS,+  1.250kg')!.stable).toBe(true);
  });

  it('returns nothing rather than a guess for a line with no weight', () => {
    for (const l of ['', '   ', 'ST,GS', 'ERROR', '\0\0']) expect(parseScale(l), JSON.stringify(l)).toBeNull();
  });
});

describe('turning a reading into a quantity to bill', () => {
  it('bills a per-kg item in kg and a per-gram item in grams', () => {
    expect(qtyFromReading(1.25, 'kg')).toBe(1.25);
    expect(qtyFromReading(1.25, 'g')).toBe(1250);
    expect(qtyFromReading(0.5, 'grams')).toBe(500);
    expect(qtyFromReading(1.2345, 'kg')).toBe(1.235);   // kept to the gram
  });
  it('knows which units are weighed at all', () => {
    for (const u of ['kg', 'KG', ' kgs ', 'g', 'gm', 'gms', 'gram', 'grams', 'kilogram', 'kilograms']) expect(isWeighed(u), u).toBe(true);
    for (const u of ['pcs', 'nos', 'box', 'litre', 'ml', '']) expect(isWeighed(u), u).toBe(false);
  });
});

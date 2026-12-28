/* Reading weighing scales over a serial/USB cable. Most Indian retail scales (Essae, Aczet, Atom, Citizen, Contech)
   stream lines like "ST,GS,+  1.250kg", "   1.250 kg", "W:0001.250" or "+001250" (grams) at 9600 baud. */

export interface ScaleReading { kg: number; stable: boolean }

/** The weight in kg from one line of scale output, or null if the line has no weight. */
export function parseScale(line: string): ScaleReading | null {
  const s = line.replace(/\0/g, '').trim();
  if (!s) return null;
  const stable = !/\bUS\b|unstable|motion|\?/i.test(s);
  const m = s.match(/([-+]?\s*\d+(?:\.\d+)?)\s*(kg|g|gm|gms|lb)?\b/i);
  if (!m) return null;
  const raw = m[1]!.replace(/\s/g, '');
  let n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] ?? '').toLowerCase();
  if (unit === 'g' || unit === 'gm' || unit === 'gms') n /= 1000;
  else if (unit === 'lb') n *= 0.45359237;
  else if (!unit && !raw.includes('.')) {
    /*
     * A whole number with no unit. These scales send a fixed-width field padded with zeros -- "+001250" is
     * 1.250 kg -- and the tell is the padding, not the size.
     *
     * Going by size alone (over 1000 is grams) read every weight under a kilo as kilos: "+000500" came back as
     * 500 kg rather than half a kilo. At a grocery counter, where most of what is weighed is under a kilo, the
     * customer was charged a thousand times over. An unpadded number is left as it was read, because a platform
     * scale sending "500" really does mean 500 kg.
     */
    if (/^[-+]?0\d{3,}$/.test(raw)) n /= 1000;
    else if (Math.abs(n) >= 1000) n /= 1000;
  }
  return { kg: Math.round(n * 1000) / 1000, stable };
}

/** Quantity to bill for an item, from a reading in kg, by the item's unit. */
export function qtyFromReading(kg: number, unit: string): number {
  const u = unit.toLowerCase();
  if (u === 'g' || u === 'gm' || u === 'gms' || u === 'gram' || u === 'grams') return Math.round(kg * 1000);
  return Math.round(kg * 1000) / 1000;
}
export const isWeighed = (unit: string) => /^(kg|kgs|g|gm|gms|gram|grams|kilogram|kilograms)$/i.test(unit.trim());

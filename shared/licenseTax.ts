import { canonicalState, stateCode } from './gst';

/**
 * GST on the Corpus360 Lite subscription itself -- what the shop pays us, not what the shop charges its own
 * customers. Software supplied as a service is taxed at 18% (SAC 9983 / 9984), and every published policy says
 * our prices are exclusive of GST, so the tax is added on top of the plan price at checkout.
 */
export const LICENSE_GST_RATE = 0.18;

/** Where we are registered. The supply is intra-state only for shops in this same state. */
export const SELLER_STATE_CODE = '32'; // Kerala

export interface LicenseTax {
  /** The plan price for the years chosen, before tax. */
  base: number;
  cgst: number;
  sgst: number;
  igst: number;
  /** base + tax: the amount actually charged. */
  total: number;
  /** The shop's state code, or '' when we don't know it yet. */
  placeOfSupply: string;
  interState: boolean;
}

/** Rounded to paise, the unit money is held in, so the parts always add back up to the total. */
const paise = (n: number) => Math.round(n * 100) / 100;

/**
 * Splits a plan price into the tax a shop in `shopState` pays. Place of supply for a service sold to a business
 * is where that business is, so a shop outside our state pays IGST and one inside pays CGST + SGST. The amount
 * is the same either way -- only an invoice needs to tell them apart -- so an unknown state still charges right.
 */
export function licenseTax(baseRupees: number, shopState: string): LicenseTax {
  const base = paise(baseRupees);
  const tax = paise(base * LICENSE_GST_RATE);
  // Through canonicalState, so a shop whose state was saved as "kerala" is not told it paid IGST when it
  // paid CGST + SGST. The amount is the same either way; the invoice it gets is not.
  const code = shopState.length === 2 && /^\d\d$/.test(shopState) ? shopState : stateCode(canonicalState(shopState));
  const interState = !!code && code !== SELLER_STATE_CODE;
  const half = paise(tax / 2);
  return {
    base,
    cgst: interState ? 0 : half,
    sgst: interState ? 0 : paise(tax - half),
    igst: interState ? tax : 0,
    total: paise(base + tax),
    placeOfSupply: code,
    interState,
  };
}

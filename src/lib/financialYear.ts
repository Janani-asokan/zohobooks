import type { FinancialYear } from '@/api/types';

/**
 * Whether to put the new-year prompt in front of somebody.
 *
 * Kept apart from the component so the rule can be tested on its own: it decides whether an owner is
 * interrupted on the busiest morning of their year, and getting it wrong in either direction is costly --
 * nagging a salesperson who cannot act on it, or saying nothing while every invoice is numbered into a year
 * that has ended.
 */
export function shouldPromptNewYear(fy: FinancialYear | undefined, canAdmin: boolean, putOff: boolean): boolean {
  if (!fy?.rolloverDue) return false;
  if (!canAdmin) return false;
  return !putOff;
}

/** What the new year's first document number will look like, for showing on the prompt. */
export function sampleNumber(fy: string, prefix = 'INV'): string {
  return `${prefix}-${fy}-0001`;
}

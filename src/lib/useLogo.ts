import { useEffect, useState } from 'react';
import { printableSrc } from '@/lib/authedImage';

/**
 * The shop logo's address, ready for an `<img>` that may end up on paper.
 *
 * The organization record carries the logo's address rather than the picture, so every screen that only wants the
 * shop's name and GSTIN no longer downloads it. This resolves that address where it is actually shown or printed.
 * A logo already held as a data URL -- the copy kept in a bill's print snapshot -- is handed back untouched.
 */
export function useLogo(logo: string | undefined): string | undefined {
  const [resolved, setResolved] = useState<string | undefined>();
  useEffect(() => { setResolved(undefined); }, [logo]);
  return resolved ?? printableSrc(logo, setResolved);
}

import { query } from '../db';
import { config } from '../config';
import { GSTIN_RE, stateFromCode } from '../../../shared/gst';

/**
 * Us, as the supplier named on the GST tax invoice a shop receives for its subscription.
 *
 * Why this is not simply `config.seller`. The details used to live in environment variables on the server, so
 * turning invoicing on meant an SSH session, a file edit and a restart -- and until somebody did that, GST was
 * being collected on every subscription with no invoice issued against it. That is not a configuration
 * oversight, it is a tax position. Super admin can set them now, and the environment variables stay as the
 * fallback so a server already configured keeps working untouched.
 */
export interface Seller {
  legalName: string; gstin: string; cin: string; address: string;
  state: string; email: string; phone: string; sac: string;
}

/** Read on each use rather than cached: it changes about once in the life of a company, and a stale invoice
 *  carrying the wrong GSTIN is a far worse outcome than one database read per payment. */
export async function seller(): Promise<Seller> {
  const [r] = await query<{ seller: Partial<Seller> | null }>('SELECT seller FROM platform_config WHERE id = 1')
    .catch(() => [] as Array<{ seller: Partial<Seller> | null }>);
  const db = r?.seller ?? {};
  const pick = (k: keyof Seller) => (typeof db[k] === 'string' && db[k]!.trim() ? db[k]!.trim() : config.seller[k]);
  return {
    legalName: pick('legalName'), gstin: pick('gstin').toUpperCase(), cin: pick('cin'), address: pick('address'),
    state: pick('state'), email: pick('email'), phone: pick('phone'), sac: pick('sac'),
  };
}

/**
 * A tax invoice is only a tax invoice with a valid GSTIN on it, so that is the switch. A badly formed one is
 * treated as no GSTIN at all: issuing a document that looks official and carries a number that is not a GSTIN
 * would be worse than issuing nothing, which is what happened before.
 */
export async function invoicingReady(): Promise<boolean> {
  return GSTIN_RE.test((await seller()).gstin);
}

/** What Super admin shows: what is set, where it came from, and what is still missing. */
export async function sellerStatus() {
  const s = await seller();
  const ready = GSTIN_RE.test(s.gstin);
  const missing: string[] = [];
  if (!s.gstin) missing.push('GSTIN');
  else if (!ready) missing.push('a valid GSTIN (the one entered is not a GST number)');
  if (!s.address.trim()) missing.push('the registered address');
  if (!s.legalName.trim()) missing.push('the legal name');
  return {
    ...s,
    ready,
    /** The state the GSTIN itself says we are in, which is what decides CGST+SGST against IGST. */
    gstinState: ready ? stateFromCode(s.gstin.slice(0, 2)) : null,
    fromEnv: !!config.seller.gstin,
    missing,
  };
}

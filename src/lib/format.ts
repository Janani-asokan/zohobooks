const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

export const money = (n: number) => inr.format(Number.isFinite(n) ? n : 0);
/** Compact Indian notation: ₹1.2Cr, ₹4.8L, ₹25K. */
export const moneyShort = (n: number) => {
  const v = Number.isFinite(n) ? n : 0;
  const a = Math.abs(v);
  const f = (x: number, u: string) => `₹${(v < 0 ? '-' : '')}${+(a / x).toFixed(1)}${u}`;
  if (a >= 1e7) return f(1e7, 'Cr');
  if (a >= 1e5) return f(1e5, 'L');
  if (a >= 1e3) return f(1e3, 'K');
  return `₹${Math.round(v)}`;
};

export const fmtDate = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

/**
 * Today in the business's time zone (India), the same day the server uses, so a counter PC whose clock is set to
 * another zone still bills on the right date around midnight.
 */
export const BUSINESS_TZ = 'Asia/Kolkata';
export const todayISO = () => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch { return toISO(new Date()); }
};
export const toISO = (d: Date) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};
export const addDays = (iso: string, days: number) => {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return toISO(d);
};

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

/** Two letters for a badge: "Carrot (Ooty)" → "CO" (brackets and symbols are skipped). */
export const initials = (name: string) =>
  name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** Same rule as shared/contact.ts: a real name@domain.tld (no random text, no double dots, 2–24 letter ending). */
/** Signing in only checks the shape, so an older account with an unusual address can always log in. */
export const LOGIN_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const EMAIL_RE = /^[A-Za-z0-9%+_-]+(?:\.[A-Za-z0-9%+_-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;

export { amountInWords } from '../../shared/amountWords';

const inr2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Indian digit grouping without the ₹ sign, for dense tables (1,23,456.00). */
export const num2 = (n: number) => inr2.format(Number.isFinite(n) ? n : 0);

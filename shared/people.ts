/**
 * HR & people: rules used by both the server and the screens (time tracker durations, weeks, letters, checklists,
 * objectives). Dates are calendar days (YYYY-MM-DD) in India time, like the rest of the app.
 */

export interface ChecklistItem { label: string; done: boolean }

export const ONBOARDING_CHECKLIST = ['Offer letter signed', 'ID and address proof collected', 'Bank details collected', 'Login and phone ready', 'Welcome and training planned'];
export const EXIT_CHECKLIST = ['Resignation accepted', 'Handover done', 'Shop keys, phone and laptop returned', 'Final settlement paid', 'Experience letter issued'];
export const checklist = (labels: string[]): ChecklistItem[] => labels.map((label) => ({ label, done: false }));

/**
 * Reads a duration as people type it: "1:30", "1.5", "90m", "2h", "2h 15m", "45". A bare number up to 12 is hours,
 * above that minutes. Returns minutes, or null when it can't be read or is not between 1 minute and 24 hours.
 */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  let min: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{1,2}):([0-5]\d)$/))) min = Number(m[1]) * 60 + Number(m[2]);
  else if ((m = s.match(/^(?:(\d+(?:\.\d+)?) ?h(?:rs?|ours?)?)? ?(?:(\d+) ?m(?:in(?:s|utes?)?)?)?$/)) && (m[1] || m[2])) min = Math.round(Number(m[1] ?? 0) * 60) + Number(m[2] ?? 0);
  else if ((m = s.match(/^\d+(?:\.\d+)?$/))) { const n = Number(s); min = n <= 12 ? Math.round(n * 60) : Math.round(n); }
  return min !== null && min >= 1 && min <= 1440 ? min : null;
}

/** "3h 05m", "45m", "0m". */
export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => fromUtc(toUtc(day) + n * 86_400_000);
/** The Monday on or before a day. */
export function weekStart(day: string): string {
  const wd = new Date(toUtc(day)).getUTCDay(); // 0 = Sunday
  return addDays(day, wd === 0 ? -6 : 1 - wd);
}
export const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toUtc(s)) && fromUtc(toUtc(s)) === s;

/** "2026-Q4" for a day. */
export function quarterOf(day: string): string {
  const [y, mo] = day.split('-').map(Number) as [number, number];
  return `${y}-Q${Math.ceil(mo / 3)}`;
}

/** Progress of an objective: the average of its key results, each capped at 100%. */
export function objectiveProgress(krs: Array<{ current: number; target: number }>): number {
  if (!krs.length) return 0;
  const pct = krs.map((k) => (k.target > 0 ? Math.min(1, Math.max(0, k.current / k.target)) : 0));
  return Math.round((pct.reduce((a, b) => a + b, 0) / pct.length) * 100);
}

/** Placeholders a letter template can use; {{name}} style. */
export const LETTER_PLACEHOLDERS = ['name', 'code', 'designation', 'department', 'joined_on', 'today', 'shop'] as const;
export type LetterValues = Partial<Record<(typeof LETTER_PLACEHOLDERS)[number], string>>;

/** Fills {{placeholders}}; unknown ones are left as they are so a typo is visible, not silently blank. */
export function renderTemplate(body: string, values: LetterValues): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (all, key: string) => (key in values ? (values as Record<string, string>)[key] ?? '' : all));
}

export const DEFAULT_LETTERS = [
  {
    name: 'Employment certificate',
    body: 'To whom it may concern,\n\nThis is to certify that {{name}} (employee code {{code}}) has been working with {{shop}} as {{designation}} in {{department}} since {{joined_on}}.\n\nThis certificate is issued on request on {{today}}.\n\nFor {{shop}}',
  },
  {
    name: 'Experience letter',
    body: 'Date: {{today}}\n\nTo whom it may concern,\n\n{{name}} (employee code {{code}}) worked with {{shop}} as {{designation}} from {{joined_on}}. We thank them for their work and wish them the best.\n\nFor {{shop}}',
  },
];

/** Next employee code after the ones in use: EMP-001, EMP-002, … */
export function nextEmployeeCode(existing: string[]): string {
  const max = existing.reduce((n, c) => { const m = c.match(/^EMP-(\d+)$/); return m ? Math.max(n, Number(m[1])) : n; }, 0);
  return `EMP-${String(max + 1).padStart(3, '0')}`;
}

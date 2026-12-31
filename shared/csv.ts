/** RFC 4180-ish CSV helpers (quotes, embedded commas/newlines). Excel opens these directly. */

/**
 * A spreadsheet runs a cell that begins =, + or @ as a formula. Nothing here is ever meant as one: a customer
 * called =HYPERLINK("http://example.invalid","Click") is a live link in whoever opens the export, and the shop
 * typed no formula. Such a value goes out behind an apostrophe, which spreadsheets read as "this is text" and
 * do not display, and which parseCsv takes off again so our own "CSV for re-import" round-trips.
 *
 * A plain negative number is deliberately left alone. Every money column in a report is a string by the time
 * it reaches here, and guarding "-1234.56" would make Excel treat the whole column as text: no sorting, no
 * totals. "-1+1" is a formula; "-1234.56" is an amount, and an accountant needs it to behave like one.
 */
const FORMULA_LEAD = /^[=+@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;
const guard = (s: string) => (FORMULA_LEAD.test(s) || (s.startsWith('-') && !PLAIN_NUMBER.test(s)) ? `'${s}` : s);
/** Takes off the apostrophe that guard() added, and only that one. */
const unguard = (s: string) => (s.startsWith("'") && (FORMULA_LEAD.test(s.slice(1)) || s.slice(1).startsWith('-')) ? s.slice(1) : s);

export function toCsv(rows: Array<Record<string, unknown>>, columns: Array<{ key: string; label: string }>): string {
  const esc = (v: unknown) => {
    const s = guard(v === null || v === undefined ? '' : String(v));
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map((c) => esc(c.label)).join(','), ...rows.map((r) => columns.map((c) => esc(r[c.key])).join(','))].join('\r\n');
}

/** Rows keyed by the header text exactly as written (for column mapping screens). Accepts comma, semicolon or tab separators. */
export function parseCsvRaw(text: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/\t/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? '\t' : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const grid = splitCsv(text, sep);
  const [head, ...body] = grid;
  if (!head) return { headers: [], rows: [] };
  /*
   * Headers have to be distinct, because the rows are keyed by them.
   *
   * A spreadsheet with two columns both called "Amount" used to lose one of them without a word: the second
   * overwrote the first in the row object, the mapping screen offered the same name twice, and whichever the
   * person picked they got the same data. Numbering a repeat keeps every column reachable and tells them
   * plainly that the file has two.
   */
  const seen = new Map<string, number>();
  const headers = head.map((h, i) => {
    const base = h.trim() || `Column ${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  });
  return { headers, rows: body.map((r) => Object.fromEntries(headers.map((h, i) => [h, unguard((r[i] ?? '').trim())]))) };
}

function splitCsv(text: string, sep = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, unguard((r[i] ?? '').trim())])));
}

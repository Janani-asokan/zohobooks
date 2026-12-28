import { describe, expect, it } from 'vitest';
import { parseCsvRaw, toCsv } from './csv';

describe('reading a spreadsheet somebody exported', () => {
  it('keeps both columns when a file repeats a heading', () => {
    // Rows are keyed by the heading, so a repeat used to overwrite the first column and lose it without a
    // word -- and the mapping screen then offered the same name twice, both pointing at the same data.
    const r = parseCsvRaw('Name,Amount,Amount\nRavi,100,250');
    expect(r.headers).toEqual(['Name', 'Amount', 'Amount (2)']);
    expect(r.rows[0]).toEqual({ Name: 'Ravi', Amount: '100', 'Amount (2)': '250' });
  });

  it('names a column that has no heading', () => {
    expect(parseCsvRaw('Name,,Phone\nRavi,x,99').headers).toEqual(['Name', 'Column 2', 'Phone']);
  });

  it('handles commas and line breaks inside quotes', () => {
    const r = parseCsvRaw('Name,Address\n"Ravi, S","Line1\nLine2"');
    expect(r.rows[0]).toEqual({ Name: 'Ravi, S', Address: 'Line1\nLine2' });
  });

  it('accepts semicolon and tab files, which is what a lot of exports give', () => {
    expect(parseCsvRaw('Name;Qty\nRavi;5').rows[0]).toEqual({ Name: 'Ravi', Qty: '5' });
    expect(parseCsvRaw('Name\tQty\nRavi\t5').rows[0]).toEqual({ Name: 'Ravi', Qty: '5' });
  });

  it('survives a round trip through our own export', () => {
    const csv = toCsv([{ a: 'Ravi, S', b: 'He said "hi"' }], [{ key: 'a', label: 'Name' }, { key: 'b', label: 'Note' }]);
    expect(parseCsvRaw(csv).rows[0]).toEqual({ Name: 'Ravi, S', Note: 'He said "hi"' });
  });

  it('skips blank lines and a byte-order mark, which Excel likes to add', () => {
    const r = parseCsvRaw('\uFEFFName,Qty\nRavi,5\n\n\nMeena,2\n');
    expect(r.headers).toEqual(['Name', 'Qty']);
    expect(r.rows).toHaveLength(2);
  });
});

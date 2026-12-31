import { describe, expect, it } from 'vitest';
import { parseCsv, parseCsvRaw, toCsv } from './csv';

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

/*
 * A spreadsheet treats a cell beginning =, + or @ as a formula, so a customer named
 * =HYPERLINK("http://example.invalid","Click") is a live link in anyone's Excel the moment they open an
 * export -- and the shop never typed a formula. The value is guarded on the way out and unguarded on the way
 * back in, so our own "CSV for re-import" still round-trips.
 */
describe('a value that a spreadsheet would run as a formula', () => {
  const cols = [{ key: 'name', label: 'Name' }];

  it('is not handed to Excel as a formula', () => {
    for (const bad of ['=1+1', '+1+1', '@SUM(A1)', '=cmd|calc', '-1+1']) {
      const line = toCsv([{ name: bad }], cols).split('\r\n')[1]!;
      expect(line.replace(/^"|"$/g, ''), `${bad} was exported as a live formula`).not.toMatch(/^[=+@-]/);
    }
  });

  it('comes back as it was when the file is imported again', () => {
    const rows = [{ name: '=1+1' }, { name: '@home' }, { name: "O'Brien" }];
    const back = parseCsv(toCsv(rows, cols));
    expect(back.map((r) => r.name)).toEqual(['=1+1', '@home', "O'Brien"]);
  });

  it('leaves an ordinary negative amount alone, so a report still adds up in Excel', () => {
    const line = toCsv([{ name: '-1234.56' }], cols).split('\r\n')[1]!;
    expect(line, 'a negative amount was turned into text').toBe('-1234.56');
  });
});

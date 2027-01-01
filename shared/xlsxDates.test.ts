import { describe, expect, it } from 'vitest';
import { fromSerial, isDateFormatCode, readXlsx, xlsxToCsv } from './xlsxRead';
import { zip } from './xlsx';

/**
 * Excel dates on the way in.
 *
 * A shop uploaded a year of past invoices and every row was refused with “45517.0 is not a date we can read”.
 * 45517 is not nonsense: it is how Excel stores 13 August 2024. The number is the date, and whether it is a date
 * at all is kept in the cell's format, which the reader did not look at.
 */

/** A workbook with one sheet, built by hand so the cell styles can be set. `dateStyle` marks style 1 as a date. */
function workbook(rows: Array<Array<{ v: string; style?: number; text?: boolean }>>, opts: { numFmtId?: number; formatCode?: string; date1904?: boolean } = {}) {
  const shared: string[] = [];
  const sheetRows = rows
    .map((cells, r) => {
      const cs = cells
        .map((c, i) => {
          const ref = String.fromCharCode(65 + i) + (r + 1);
          const s = c.style === undefined ? '' : ` s="${c.style}"`;
          if (c.text) {
            shared.push(c.v);
            return `<c r="${ref}"${s} t="s"><v>${shared.length - 1}</v></c>`;
          }
          return `<c r="${ref}"${s}><v>${c.v}</v></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cs}</row>`;
    })
    .join('');
  const custom = opts.formatCode ? `<numFmts count="1"><numFmt numFmtId="${opts.numFmtId ?? 164}" formatCode="${opts.formatCode}"/></numFmts>` : '';
  // Style 0 is plain; style 1 is the one under test.
  const styles = `<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${custom}<cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="${opts.numFmtId ?? 14}"/></cellXfs></styleSheet>`;
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ['xl/workbook.xml', `<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${opts.date1904 ? '<workbookPr date1904="1"/>' : ''}<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/styles.xml', styles],
    ['xl/sharedStrings.xml', `<?xml version="1.0"?><sst>${shared.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet><sheetData>${sheetRows}</sheetData></worksheet>`],
  ]);
}

describe('the day number Excel actually stores', () => {
  it('means the date Excel shows', () => {
    // Type these into Excel and format them as a date to check any of them.
    expect(fromSerial(25569)).toBe('1970-01-01');
    expect(fromSerial(45292)).toBe('2024-01-01');
    expect(fromSerial(45517)).toBe('2024-08-13'); // the number from the shop's own file
    expect(fromSerial(46022)).toBe('2025-12-31');
  });

  it('allows for the 29 February 1900 that Excel believes in', () => {
    expect(fromSerial(59)).toBe('1900-02-28');
    expect(fromSerial(61)).toBe('1900-03-01');
    expect(fromSerial(1)).toBe('1900-01-01');
  });

  it('counts from 1904 for a workbook saved that way', () => {
    expect(fromSerial(0, true)).toBe('1904-01-01');
    expect(fromSerial(45517, true)).not.toBe(fromSerial(45517));
  });

  it('keeps the day when the number carries a time as well', () => {
    expect(fromSerial(45517.75)).toBe('2024-08-13');
  });

  it('refuses a number that is not a date at all', () => {
    expect(fromSerial(-1)).toBeNull();
    expect(fromSerial(Number.NaN)).toBeNull();
    expect(fromSerial(9e9)).toBeNull();
  });
});

describe('telling a date format from any other', () => {
  it('knows the ones a shop actually uses', () => {
    for (const c of ['dd/mm/yyyy', 'd-mmm-yy', 'dd-mm-yyyy hh:mm', 'mmm yyyy', 'yyyy\\-mm\\-dd']) {
      expect(isDateFormatCode(c), `${c} should be a date`).toBe(true);
    }
  });

  it('is not fooled by money, by a time, or by the letters inside quoted text', () => {
    for (const c of ['0.00', '#,##0.00', '[Red]-#,##0', 'h:mm:ss', 'mm:ss.0', '"day "0', '0" kg"']) {
      expect(isDateFormatCode(c), `${c} should not be a date`).toBe(false);
    }
  });
});

describe('reading a sheet', () => {
  it('writes a date-formatted cell out as a date, not as a number', async () => {
    const rows = await readXlsx(
      workbook([
        [{ v: 'Invoice date', text: true }, { v: 'Amount', text: true }],
        [{ v: '45517', style: 1 }, { v: '1200.5', style: 0 }],
      ]),
    );
    expect(rows[1]![0], 'the date came through as a raw Excel number').toBe('2024-08-13');
    expect(rows[1]![1], 'an ordinary number was mangled into a date').toBe('1200.5');
  });

  it('leaves a plain number alone even when it looks like a day number', async () => {
    const rows = await readXlsx(workbook([[{ v: 'Qty', text: true }], [{ v: '45517', style: 0 }]]));
    expect(rows[1]![0]).toBe('45517');
  });

  it('understands a shop’s own dd/mm/yyyy format, not just the built-in ones', async () => {
    const rows = await readXlsx(
      workbook([[{ v: 'Date', text: true }], [{ v: '45728', style: 1 }]], { numFmtId: 164, formatCode: 'dd/mm/yyyy' }),
    );
    expect(rows[1]![0]).toBe('2025-03-12');
  });

  it('does not treat a time-only column as a date', async () => {
    // numFmtId 18 is h:mm AM/PM -- a time, with no date in it.
    const rows = await readXlsx(workbook([[{ v: 'In', text: true }], [{ v: '0.5', style: 1 }]], { numFmtId: 18 }));
    expect(rows[1]![0]).toBe('0.5');
  });

  it('counts from 1904 when the workbook says so', async () => {
    const rows = await readXlsx(workbook([[{ v: 'Date', text: true }], [{ v: '0', style: 1 }]], { date1904: true }));
    expect(rows[1]![0]).toBe('1904-01-01');
  });

  it('carries the date through to the CSV the importers read', async () => {
    const csv = await xlsxToCsv(
      workbook([
        [{ v: 'Date', text: true }, { v: 'Customer', text: true }],
        [{ v: '45517', style: 1 }, { v: 'Meera Traders', text: true }],
      ]),
    );
    expect(csv).toContain('2024-08-13,Meera Traders');
    expect(csv, 'the raw day number reached the importer').not.toContain('45517');
  });
});

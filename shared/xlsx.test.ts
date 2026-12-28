import { describe, expect, it } from 'vitest';
import { buildWorkbook, buildXlsx, crc32, type XlsxSheet } from './xlsx';

/*
 * A spreadsheet export is either opened by the shop's accountant or it is not; there is no half-working. These
 * tests read the bytes back the way a spreadsheet app does -- walking the ZIP and checking each part's checksum --
 * rather than trusting that what was written is what was meant.
 */
const dec = new TextDecoder();

/** Reads the stored (uncompressed) entries back out of the zip, checking each one's checksum. */
function readZip(bytes: Uint8Array): Record<string, string> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Record<string, string> = {};
  let o = 0;
  while (o + 4 <= bytes.length && dv.getUint32(o, true) === 0x04034b50) {
    const crc = dv.getUint32(o + 14, true);
    const size = dv.getUint32(o + 22, true);
    const nameLen = dv.getUint16(o + 26, true);
    const extraLen = dv.getUint16(o + 28, true);
    const name = dec.decode(bytes.subarray(o + 30, o + 30 + nameLen));
    const data = bytes.subarray(o + 30 + nameLen + extraLen, o + 30 + nameLen + extraLen + size);
    expect(crc32(data), `checksum of ${name}`).toBe(crc);
    out[name] = dec.decode(data);
    o += 30 + nameLen + extraLen + size;
  }
  // The end-of-directory record has to point at where the directory really starts, or nothing opens the file.
  const end = bytes.length - 22;
  expect(dv.getUint32(end, true), 'end-of-directory marker').toBe(0x06054b50);
  expect(dv.getUint32(end + 16, true), 'directory offset').toBe(o);
  expect(dv.getUint16(end + 10, true), 'entry count').toBe(Object.keys(out).length);
  return out;
}

const sheet = (over: Partial<XlsxSheet> = {}): XlsxSheet => ({
  name: 'Sales',
  columns: [{ label: 'Item' }, { label: 'Qty', money: false }, { label: 'Amount', money: true }],
  rows: [{ cells: ['Sugar & spice <1kg>', 2, 1234.5] }, { cells: ['Total', null, 1234.5], bold: true }],
  ...over,
});

describe('the workbook a shop downloads', () => {
  it('is a zip a spreadsheet app can walk, with every part intact', () => {
    const files = readZip(buildXlsx(sheet()));
    for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/styles.xml'])
      expect(Object.keys(files), `missing ${part}`).toContain(part);
    for (const [name, text] of Object.entries(files)) expect(text.startsWith('<?xml'), name).toBe(true);
  });

  it('keeps numbers as numbers, so the accountant can total them', () => {
    const xmlText = readZip(buildXlsx(sheet()))['xl/worksheets/sheet1.xml']!;
    expect(xmlText).toContain('<v>1234.5</v>');
    expect(xmlText).not.toContain('<t xml:space="preserve">1234.5</t>');
  });

  it('escapes what would otherwise break the file open', () => {
    const xmlText = readZip(buildXlsx(sheet()))['xl/worksheets/sheet1.xml']!;
    expect(xmlText).toContain('Sugar &amp; spice &lt;1kg&gt;');
    expect(xmlText).not.toContain('Sugar & spice');
  });

  it('drops the control characters a spreadsheet cannot hold', () => {
    // One of these inside a cell makes a file that will not open at all; a pasted name can carry them.
    const files = readZip(buildXlsx(sheet({ rows: [{ cells: ['bad\u0001name\u0007here', 1, 1] }] })));
    expect(files['xl/worksheets/sheet1.xml']).toContain('badnamehere');
  });

  it('writes a formula as the text it is, not as a formula', () => {
    // The same text in a CSV is run by Excel as a formula; here it stays the words somebody typed.
    const xmlText = readZip(buildXlsx(sheet({ rows: [{ cells: ['=SUM(A1:A9)', 1, 1] }] })))['xl/worksheets/sheet1.xml']!;
    expect(xmlText).toContain('t="inlineStr"');
    expect(xmlText).toContain('=SUM(A1:A9)');
    expect(xmlText).not.toContain('<f>');
  });

  it('leaves an empty cell out rather than writing an empty one', () => {
    const xmlText = readZip(buildXlsx(sheet()))['xl/worksheets/sheet1.xml']!;
    expect(xmlText).not.toContain('<is><t xml:space="preserve"></t></is>');
  });

  it('names columns past Z the way a spreadsheet does', () => {
    const columns = Array.from({ length: 28 }, (_, i) => ({ label: `C${i}` }));
    const xmlText = readZip(buildXlsx({ name: 'Wide', columns, rows: [{ cells: columns.map((_, i) => i) }] }))['xl/worksheets/sheet1.xml']!;
    expect(xmlText).toContain('r="Z1"');
    expect(xmlText).toContain('r="AA1"');
    expect(xmlText).toContain('r="AB1"');
    expect(xmlText).not.toContain('r="[1"');
  });

  it('copes with a report that found nothing', () => {
    const files = readZip(buildXlsx({ name: 'Empty', columns: [{ label: 'Item' }], rows: [] }));
    expect(files['xl/worksheets/sheet1.xml']).toContain('<sheetData>');
  });
});

describe('a workbook of several sheets', () => {
  it('declares every sheet it holds, and links each one', () => {
    const files = readZip(buildWorkbook([sheet({ name: 'Sales' }), sheet({ name: 'Purchases' }), sheet({ name: 'Stock' })]));
    expect(files['xl/worksheets/sheet3.xml']).toBeTruthy();
    for (const i of [1, 2, 3]) {
      expect(files['[Content_Types].xml'], `part ${i} not declared`).toContain(`/xl/worksheets/sheet${i}.xml`);
      expect(files['xl/_rels/workbook.xml.rels'], `sheet ${i} not linked`).toContain(`worksheets/sheet${i}.xml`);
    }
    // Styles must be linked under an id of its own, after the sheets, or every cell loses its formatting.
    expect(files['xl/_rels/workbook.xml.rels']).toContain('Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"');
  });

  it('does not give two sheets the same name', () => {
    // Excel allows 31 characters and no two sheets alike, so two long report names that agree in their first 31
    // used to truncate to the same thing and make a workbook Excel will not open.
    const long = (end: string) => sheet({ name: `Monthly sales by item and branch ${end}` });
    const names = [...readZip(buildWorkbook([long('report'), long('summary'), long('detail')]))['xl/workbook.xml']!.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]!);
    expect(names.length).toBe(3);
    expect(new Set(names).size, `two sheets named the same: ${names.join(' / ')}`).toBe(3);
    for (const n of names) expect(n.length, `"${n}" is too long for Excel`).toBeLessThanOrEqual(31);
  });

  it('gives a sheet a name even when nothing usable was passed', () => {
    const names = [...readZip(buildWorkbook([sheet({ name: '///' }), sheet({ name: '' })]))['xl/workbook.xml']!.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]!);
    for (const n of names) expect(n.trim(), 'a blank sheet name').not.toBe('');
  });
});

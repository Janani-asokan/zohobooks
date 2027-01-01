import { describe, expect, it } from 'vitest';
import { guessMapping } from './columnMap';

describe('finding the IMEI column in an item sheet', () => {
  it('recognises the usual IMEI / serial headers', () => {
    for (const h of ['IMEI', 'IMEI No.', 'IMEI Number', 'IMEI 1', 'IMEI/Serial No', 'Serial Number'])
      expect(guessMapping('items', ['Product Name', h, 'MRP']).serials, h).toBe(h);
    const m = guessMapping('items', ['Model', 'IMEI 1', 'IMEI 2', 'Price']);
    expect(m).toMatchObject({ serials: 'IMEI 1', imei2: 'IMEI 2' });
  });
  it('does not take a row-number column for IMEIs', () => {
    expect(guessMapping('items', ['S.No', 'Item Name', 'Qty']).serials).toBeNull();
    expect(guessMapping('items', ['Sl No', 'Item Name', 'Qty']).serials).toBeNull();
  });
});

/**
 * Headings real shops' software writes, and the field each belongs to. A shop should not have to rename a
 * single column to import its stock list, so every heading here is checked one at a time: a miss means
 * somebody arrives with a working file and is told a required column is absent.
 */
const HEADINGS: Array<[string, string]> = [
  ['Product', 'name'], ['Product Name', 'name'], ['Item Name', 'name'], ['Stock Item', 'name'],
  ['SKU', 'sku'], ['Item Number', 'sku'], ['Item Code', 'sku'], ['Item Code / SKU', 'sku'], ['Product Code', 'sku'],
  ['Qty', 'stock'], ['Stock Quantity', 'stock'], ['Opening Stock', 'stock'], ['Quantity', 'stock'],
  ['MRP', 'mrp'], ['Selling Price', 'sp1'], ['Rate', 'sp1'],
  ['Cost', 'cost'], ['Purchase Price', 'cost'], ['Purchase Rate', 'cost'],
  ['GST %', 'tax_rate'], ['Tax', 'tax_rate'], ['Tax / GST', 'tax_rate'], ['GST Rate', 'tax_rate'],
  ['Product Category', 'category'], ['Category', 'category'], ['Stock Group', 'category'],
  ['Brand', 'brand'], ['Unit', 'unit'], ['UOM', 'unit'], ['Barcode', 'barcode'],
  ['Minimum Stock Level', 'reorder_level'], ['Reorder Level', 'reorder_level'],
  ['HSN Code', 'hsn'], ['HSN/SAC', 'hsn'],
  ['Warehouse', 'branch'], ['Godown', 'branch'], ['Store Name', 'branch'],
];

describe('reading another product’s column headings', () => {
  it.each(HEADINGS)('puts "%s" in %s', (header, field) => {
    const m = guessMapping('items', [header]);
    expect(Object.entries(m).find(([, h]) => h === header)?.[0] ?? null).toBe(field);
  });

  it('keeps them apart when they all arrive together', () => {
    const m = guessMapping('items', ['Product Name', 'Item Number', 'Product Category', 'Qty', 'Minimum Stock Level', 'MRP', 'Cost', 'Tax / GST', 'HSN Code', 'Warehouse']);
    expect(m).toMatchObject({ name: 'Product Name', sku: 'Item Number', category: 'Product Category', stock: 'Qty', reorder_level: 'Minimum Stock Level', mrp: 'MRP', cost: 'Cost', tax_rate: 'Tax / GST', hsn: 'HSN Code', branch: 'Warehouse' });
  });

  /*
   * A heading that resembles nothing we know is left unmatched rather than forced into the nearest field.
   * Headings that do resemble one are still guessed at, loosely and on purpose -- that is how "Godown Name"
   * and its dozen variants are found -- and every guess is shown for confirmation before anything is written.
   */
  it('leaves a heading it has never seen unmatched', () => {
    const m = guessMapping('items', ['Item Name', 'Ledger Folio Ref', 'Salesman Initials']);
    expect(Object.values(m)).not.toContain('Ledger Folio Ref');
    expect(Object.values(m)).not.toContain('Salesman Initials');
    expect(m.name).toBe('Item Name');
  });
});

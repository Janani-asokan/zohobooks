import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login } from './helpers';

/**
 * The Vendors page had an export and no import, so a shop arriving from other software could bring its
 * customers and its stock but had to retype its suppliers.
 */
beforeAll(async () => { await freshDb(); });

const send = async (csv: string) => {
  const s = await login('owner@shop.com', 'owner123');
  return s.post('/api/shop/vendors/import').send({ csv });
};
const names = async () => {
  const s = await login('owner@shop.com', 'owner123');
  return (await s.get('/api/shop/vendors')).body as Array<{ name: string; phone: string; gstin: string }>;
};

describe('importing a supplier list', () => {
  it('reads columns named the way other software names them', async () => {
    const r = await send([
      'Supplier Name,GST No,Contact No,Email ID,State Name',
      'Shankar Steels,33AABCS1234M1Z7,9840055555,shankar@example.com,Tamil Nadu',
      'Nila Packaging,,044 2345 6789,nila@example.com,Tamil Nadu',
    ].join('\n'));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.errors).toEqual([]);
    expect(r.body.created).toBe(2);
    expect((await names()).map((v) => v.name)).toEqual(expect.arrayContaining(['Shankar Steels', 'Nila Packaging']));
  });

  it('corrects a supplier already here instead of adding a second copy', async () => {
    const before = (await names()).length;
    const r = await send(['Supplier Name,GST No,Contact No', 'Shankar Steels,33AABCS1234M1Z7,9840066666'].join('\n'));
    expect(r.body.created).toBe(0);
    expect(r.body.updated).toBe(1);
    expect((await names()).length, 'a duplicate supplier was created').toBe(before);
    expect((await names()).find((v) => v.name === 'Shankar Steels')?.phone).toContain('66666');
  });

  it('keeps the supplier when a phone number in the file is unusable, and says so', async () => {
    const r = await send(['Supplier Name,Contact No', 'Kumar Fasteners,not-a-number'].join('\n'));
    expect(r.body.created).toBe(1);
    expect(r.body.errors).toEqual([]);
    expect(r.body.warnings.join(' ')).toContain('Kumar Fasteners');
    expect((await names()).find((v) => v.name === 'Kumar Fasteners')?.phone).toBe('');
  });
});

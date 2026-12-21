import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { freshDb, login } from './helpers';
import { query, tx } from '../src/db';
import { config } from '../src/config';
import { assignInvoiceNo, financialYear, invoiceData, invoiceHtml, invoicingReady, nextInvoiceNo } from '../src/services/licenseInvoice';
import { devOutbox } from '../src/mailer';

/**
 * The GST tax invoice a shop gets for its subscription. The Delivery policy promises one within 24 hours of
 * payment, from Settings -> Billing and by email, so what these tests guard is that a paid paisa always has a
 * numbered invoice behind it -- numbered once, numbered uniquely, and never issued without a GSTIN on it.
 */
const SELLER = { legalName: 'Aleta Software Labs Private Limited', gstin: '32AASCA5385P1ZW', cin: 'U72500KL2019PTC058934', address: 'Kochi, Kerala', state: 'Kerala', email: 'billing@example.in', phone: '', sac: '997331' };

let owner: Awaited<ReturnType<typeof login>>;
let sales: Awaited<ReturnType<typeof login>>;
const withSeller = () => { (config as any).seller = { ...SELLER }; };
const noSeller = () => { (config as any).seller = { ...SELLER, gstin: '' }; };

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  sales = await login('sales@shop.com', 'sales123');
});
afterAll(() => { withSeller(); });
afterEach(() => { vi.unstubAllGlobals(); });

const setDbSeller = (v: object | null) => query('UPDATE platform_config SET seller = $1 WHERE id = 1', [v ? JSON.stringify(v) : null]);

const shopId = async () => String((await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id);

/** A settled payment, written straight in: these tests are about the invoice, not about reaching Cashfree. */
async function paidRow(over: Partial<{ amount: number; tax: number; pos: string; years: number }> = {}) {
  const sid = await shopId();
  const [row] = await query(
    `INSERT INTO subscription_payments (shop_id, plan_id, years, amount, tax_amount, place_of_supply, method, status, reference, paid_at)
     VALUES ($1,'standard',$2,$3,$4,$5,'cashfree','paid','ref_1', now()) RETURNING *`,
    [sid, over.years ?? 1, over.amount ?? 11999, over.tax ?? 2159.82, over.pos ?? '32'],
  );
  return { sid, id: String(row.id) };
}

describe('Financial year', () => {
  it('runs April to March', () => {
    expect(financialYear(new Date('2027-03-31T12:00:00'))).toBe('26-27');
    expect(financialYear(new Date('2027-04-01T12:00:00'))).toBe('27-28');
    expect(financialYear(new Date('2026-12-18T12:00:00'))).toBe('26-27');
  });
});

describe('Invoice numbers', () => {
  it('runs in an unbroken sequence within the year', async () => {
    withSeller();
    const when = new Date('2026-12-18T10:00:00');
    const a = await tx((db) => nextInvoiceNo(db, when));
    const b = await tx((db) => nextInvoiceNo(db, when));
    expect(a).toMatch(/^CL\/26-27\/\d{4}$/);
    expect(Number(b.split('/')[2]) - Number(a.split('/')[2])).toBe(1);
  });

  it('never hands the same number to two payments racing to settle', async () => {
    withSeller();
    const when = new Date('2026-12-18T10:00:00');
    const got = await Promise.all(Array.from({ length: 8 }, () => tx((db) => nextInvoiceNo(db, when))));
    expect(new Set(got).size).toBe(8);
  });

  it('numbers a payment once and keeps that number on a replay', async () => {
    withSeller();
    const { id } = await paidRow();
    const first = await tx((db) => assignInvoiceNo(db, id));
    const again = await tx((db) => assignInvoiceNo(db, id));
    expect(first).toBeTruthy();
    expect(again).toBe(first);
    const [row] = await query('SELECT invoice_no, invoiced_at FROM subscription_payments WHERE id = $1', [id]);
    expect(row.invoice_no).toBe(first);
    expect(row.invoiced_at).not.toBeNull();
  });

  it('issues no number at all without our GSTIN', async () => {
    noSeller();
    const { id } = await paidRow();
    expect(await invoicingReady()).toBe(false);
    expect(await tx((db) => assignInvoiceNo(db, id))).toBeNull();
    expect((await query('SELECT invoice_no FROM subscription_payments WHERE id = $1', [id]))[0].invoice_no).toBeNull();
    withSeller();
  });
});

describe('The invoice itself', () => {
  it('shows the tax split the payment was charged under, not where the shop is today', async () => {
    withSeller();
    const { sid, id } = await paidRow({ pos: '33', amount: 11999, tax: 2159.82 });
    await tx((db) => assignInvoiceNo(db, id));
    // The shop moves after paying; the invoice must not change.
    await query("UPDATE organizations SET state = 'Kerala' WHERE shop_id = $1", [sid]);
    const d = await invoiceData(sid, id);
    expect(d!.interState).toBe(true);
    expect(d!.igst).toBe(2159.82);
    expect(d!.cgst).toBe(0);
    expect(d!.total).toBe(14158.82);
  });

  it('splits an intra-state sale into halves that add back up', async () => {
    withSeller();
    const { sid, id } = await paidRow({ pos: '32', amount: 999.99, tax: 180 });
    await tx((db) => assignInvoiceNo(db, id));
    const d = await invoiceData(sid, id);
    expect(d!.interState).toBe(false);
    expect(d!.igst).toBe(0);
    expect(d!.cgst + d!.sgst).toBeCloseTo(180, 2);
    expect(d!.base + d!.cgst + d!.sgst).toBeCloseTo(d!.total, 2);
  });

  it('carries everything a tax invoice has to carry', async () => {
    withSeller();
    const sid = await shopId();
    await query("UPDATE organizations SET gstin = '33AABCA1234F1Z5', state = 'Tamil Nadu', address = 'Line one\nLine two', legal_name = 'Demo Traders Private Limited' WHERE shop_id = $1", [sid]);
    const { id } = await paidRow({ pos: '33' });
    await tx((db) => assignInvoiceNo(db, id));
    const html = invoiceHtml((await invoiceData(sid, id))!);

    expect(html).toContain('Tax Invoice');
    expect(html).toContain(SELLER.gstin);            // ours
    expect(html).toContain('33AABCA1234F1Z5');       // theirs
    expect(html).toContain('Demo Traders Private Limited');
    expect(html).toContain('997331');                // SAC
    expect(html).toContain('Place of supply');
    expect(html).toContain('Tamil Nadu');
    expect(html).toContain('Reverse charge');
    expect(html).toContain('IGST');
    expect(html).toContain('Amount in words');
    expect(html).toContain('Rupees Fourteen Thousand One Hundred Fifty Eight and Eighty Two Paise Only');
    expect(html).toMatch(/CL\/\d\d-\d\d\/\d{4}/);
    // Self-contained: nothing to fetch, nothing to run.
    expect(html).not.toMatch(/<script|src=["']http/i);
  });

  it('breaks our address where the environment value says to', async () => {
    withSeller();
    (config as any).seller = { ...SELLER, address: 'Technopark Phase I\\nThiruvananthapuram 695581' };
    const sid = await shopId();
    const { id } = await paidRow();
    await tx((db) => assignInvoiceNo(db, id));
    const html = invoiceHtml((await invoiceData(sid, id))!);
    // A literal backslash-n, which is all an .env file can carry, becomes a line break and not stray text.
    expect(html).toContain('Technopark Phase I<br>Thiruvananthapuram 695581');
    expect(html).not.toContain('\\n');
    withSeller();
  });

  it('escapes a business name that looks like markup', async () => {
    withSeller();
    const sid = await shopId();
    await query(`UPDATE organizations SET legal_name = $2, address = '' WHERE shop_id = $1`, [sid, '<script>alert(1)</script> & Co']);
    const { id } = await paidRow();
    await tx((db) => assignInvoiceNo(db, id));
    const html = invoiceHtml((await invoiceData(sid, id))!);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&amp; Co');
    await query("UPDATE organizations SET legal_name = 'Demo Traders Private Limited' WHERE shop_id = $1", [sid]);
  });

  it('refuses to describe a payment that was never settled', async () => {
    withSeller();
    const sid = await shopId();
    const [row] = await query(
      "INSERT INTO subscription_payments (shop_id, plan_id, years, amount, tax_amount, method, status) VALUES ($1,'standard',1,11999,2159.82,'cashfree','created') RETURNING id",
      [sid],
    );
    expect(await invoiceData(sid, String(row.id))).toBeNull();
  });
});

describe('Downloading it', () => {
  it('is refused to another shop, even though the invoice really exists', async () => {
    withSeller();
    const [other] = await query("SELECT id FROM shops WHERE id <> (SELECT shop_id FROM users WHERE email = 'owner@shop.com') LIMIT 1");
    expect(other).toBeTruthy();
    const [theirs] = await query(
      `INSERT INTO subscription_payments (shop_id, plan_id, years, amount, tax_amount, place_of_supply, method, status, paid_at)
       VALUES ($1,'standard',1,11999,2159.82,'32','cashfree','paid', now()) RETURNING id`,
      [other.id],
    );
    const no = await tx((db) => assignInvoiceNo(db, String(theirs.id)));
    expect(no).toBeTruthy();                                  // it is a real, numbered invoice
    expect(await invoiceData(String(other.id), String(theirs.id))).toBeTruthy();

    // ...but not ours to download, and the refusal gives nothing away about it existing.
    const r = await owner.get(`/api/billing/invoice/${theirs.id}`);
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toContain(no!);
    expect(await invoiceData(await shopId(), String(theirs.id))).toBeNull();
  });

  it('is refused to a salesperson', async () => {
    withSeller();
    const { id } = await paidRow();
    await tx((db) => assignInvoiceNo(db, id));
    expect((await sales.get(`/api/billing/invoice/${id}`)).status).toBe(403);
  });

  it('404s for an id that is not a payment', async () => {
    withSeller();
    expect((await owner.get('/api/billing/invoice/not-a-uuid')).status).toBe(404);
    expect((await owner.get('/api/billing/invoice/11111111-1111-1111-1111-111111111111')).status).toBe(404);
  });

  it('says so plainly when invoicing has not been set up', async () => {
    noSeller();
    const { id } = await paidRow();
    const r = await owner.get(`/api/billing/invoice/${id}`);
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/not set up/i);
    withSeller();
  });

  it('lists the invoice number against the payment in Settings → Billing', async () => {
    withSeller();
    const { id } = await paidRow();
    const no = await tx((db) => assignInvoiceNo(db, id));
    const r = await owner.get('/api/billing');
    expect(r.status).toBe(200);
    expect(r.body.payments.find((p: any) => p.id === id)?.invoiceNo).toBe(no);
  });
});

describe('Emailing it', () => {
  it('does not fail the payment when the invoice cannot be built', async () => {
    withSeller();
    const { sid } = await paidRow();
    const { emailLicenseInvoice } = await import('../src/services/licenseInvoice');
    // A payment id that is not settled: nothing to send, and nothing thrown either.
    await expect(emailLicenseInvoice(sid, '11111111-1111-1111-1111-111111111111')).resolves.toBe(false);
  });

  it('sends nothing at all before our GSTIN is set', async () => {
    noSeller();
    const before = devOutbox().length;
    const { sid, id } = await paidRow();
    const { emailLicenseInvoice } = await import('../src/services/licenseInvoice');
    expect(await emailLicenseInvoice(sid, id)).toBe(false);
    expect(devOutbox().length).toBe(before);
    withSeller();
  });
});

/*
 * Super admin can now set the supplier details instead of them living only in the server's environment. That
 * is the difference between invoicing being switched on in a minute and it waiting weeks for somebody with an
 * SSH key, so the path is worth holding down: the database wins where it is filled in, the environment stays
 * the fallback, and an invoice carries the details it was raised with.
 */
describe('Who we are on the invoice', () => {
  afterEach(async () => { await setDbSeller(null); withSeller(); });

  it('takes the supplier from Super admin, falling back to the environment field by field', async () => {
    noSeller(); // nothing in the environment: invoicing is off
    expect(await invoicingReady()).toBe(false);

    // The GSTIN alone, set in Super admin, turns it on -- and the legal name still comes from the environment.
    await setDbSeller({ gstin: '32AASCA5385P1ZW' });
    expect(await invoicingReady()).toBe(true);
    const { sid, id } = await paidRow();
    const no = await tx((db) => assignInvoiceNo(db, id));
    expect(no).toBeTruthy();
    const html = invoiceHtml((await invoiceData(sid, id))!);
    expect(html).toContain('32AASCA5385P1ZW');
    expect(html).toContain(SELLER.legalName);

    // And a name set in Super admin beats the environment's.
    await setDbSeller({ gstin: '32AASCA5385P1ZW', legalName: 'Renamed Labs Private Limited' });
    expect(invoiceHtml((await invoiceData(sid, id))!)).toContain('Renamed Labs Private Limited');
  });

  it('treats a malformed GSTIN as no GSTIN, rather than printing it on a tax invoice', async () => {
    noSeller();
    await setDbSeller({ gstin: 'NOT-A-GSTIN' });
    expect(await invoicingReady()).toBe(false);
    const { id } = await paidRow();
    expect(await tx((db) => assignInvoiceNo(db, id))).toBeNull();
  });

  it('refuses a GSTIN from the wrong state, which would split the tax wrongly', async () => {
    const admin = await login('admin@ledgerly.in', 'admin123');
    // 29 is Karnataka; the tax split is computed against Kerala (32).
    const bad = await admin.put('/api/platform/seller').send({ gstin: '29AASCA5385P1ZW' });
    expect(bad.status, JSON.stringify(bad.body)).toBe(400);
    expect(bad.body.error).toMatch(/Karnataka/);
    const ok = await admin.put('/api/platform/seller').send({ gstin: '32AASCA5385P1ZW', legalName: 'Aleta Software Labs Private Limited' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.ready).toBe(true);
    expect(ok.body.gstinState).toBe('Kerala');
  });
});

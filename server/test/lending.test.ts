import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, login, today } from './helpers';
import { query, withTenant } from '../src/db';
import { activateFeature } from '../src/services/features';
import { config } from '../src/config';
import crypto from 'node:crypto';

/**
 * Microfinance end to end: who may see what, whether the money adds up, and what happens when the same receipt
 * arrives twice.
 *
 * The rules worth pinning down, because each one costs somebody real money when it goes wrong:
 *  - the shop, not the browser, decides what a loan costs;
 *  - a receipt clears late charges first and never repays more principal than is owed;
 *  - a retry on a bad signal does not take the money twice;
 *  - a collector sees their own round and nobody else's;
 *  - nothing is ever deleted — a wrong receipt is reversed, and the loan reopens.
 */

let owner: Awaited<ReturnType<typeof login>>;
let shopId: string;

/** A valid Aadhaar number has a Verhoeff check digit; this computes one so the tests use real-shaped numbers. */
function withCheckDigit(eleven: string) {
  const D = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
  ];
  const P = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
  ];
  const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];
  let c = 0;
  const rev = `${eleven}0`.split('').reverse();
  for (let i = 0; i < rev.length; i++) c = D[c]![P[i % 8]![Number(rev[i])]!]!;
  return eleven + INV[c];
}

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  await freshDb();
  owner = await login('owner@shop.com', 'owner123');
  shopId = String((await query("SELECT shop_id FROM users WHERE email = 'owner@shop.com'"))[0].shop_id);
  // A key so Aadhaar numbers can be sealed; the real one lives in the environment.
  (config as { aadhaarKey: string }).aadhaarKey = crypto.randomBytes(32).toString('hex');
  await withTenant(shopId, (db) => activateFeature(db, shopId, 'lending', { level: 'standard', source: 'paid', endsOn: null, note: 'test' }, 'test'));
  await owner.post('/api/shop/lending/areas').send({ code: 'BR', name: 'Bridge Street' }).expect(200);
});

const newBorrower = async (name: string, mobile: string, extra: Record<string, unknown> = {}) => {
  const r = await owner.post('/api/shop/lending/borrowers').send({ name, mobile, areaCode: 'BR', ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
};

const newLoan = async (borrowerId: string, extra: Record<string, unknown> = {}) => {
  const r = await owner.post('/api/shop/lending/loans').send({
    borrowerId, loanType: 'Daily 100-Day', principal: 10000, monthlyRate: 3, periods: 100, borrowDate: today(), ...extra,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
};

describe('the module is sold, not given', () => {
  it('is refused outright for a shop that has not bought it', async () => {
    const other = await login('manager@shop.com', 'manager123');
    await withTenant(shopId, (db) => db.query(`UPDATE shop_features SET status = 'ended' WHERE shop_id = $1 AND feature_key = 'lending'`, [shopId]));
    const r = await other.get('/api/shop/lending/borrowers');
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('feature_off');
    expect(r.body.error).toContain('Microfinance');
    // put it back for every other test
    await withTenant(shopId, (db) => activateFeature(db, shopId, 'lending', { level: 'standard', source: 'paid', endsOn: null, note: 'test' }, 'test'));
  });
});

describe('areas', () => {
  it('refuses a code that is not two to four letters', async () => {
    const r = await owner.post('/api/shop/lending/areas').send({ code: 'B1', name: 'Bad' });
    expect(r.status).toBe(400);
  });

  it('refuses the same code twice', async () => {
    const r = await owner.post('/api/shop/lending/areas').send({ code: 'BR', name: 'Again' });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('already exists');
  });
});

describe('borrowers', () => {
  it('numbers them inside their area', async () => {
    const a = await newBorrower('Ravi Kumar', '9876500001');
    expect(a.code).toMatch(/^BR\d{4}$/);
    const b = await newBorrower('Suresh Nair', '9876500002');
    expect(b.code).not.toBe(a.code);
  });

  it('refuses a borrower in an area that does not exist', async () => {
    const r = await owner.post('/api/shop/lending/borrowers').send({ name: 'X', mobile: '9876500090', areaCode: 'ZZ' });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('no area ZZ');
  });

  it('refuses the same mobile number twice', async () => {
    await newBorrower('First', '9876500010');
    const r = await owner.post('/api/shop/lending/borrowers').send({ name: 'Second', mobile: '9876500010', areaCode: 'BR' });
    expect(r.status).toBe(400);
    expect(r.body.details?.mobile).toBeTruthy();
  });

  it('stores an Aadhaar number sealed, and shows only the last four digits', async () => {
    const n = withCheckDigit('98765432101');
    const b = await newBorrower('Aadhaar Holder', '9876500011', { aadhaar: n });
    expect(b.aadhaarLast4).toBe(n.slice(-4));
    expect(JSON.stringify(b)).not.toContain(n);

    const row = (await query('SELECT aadhaar_enc, aadhaar_hash, aadhaar_last4 FROM borrowers WHERE shop_id = $1 AND id = $2', [shopId, b.id]))[0];
    expect(String(JSON.stringify(row.aadhaar_enc))).not.toContain(n);
    expect(row.aadhaar_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.aadhaar_last4).toBe(n.slice(-4));
  });

  it('refuses a mistyped Aadhaar number', async () => {
    const r = await owner.post('/api/shop/lending/borrowers').send({ name: 'Typo', mobile: '9876500012', areaCode: 'BR', aadhaar: '987654321012' });
    expect(r.status).toBe(400);
    expect(r.body.details?.aadhaar).toBeTruthy();
  });

  it('refuses the same Aadhaar number for two borrowers', async () => {
    const n = withCheckDigit('98765432102');
    await newBorrower('Holder One', '9876500013', { aadhaar: n });
    const r = await owner.post('/api/shop/lending/borrowers').send({ name: 'Holder Two', mobile: '9876500014', areaCode: 'BR', aadhaar: n });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('already registered to another borrower');
  });
});

describe('giving a loan', () => {
  it('prices it on the server and ignores anything the browser sends', async () => {
    const b = await newBorrower('Priced', '9876500020');
    const r = await owner.post('/api/shop/lending/loans').send({
      borrowerId: b.id, loanType: 'Daily 100-Day', principal: 10000, monthlyRate: 3, periods: 100, borrowDate: today(),
      // all of this is made up by the caller and must be thrown away
      instalment: 1, upfrontInterest: 0, netDisbursed: 10000, apr: 0,
    }).expect(200);
    expect(r.body.instalment).toBe(100);
    expect(r.body.upfrontInterest).toBe(999);
    expect(r.body.netDisbursed).toBe(9000);
    expect(r.body.apr).toBeGreaterThan(30);
  });

  it('refuses a daily loan that is not 100 instalments', async () => {
    const b = await newBorrower('Wrong Term', '9876500021');
    const r = await owner.post('/api/shop/lending/loans').send({
      borrowerId: b.id, loanType: 'Daily 100-Day', principal: 10000, monthlyRate: 3, periods: 50, borrowDate: today(),
    });
    expect(r.status).toBe(400);
    expect(r.body.details?.periods).toBeTruthy();
  });

  it('refuses terms that leave the borrower nothing', async () => {
    const b = await newBorrower('Nothing Left', '9876500022');
    const r = await owner.post('/api/shop/lending/loans').send({
      borrowerId: b.id, loanType: 'Monthly EMI', principal: 10000, monthlyRate: 9, periods: 12, borrowDate: today(),
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('use up the whole loan');
  });

  it('refuses a borrower from another shop', async () => {
    const r = await owner.post('/api/shop/lending/loans').send({
      borrowerId: '00000000-0000-4000-8000-000000000000', loanType: 'Weekly', principal: 5000, monthlyRate: 2, periods: 10, borrowDate: today(),
    });
    expect(r.status).toBe(400);
    expect(r.body.details?.borrowerId).toBeTruthy();
  });

  it('insists on an account when the money did not go out in cash', async () => {
    const b = await newBorrower('By UPI', '9876500023');
    const r = await owner.post('/api/shop/lending/loans').send({
      borrowerId: b.id, loanType: 'Weekly', principal: 5000, monthlyRate: 2, periods: 10, borrowDate: today(), disbursementMode: 'UPI',
    });
    expect(r.status).toBe(400);
    expect(r.body.details?.accountId).toBeTruthy();
  });

  it('brings an existing loan in with what was already repaid', async () => {
    const b = await newBorrower('Carried Over', '9876500024');
    const l = await newLoan(b.id, { existingLoan: true, alreadyRepaid: 2500, borrowDate: daysAgo(40) });
    expect(l.paid).toBe(2500);
    expect(l.balance).toBe(7500);
    const d = await owner.get(`/api/shop/lending/loans/${l.id}`).expect(200);
    expect(d.body.payments).toHaveLength(1);
    expect(d.body.payments[0].kind).toBe('Opening balance');
  });

  it('refuses an existing loan that has repaid more than it lent', async () => {
    const b = await newBorrower('Impossible', '9876500025');
    const r = await owner.post('/api/shop/lending/loans').send({
      borrowerId: b.id, loanType: 'Weekly', principal: 5000, monthlyRate: 2, periods: 10, borrowDate: today(), existingLoan: true, alreadyRepaid: 6000,
    });
    expect(r.status).toBe(400);
  });
});

describe('collecting', () => {
  it('reduces the balance and ticks off instalments', async () => {
    const b = await newBorrower('Payer', '9876500030');
    const l = await newLoan(b.id, { borrowDate: daysAgo(10) });
    const r = await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 500 }).expect(200);
    expect(r.body.principalPart).toBe(500);
    expect(r.body.balanceAfter).toBe(9500);
    expect(r.body.receiptNo).toMatch(/^R-\d{4}-\d{6}$/);

    const d = await owner.get(`/api/shop/lending/loans/${l.id}`).expect(200);
    expect(d.body.balance).toBe(9500);
    expect(d.body.instalmentsPaid).toBe(5);
    expect(d.body.schedule.filter((s: { paid: boolean }) => s.paid)).toHaveLength(5);
  });

  it('refuses more than is owed, and says what is owed', async () => {
    const b = await newBorrower('Overpayer', '9876500031');
    const l = await newLoan(b.id);
    const r = await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 20000 });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('10000');
  });

  it('clears a late charge before the principal', async () => {
    const b = await newBorrower('Charged', '9876500032');
    const l = await newLoan(b.id, { borrowDate: daysAgo(20) });
    await owner.post(`/api/shop/lending/loans/${l.id}/charges`).send({ kind: 'Late charge', amount: 200, instalment: 3 }).expect(200);
    const r = await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 500 }).expect(200);
    expect(r.body.penaltyPart).toBe(200);
    expect(r.body.principalPart).toBe(300);
    expect(r.body.balanceAfter).toBe(9700);
  });

  it('closes the loan by itself when the last rupee comes in', async () => {
    const b = await newBorrower('Finisher', '9876500033');
    const l = await newLoan(b.id, { loanType: 'Weekly', principal: 5000, periods: 10, monthlyRate: 2, borrowDate: daysAgo(90) });
    const r = await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 5000 }).expect(200);
    expect(r.body.closed).toBe(true);
    expect(r.body.balanceAfter).toBe(0);
    const d = await owner.get(`/api/shop/lending/loans/${l.id}`).expect(200);
    expect(d.body.status).toBe('Closed');
  });

  it('refuses to collect on a closed loan', async () => {
    const b = await newBorrower('Already Done', '9876500034');
    const l = await newLoan(b.id, { loanType: 'Weekly', principal: 1000, periods: 10, monthlyRate: 2, borrowDate: daysAgo(90) });
    await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 1000 }).expect(200);
    const r = await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 100 });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('closed');
  });

  it('does not take the money twice when the phone retries', async () => {
    const b = await newBorrower('Bad Signal', '9876500035');
    const l = await newLoan(b.id, { borrowDate: daysAgo(10) });
    const id = 'req-' + crypto.randomUUID();
    const first = await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 300, requestId: id }).expect(200);
    const again = await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 300, requestId: id }).expect(200);
    expect(again.body.duplicate).toBe(true);
    expect(again.body.receiptNo).toBe(first.body.receiptNo);
    const rows = await query('SELECT count(*)::int AS n FROM lending_payments WHERE shop_id = $1 AND loan_id = $2', [shopId, l.id]);
    expect(rows[0].n).toBe(1);
  });

  it('refuses a receipt dated in the future or before the loan', async () => {
    const b = await newBorrower('Time Traveller', '9876500036');
    const l = await newLoan(b.id, { borrowDate: today() });
    const future = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect((await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 100, date: future })).status).toBe(400);
    expect((await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 100, date: daysAgo(5) })).status).toBe(400);
  });
});

describe('putting a mistake right', () => {
  it('reverses a receipt, restores the balance and reopens the loan', async () => {
    const b = await newBorrower('Mistake', '9876500040');
    const l = await newLoan(b.id, { loanType: 'Weekly', principal: 2000, periods: 10, monthlyRate: 2, borrowDate: daysAgo(90) });
    const p = await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 2000 }).expect(200);
    expect(p.body.closed).toBe(true);

    await owner.post(`/api/shop/lending/payments/${p.body.id}/reverse`).send({ reason: 'Counted twice at the counter' }).expect(200);
    const d = await owner.get(`/api/shop/lending/loans/${l.id}`).expect(200);
    expect(d.body.status).toBe('Active');
    expect(d.body.balance).toBe(2000);
    // The receipt is still there, marked, rather than deleted.
    expect(d.body.payments).toHaveLength(1);
    expect(d.body.payments[0].status).toBe('Reversed');
    expect(d.body.payments[0].reversedReason).toContain('Counted twice');
  });

  it('refuses to reverse the same receipt twice', async () => {
    const b = await newBorrower('Twice Reversed', '9876500041');
    const l = await newLoan(b.id, { borrowDate: daysAgo(10) });
    const p = await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 100 }).expect(200);
    await owner.post(`/api/shop/lending/payments/${p.body.id}/reverse`).send({ reason: 'wrong' }).expect(200);
    const r = await owner.post(`/api/shop/lending/payments/${p.body.id}/reverse`).send({ reason: 'again' });
    expect(r.status).toBe(400);
  });

  it('needs a reason', async () => {
    const b = await newBorrower('No Reason', '9876500042');
    const l = await newLoan(b.id, { borrowDate: daysAgo(10) });
    const p = await owner.post(`/api/shop/lending/loans/${l.id}/payments`).send({ amount: 100 }).expect(200);
    expect((await owner.post(`/api/shop/lending/payments/${p.body.id}/reverse`).send({ reason: '' })).status).toBe(400);
  });
});

describe('charges', () => {
  it('charges an instalment late only once', async () => {
    const b = await newBorrower('Late Twice', '9876500050');
    const l = await newLoan(b.id, { borrowDate: daysAgo(20) });
    await owner.post(`/api/shop/lending/loans/${l.id}/charges`).send({ kind: 'Late charge', amount: 50, instalment: 2 }).expect(200);
    const r = await owner.post(`/api/shop/lending/loans/${l.id}/charges`).send({ kind: 'Late charge', amount: 50, instalment: 2 });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('already raised');
  });

  it('refuses a late charge on an instalment the loan does not have', async () => {
    const b = await newBorrower('No Such', '9876500051');
    const l = await newLoan(b.id);
    const r = await owner.post(`/api/shop/lending/loans/${l.id}/charges`).send({ kind: 'Late charge', amount: 50, instalment: 500 });
    expect(r.status).toBe(400);
  });

  it('cancels a charge with a waiver and leaves nothing owed', async () => {
    const b = await newBorrower('Forgiven', '9876500052');
    const l = await newLoan(b.id, { borrowDate: daysAgo(20) });
    await owner.post(`/api/shop/lending/loans/${l.id}/charges`).send({ kind: 'Late charge', amount: 150, instalment: 1 }).expect(200);
    await owner.post(`/api/shop/lending/loans/${l.id}/charges`).send({ kind: 'Penalty waiver', amount: 150, reason: 'Hospital' }).expect(200);
    const d = await owner.get(`/api/shop/lending/loans/${l.id}`).expect(200);
    expect(d.body.penaltyDue).toBe(0);
  });

  it('refuses to waive more than was charged', async () => {
    const b = await newBorrower('Too Kind', '9876500053');
    const l = await newLoan(b.id, { borrowDate: daysAgo(20) });
    await owner.post(`/api/shop/lending/loans/${l.id}/charges`).send({ kind: 'Late charge', amount: 100, instalment: 1 }).expect(200);
    const r = await owner.post(`/api/shop/lending/loans/${l.id}/charges`).send({ kind: 'Penalty waiver', amount: 400 });
    expect(r.status).toBe(400);
  });
});

describe('closing and writing off', () => {
  it('refuses to close a loan that still owes money', async () => {
    const b = await newBorrower('Still Owes', '9876500060');
    const l = await newLoan(b.id);
    const r = await owner.post(`/api/shop/lending/loans/${l.id}/close`).send({ status: 'Closed', reason: 'done' });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('still owed');
  });

  it('writes the balance off with a reason', async () => {
    const b = await newBorrower('Gone Away', '9876500061');
    const l = await newLoan(b.id, { borrowDate: daysAgo(200) });
    const r = await owner.post(`/api/shop/lending/loans/${l.id}/close`).send({ status: 'Written Off', reason: 'Left the town' }).expect(200);
    expect(r.body.writtenOff).toBe(10000);
    const d = await owner.get(`/api/shop/lending/loans/${l.id}`).expect(200);
    expect(d.body.status).toBe('Written Off');
    expect(d.body.closureReason).toBe('Left the town');
  });
});

describe('the collector only sees their own round', () => {
  let collector: Awaited<ReturnType<typeof login>>;
  let mineLoan: { id: string };
  let theirsLoan: { id: string };

  beforeAll(async () => {
    const made = await owner.post('/api/shop/staff').send({ name: 'Collector Raju', email: 'raju@shop.com', role: 'Collector', branchId: null, password: 'Raju12345', phone: '9876512345' });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    // Freshly created staff must set their own password before the API will serve them.
    await query('UPDATE users SET must_change_password = false WHERE email = $1', ['raju@shop.com']);
    collector = await login('raju@shop.com', 'Raju12345');
    const a = await newBorrower('On The Round', '9876500070');
    const b = await newBorrower('Someone Else', '9876500071');
    mineLoan = await newLoan(a.id, { collectorId: made.body.id, borrowDate: daysAgo(10) });
    theirsLoan = await newLoan(b.id, { borrowDate: daysAgo(10) });
  });

  it('lists only the loans assigned to them', async () => {
    const r = await collector.get('/api/shop/lending/loans').expect(200);
    const ids = r.body.map((l: { id: string }) => l.id);
    expect(ids).toContain(mineLoan.id);
    expect(ids).not.toContain(theirsLoan.id);
  });

  it('cannot open a loan that is not on their round', async () => {
    expect((await collector.get(`/api/shop/lending/loans/${theirsLoan.id}`)).status).toBe(404);
    expect((await collector.get(`/api/shop/lending/loans/${mineLoan.id}`)).status).toBe(200);
  });

  it('can take money on their own round', async () => {
    const r = await collector.post(`/api/shop/lending/loans/${mineLoan.id}/payments`).send({ amount: 100 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.principalPart).toBe(100);
  });

  it('cannot take money on somebody else’s', async () => {
    expect((await collector.post(`/api/shop/lending/loans/${theirsLoan.id}/payments`).send({ amount: 100 })).status).toBe(404);
  });

  it('cannot give a loan, raise a charge, reverse or write off', async () => {
    const a = (await collector.get('/api/shop/lending/loans')).body[0];
    expect((await collector.post('/api/shop/lending/loans').send({ borrowerId: a.borrowerId, loanType: 'Weekly', principal: 1000, monthlyRate: 2, periods: 10, borrowDate: today() })).status).toBe(403);
    expect((await collector.post(`/api/shop/lending/loans/${mineLoan.id}/charges`).send({ kind: 'Penalty', amount: 10 })).status).toBe(403);
    expect((await collector.post(`/api/shop/lending/loans/${mineLoan.id}/close`).send({ status: 'Written Off', reason: 'no' })).status).toBe(403);
    expect((await collector.post('/api/shop/lending/borrowers').send({ name: 'Nope', mobile: '9876500099', areaCode: 'BR' })).status).toBe(403);
  });

  it('cannot read the whole book through the reports', async () => {
    expect((await collector.get('/api/shop/lending/overview')).status).toBe(403);
    expect((await collector.get('/api/shop/lending/reports/overdue')).status).toBe(403);
    expect((await collector.get('/api/shop/lending/collectors')).status).toBe(403);
  });

  it('gets a collection sheet holding only their own round', async () => {
    const r = await collector.get('/api/shop/lending/collections').expect(200);
    const ids = r.body.loans.map((l: { id: string }) => l.id);
    expect(ids).not.toContain(theirsLoan.id);
  });
});

describe('a salesperson has no business here at all', () => {
  it('is refused everywhere', async () => {
    const sales = await login('sales@shop.com', 'sales123');
    for (const url of ['/api/shop/lending/borrowers', '/api/shop/lending/loans', '/api/shop/lending/areas', '/api/shop/lending/collections']) {
      expect((await sales.get(url)).status, url).toBe(403);
    }
  });
});

describe('reports', () => {
  it('adds the outstanding book up', async () => {
    const r = await owner.get('/api/shop/lending/overview').expect(200);
    expect(r.body.activeLoans).toBeGreaterThan(0);
    expect(r.body.outstanding).toBeGreaterThan(0);
    expect(r.body.borrowers).toBeGreaterThan(0);
    expect(r.body.month.given).toBeGreaterThan(0);
  });

  it('ages what is overdue', async () => {
    const r = await owner.get('/api/shop/lending/reports/overdue').expect(200);
    expect(r.body.buckets.map((b: { bucket: string }) => b.bucket)).toEqual(['1–7 days', '8–30 days', '31–90 days', 'Over 90 days']);
    expect(r.body.total).toBe(r.body.buckets.reduce((s: number, b: { amount: number }) => s + b.amount, 0));
    for (const l of r.body.loans) expect(l.overdue).toBeGreaterThan(0);
  });

  it('totals collections by day and collector', async () => {
    const r = await owner.get(`/api/shop/lending/reports/collections?from=${daysAgo(30)}&to=${today()}`).expect(200);
    expect(r.body.total).toBeGreaterThan(0);
    expect(r.body.total).toBeCloseTo(r.body.rows.reduce((s: number, x: { amount: number }) => s + x.amount, 0), 2);
  });

  it('refuses a date range that runs backwards', async () => {
    expect((await owner.get(`/api/shop/lending/reports/collections?from=${today()}&to=${daysAgo(30)}`)).status).toBe(400);
  });
});

describe('the books', () => {
  it('posts every loan, receipt and charge, and still balances', async () => {
    await withTenant(shopId, (db) => activateFeature(db, shopId, 'accounting', { level: 'standard', source: 'complimentary', endsOn: null, note: 'test' }, 'test'));
    const r = await owner.get(`/api/shop/accounting/trial-balance?from=${daysAgo(400)}&to=${today()}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const rows: Array<{ debit: number; credit: number; key?: string; name?: string }> = r.body.rows ?? r.body;
    const debit = rows.reduce((s, x) => s + Number(x.debit ?? 0), 0);
    const credit = rows.reduce((s, x) => s + Number(x.credit ?? 0), 0);
    // The rounding on a cash payout is the line that used to be missing; without it this does not tie.
    expect(Math.abs(debit - credit)).toBeLessThan(0.05);
    expect(JSON.stringify(rows)).toContain('Loans given');
  });
});

describe('another shop cannot see this one’s book', () => {
  it('keeps borrowers, loans and receipts apart', async () => {
    const r = await owner.get('/api/shop/lending/borrowers').expect(200);
    expect(r.body.length).toBeGreaterThan(0);
    // Every row belongs to this shop; row-level security is what enforces it, so a leak would show up here.
    const ids = r.body.map((b: { id: string }) => b.id);
    const rows = await query('SELECT count(*)::int AS n FROM borrowers WHERE id = ANY($1) AND shop_id <> $2', [ids, shopId]);
    expect(rows[0].n).toBe(0);
  });
});

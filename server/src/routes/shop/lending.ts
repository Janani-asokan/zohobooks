import { Router } from 'express';
import { z } from 'zod';
import { perm, todayISO, type UserCtx } from '../../auth';
import { audit } from '../../audit';
import { many, one, type Db } from '../../db';
import { badRequest, forbidden, HttpError, notFound, parse } from '../../http';
import {
  AREA_CODE_RE, borrowerCode, checkTerms, loanNumber, LOAN_TYPES, position, quote, receiptNumber,
  round2, splitReceipt, type LoanQuote, type ScheduleRow,
} from '../../../../shared/lending';
import { AadhaarKeyMissing, normalizeAadhaar, sealAadhaar, validAadhaar } from '../../services/aadhaar';
import { allowed, T } from './ctx';

/*
 * Microfinance: borrowers, loans given, the money collected back and what it is costing.
 *
 * Covered by the `lending` add-on, so featureGate turns the whole router off for a shop that has not bought it.
 * Inside it, three permissions divide the work:
 *
 *   lending.read     see borrowers, loans, dues and reports
 *   lending.write    register borrowers, give loans, raise and waive charges, close and reverse
 *   lending.collect  take money on the doorstep — and, without `read`, see only the loans assigned to them
 *
 * That last line is the point of the Collector role: a collector walking a street with a phone should be able to
 * find their own borrowers and nobody else's. Every list below narrows itself for such a user rather than
 * refusing them, so the restriction is a smaller screen and not an error.
 *
 * Money rules that the server, and only the server, decides:
 *   - Every figure on a loan is recomputed here from the terms. A browser that sends its own instalment or
 *     interest is ignored; shared/lending.ts is the single source of the arithmetic.
 *   - A receipt clears late charges first, then principal, and never repays more principal than is owed.
 *   - Nothing is deleted. A wrong receipt is reversed, which leaves both rows in the books.
 */

export const lendingRouter = Router();

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const uuid = z.string().uuid();
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Everyone in the module can at least collect; `read` is what widens the view beyond your own round. */
function scope(c: UserCtx) {
  if (allowed(c, 'lending.read')) return { all: true as const };
  if (allowed(c, 'lending.collect')) return { all: false as const, collectorId: c.id };
  throw forbidden();
}

/* ---------------- Areas ---------------- */

const areaBody = z.object({
  code: z.string().trim().toUpperCase().regex(AREA_CODE_RE, 'Two to four letters, like BR or NGLR'),
  name: z.string().trim().min(1, 'Give the area a name').max(60),
  active: z.boolean().default(true),
});

lendingRouter.get('/lending/areas', T(async (db, _req, c) => {
  scope(c);
  return (await many(db, 'SELECT code, name, active FROM lending_areas WHERE shop_id = $1 ORDER BY code', [c.shopId]))
    .map((a) => ({ code: a.code, name: a.name, active: a.active }));
}));

lendingRouter.post('/lending/areas', perm('lending.write'), T(async (db, req, c) => {
  const b = parse(areaBody, req.body);
  const dup = await one(db, 'SELECT 1 FROM lending_areas WHERE shop_id = $1 AND code = $2', [c.shopId, b.code]);
  if (dup) throw badRequest(`Area ${b.code} already exists`, { code: 'Already used' });
  await db.query('INSERT INTO lending_areas (shop_id, code, name, active) VALUES ($1,$2,$3,$4)', [c.shopId, b.code, b.name, b.active]);
  await audit(db, req, c.shopId, 'create', 'lending_area', b.code, { name: b.name });
  return { code: b.code, name: b.name, active: b.active };
}));

lendingRouter.patch('/lending/areas/:code', perm('lending.write'), T(async (db, req, c) => {
  const code = String(req.params.code ?? '').toUpperCase();
  const b = parse(areaBody.partial().omit({ code: true }), req.body);
  const r = await one(db, `UPDATE lending_areas SET name = coalesce($3, name), active = coalesce($4, active)
    WHERE shop_id = $1 AND code = $2 RETURNING code, name, active`, [c.shopId, code, b.name ?? null, b.active ?? null]);
  if (!r) throw notFound('Area');
  await audit(db, req, c.shopId, 'update', 'lending_area', code, { name: b.name, active: b.active });
  return { code: r.code, name: r.name, active: r.active };
}));

/* ---------------- Borrowers ---------------- */

const borrowerBody = z.object({
  name: z.string().trim().min(1, 'Enter the borrower’s name').max(80),
  fatherName: z.string().trim().max(80).default(''),
  mobile: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit mobile number'),
  address: z.string().trim().max(300).default(''),
  areaCode: z.string().trim().toUpperCase().regex(AREA_CODE_RE, 'Pick the area'),
  guarantor: z.string().trim().max(120).default(''),
  /** Optional: a shop can register a borrower first and add the number when they bring the card. */
  aadhaar: z.string().trim().default(''),
  statusNote: z.string().trim().max(200).default(''),
});

const borrowerOut = (b: Record<string, unknown>) => ({
  id: b.id, code: b.code, name: b.name, fatherName: b.father_name, mobile: b.mobile, address: b.address,
  areaCode: b.area_code, guarantor: b.guarantor, aadhaarLast4: b.aadhaar_last4, status: b.status,
  statusNote: b.status_note, createdAt: b.created_at,
});

/** Seals an Aadhaar number, or explains exactly which of the three things is wrong with it. */
function aadhaarFields(raw: string) {
  if (!raw) return { enc: null, hash: null, last4: '' };
  const digits = normalizeAadhaar(raw);
  if (!/^\d{12}$/.test(digits)) throw badRequest('An Aadhaar number is 12 digits', { aadhaar: 'Enter all 12 digits' });
  if (!validAadhaar(digits)) throw badRequest('That Aadhaar number is not valid — check the digits', { aadhaar: 'Check the number' });
  try {
    const { enc, hash, last4 } = sealAadhaar(digits);
    return { enc, hash, last4 };
  } catch (e) {
    // Without the key the only safe thing is to refuse: storing the number in the clear is not a fallback.
    if (e instanceof AadhaarKeyMissing) throw new HttpError(503, 'Aadhaar numbers cannot be stored on this server yet. Register the borrower without one, or ask the administrator to set AADHAAR_KEY.', 'aadhaar_key_missing');
    throw e;
  }
}

lendingRouter.get('/lending/borrowers', T(async (db, req, c) => {
  const s = scope(c);
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const area = typeof req.query.area === 'string' ? req.query.area.toUpperCase() : '';
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const args: unknown[] = [c.shopId];
  let where = 'b.shop_id = $1';
  if (q) { args.push(`%${q}%`); where += ` AND (b.name ILIKE $${args.length} OR b.mobile ILIKE $${args.length} OR b.code ILIKE $${args.length})`; }
  if (area) { args.push(area); where += ` AND b.area_code = $${args.length}`; }
  if (status) { args.push(status); where += ` AND b.status = $${args.length}`; }
  if (!s.all) { args.push(s.collectorId); where += ` AND EXISTS (SELECT 1 FROM lending_loans l WHERE l.borrower_id = b.id AND l.collector_id = $${args.length})`; }
  const rows = await many(db, `SELECT b.*,
      (SELECT count(*) FROM lending_loans l WHERE l.borrower_id = b.id AND l.status = 'Active') AS active_loans,
      (SELECT coalesce(sum(l.principal), 0) - coalesce((SELECT sum(p.principal_part) FROM lending_payments p
          WHERE p.loan_id IN (SELECT id FROM lending_loans x WHERE x.borrower_id = b.id AND x.status = 'Active') AND p.status = 'Posted'), 0)
        FROM lending_loans l WHERE l.borrower_id = b.id AND l.status = 'Active') AS outstanding
    FROM borrowers b WHERE ${where} ORDER BY b.name LIMIT 500`, args);
  return rows.map((b) => ({ ...borrowerOut(b), activeLoans: Number(b.active_loans), outstanding: round2(Number(b.outstanding ?? 0)) }));
}));

lendingRouter.post('/lending/borrowers', perm('lending.write'), T(async (db, req, c) => {
  const b = parse(borrowerBody, req.body);
  const area = await one(db, 'SELECT code, active FROM lending_areas WHERE shop_id = $1 AND code = $2', [c.shopId, b.areaCode]);
  if (!area) throw badRequest(`There is no area ${b.areaCode}. Add it first under Areas.`, { areaCode: 'Unknown area' });
  if (!area.active) throw badRequest(`Area ${b.areaCode} is closed`, { areaCode: 'This area is closed' });
  if (await one(db, 'SELECT 1 FROM borrowers WHERE shop_id = $1 AND mobile = $2', [c.shopId, b.mobile])) {
    throw badRequest('A borrower with this mobile number is already registered', { mobile: 'Already registered' });
  }
  const a = aadhaarFields(b.aadhaar);
  if (a.hash && await one(db, 'SELECT code, name FROM borrowers WHERE shop_id = $1 AND aadhaar_hash = $2', [c.shopId, a.hash])) {
    throw badRequest('This Aadhaar number is already registered to another borrower', { aadhaar: 'Already registered' });
  }
  // The running number is per area, counted inside this transaction so two clerks cannot take the same code.
  const n = Number((await one(db, 'SELECT count(*) AS n FROM borrowers WHERE shop_id = $1 AND area_code = $2', [c.shopId, b.areaCode]))?.n ?? 0);
  let code = borrowerCode(b.areaCode, n + 1);
  for (let bump = 1; await one(db, 'SELECT 1 FROM borrowers WHERE shop_id = $1 AND code = $2', [c.shopId, code]); bump++) {
    code = borrowerCode(b.areaCode, n + 1 + bump);
  }
  const r = await one(db, `INSERT INTO borrowers (shop_id, code, name, father_name, mobile, address, area_code, guarantor,
      aadhaar_enc, aadhaar_hash, aadhaar_last4, status, status_note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [c.shopId, code, b.name, b.fatherName, b.mobile, b.address, b.areaCode, b.guarantor,
      a.enc, a.hash, a.last4, a.last4 ? 'Verified' : 'Pending Verification', b.statusNote, c.id]);
  await audit(db, req, c.shopId, 'create', 'borrower', r.id, { code, name: b.name, area: b.areaCode });
  return { ...borrowerOut(r), activeLoans: 0, outstanding: 0 };
}));

lendingRouter.get('/lending/borrowers/:id', T(async (db, req, c) => {
  const s = scope(c);
  const id = String(req.params.id);
  if (!isUuid(id)) throw notFound('Borrower');
  const b = await one(db, 'SELECT * FROM borrowers WHERE shop_id = $1 AND id = $2', [c.shopId, id]);
  if (!b) throw notFound('Borrower');
  const loans = await many(db, `SELECT l.*, coalesce(p.paid, 0) AS paid FROM lending_loans l
    LEFT JOIN (SELECT loan_id, sum(principal_part) AS paid FROM lending_payments WHERE status = 'Posted' GROUP BY loan_id) p ON p.loan_id = l.id
    WHERE l.shop_id = $1 AND l.borrower_id = $2 ${s.all ? '' : 'AND l.collector_id = $3'} ORDER BY l.borrow_date DESC`,
    s.all ? [c.shopId, id] : [c.shopId, id, s.collectorId]);
  if (!s.all && !loans.length) throw notFound('Borrower'); // not on this collector's round
  return { ...borrowerOut(b), loans: loans.map((l) => loanSummary(l, todayISO())) };
}));

lendingRouter.patch('/lending/borrowers/:id', perm('lending.write'), T(async (db, req, c) => {
  const id = String(req.params.id);
  if (!isUuid(id)) throw notFound('Borrower');
  const cur = await one(db, 'SELECT * FROM borrowers WHERE shop_id = $1 AND id = $2 FOR UPDATE', [c.shopId, id]);
  if (!cur) throw notFound('Borrower');
  const b = parse(borrowerBody.partial().extend({
    status: z.enum(['Pending Verification', 'Verified', 'Manual Verification Approved', 'Verification Failed']).optional(),
  }), req.body);
  if (b.mobile && b.mobile !== cur.mobile && await one(db, 'SELECT 1 FROM borrowers WHERE shop_id = $1 AND mobile = $2 AND id <> $3', [c.shopId, b.mobile, id])) {
    throw badRequest('Another borrower already has this mobile number', { mobile: 'Already registered' });
  }
  if (b.areaCode && b.areaCode !== cur.area_code && !await one(db, 'SELECT 1 FROM lending_areas WHERE shop_id = $1 AND code = $2', [c.shopId, b.areaCode])) {
    throw badRequest(`There is no area ${b.areaCode}`, { areaCode: 'Unknown area' });
  }
  // An Aadhaar number can be added later, but never read back out and never quietly replaced by an empty box.
  const a = b.aadhaar ? aadhaarFields(b.aadhaar) : null;
  if (a?.hash && await one(db, 'SELECT 1 FROM borrowers WHERE shop_id = $1 AND aadhaar_hash = $2 AND id <> $3', [c.shopId, a.hash, id])) {
    throw badRequest('This Aadhaar number is already registered to another borrower', { aadhaar: 'Already registered' });
  }
  const r = await one(db, `UPDATE borrowers SET name = coalesce($3, name), father_name = coalesce($4, father_name),
      mobile = coalesce($5, mobile), address = coalesce($6, address), area_code = coalesce($7, area_code),
      guarantor = coalesce($8, guarantor), status = coalesce($9, status), status_note = coalesce($10, status_note),
      aadhaar_enc = coalesce($11, aadhaar_enc), aadhaar_hash = coalesce($12, aadhaar_hash), aadhaar_last4 = coalesce($13, aadhaar_last4),
      updated_at = now()
    WHERE shop_id = $1 AND id = $2 RETURNING *`,
    [c.shopId, id, b.name ?? null, b.fatherName ?? null, b.mobile ?? null, b.address ?? null, b.areaCode ?? null,
      b.guarantor ?? null, b.status ?? null, b.statusNote ?? null, a?.enc ?? null, a?.hash ?? null, a?.last4 || null]);
  await audit(db, req, c.shopId, 'update', 'borrower', id, { name: b.name, status: b.status, aadhaarAdded: !!a });
  return borrowerOut(r!);
}));

/* ---------------- Loans ---------------- */

const termsBody = z.object({
  loanType: z.enum(LOAN_TYPES as [string, ...string[]]),
  principal: z.number().positive('Enter the loan amount'),
  monthlyRate: z.number().min(0).max(30),
  periods: z.number().int().positive(),
  processingFee: z.number().min(0).default(0),
  borrowDate: z.string().regex(ISO, 'Pick the date the money is given'),
});

const loanBody = termsBody.extend({
  borrowerId: uuid,
  collectorId: uuid.nullish(),
  disbursementMode: z.enum(['Cash', 'UPI', 'Bank Transfer']).default('Cash'),
  accountId: uuid.nullish(),
  ackReference: z.string().trim().max(60).default(''),
  lateFee: z.number().min(0).max(1e6).default(0),
  notes: z.string().trim().max(500).default(''),
  /** A loan that was already running before this shop started using Corpus360. */
  existingLoan: z.boolean().default(false),
  alreadyRepaid: z.number().min(0).default(0),
});

/** The terms, priced. Throws a field-wise 400 so the form can point at what is wrong. */
function priceOrThrow(t: z.infer<typeof termsBody>): LoanQuote {
  const problems = checkTerms(t as never);
  if (problems.length) {
    const fields: Record<string, string> = {};
    for (const p of problems) fields[p.field] = p.message;
    throw badRequest(problems[0]!.message, fields);
  }
  return quote(t as never);
}

lendingRouter.post('/lending/quote', perm('lending.write'), T(async (_db, req) => priceOrThrow(parse(termsBody, req.body))));

/** The shape every list uses: enough to show a row without loading the schedule twice. */
function loanSummary(l: Record<string, unknown>, asOf: string) {
  const schedule = (l.schedule ?? []) as ScheduleRow[];
  const p = position({
    principal: Number(l.principal), schedule, principalPaid: Number(l.paid ?? 0),
    penaltyRaised: Number(l.penalty_raised ?? 0), penaltyPaid: Number(l.penalty_paid ?? 0), asOf,
  });
  return {
    id: l.id, number: l.number, borrowerId: l.borrower_id, borrowerName: l.borrower_name ?? '', borrowerCode: l.borrower_code ?? '',
    borrowerMobile: l.borrower_mobile ?? '', areaCode: l.area_code ?? '',
    loanType: l.loan_type, principal: Number(l.principal), monthlyRate: Number(l.monthly_rate), periods: l.periods,
    instalment: Number(l.instalment), upfrontInterest: Number(l.upfront_interest), processingFee: Number(l.processing_fee),
    netDisbursed: Number(l.net_disbursed), cashRounding: Number(l.cash_rounding), apr: Number(l.apr), lateFee: Number(l.late_fee),
    borrowDate: l.borrow_date, firstDue: l.first_due, maturity: l.maturity, status: l.status,
    collectorId: l.collector_id, collectorName: l.collector_name, disbursementMode: l.disbursement_mode,
    accountId: l.account_id, existingLoan: l.existing_loan, notes: l.notes,
    closedAt: l.closed_at, closureReason: l.closure_reason,
    paid: p.paid, balance: p.balance, overdue: p.overdue, penaltyDue: p.penaltyDue,
    instalmentsPaid: p.instalmentsPaid, instalmentsBehind: p.instalmentsBehind,
    oldestOverdueDue: p.oldestOverdue?.due ?? null, settled: p.settled,
    /** What falls due on `asOf` itself, which is what a collector is sent out to fetch today. */
    scheduledToday: round2(schedule.filter((r) => r.due === asOf).reduce((s, r) => s + r.amount, 0)),
  };
}

/** Loans with their paid and penalty totals already rolled up, which every list and the sheet all need. */
const LOAN_SELECT = `SELECT l.*, b.name AS borrower_name, b.code AS borrower_code, b.mobile AS borrower_mobile, b.area_code,
    coalesce(pp.paid, 0) AS paid, coalesce(pp.penalty_paid, 0) AS penalty_paid, coalesce(ch.raised, 0) AS penalty_raised
  FROM lending_loans l
  JOIN borrowers b ON b.id = l.borrower_id
  LEFT JOIN (SELECT loan_id, sum(principal_part) AS paid, sum(penalty_part) AS penalty_paid
             FROM lending_payments WHERE status = 'Posted' GROUP BY loan_id) pp ON pp.loan_id = l.id
  LEFT JOIN (SELECT loan_id, sum(CASE WHEN kind = 'Penalty waiver' THEN -amount ELSE amount END) AS raised
             FROM lending_charges GROUP BY loan_id) ch ON ch.loan_id = l.id`;

lendingRouter.get('/lending/loans', T(async (db, req, c) => {
  const s = scope(c);
  const args: unknown[] = [c.shopId];
  let where = 'l.shop_id = $1';
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  if (status && ['Active', 'Closed', 'Written Off'].includes(status)) { args.push(status); where += ` AND l.status = $${args.length}`; }
  if (typeof req.query.borrower === 'string' && isUuid(req.query.borrower)) { args.push(req.query.borrower); where += ` AND l.borrower_id = $${args.length}`; }
  if (typeof req.query.area === 'string' && req.query.area) { args.push(req.query.area.toUpperCase()); where += ` AND b.area_code = $${args.length}`; }
  if (typeof req.query.collector === 'string' && isUuid(req.query.collector)) { args.push(req.query.collector); where += ` AND l.collector_id = $${args.length}`; }
  if (!s.all) { args.push(s.collectorId); where += ` AND l.collector_id = $${args.length}`; }
  const rows = await many(db, `${LOAN_SELECT} WHERE ${where} ORDER BY l.borrow_date DESC, l.number DESC LIMIT 1000`, args);
  const asOf = todayISO();
  const out = rows.map((l) => loanSummary(l, asOf));
  return req.query.overdue === '1' ? out.filter((l) => l.overdue > 0 && l.status === 'Active') : out;
}));

lendingRouter.post('/lending/loans', perm('lending.write'), T(async (db, req, c) => {
  const b = parse(loanBody, req.body);
  const q = priceOrThrow(b);
  const borrower = await one(db, 'SELECT id, name, status FROM borrowers WHERE shop_id = $1 AND id = $2', [c.shopId, b.borrowerId]);
  if (!borrower) throw badRequest('Pick a registered borrower', { borrowerId: 'Unknown borrower' });
  if (borrower.status === 'Verification Failed') throw badRequest(`${borrower.name}'s identity check failed, so a loan cannot be given`, { borrowerId: 'Verification failed' });
  if (b.existingLoan && b.alreadyRepaid > b.principal) throw badRequest('More has been repaid than was lent', { alreadyRepaid: 'Cannot exceed the principal' });

  let collectorName = '';
  if (b.collectorId) {
    const u = await one(db, 'SELECT id, name FROM users WHERE shop_id = $1 AND id = $2 AND active', [c.shopId, b.collectorId]);
    if (!u) throw badRequest('Pick a collector who works here', { collectorId: 'Unknown staff member' });
    collectorName = u.name;
  }
  if (b.accountId && !await one(db, 'SELECT 1 FROM bank_accounts WHERE shop_id = $1 AND id = $2', [c.shopId, b.accountId])) {
    throw badRequest('Pick an account that exists', { accountId: 'Unknown account' });
  }
  if (b.disbursementMode !== 'Cash' && !b.accountId) throw badRequest('Say which account the money went out of', { accountId: 'Pick an account' });

  const year = Number(b.borrowDate.slice(0, 4));
  const n = Number((await one(db, `SELECT count(*) AS n FROM lending_loans WHERE shop_id = $1 AND number LIKE $2`, [c.shopId, `L-${year}-%`]))?.n ?? 0);
  let number = loanNumber(year, n + 1);
  for (let bump = 1; await one(db, 'SELECT 1 FROM lending_loans WHERE shop_id = $1 AND number = $2', [c.shopId, number]); bump++) {
    number = loanNumber(year, n + 1 + bump);
  }

  const r = await one(db, `INSERT INTO lending_loans (shop_id, number, borrower_id, loan_type, principal, monthly_rate, periods,
      collector_id, collector_name, borrow_date, first_due, maturity, instalment, upfront_interest, processing_fee,
      net_disbursed, calculated_net, cash_rounding, apr, late_fee, disbursement_mode, account_id, ack_reference,
      existing_loan, already_repaid, schedule, notes, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28) RETURNING *`,
    [c.shopId, number, b.borrowerId, b.loanType, q.principal, b.monthlyRate, q.periods, b.collectorId ?? null, collectorName,
      q.borrowDate, q.firstDue, q.maturity, q.instalment, q.upfrontInterest, q.processingFee, q.netDisbursed, q.calculatedNet,
      q.cashRounding, q.apr, b.lateFee, b.disbursementMode, b.accountId ?? null, b.ackReference,
      b.existingLoan, b.existingLoan ? b.alreadyRepaid : 0, JSON.stringify(q.schedule), b.notes, c.id]);

  // A loan brought in from a paper ledger already has money against it. Recording that as an opening receipt keeps
  // the balance right without pretending the shop collected it.
  if (b.existingLoan && b.alreadyRepaid > 0) {
    await db.query(`INSERT INTO lending_payments (shop_id, loan_id, receipt_no, date, amount, mode, kind,
        principal_part, balance_before, balance_after, created_by)
      VALUES ($1,$2,$3,$4,$5,'Opening balance','Opening balance',$5,$6,$7,$8)`,
      [c.shopId, r!.id, `OB-${number}`, b.borrowDate, b.alreadyRepaid, q.principal, round2(q.principal - b.alreadyRepaid), c.id]);
  }

  await audit(db, req, c.shopId, 'create', 'lending_loan', r!.id, { number, borrower: borrower.name, principal: q.principal, netDisbursed: q.netDisbursed });
  return loanSummary({ ...r!, borrower_name: borrower.name, paid: b.existingLoan ? b.alreadyRepaid : 0 }, todayISO());
}));

async function loadLoan(db: Db, c: UserCtx, id: string, lock = false) {
  if (!isUuid(id)) throw notFound('Loan');
  const s = scope(c);
  const row = await one(db, `${LOAN_SELECT} WHERE l.shop_id = $1 AND l.id = $2${s.all ? '' : ' AND l.collector_id = $3'}${lock ? ' FOR UPDATE OF l' : ''}`,
    s.all ? [c.shopId, id] : [c.shopId, id, s.collectorId]);
  if (!row) throw notFound('Loan');
  return row;
}

lendingRouter.get('/lending/loans/:id', T(async (db, req, c) => {
  const l = await loadLoan(db, c, String(req.params.id));
  const [payments, charges] = await Promise.all([
    many(db, `SELECT * FROM lending_payments WHERE shop_id = $1 AND loan_id = $2 ORDER BY date DESC, at DESC`, [c.shopId, l.id]),
    many(db, `SELECT * FROM lending_charges WHERE shop_id = $1 AND loan_id = $2 ORDER BY date DESC, created_at DESC`, [c.shopId, l.id]),
  ]);
  const asOf = todayISO();
  const summary = loanSummary(l, asOf);
  const schedule = (l.schedule ?? []) as ScheduleRow[];
  // Which instalments the money reaches, so the card on screen can tick them off one by one.
  let running = 0;
  const paid = summary.paid;
  return {
    ...summary,
    ackReference: l.ack_reference,
    schedule: schedule.map((row) => {
      running = round2(running + row.amount);
      const covered = running <= paid + 0.004;
      return { ...row, paid: covered, part: !covered && running - row.amount < paid - 0.004 ? round2(paid - (running - row.amount)) : 0, overdue: !covered && row.due <= asOf };
    }),
    payments: payments.map((p) => ({
      id: p.id, receiptNo: p.receipt_no, date: p.date, at: p.at, amount: Number(p.amount), mode: p.mode, reference: p.reference,
      kind: p.kind, principalPart: Number(p.principal_part), penaltyPart: Number(p.penalty_part),
      balanceAfter: Number(p.balance_after), collectorName: p.collector_name, status: p.status, reversedReason: p.reversed_reason,
    })),
    charges: charges.map((x) => ({ id: x.id, kind: x.kind, amount: Number(x.amount), instalment: x.instalment, reason: x.reason, date: x.date })),
  };
}));

/* ---------------- Collecting ---------------- */

const paymentBody = z.object({
  amount: z.number().positive('Enter the amount collected'),
  date: z.string().regex(ISO).optional(),
  mode: z.enum(['Cash', 'UPI', 'Bank Transfer']).default('Cash'),
  reference: z.string().trim().max(60).default(''),
  accountId: uuid.nullish(),
  kind: z.enum(['Collection', 'Prepayment', 'Closure']).default('Collection'),
  /** The phone's own id for this receipt, so a retry on a bad signal cannot take the money twice. */
  requestId: z.string().trim().min(6).max(64).optional(),
});

lendingRouter.post('/lending/loans/:id/payments', T(async (db, req, c) => {
  if (!allowed(c, 'lending.collect') && !allowed(c, 'lending.write')) throw forbidden();
  const b = parse(paymentBody, req.body);
  const l = await loadLoan(db, c, String(req.params.id), true);

  // A repeat of a receipt already taken returns that receipt instead of taking the money again.
  if (b.requestId) {
    const seen = await one(db, 'SELECT * FROM lending_payments WHERE shop_id = $1 AND request_id = $2', [c.shopId, b.requestId]);
    if (seen) return { duplicate: true, receiptNo: seen.receipt_no, amount: Number(seen.amount), balanceAfter: Number(seen.balance_after) };
  }

  if (l.status !== 'Active') throw badRequest(`${l.number} is ${String(l.status).toLowerCase()}, so nothing more can be collected on it`);
  const date = b.date ?? todayISO();
  if (date > todayISO()) throw badRequest('A receipt cannot be dated in the future', { date: 'Pick today or earlier' });
  if (date < String(l.borrow_date)) throw badRequest('A receipt cannot be dated before the loan was given', { date: `On or after ${l.borrow_date}` });
  if (b.mode !== 'Cash' && !b.accountId) throw badRequest('Say which account the money came into', { accountId: 'Pick an account' });
  if (b.accountId && !await one(db, 'SELECT 1 FROM bank_accounts WHERE shop_id = $1 AND id = $2', [c.shopId, b.accountId])) {
    throw badRequest('Pick an account that exists', { accountId: 'Unknown account' });
  }

  const before = position({
    principal: Number(l.principal), schedule: (l.schedule ?? []) as ScheduleRow[], principalPaid: Number(l.paid),
    penaltyRaised: Number(l.penalty_raised), penaltyPaid: Number(l.penalty_paid), asOf: date,
  });
  const split = splitReceipt(b.amount, before.penaltyDue, before.balance);
  if (split.excess > 0) {
    throw badRequest(`That is more than is owed. ${before.penaltyDue > 0 ? `₹${before.penaltyDue} in charges and ` : ''}₹${before.balance} of the loan is left — at most ₹${round2(before.balance + before.penaltyDue)}.`, { amount: 'More than is owed' });
  }

  const year = Number(date.slice(0, 4));
  const n = Number((await one(db, `SELECT count(*) AS n FROM lending_payments WHERE shop_id = $1 AND receipt_no LIKE $2`, [c.shopId, `R-${year}-%`]))?.n ?? 0);
  let receiptNo = receiptNumber(year, n + 1);
  for (let bump = 1; await one(db, 'SELECT 1 FROM lending_payments WHERE shop_id = $1 AND receipt_no = $2', [c.shopId, receiptNo]); bump++) {
    receiptNo = receiptNumber(year, n + 1 + bump);
  }

  const balanceAfter = round2(before.balance - split.principalPart);
  const r = await one(db, `INSERT INTO lending_payments (shop_id, loan_id, receipt_no, date, amount, mode, reference, kind,
      principal_part, penalty_part, balance_before, balance_after, collector_id, collector_name, account_id, request_id, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
    [c.shopId, l.id, receiptNo, date, b.amount, b.mode, b.reference, b.kind, split.principalPart, split.penaltyPart,
      before.balance, balanceAfter, c.id, c.name, b.accountId ?? null, b.requestId ?? null, c.id]);

  // A loan that has been repaid in full closes itself; nobody should have to remember to close it.
  let closed = false;
  if (balanceAfter <= 0.004) {
    await db.query(`UPDATE lending_loans SET status = 'Closed', closed_at = now(), closed_by = $3, closure_reason = 'Repaid in full'
      WHERE shop_id = $1 AND id = $2`, [c.shopId, l.id, c.id]);
    closed = true;
  }

  await audit(db, req, c.shopId, 'create', 'lending_payment', r!.id, { receiptNo, loan: l.number, amount: b.amount, closed });
  return { id: r!.id, receiptNo, amount: b.amount, principalPart: split.principalPart, penaltyPart: split.penaltyPart, balanceAfter, closed };
}));

lendingRouter.post('/lending/payments/:id/reverse', perm('lending.write'), T(async (db, req, c) => {
  const id = String(req.params.id);
  if (!isUuid(id)) throw notFound('Receipt');
  const reason = parse(z.object({ reason: z.string().trim().min(3, 'Say why it is being reversed').max(200) }), req.body).reason;
  const p = await one(db, 'SELECT * FROM lending_payments WHERE shop_id = $1 AND id = $2 FOR UPDATE', [c.shopId, id]);
  if (!p) throw notFound('Receipt');
  if (p.status === 'Reversed') throw badRequest(`Receipt ${p.receipt_no} was already reversed`);
  if (p.kind === 'Opening balance') throw badRequest('An opening balance cannot be reversed. Correct the loan instead.');
  await db.query(`UPDATE lending_payments SET status = 'Reversed', reversed_reason = $3, reversed_by = $4 WHERE shop_id = $1 AND id = $2`, [c.shopId, id, reason, c.id]);
  // Reversing the receipt that closed the loan reopens it, or the borrower would owe money on a closed loan.
  await db.query(`UPDATE lending_loans SET status = 'Active', closed_at = NULL, closed_by = '', closure_reason = ''
    WHERE shop_id = $1 AND id = $2 AND status = 'Closed'`, [c.shopId, p.loan_id]);
  await audit(db, req, c.shopId, 'update', 'lending_payment', id, { receiptNo: p.receipt_no, reversed: true, reason });
  return { ok: true, receiptNo: p.receipt_no };
}));

/* ---------------- Charges ---------------- */

const chargeBody = z.object({
  kind: z.enum(['Late charge', 'Penalty', 'Penalty waiver']),
  amount: z.number().positive('Enter the amount'),
  instalment: z.number().int().positive().nullish(),
  reason: z.string().trim().max(200).default(''),
  date: z.string().regex(ISO).optional(),
});

lendingRouter.post('/lending/loans/:id/charges', perm('lending.write'), T(async (db, req, c) => {
  const b = parse(chargeBody, req.body);
  const l = await loadLoan(db, c, String(req.params.id), true);
  if (b.kind === 'Late charge' && !b.instalment) throw badRequest('Say which instalment is late', { instalment: 'Pick the instalment' });
  if (b.instalment && b.instalment > Number(l.periods)) throw badRequest(`This loan has only ${l.periods} instalments`, { instalment: 'No such instalment' });
  if (b.kind === 'Late charge' && await one(db, `SELECT 1 FROM lending_charges WHERE loan_id = $1 AND kind = 'Late charge' AND instalment = $2`, [l.id, b.instalment])) {
    throw badRequest(`A late charge was already raised on instalment ${b.instalment}`, { instalment: 'Already charged' });
  }
  if (b.kind === 'Penalty waiver') {
    const raised = Number(l.penalty_raised);
    if (b.amount > raised + 0.004) throw badRequest(`Only ₹${round2(raised)} in charges stands on this loan`, { amount: 'More than was charged' });
  }
  const r = await one(db, `INSERT INTO lending_charges (shop_id, loan_id, kind, amount, instalment, reason, date, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [c.shopId, l.id, b.kind, b.amount, b.instalment ?? null, b.reason, b.date ?? todayISO(), c.id]);
  await audit(db, req, c.shopId, 'create', 'lending_charge', r!.id, { loan: l.number, kind: b.kind, amount: b.amount });
  return { id: r!.id, kind: b.kind, amount: b.amount, instalment: b.instalment ?? null, reason: b.reason, date: r!.date };
}));

/* ---------------- Closing a loan by hand ---------------- */

lendingRouter.post('/lending/loans/:id/close', perm('lending.write'), T(async (db, req, c) => {
  const b = parse(z.object({
    status: z.enum(['Closed', 'Written Off']),
    reason: z.string().trim().min(3, 'Say why').max(200),
  }), req.body);
  const l = await loadLoan(db, c, String(req.params.id), true);
  if (l.status !== 'Active') throw badRequest(`${l.number} is already ${String(l.status).toLowerCase()}`);
  const paid = Number(l.paid);
  const balance = round2(Number(l.principal) - paid);
  if (b.status === 'Closed' && balance > 0.004) {
    throw badRequest(`₹${balance} of ${l.number} is still owed. Take the money as a receipt, or write the loan off instead.`);
  }
  await db.query(`UPDATE lending_loans SET status = $3, closed_at = now(), closed_by = $4, closure_reason = $5 WHERE shop_id = $1 AND id = $2`,
    [c.shopId, l.id, b.status, c.id, b.reason]);
  await audit(db, req, c.shopId, 'update', 'lending_loan', l.id, { number: l.number, status: b.status, reason: b.reason, balance });
  return { ok: true, status: b.status, writtenOff: b.status === 'Written Off' ? balance : 0 };
}));

/* ---------------- The collection sheet ---------------- */

/**
 * What one collector has to collect on one day: every active loan with an instalment due on or before that date
 * that the money has not yet reached. This is the screen a collector actually works from.
 */
lendingRouter.get('/lending/collections', T(async (db, req, c) => {
  const s = scope(c);
  const date = typeof req.query.date === 'string' && ISO.test(req.query.date) ? req.query.date : todayISO();
  const args: unknown[] = [c.shopId];
  let where = `l.shop_id = $1 AND l.status = 'Active'`;
  if (!s.all) { args.push(s.collectorId); where += ` AND l.collector_id = $${args.length}`; }
  else if (typeof req.query.collector === 'string' && isUuid(req.query.collector)) { args.push(req.query.collector); where += ` AND l.collector_id = $${args.length}`; }
  if (typeof req.query.area === 'string' && req.query.area) { args.push(req.query.area.toUpperCase()); where += ` AND b.area_code = $${args.length}`; }

  const rows = (await many(db, `${LOAN_SELECT} WHERE ${where} ORDER BY b.area_code, b.name`, args)).map((l) => loanSummary(l, date));
  const due = rows.filter((l) => l.overdue > 0 || l.penaltyDue > 0);

  // What this collector already brought in on the day, so the sheet shows progress rather than only work left.
  const collArgs: unknown[] = [c.shopId, date];
  let collWhere = `p.shop_id = $1 AND p.date = $2 AND p.status = 'Posted' AND p.kind <> 'Opening balance'`;
  if (!s.all) { collArgs.push(s.collectorId); collWhere += ` AND p.collector_id = $${collArgs.length}`; }
  else if (typeof req.query.collector === 'string' && isUuid(req.query.collector)) { collArgs.push(req.query.collector); collWhere += ` AND p.collector_id = $${collArgs.length}`; }
  const got = await one(db, `SELECT coalesce(sum(amount), 0) AS total, count(*) AS n FROM lending_payments p WHERE ${collWhere}`, collArgs);

  return {
    date,
    toCollect: round2(due.reduce((s2, l) => s2 + l.overdue + l.penaltyDue, 0)),
    collected: round2(Number(got?.total ?? 0)),
    receipts: Number(got?.n ?? 0),
    loans: due,
  };
}));

/** Staff who can be put on a round, for the collector picker. */
lendingRouter.get('/lending/collectors', perm('lending.read'), T(async (db, _req, c) =>
  (await many(db, `SELECT id, name, role FROM users WHERE shop_id = $1 AND active ORDER BY name`, [c.shopId]))
    .map((u) => ({ id: u.id, name: u.name, role: u.role }))));

/* ---------------- Reports ---------------- */

lendingRouter.get('/lending/overview', perm('lending.read'), T(async (db, _req, c) => {
  const asOf = todayISO();
  const loans = (await many(db, `${LOAN_SELECT} WHERE l.shop_id = $1 AND l.status = 'Active'`, [c.shopId])).map((l) => loanSummary(l, asOf));
  const month = asOf.slice(0, 7);
  const collected = await one(db, `SELECT coalesce(sum(amount), 0) AS m FROM lending_payments
    WHERE shop_id = $1 AND status = 'Posted' AND kind <> 'Opening balance' AND to_char(date, 'YYYY-MM') = $2`, [c.shopId, month]);
  const given = await one(db, `SELECT coalesce(sum(principal), 0) AS p, coalesce(sum(upfront_interest + processing_fee), 0) AS earned, count(*) AS n
    FROM lending_loans WHERE shop_id = $1 AND NOT existing_loan AND to_char(borrow_date, 'YYYY-MM') = $2`, [c.shopId, month]);
  const borrowers = await one(db, `SELECT count(*) AS n FROM borrowers WHERE shop_id = $1`, [c.shopId]);
  const overdue = loans.filter((l) => l.overdue > 0);
  return {
    asOf,
    activeLoans: loans.length,
    borrowers: Number(borrowers?.n ?? 0),
    outstanding: round2(loans.reduce((s, l) => s + l.balance, 0)),
    overdueLoans: overdue.length,
    overdueAmount: round2(overdue.reduce((s, l) => s + l.overdue, 0)),
    penaltyDue: round2(loans.reduce((s, l) => s + l.penaltyDue, 0)),
    dueToday: round2(loans.reduce((s, l) => s + l.scheduledToday, 0)),
    month: { collected: round2(Number(collected?.m ?? 0)), given: round2(Number(given?.p ?? 0)), earned: round2(Number(given?.earned ?? 0)), loans: Number(given?.n ?? 0) },
  };
}));

lendingRouter.get('/lending/reports/collections', perm('lending.read'), T(async (db, req, c) => {
  const to = typeof req.query.to === 'string' && ISO.test(req.query.to) ? req.query.to : todayISO();
  const from = typeof req.query.from === 'string' && ISO.test(req.query.from) ? req.query.from : to.slice(0, 8) + '01';
  if (from > to) throw badRequest('The start date is after the end date');
  const rows = await many(db, `SELECT p.date, p.collector_name, count(*) AS receipts, sum(p.amount) AS amount,
      sum(p.principal_part) AS principal, sum(p.penalty_part) AS penalty
    FROM lending_payments p WHERE p.shop_id = $1 AND p.status = 'Posted' AND p.kind <> 'Opening balance' AND p.date BETWEEN $2 AND $3
    GROUP BY p.date, p.collector_name ORDER BY p.date DESC, p.collector_name`, [c.shopId, from, to]);
  return {
    from, to,
    rows: rows.map((r) => ({ date: r.date, collector: r.collector_name || '—', receipts: Number(r.receipts), amount: round2(Number(r.amount)), principal: round2(Number(r.principal)), penalty: round2(Number(r.penalty)) })),
    total: round2(rows.reduce((s, r) => s + Number(r.amount), 0)),
  };
}));

lendingRouter.get('/lending/reports/overdue', perm('lending.read'), T(async (db, _req, c) => {
  const asOf = todayISO();
  const loans = (await many(db, `${LOAN_SELECT} WHERE l.shop_id = $1 AND l.status = 'Active'`, [c.shopId]))
    .map((l) => loanSummary(l, asOf)).filter((l) => l.overdue > 0);
  // Ageing by how long the oldest unpaid instalment has been standing, which is how a lender thinks about risk.
  const bucket = (due: string | null) => {
    if (!due) return 'Current';
    const days = Math.round((Date.parse(`${asOf}T12:00:00Z`) - Date.parse(`${due}T12:00:00Z`)) / 86_400_000);
    return days <= 7 ? '1–7 days' : days <= 30 ? '8–30 days' : days <= 90 ? '31–90 days' : 'Over 90 days';
  };
  const buckets: Record<string, { loans: number; amount: number }> = {};
  for (const l of loans) {
    const k = bucket(l.oldestOverdueDue);
    (buckets[k] ??= { loans: 0, amount: 0 }).loans++;
    buckets[k]!.amount = round2(buckets[k]!.amount + l.overdue);
  }
  return {
    asOf,
    total: round2(loans.reduce((s, l) => s + l.overdue, 0)),
    buckets: ['1–7 days', '8–30 days', '31–90 days', 'Over 90 days'].map((k) => ({ bucket: k, ...(buckets[k] ?? { loans: 0, amount: 0 }) })),
    loans: loans.sort((a, b) => (a.oldestOverdueDue ?? '') .localeCompare(b.oldestOverdueDue ?? '')).map((l) => ({ ...l, bucket: bucket(l.oldestOverdueDue) })),
  };
}));

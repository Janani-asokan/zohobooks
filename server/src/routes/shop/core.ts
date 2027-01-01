import crypto, { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { BUSINESS_TEMPLATES } from '../../../../shared/templates';
import { applyTemplate } from '../../services/templates';
import { aiEnabled } from '../../services/extract';
import { aiBalance } from '../../services/aiUsage';
import { z } from 'zod';
import { hashPassword, perm, todayISO, userCtx } from '../../auth';
import { audit } from '../../audit';
import { many, one, query, tx, withTenant, type Db } from '../../db';
import { activeModules, loadEntitlements } from '../../services/features';
import { subscriptionPeriods } from '../../services/subscriptionHistory';
import { capacityOf, featureByKey } from '../../../../shared/features';
import { badRequest, conflict, h, HttpError, notFound, parse } from '../../http';
import { getOrg, planLimits, requireRow } from '../../services/common';
import { cashfreeEnabled, createOrder, fetchOrder } from '../../integrations/cashfree';
import { canonicalState, EMAIL_RE, GSTIN_RE, gstinMatchesState } from '../../../../shared/gst';
import { licenseTax, LICENSE_GST_RATE } from '../../../../shared/licenseTax';
import { comparePrices } from '../../../../shared/billing';
import { billingPolicy, quoteCycle } from '../../services/subscriptionCycle';
import { emailLicenseInvoice, invoicePdfFor, invoicingReady } from '../../services/licenseInvoice';
import { settlePaidOrder } from '../../services/settle';
import { isStrongPassword, PASSWORD_RULE, STAFF_ROLES } from '../../../../shared/permissions';
import { BARCODE_FIELDS, COLUMN_LABEL_KEYS, INVOICE_FIELDS, LOGO_SHAPES, LABEL_SIZES, MANDATORY_INVOICE_FIELDS, MAX_BARCODE_FIELDS, withPrintDefaults } from '../../../../shared/printSettings';
import { layoutProblems } from '../../../../shared/labelLayout';
import { T, allowed } from './ctx';
import { config } from '../../config';
import { saveLead } from '../../services/salesLeads';
import { licenseAttention } from '../../services/licenses';
import { bankErrors, bankFromIfsc, cleanAccountNo, cleanIfsc, composeBankDetails, parseBankDetails, type BankFields } from '../../../../shared/bank';
import { VENDOR_PHONE_RULE, isValidVendorPhoneOrEmpty, normalizeVendorPhone } from '../../../../shared/contact';

export const coreRouter = Router();

/* ---------- Organization ---------- */

/*
 * The shop's logo is kept in the organizations row as a base64 data URL, and was being sent inside the organization
 * record -- 73 KB of the 74 on a real shop, on a record nearly every screen fetches for the shop name, GSTIN and
 * address. It is served from its own address instead, with a hash of the picture in it so a year's cache is safe.
 *
 * What still carries the bytes, deliberately: the print snapshot, which is the copy of the bill taken when it was
 * issued. A reprint has to match the original, and the customer's own copy of the bill and the PDF renderer open it
 * with no session at all, so neither can be asked to fetch a picture from behind the login.
 */
const logoVersion = (dataUrl: string) => crypto.createHash('sha1').update(dataUrl).digest('hex').slice(0, 12);
const logoLink = (dataUrl: string) => (dataUrl ? `/api/shop/organization/logo?v=${logoVersion(dataUrl)}` : '');
export const isLogoLink = (v: string) => /^\/api\/shop\/organization\/logo\?v=[0-9a-f]{12}$/i.test(v);

const serializeOrg = (o: any) => ({
  companyName: o.company_name, legalName: o.legal_name, gstin: o.gstin, email: o.email, phone: o.phone, address: o.address, state: o.state,
  logo: logoLink(o.logo as string), invoiceFooter: o.invoice_footer, upiId: o.upi_id, bankDetails: o.bank_details, invoiceTemplate: o.invoice_template,
  compositionScheme: o.composition_scheme, autoReminders: o.auto_reminders, reminderDays: o.reminder_days, lendingEnabled: !!o.lending_enabled,
  businessType: o.business_type ?? '', itemFields: o.item_fields ?? [], invoiceFields: o.invoice_fields ?? [], units: o.units ?? [], tradeDetails: o.trade_details ?? {},
  ...bankOf(o),
});
/** The bank fields; a shop that only has the old free-text box gets it split into them (saved on its next save). */
function bankOf(o: any): BankFields {
  const f: BankFields = { bankAccountName: o.bank_account_name ?? '', bankName: o.bank_name ?? '', bankAccountNo: o.bank_account_no ?? '', bankIfsc: o.bank_ifsc ?? '', bankBranch: o.bank_branch ?? '', bankNote: o.bank_note ?? '' };
  return Object.values(f).some(Boolean) || !o.bank_details ? f : parseBankDetails(o.bank_details);
}

coreRouter.get('/organization', T(async (db, _req, c) => serializeOrg(await getOrg(db, c.shopId))));

/**
 * The shop's logo, served on its own so the organization record stays small.
 *
 * Registered before any `/organization/...` route that takes a parameter, so "logo" is never read as one. The address
 * carries a hash of the picture, so it may be cached for a year: changing the logo changes the address.
 */
coreRouter.get(
  '/organization/logo',
  T(async (db, req, c, res) => {
    const row = await one(db, 'SELECT logo FROM organizations WHERE shop_id = $1', [c.shopId]);
    const data = (row?.logo as string) ?? '';
    const m = /^data:([\w/+.-]+);base64,(.+)$/s.exec(data);
    if (!m) throw new HttpError(404, 'This shop has not added a logo');
    const body = Buffer.from(m[2]!, 'base64');
    const etag = '"' + crypto.createHash('sha1').update(data).digest('hex').slice(0, 20) + '"';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('Content-Type', m[1]!);
    res.setHeader('Content-Length', String(body.length));
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return undefined;
    }
    res.end(body);
    return undefined;
  }),
);

coreRouter.put(
  '/organization',
  perm('admin'),
  T(async (db, req, c) => {
    const b = parse(
      z
        .object({
          companyName: z.string().trim().min(1, 'Company name is required').max(150),
          legalName: z.string().trim().max(150).default(''),
          gstin: z.string().trim().toUpperCase().default(''),
          // Phone and email are checked below when they change, so an older saved value never blocks saving the logo.
          email: z.string().trim().max(120).default(''),
          phone: z.string().trim().max(30, VENDOR_PHONE_RULE).default(''),
          address: z.string().max(500).default(''),
          // One form, so the tax on the shop's own bills and on its subscription invoice agree.
          state: z.string().trim().min(1).transform(canonicalState),
          // ~300 KB cap on the data-URL logo
          logo: z.string().max(400_000).refine((v) => !v || v.startsWith('data:image/') || isLogoLink(v), 'Logo must be an image').default(''),
          invoiceFooter: z.string().max(300).default(''),
          upiId: z.string().trim().refine((v) => !v || /^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(v), 'Enter a valid UPI ID (e.g. shop@okhdfcbank)').default(''),
          bankDetails: z.string().max(500).optional(), // the old single box; only used when no bank fields are sent
          bankAccountName: z.string().trim().max(120).default(''),
          bankName: z.string().trim().max(80).default(''),
          bankAccountNo: z.string().max(30).default('').transform(cleanAccountNo),
          bankIfsc: z.string().max(20).default('').transform(cleanIfsc),
          bankBranch: z.string().trim().max(80).default(''),
          bankNote: z.string().trim().max(300).default(''),
          invoiceTemplate: z.enum(['classic', 'modern', 'compact']).default('classic'),
          compositionScheme: z.boolean().default(false),
          autoReminders: z.boolean().default(false),
          reminderDays: z.number().int().min(1).max(60).default(3),
          // Trade registrations (drug licence, BIS number, …); left out = unchanged.
          tradeDetails: z.record(z.string().trim().max(120)).refine((v) => Object.keys(v).length <= 12, 'Too many details').optional(),
        })
        .superRefine((v, ctx) => {
          if (v.gstin && !GSTIN_RE.test(v.gstin)) ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'Invalid GSTIN' });
          else if (v.gstin && !gstinMatchesState(v.gstin, v.state)) ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'GSTIN state code doesn’t match your state' });
          // The holder's name is required when an account number is entered or changed (checked below).
          for (const [path, message] of Object.entries(bankErrors(v, undefined, { requireName: false }))) ctx.addIssue({ code: 'custom', path: [path], message });
        }),
      req.body,
    );
    const cur = await getOrg(db, c.shopId);
    /*
     * The profile screen reads the organization, changes a field and sends the whole thing back -- which now means
     * sending the logo's address where the picture used to be. An address of our own issuing means "the logo is
     * unchanged"; without this, saving a phone number would replace the shop's logo with a string. Clearing it is
     * still an empty string, which is how the Remove button works.
     */
    if (isLogoLink(b.logo)) b.logo = (cur.logo as string) ?? '';
    if (b.phone !== (cur.phone ?? '')) {
      // A 10-digit mobile or a landline with STD code (shared/contact.ts), saved tidied; nothing longer or shorter.
      const ph = normalizeVendorPhone(b.phone);
      if (ph === null) throw badRequest(VENDOR_PHONE_RULE, { phone: VENDOR_PHONE_RULE });
      b.phone = ph;
    }
    if (b.email !== (cur.email ?? '') && b.email && !EMAIL_RE.test(b.email)) throw badRequest('Enter a valid email address', { email: 'Enter a valid email address' });
    const curBank = bankOf(cur);
    if (b.bankAccountNo && b.bankAccountNo !== curBank.bankAccountNo && !b.bankAccountName) {
      const m = 'Enter the name on the account (customers check it before paying)';
      throw badRequest(m, { bankAccountName: m });
    }
    // The printed "Pay to" text is built from the fields; a caller that still sends only the old box keeps it.
    const bankFields: BankFields = { bankAccountName: b.bankAccountName, bankName: b.bankName || bankFromIfsc(b.bankIfsc), bankAccountNo: b.bankAccountNo, bankIfsc: b.bankIfsc, bankBranch: b.bankBranch, bankNote: b.bankNote };
    // Callers that send the bank fields (the profile screen) get the text built from them, even when all are cleared;
    // an older caller that sends only the single box keeps it.
    const sentFields = ['bankAccountNo', 'bankIfsc', 'bankAccountName', 'bankName', 'bankBranch', 'bankNote'].some((k) => k in (req.body ?? {}));
    const bankText = sentFields ? composeBankDetails(bankFields) : b.bankDetails ?? '';
    await db.query(
      `UPDATE organizations SET company_name=$2, legal_name=$3, gstin=$4, email=$5, phone=$6, address=$7, state=$8, logo=$9, invoice_footer=$10,
         upi_id=$11, bank_details=$12, invoice_template=$13, composition_scheme=$14, auto_reminders=$15, reminder_days=$16,
         bank_account_name=$17, bank_name=$18, bank_account_no=$19, bank_ifsc=$20, bank_branch=$21, bank_note=$22 WHERE shop_id=$1`,
      [c.shopId, b.companyName, b.legalName, b.gstin, b.email, b.phone, b.address, b.state, b.logo, b.invoiceFooter, b.upiId, bankText, b.invoiceTemplate, b.compositionScheme, b.autoReminders, b.reminderDays,
        bankFields.bankAccountName, bankFields.bankName, bankFields.bankAccountNo, bankFields.bankIfsc, bankFields.bankBranch, bankFields.bankNote],
    );
    if (b.tradeDetails) await db.query('UPDATE organizations SET trade_details = $2 WHERE shop_id = $1', [c.shopId, JSON.stringify(Object.fromEntries(Object.entries(b.tradeDetails).filter(([, v]) => v)))]);
    await audit(db, req, c.shopId, 'update', 'organization', c.shopId, { gstin: b.gstin, composition: b.compositionScheme, template: b.invoiceTemplate });
    return serializeOrg(await getOrg(db, c.shopId));
  }),
);

/* ---------- Business type (templates) ---------- */
coreRouter.get('/business-templates', T(async () => BUSINESS_TEMPLATES));

/** Sets up the shop for a business type. Only adds fields, units and items; nothing the shop has is changed or removed. */
coreRouter.post(
  '/organization/business-type',
  perm('admin'),
  T(async (db, req, c) => {
    const b = parse(z.object({ key: z.string().min(1).max(40), samples: z.boolean().default(true), printLayout: z.boolean().default(false) }), req.body);
    const result = await applyTemplate(db, c.shopId, b.key, { samples: b.samples, printLayout: b.printLayout });
    await audit(db, req, c.shopId, 'apply_business_type', 'organization', c.shopId, { ...result });
    return { result, organization: serializeOrg(await getOrg(db, c.shopId)) };
  }),
);

/* ---------- Print settings (thermal receipts & barcode labels) ---------- */
const fieldSchema = z.object({ key: z.enum(BARCODE_FIELDS), enabled: z.boolean(), size: z.number().int().min(8).max(40), bold: z.boolean() });
const printSchema = z.object({
  thermal: z.object({
    theme: z.enum(['compact', 'advanced', 'simple', 'classic']),
    paper: z.enum(['2in', '3in']),
    showLogo: z.boolean(), showPartyBalance: z.boolean(), showItemDescription: z.boolean(), showTime: z.boolean(),
    showGstin: z.boolean(), showHsn: z.boolean(), showTaxBreakup: z.boolean(), showSavings: z.boolean(), showUpiQr: z.boolean(),
    footer: z.string().max(200),
    /** Left out by older clients: the saved line is kept. */
    promo: z.string().trim().max(140).optional(),
    pageWidth: z.enum(['roll', 'printable']).optional(),
  }),
  barcode: z
    .object({
      printer: z.enum(['a4', 'label']),
      labelSize: z.string().refine((id) => LABEL_SIZES.some((l) => l.id === id), 'Unknown label size'),
      barcodeHeight: z.number().int().min(20).max(80),
      fields: z.array(fieldSchema).max(BARCODE_FIELDS.length),
      /** Label studio layout. Left out by older clients: the saved one is kept; null goes back to the label size. */
      layout: z.object({
        stock: z.enum(['roll', 'a4']),
        w: z.number().finite(), h: z.number().finite(),
        across: z.number().int(), rows: z.number().int(),
        gapX: z.number().finite(), gapY: z.number().finite(), marginX: z.number().finite(), marginY: z.number().finite(),
        rollMm: z.number().finite().min(20).max(220),
        rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
        media: z.enum(['die-cut', 'black-mark', 'continuous']).optional(),
      }).nullable().optional(),
    })
    .superRefine((b, ctx) => {
      if (b.fields.filter((f) => f.enabled).length > MAX_BARCODE_FIELDS) ctx.addIssue({ code: 'custom', path: ['fields'], message: `Select up to ${MAX_BARCODE_FIELDS} columns` });
      if (new Set(b.fields.map((f) => f.key)).size !== b.fields.length) ctx.addIssue({ code: 'custom', path: ['fields'], message: 'Each column can appear once' });
      const size = LABEL_SIZES.find((l) => l.id === b.labelSize);
      if (size && size.printer !== b.printer) ctx.addIssue({ code: 'custom', path: ['labelSize'], message: 'This label size is for a different printer type' });
      if (b.layout) for (const m of layoutProblems(b.layout)) ctx.addIssue({ code: 'custom', path: ['layout'], message: m });
    }),
  invoice: z
    .object({
      template: z.enum(['standard', 'modern', 'compact']),
      paper: z.enum(['a4', 'a5']),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour'),
      fields: z.object(Object.fromEntries(INVOICE_FIELDS.map((k) => [k, z.boolean()])) as Record<(typeof INVOICE_FIELDS)[number], z.ZodBoolean>).partial(),
      terms: z.string().max(1500),
      signatoryLabel: z.string().trim().min(1).max(60),
      signatureImage: z.string().max(400_000).refine((v) => v === '' || /^data:image\/(png|jpeg|webp);base64,/.test(v), 'Upload a PNG, JPG or WebP image'),
      promo: z.string().trim().max(140).optional(),
      printAs: z.enum(['a4', 'a5', '2in', '3in']).optional(),
      logoShape: z.enum(LOGO_SHAPES).optional(),
      logoSize: z.enum(['s', 'm', 'l']).optional(),
      headerText: z.string().trim().max(120).optional(),
      columnLabels: z.object(Object.fromEntries(COLUMN_LABEL_KEYS.map((k) => [k, z.string().trim().max(24)])) as Record<(typeof COLUMN_LABEL_KEYS)[number], z.ZodString>).partial().optional(),
    })
    .optional(),
});

coreRouter.get('/print-settings', T(async (db, _req, c) => withPrintDefaults((await one(db, 'SELECT print_settings FROM organizations WHERE shop_id = $1', [c.shopId]))?.print_settings)));
coreRouter.put(
  '/print-settings',
  perm('admin'),
  T(async (db, req, c) => {
    const parsed = parse(printSchema, req.body);
    // Older clients send only thermal + barcode; keep the saved invoice layout in that case.
    const savedAll = withPrintDefaults((await one(db, 'SELECT print_settings FROM organizations WHERE shop_id = $1', [c.shopId]))?.print_settings);
    const saved = savedAll.invoice;
    // Fields GST law requires stay on whatever is sent (CMP-14); fields a client doesn't know yet keep their saved value.
    const invoice = parsed.invoice
      ? { ...parsed.invoice, promo: parsed.invoice.promo ?? saved.promo, printAs: parsed.invoice.printAs ?? saved.printAs,
          logoShape: parsed.invoice.logoShape ?? saved.logoShape, logoSize: parsed.invoice.logoSize ?? saved.logoSize,
          headerText: parsed.invoice.headerText ?? saved.headerText, columnLabels: parsed.invoice.columnLabels ?? saved.columnLabels, fields: { ...saved.fields, ...parsed.invoice.fields, ...Object.fromEntries(MANDATORY_INVOICE_FIELDS.map((k) => [k, true])) } }
      : saved;
    const b = {
      ...parsed,
      thermal: { ...parsed.thermal, promo: parsed.thermal.promo ?? savedAll.thermal.promo, pageWidth: parsed.thermal.pageWidth ?? savedAll.thermal.pageWidth },
      barcode: { ...parsed.barcode, layout: parsed.barcode.layout === undefined ? savedAll.barcode.layout : parsed.barcode.layout ?? undefined },
      invoice,
    };
    await db.query('UPDATE organizations SET print_settings = $2 WHERE shop_id = $1', [c.shopId, JSON.stringify(b)]);
    await audit(db, req, c.shopId, 'update', 'print_settings', c.shopId, { theme: b.thermal.theme, paper: b.thermal.paper, label: b.barcode.labelSize, invoice: b.invoice.template });
    return withPrintDefaults(b);
  }),
);

coreRouter.get('/tax-slabs', T(async (db) => (await many(db, 'SELECT * FROM tax_slabs ORDER BY rate')).map((s) => ({ id: s.id, name: s.name, rate: Number(s.rate), active: s.active }))));

/* ---------- Branches ---------- */
const serializeBranch = (b: any) => ({ id: b.id, kind: (b.kind ?? 'store') as 'store' | 'warehouse', name: b.name, address: b.address, phone: b.phone, isPrimary: b.is_primary, gstin: b.gstin ?? '', state: b.state ?? '', managerUserId: b.manager_user_id ?? null });
const branchBody = z.object({ name: z.string().trim().min(1, 'Branch name is required').max(100), address: z.string().max(300).default(''), phone: z.string().trim().max(30, VENDOR_PHONE_RULE).default('').refine(isValidVendorPhoneOrEmpty, VENDOR_PHONE_RULE).transform((v) => normalizeVendorPhone(v) ?? ''),
  /** A branch in another state has its own GST registration; transfers between different GSTINs are taxable supplies. */
  gstin: z.string().trim().toUpperCase().max(15).default('').refine((v) => v === '' || GSTIN_RE.test(v), 'Invalid GSTIN (e.g. 33AABCA1234F1Z5)'),
  state: z.string().trim().max(60).default(''),
  /** Gets the receipt code when stock is sent to this branch. */
  managerUserId: z.string().uuid().nullable().default(null),
  /** A store bills customers; a warehouse only holds stock (needs the "More warehouses" add-on). */
  kind: z.enum(['store', 'warehouse']).default('store') });

/**
 * Stores: the plan's branch limit plus the "More stores" add-on. Warehouses: the "More warehouses" add-on.
 * `excludeId` leaves out the branch being edited (changing its type).
 */
async function checkBranchRoom(db: Db, shopId: string, kind: 'store' | 'warehouse', excludeId: string | null = null) {
  const lim = await planLimits(db, shopId);
  const ent = await loadEntitlements(shopId, db);
  const n = (await one(db, 'SELECT count(*)::int AS n FROM branches WHERE shop_id = $1 AND kind = $2 AND id IS DISTINCT FROM $3', [shopId, kind, excludeId]))!.n;
  if (kind === 'store') {
    const max = lim.max_branches + capacityOf(ent, 'extra_stores');
    if (n >= max) throw new HttpError(402, `Your ${lim.name} plan allows ${max} store${max > 1 ? 's' : ''}. Add the “More stores” add-on (Settings → Features & add-ons) to open more.`, 'plan_limit');
  } else {
    const max = capacityOf(ent, 'extra_warehouses');
    if (n >= max) throw new HttpError(402, max ? `You have ${max} warehouse${max > 1 ? 's' : ''} in your add-on. Choose a bigger “More warehouses” pack to add more.` : 'Warehouses come with the “More warehouses” add-on (Settings → Features & add-ons).', 'plan_limit');
  }
}

/** The receiving manager must be an active login of this shop with an email. */
async function checkManager(db: Db, shopId: string, id: string | null) {
  if (!id) return;
  const u = await one(db, "SELECT email FROM users WHERE shop_id = $1 AND id = $2 AND active", [shopId, id]);
  if (!u?.email) throw badRequest('Pick an active staff member with an email', { managerUserId: 'Pick a staff member' });
}

coreRouter.get('/branches', T(async (db, _req, c) => (await many(db, 'SELECT * FROM branches WHERE shop_id = $1 ORDER BY is_primary DESC, created_at', [c.shopId])).map(serializeBranch)));
coreRouter.post(
  '/branches',
  perm('admin'),
  T(async (db, req, c) => {
    const b = parse(branchBody, req.body);
    await checkBranchRoom(db, c.shopId, b.kind);
    await checkManager(db, c.shopId, b.managerUserId);
    const row = await one(db, 'INSERT INTO branches (shop_id, name, address, phone, gstin, state, manager_user_id, kind) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [c.shopId, b.name, b.address, b.phone, b.gstin, b.state, b.managerUserId, b.kind]);
    await audit(db, req, c.shopId, 'create', 'branch', row.id, { name: b.name });
    return serializeBranch(row);
  }),
);
coreRouter.put(
  '/branches/:id',
  perm('admin'),
  T(async (db, req, c) => {
    const cur = await requireRow(db, 'branches', c.shopId, req.params.id!, 'Branch');
    // Fields left out keep their value (older screens don't send GSTIN, state or manager).
    const b = parse(branchBody.extend({ isPrimary: z.boolean().optional() }), { gstin: cur.gstin, state: cur.state, managerUserId: cur.manager_user_id, kind: cur.kind, ...req.body });
    if (b.kind !== cur.kind) {
      if (cur.is_primary || b.isPrimary) throw new HttpError(400, 'The main branch must be a store.', 'bad_request');
      await checkBranchRoom(db, c.shopId, b.kind, cur.id);
    }
    if (b.isPrimary) await db.query('UPDATE branches SET is_primary = false WHERE shop_id = $1', [c.shopId]);
    await checkManager(db, c.shopId, b.managerUserId);
    const row = await one(db, 'UPDATE branches SET name=$3, address=$4, phone=$5, is_primary = coalesce($6, is_primary), gstin=$7, state=$8, manager_user_id=$9, kind=$10 WHERE shop_id=$1 AND id=$2 RETURNING *',
      [c.shopId, cur.id, b.name, b.address, b.phone, b.isPrimary ?? null, b.gstin, b.state, b.managerUserId, b.kind]);
    await audit(db, req, c.shopId, 'update', 'branch', cur.id, b);
    return serializeBranch(row);
  }),
);

/* ---------- Staff (logins with roles) ---------- */
const serializeUser = (u: any) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone ?? '', role: u.role, branchId: u.branch_id, active: u.active, mustChangePassword: u.must_change_password, lastLoginAt: u.last_login_at });

/** A login's mobile for OTP sign-in: empty, or a 10-digit Indian mobile (stored as 10 digits). */
const loginPhone = z.string().trim().max(20).default('').transform((v, ctx) => {
  if (!v) return '';
  const d = v.replace(/\D/g, '');
  const ten = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  if (!/^[6-9]\d{9}$/.test(ten)) { ctx.addIssue({ code: 'custom', message: 'Enter a 10-digit mobile number' }); return z.NEVER; }
  return ten;
});
/** One mobile, one login: OTP sign-in has to know whose account it opens. */
async function phoneFree(phone: string, exceptId?: string) {
  if (!phone) return;
  const [dup] = await query("SELECT 1 FROM users WHERE phone = $1 AND active AND id <> coalesce($2::uuid, '00000000-0000-0000-0000-000000000000')", [phone, exceptId ?? null]);
  if (dup) throw new HttpError(409, 'This mobile number is already on another login', 'conflict', { phone: 'Already on another login' });
}

coreRouter.get('/staff', perm('admin'), T(async (db, _req, c) => {
  const own = (await many(db, 'SELECT * FROM users WHERE shop_id = $1 ORDER BY (role = \'Owner\') DESC, created_at', [c.shopId])).map(serializeUser);
  // Owners of other organisations who also manage this one.
  const linked = (await query('SELECT u.*, us.role AS linked_role FROM user_shops us JOIN users u ON u.id = us.user_id WHERE us.shop_id = $1', [c.shopId]))
    .map((u) => ({ ...serializeUser({ ...u, role: u.linked_role, branch_id: null }), linked: true }));
  return [...linked, ...own];
}));

coreRouter.post(
  '/staff',
  perm('admin'),
  T(async (db, req, c) => {
    const b = parse(
      z.object({
        name: z.string().trim().min(1, 'Name is required').max(120),
        /*
         * Optional, because not every person on a shop's attendance register has an email address, or wants a
         * login. A cleaner on ₹9,000 a month has a thumb and a mobile; asking the owner to invent an address
         * for them is the kind of step that makes a shop give up on the whole feature. With no email we mint a
         * parked one on the .invalid domain, which RFC 2606 reserves precisely so that it can never be
         * delivered anywhere: the row is an attendance identity, not a mailbox.
         */
        email: z.string().trim().regex(EMAIL_RE, 'Valid email required').optional(),
        role: z.enum(STAFF_ROLES),
        branchId: z.string().uuid().nullable(),
        password: z.string().refine(isStrongPassword, PASSWORD_RULE).optional(),
        phone: loginPhone,
      }),
      req.body,
    );
    await phoneFree(b.phone);
    const lim = await planLimits(db, c.shopId);
    const n = await one(db, 'SELECT count(*)::int AS n FROM users WHERE shop_id = $1 AND active', [c.shopId]);
    if (n.n >= lim.max_users) throw new HttpError(402, `Your ${lim.name} plan allows ${lim.max_users} users. Upgrade to add more staff.`, 'plan_limit');
    // No email means no password either: a long random one is set so the row is never a way in, and the
    // person signs in by OTP on their mobile if they ever need to. The owner can add a real address later.
    const slug = b.name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '').slice(0, 24) || 'staff';
    const email = b.email ?? `${slug}.${randomBytes(4).toString('hex')}@no-login.invalid`;
    const password = b.password ?? `${randomBytes(18).toString('base64url')}aA1!`;
    const [dup] = await query('SELECT 1 FROM users WHERE lower(email) = lower($1) UNION SELECT 1 FROM super_admins WHERE lower(email) = lower($1)', [email]);
    if (dup) throw conflict('This email is already registered');
    if (b.branchId) await requireRow(db, 'branches', c.shopId, b.branchId, 'Branch');
    const u = await one(
      db,
      'INSERT INTO users (shop_id, name, email, password_hash, role, branch_id, must_change_password, phone) VALUES ($1,$2,lower($3),$4,$5,$6,true,$7) RETURNING *',
      [c.shopId, b.name, email, await hashPassword(password), b.role, b.branchId, b.phone],
    );
    await audit(db, req, c.shopId, 'invite', 'user', u.id, { email, role: b.role });
    return serializeUser(u);
  }),
);

coreRouter.patch(
  '/staff/:id',
  perm('admin'),
  T(async (db, req, c) => {
    const b = parse(z.object({ name: z.string().trim().min(1).max(120).optional(), role: z.enum(STAFF_ROLES).optional(), branchId: z.string().uuid().nullable().optional(), active: z.boolean().optional(), password: z.string().refine(isStrongPassword, PASSWORD_RULE).optional(), phone: loginPhone.optional() }), req.body);
    const u = await one(db, 'SELECT * FROM users WHERE shop_id = $1 AND id = $2', [c.shopId, req.params.id]);
    if (!u) throw notFound('Staff member');
    // The owner's mobile (for OTP sign-in) can be changed here; nothing else about the owner can.
    if (u.role === 'Owner' && Object.keys(b).some((k) => k !== 'phone' && (b as Record<string, unknown>)[k] !== undefined)) throw badRequest('The owner account can’t be changed here');
    if (b.phone !== undefined) await phoneFree(b.phone, u.id);
    if (b.branchId) await requireRow(db, 'branches', c.shopId, b.branchId, 'Branch');
    if (b.active) {
      const lim = await planLimits(db, c.shopId);
      const n = await one(db, 'SELECT count(*)::int AS n FROM users WHERE shop_id = $1 AND active', [c.shopId]);
      if (!u.active && n.n >= lim.max_users) throw new HttpError(402, `Your plan allows ${lim.max_users} active users.`, 'plan_limit');
    }
    const row = await one(
      db,
      `UPDATE users SET name = coalesce($3, name), role = coalesce($4, role), branch_id = CASE WHEN $5::boolean THEN $6::uuid ELSE branch_id END,
              active = coalesce($7, active), password_hash = coalesce($8, password_hash), must_change_password = (must_change_password OR $8 IS NOT NULL),
              phone = coalesce($9, phone)
        WHERE shop_id = $1 AND id = $2 RETURNING *`,
      [c.shopId, u.id, b.name ?? null, b.role ?? null, b.branchId !== undefined, b.branchId ?? null, b.active ?? null, b.password ? await hashPassword(b.password) : null, b.phone ?? null],
    );
    if (b.active === false || b.password || b.role) await query("DELETE FROM sessions WHERE principal_type = 'user' AND principal_id = $1", [u.id]);
    await audit(db, req, c.shopId, 'update', 'user', u.id, { role: b.role, active: b.active, passwordReset: !!b.password });
    return serializeUser(row);
  }),
);

/* ---------- Notifications (bell) ---------- */
coreRouter.get(
  '/notifications',
  T(async (db, _req, c) => {
    const overdue = await one(db, "SELECT count(*)::int AS n, coalesce(sum(GREATEST(total - amount_paid - amount_credited, 0)),0) AS amt FROM invoices WHERE shop_id = $1 AND status = 'Issued' AND due_date < current_date AND total - amount_paid - amount_credited > 0", [c.shopId]);
    const low = await one(db, "SELECT count(*)::int AS n FROM (SELECT i.id FROM items i LEFT JOIN item_stock s ON s.item_id = i.id WHERE i.shop_id = $1 AND i.type = 'Goods' AND NOT i.archived GROUP BY i.id HAVING coalesce(sum(s.qty),0) <= max(i.reorder_level)) x", [c.shopId]);
    const exp = await one(db, 'SELECT count(*)::int AS n FROM item_batches WHERE shop_id = $1 AND qty > 0 AND expiry_date <= current_date + 30', [c.shopId]);
    const bills = await one(db, "SELECT count(*)::int AS n FROM bills WHERE shop_id = $1 AND status = 'Open' AND due_date <= current_date + 3", [c.shopId]);
    const [lic] = await query('SELECT license_end FROM shops WHERE id = $1', [c.shopId]);
    const daysLeft = Math.round((new Date(lic.license_end).getTime() - new Date(todayISO()).getTime()) / 86400000);
    const out: Array<{ kind: string; tone: 'red' | 'amber' | 'blue'; text: string; link: string }> = [];
    if (daysLeft <= 15) out.push({ kind: 'license', tone: daysLeft < 0 ? 'red' : 'amber', text: daysLeft < 0 ? 'Your license has expired' : `License expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`, link: '/app/billing' });
    if (overdue.n) out.push({ kind: 'overdue', tone: 'red', text: `${overdue.n} overdue invoice${overdue.n > 1 ? 's' : ''} · ₹${Number(overdue.amt).toLocaleString('en-IN')}`, link: '/app/sales/invoices?status=Overdue' });
    if (low.n) out.push({ kind: 'stock', tone: 'amber', text: `${low.n} item${low.n > 1 ? 's' : ''} at or below reorder level`, link: '/app/items?stock=low' });
    if (exp.n) out.push({ kind: 'expiry', tone: 'amber', text: `${exp.n} batch${exp.n > 1 ? 'es' : ''} expiring within 30 days`, link: '/app/items?tab=stock' });
    if (allowed(c, 'licenses.read')) {
      const w = await licenseAttention(db, c.shopId);
      const bad = w.expired! + w.suspended!;
      if (bad) out.push({ kind: 'wh_license_blocked', tone: 'red', text: `${bad} warehouse licence${bad > 1 ? 's' : ''} expired or suspended · billing blocked`, link: '/app/licenses?status=expired' });
      if (w.grace) out.push({ kind: 'wh_license_grace', tone: 'red', text: `${w.grace} warehouse licence${w.grace > 1 ? 's' : ''} in grace period`, link: '/app/licenses?status=grace' });
      if (w.expiring_soon) out.push({ kind: 'wh_license_soon', tone: 'amber', text: `${w.expiring_soon} warehouse licence${w.expiring_soon > 1 ? 's' : ''} expiring within 30 days`, link: '/app/licenses?status=expiring_soon' });
    }
    if (allowed(c, 'items.write')) {
      // Stock sent to this user's branch (or any branch, for staff not tied to one) waiting for the receipt code.
      const tr = await one(db, `SELECT count(*)::int AS n FROM stock_transfers WHERE shop_id = $1 AND status = 'In transit' AND ($2::uuid IS NULL OR to_branch_id = $2) AND created_by IS DISTINCT FROM $3`,
        [c.shopId, c.branchId, c.id]);
      if (tr.n) out.push({ kind: 'transfers_in', tone: 'blue', text: `${tr.n} stock transfer${tr.n > 1 ? 's' : ''} to receive · enter the emailed code`, link: '/app/inventory/transfers?tab=receive' });
    }
    if (bills.n) out.push({ kind: 'bills', tone: 'blue', text: `${bills.n} vendor bill${bills.n > 1 ? 's' : ''} due soon`, link: '/app/purchases' });
    if (allowed(c, 'admin') && aiEnabled()) {
      const ai = await aiBalance(c.shopId);
      if (ai.level && ai.allowance && ai.pct >= 80) out.push({ kind: 'ai', tone: ai.pct >= 100 ? 'red' : 'amber', text: ai.pct >= 100 ? 'AI credits for this month are used up' : `${ai.pct}% of this month’s AI credits used`, link: '/app/features?f=ai' });
    }
    return out;
  }),
);

/* ---------- License billing (owner) — allowed even after expiry ---------- */
export const billingRouter = Router();

/**
 * "Talk to sales" from inside the app, for a shop on the trial or whose license ran out (so it lives here, where an
 * expired shop can still reach): the sales team calls back. Any user of the shop may ask.
 */
billingRouter.post('/sales-lead', T(async (db, req, c, res) => {
  const b = parse(z.object({
    phone: z.string().trim().max(30).default(''),
    message: z.string().trim().max(1000).default(''),
    page: z.string().trim().max(200).default(''),
  }), req.body);
  const shop = await one(db, 'SELECT name, phone, city FROM shops WHERE id = $1', [c.shopId]);
  const lead = await saveLead({ name: c.name, phone: b.phone || shop?.phone || '', email: c.email, business: shop?.name ?? '', city: shop?.city ?? '', message: b.message, source: 'app', page: b.page, shopId: c.shopId, ip: req.ip ?? '' });
  await audit(db, req, c.shopId, 'create', 'sales_lead', lead.id, {});
  res.status(201);
  return { ok: true };
}));

billingRouter.get(
  '/',
  perm('admin'),
  T(async (_db, _req, c) => {
    const [shop] = await query('SELECT s.*, p.name AS plan_name FROM shops s JOIN plans p ON p.id = s.plan_id WHERE s.id = $1', [c.shopId]);
    // Every plan, trial included: a shop on the trial could not otherwise see which plan it is on, which is
    // what made plan switching feel broken. The trial is marked here and the screen never offers to sell it.
    const plans = await query('SELECT * FROM plans ORDER BY sort');
    const payments = await query('SELECT * FROM subscription_payments WHERE shop_id = $1 ORDER BY created_at DESC LIMIT 100', [c.shopId]);
    // The add-ons running right now, and the stretches the plan has run over. Both come from what was recorded
    // at the time rather than being worked out from the payments, so a complimentary add-on or a renewal taken
    // over the phone shows up as plainly as a card payment.
    const [modules, periods] = await Promise.all([
      withTenant(c.shopId, async () => activeModules(c.shopId)),
      withTenant(c.shopId, (db) => subscriptionPeriods(db, c.shopId)),
    ]);
    const [org] = await query('SELECT state FROM organizations WHERE shop_id = $1', [c.shopId]);
    return {
      planId: shop.plan_id,
      planName: shop.plan_name,
      /** How this shop pays today. A monthly shop renews on the 1st of each month; a yearly one once a year. */
      billingCycle: shop.billing_cycle === 'monthly' ? 'monthly' : 'yearly',
      /** What a part month at the start costs, and how long a late renewal keeps working. Set by us, shown here. */
      billingPolicy: await billingPolicy(),
      licenseStart: shop.license_start,
      licenseEnd: shop.license_end,
      /**
       * Whether this subscription is set to carry on. Turned off, access runs to licenseEnd exactly as paid
       * and no renewal notice is sent after it; nothing is switched off early and nothing is deleted.
       */
      renews: shop.renews !== false,
      renewalStoppedAt: shop.renewal_stopped_at ?? null,
      onlinePayments: cashfreeEnabled(),
      // Our prices exclude GST, so the screen has to show the tax before asking anyone to pay it.
      gstRate: LICENSE_GST_RATE,
      placeOfSupply: String(org?.state ?? ''),
      plans: plans.map((p) => ({
        id: p.id, name: p.name, pricePerYear: Number(p.price_per_year), pricePerMonth: Number(p.price_per_month ?? 0),
        maxUsers: p.max_users, maxBranches: p.max_branches, maxInvoicesPerMonth: p.max_invoices_per_month,
        buyable: p.id !== 'trial',
        /** Monthly against yearly, worked out from the price list so the screen never does the sums itself. */
        compare: comparePrices({ perYear: Number(p.price_per_year), perMonth: Number(p.price_per_month ?? 0) }),
        /** A plan can only be bought by the month once a monthly price has been set for it. */
        monthly: p.id !== 'trial' && Number(p.price_per_month ?? 0) > 0,
      })),
      /** Every add-on switched on right now, with the level and the day it runs to. */
      modules,
      /** Which plan ran over which dates, newest first. */
      periods,
      payments: payments.map((p) => ({
        id: p.id, amount: Number(p.amount), tax: Number(p.tax_amount ?? 0), years: p.years, planId: p.plan_id,
        method: p.method, status: p.status, paidAt: p.paid_at, createdAt: p.created_at, invoiceNo: p.invoice_no ?? null,
        cycle: p.cycle === 'monthly' ? 'monthly' : 'yearly', periodStart: p.period_start ?? null, periodEnd: p.period_end ?? null,
        /*
         * What the money was actually for. Add-on purchases live in this same table, and until these three
         * fields were sent the screen looked their plan_id up in the plan list and labelled a thumb-attendance
         * purchase as though it were a Premium renewal.
         */
        kind: (p.kind ?? 'license') === 'addon' ? 'addon' : 'plan',
        featureKey: p.feature_key ?? null,
        featureName: p.feature_key ? (featureByKey(p.feature_key)?.name ?? p.feature_key) : null,
        featureLevel: p.feature_level ?? null,
        /** Cashfree's own words, when a payment was refused. Never paraphrased. */
        failureReason: p.failure_reason || null,
        failureCode: p.failure_code || null,
        failedAt: p.failed_at ?? null,
        /** The gateway's reference, so a shop can quote it to their bank or to us. */
        reference: p.reference || null,
      })),
    };
  }),
);

/**
 * "Don't renew this." Renewal here is a reminder and a checkout, never a charge we can make on our own, so
 * stopping it means we stop asking — the business keeps everything it has paid for until the day it paid to.
 * Resuming puts the reminders back. Neither touches the licence, the data or the history.
 */
billingRouter.put(
  '/renewal',
  perm('admin'),
  T(async (db, req, c) => {
    const b = parse(z.object({ renews: z.boolean() }), req.body);
    // Read it back inside the same transaction, or we would be reporting the row as it was before the update.
    const { rows } = await db.query(
      `UPDATE shops SET renews = $2, renewal_stopped_at = CASE WHEN $2 THEN NULL ELSE now() END
        WHERE id = $1 RETURNING renews, renewal_stopped_at, license_end`, [c.shopId, b.renews]);
    await audit(db, req, c.shopId, 'update', 'subscription_renewal', c.shopId, { renews: b.renews });
    const shop = rows[0];
    return { renews: shop.renews !== false, renewalStoppedAt: shop.renewal_stopped_at ?? null, licenseEnd: shop.license_end };
  }),
);

/** What this payment is called on the gateway page and on the invoice. */
const label = (_plan: string, q: { cycle: string; years: number; period: { start: string; end: string } }) =>
  q.cycle === 'monthly' ? `${q.period.start} to ${q.period.end}` : `${q.years} year${q.years > 1 ? 's' : ''}`;

/**
 * What the next payment would cost and cover, without starting one. The screen asks this whenever the plan, the
 * term or the way of paying changes, so what is shown is what the order route will charge.
 */
billingRouter.get(
  '/cycle-quote',
  perm('admin'),
  T(async (db, req, c) => {
    const planId = String(req.query.planId ?? '');
    const cycle = req.query.cycle === 'monthly' ? 'monthly' : 'yearly';
    const years = Math.min(3, Math.max(1, Math.trunc(Number(req.query.years ?? 1)) || 1));
    const [plan] = await query("SELECT * FROM plans WHERE id = $1 AND id <> 'trial'", [planId]);
    if (!plan) throw badRequest('Choose a paid plan');
    const q = await quoteCycle(db, c.shopId, plan as never, { cycle, years });
    const [org] = await query('SELECT state FROM organizations WHERE shop_id = $1', [c.shopId]);
    return { ...q, tax: licenseTax(q.base, String(org?.state ?? '')) };
  }),
);

billingRouter.post(
  '/cashfree/order',
  perm('admin'),
  T(async (_db, req, c) => {
    const b = parse(z.object({
      planId: z.string(),
      years: z.number().int().min(1).max(3),
      /** Paying for whole years, or month by month on calendar months. Yearly unless the shop asks otherwise. */
      cycle: z.enum(['yearly', 'monthly']).default('yearly'),
    }), req.body);
    const [plan] = await query("SELECT * FROM plans WHERE id = $1 AND id <> 'trial'", [b.planId]);
    if (!plan) throw badRequest('Choose a paid plan');
    // What this payment buys and what it costs, worked out once here and written on the row, so the period
    // charged for is the period the licence gets — even if the money arrives a day later.
    const q = await quoteCycle(_db, c.shopId, plan as never, { cycle: b.cycle, years: b.years });
    // Our prices are exclusive of GST, as every published policy says, so the tax goes on top of the plan price.
    const [org] = await query('SELECT state FROM organizations WHERE shop_id = $1', [c.shopId]);
    const tax = licenseTax(q.base, String(org?.state ?? ''));
    // Our own id, written to our own row before the customer ever reaches the payment page, so a payment can
    // always be traced back to what it was for -- even if the browser never comes back.
    const orderId = `lic_${c.shopId.slice(0, 8)}_${Date.now()}`;
    const [shop] = await query('SELECT name, phone FROM shops WHERE id = $1', [c.shopId]);
    await query(
      `INSERT INTO subscription_payments (shop_id, plan_id, years, amount, tax_amount, place_of_supply, method, status, gateway_order_id, cycle, period_start, period_end)
         VALUES ($1,$2,$3,$4,$5,$6,'cashfree','created',$7,$8,$9,$10)`,
      [c.shopId, b.planId, q.years, tax.base, tax.total - tax.base, tax.placeOfSupply, orderId, q.cycle, q.period.start, q.period.end],
    );
    const order = await createOrder({
      orderId,
      amountRupees: tax.total,
      customerId: c.shopId,
      customerName: String(shop?.name ?? 'Corpus360 Lite customer'),
      customerEmail: c.email,
      customerPhone: String(shop?.phone ?? ''),
      returnUrl: `${config.appUrl.replace(/\/$/, '')}/app/billing?order={order_id}`,
      note: `${plan.name} · ${label(plan.name, q)}`,
    });
    return { ...order, tax, quote: q, name: 'Corpus360 Lite', description: `${plan.name} · ${label(plan.name, q)}` };
  }),
);

/**
 * Did that payment go through? Cashfree is asked, not the browser: the licence is extended only on their word.
 * Safe to call again and again -- the second call sees the payment is already recorded and changes nothing.
 */
billingRouter.post(
  '/cashfree/verify',
  perm('admin'),
  T(async (_db, req, c) => {
    const b = parse(z.object({ orderId: z.string().trim().min(6).max(80) }), req.body);
    const status = await fetchOrder(b.orderId);
    let paid = false;
    /** The row this call settled, if any: its invoice is emailed once the transaction has committed. */
    let settled: string | null = null;
    await tx(async (pdb) => {
      const sp = await one(pdb, 'SELECT * FROM subscription_payments WHERE gateway_order_id = $1 AND shop_id = $2 FOR UPDATE', [b.orderId, c.shopId]);
      if (!sp) throw notFound('Payment');
      if (sp.status === 'paid') { paid = true; return; }
      if (!status.paid) {
        // Not paid (yet). Left as it is rather than marked failed: a UPI payment can still land a minute later.
        return;
      }
      settled = await settlePaidOrder(pdb, sp as never, status.reference);
      paid = true;
    });
    if (settled) await emailLicenseInvoice(c.shopId, settled);
    return { ok: paid, status: status.status };
  }),
);

/**
 * The GST tax invoice for a settled payment, as the Delivery policy promises from Settings -> Billing. Only the
 * shop's own paid rows: the id is checked against the shop, so one shop can never pull another's invoice.
 */
billingRouter.get(
  '/invoice/:paymentId',
  perm('admin'),
  h(async (req, res) => {
    const c = userCtx(req);
    if (!await invoicingReady()) throw new HttpError(503, 'Tax invoices are not set up yet. Please contact support for a copy.', 'invoicing_unset');
    const id = String(req.params.paymentId ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Invoice');
    let file: Awaited<ReturnType<typeof invoicePdfFor>>;
    try { file = await invoicePdfFor(c.shopId, id); } catch (e) {
      console.error('[license-invoice]', (e as Error).message);
      throw new HttpError(503, 'Could not create the invoice right now. Please try again in a minute.', 'pdf_unavailable');
    }
    if (!file) throw notFound('Invoice');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.pdf);
  }),
);


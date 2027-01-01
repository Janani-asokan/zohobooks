import type { Permission, UserRole } from '../../shared/permissions';
import type { ItemField } from '../../shared/templates';
import type { InvoiceStatus } from '../../shared/status';

export type PriceTier = 'SP1' | 'SP2' | 'SP3';
export const TIER_LABEL: Record<PriceTier, string> = { SP1: 'Standard', SP2: 'Loyal', SP3: 'New' };

export type Me =
  | { kind: 'super'; user: { id: string; name: string; email: string; mustChangePassword?: boolean } }
  | {
      kind: 'user';
      user: { id: string; name: string; email: string; role: UserRole; branchId: string | null; mustChangePassword: boolean; seenGuides?: string[] };
      permissions: Permission[];
      orgCount: number;
      shop: { id: string; name: string; planId: string; planName: string; licenseStart: string; licenseEnd: string; licenseExpired: boolean; active: boolean; limits: { users: number; branches: number; invoicesPerMonth: number | null };
        /** Add-on features this shop has: feature key → level (see shared/features.ts). */
        features: Record<string, string>;
        /** The financial year this shop is working in, and whether a new one is waiting to be opened. */
        fy: FinancialYear };
      platform: { customerIdPrefix: string; fyStartMonth: number; autoResetInvoiceNumbering: boolean };
    };

export interface FinancialYear {
  /** The year the shop is working in, e.g. '2026-27'. */
  current: string;
  /** The year today falls in. Differs from `current` when the shop has not opened the new year yet. */
  today: string;
  rolloverDue: boolean;
  openedOn: string;
  /** Years already closed. Still readable, still searchable: closing a year moves nothing. */
  closed: Array<{ fy: string; openedOn: string; closedOn: string }>;
}

export interface Organization {
  companyName: string; legalName: string; gstin: string; email: string; phone: string; address: string; state: string; logo: string;
  invoiceFooter: string; upiId: string; bankDetails: string;
  /** The bank account as separate fields; bankDetails is the printed text built from them. */
  bankAccountName: string; bankName: string; bankAccountNo: string; bankIfsc: string; bankBranch: string; bankNote: string; invoiceTemplate: 'classic' | 'modern' | 'compact'; compositionScheme: boolean;
  autoReminders: boolean; reminderDays: number; lendingEnabled: boolean;
  /** Business template key (shared/templates.ts), '' when not chosen. */
  businessType: string; itemFields: ItemField[]; invoiceFields: ItemField[]; units: string[]; tradeDetails: Record<string, string>;
}
export interface TaxSlab { id: string; name: string; rate: number; active: boolean }
export interface Branch { id: string; kind?: 'store' | 'warehouse'; name: string; address: string; phone: string; isPrimary: boolean; gstin: string; state: string; managerUserId: string | null }

export interface Item {
  id: string; type: 'Goods' | 'Services'; name: string; sku: string; barcode: string; aliases?: string[]; unit: string; hsn: string; cost: number | null;
  sp1: number; sp2: number; sp3: number; taxSlabId: string; taxRate: number; reorderLevel: number; trackBatches: boolean; description: string;
  stock: number; stockByBranch: Record<string, number>; createdAt: string;
  /** Units sent to each branch and not received there yet (not counted in its stock). */
  inTransitByBranch?: Record<string, number>;
  category: string; brand: string; image: string; mrp: number | null;
  trackSerials: boolean; parentId: string | null; isGroup: boolean; variantAttrs: Record<string, string>; attributes: Array<{ name: string; values: string[] }>;
  /** Trade field values (purity, schedule, warranty …), keyed by the shop's item field keys. */
  extra: Record<string, string | number>;
}
export interface StockAdjustment {
  id: string; number: string; branchId: string; branchName: string; date: string; reason: string; mode: 'change' | 'count'; value: number; notes: string; createdBy: string; createdAt: string;
  lines: Array<{ itemId: string; name: string; unit: string; before: number; change: number; after: number; cost: number; value: number }>;
}
export interface TransferLine {
  id: string; lineNo: number; itemId: string; name: string; unit: string; hsn: string; taxRate: number; batchNo: string; expiryDate: string | null; season: string; serials: string[];
  qty: number; qtyReceived: number | null; qtyDamaged: number | null; qtyMissing: number | null; unitCost: number; sourcePrice: number | null; destPrice: number | null;
  destPriceApplied: number | null; manualPrice: boolean; priceRules: Array<{ name: string; kind: string; change: string; before: number; after: number }>;
}
export interface StockTransfer {
  id: string; number: string; status: 'Draft' | 'In transit' | 'Received' | 'Cancelled'; date: string;
  fromBranchId: string; fromName: string; fromGstin: string; fromState: string; fromAddress: string;
  toBranchId: string; toName: string; toGstin: string; toState: string; toAddress: string;
  notes: string; ewayBillNo: string; vehicleNo: string; createdBy: string; createdById: string | null; createdAt: string; dispatchedAt: string | null; receivedAt: string | null;
  receivedBy: string | null; verifiedVia: 'otp' | 'owner_override' | 'before_otp' | null; overrideReason: string; discrepancyNote: string; lossValue: number; cancelledAt: string | null;
  value: number; lines: TransferLine[]; canReceive?: boolean;
}
export interface TransferOtpState {
  sentTo: string | null; delivered: boolean; expiresAt: string | null; state: 'open' | 'none' | 'expired' | 'locked'; attemptsLeft: number; resendAvailableAt: string; sendsLeftToday: number;
}
export interface TransferDetail extends StockTransfer {
  otp: TransferOtpState | null; recipient: { name: string; email: string } | null;
  otpLog: Array<{ event: string; by: string; detail: Record<string, unknown>; at: string }>;
  can: { receive: boolean; ownerReceive: boolean; resend: boolean; cancel: boolean; senderIsMe: boolean };
}
export interface ItemSerial { id: string; itemId: string; itemName: string; serial: string; status: 'In stock' | 'Sold' | 'In transit' | 'Written off'; branchId: string | null; branchName: string | null; invoiceId: string | null; invoiceNumber: string | null; note: string; updatedAt: string;
  /** Where the unit came from (warranty with the vendor) and who bought it. */
  billId?: string | null; billNumber?: string | null; purchaseOrderId?: string | null; poNumber?: string | null; vendorName?: string | null; receivedOn?: string | null; soldOn?: string | null; customerName?: string | null }
export interface StockSummary {
  from: string; to: string; branchId: string | null; inTransit: number;
  items: Array<{ itemId: string; name: string; sku: string; unit: string; category: string; opening: number; in: number; out: number; closing: number; sold: number; reorderLevel: number; cost: number | null; value: number | null }>;
  byCategory: Array<{ category: string; items: number; qty: number; value: number }>;
  byBranch: Array<{ branchId: string; name: string; value: number; qty: number; items: number; incoming?: number }>;
  totals: { qty: number; value: number | null; items: number; lowStock: number };
}
export interface ItemFacets { categories: Array<{ name: string; count: number }>; brands: Array<{ name: string; count: number }>; units: string[] }

export interface Customer {
  id: string; customId: string; type: 'Individual' | 'Business'; name: string; companyName: string; gstin: string; email: string; phone: string;
  state: string; address: string; tier: PriceTier; createdAt: string; billed: number; due: number; invoiceCount: number; creditLimit: number;
  /** Hidden from pickers; history kept. */
  archived: boolean;
}

export interface Line {
  id: string; itemId: string; name: string; type: 'Goods' | 'Services'; hsn: string; unit: string; qty: number; rate: number; tier: PriceTier;
  taxRate: number; discount: number; amount: number; batchNo?: string; serials?: string[]; note?: string; batches?: Array<{ batchNo: string; qty: number; expiryDate: string | null }>;
  /** What was typed, when MRP billing or a bill discount changed the effective rate/discount. */
  enteredRate?: number; enteredDiscount?: number;
  /** The item's trade field values and MRP when the line was saved (printed with the item). */
  extra?: Record<string, string | number>; mrp?: number;
}
export interface LineInput { itemId: string; qty: number; tier: PriceTier; rate?: number; discount: number; serials?: string[]; note?: string }

export interface CustomerSnapshot { customId: string; type: string; name: string; companyName: string; gstin: string; email: string; phone: string; state: string; address: string }

export interface Invoice {
  id: string; number: string | null; fy: string; customerId: string | null; customer: CustomerSnapshot; date: string; dueDate: string; branchId: string | null;
  lines: Line[]; withGst: boolean; docType: 'TAX INVOICE' | 'INVOICE' | 'BILL OF SUPPLY'; placeOfSupply: string; interState: boolean; reverseCharge: boolean;
  tcsRate: number; status: 'Draft' | 'Issued' | 'Cancelled'; paymentStatus: InvoiceStatus; subTotal: number; discount: number; taxTotal: number;
  cgst: number; sgst: number; igst: number; tcs: number; roundOff: number; total: number; amountPaid: number; amountCredited: number; balance: number;
  notes: string; source: 'app' | 'pos' | 'recurring'; madeOfflineAt?: string | null; salesOrderId: string | null; recurringId: string | null; publicToken: string | null;
  lastReminderAt: string | null; cancelReason: string; cancelledAt: string | null; issuedAt: string | null; createdAt: string;
  shipTo?: ShipTo | null; terms?: string;
  /** Who receives goods delivered to another state, which decides the place of supply. */
  posBasis?: 'bill_to' | 'ship_to';
  /** Invoice-level trade details (patient and doctor, vehicle number …). */
  extra: Record<string, string | number>;
  /** Offers that changed this bill, with what each saved (shared/offers.ts). */
  offersApplied?: Array<{ id: string; name: string; kind: 'item' | 'bill'; message: string; amount: number }>;
  offersSkipped?: string[];
  loyalty?: { pointsUsed: number; discount: number; pointsEarned: number; balanceAfter: number | null };
  einvoice?: { irn: string; ackNo: string; ackDate: string; signedQr: string } | null;
  eway?: { number: string; date: string; vehicleNo: string } | null;
  billDiscount?: BillDiscount | null; pricesIncludeTax?: boolean;
}
export interface BillDiscount { kind: 'percent' | 'amount'; value: number }
export interface ShipTo { name: string; address: string; state: string; gstin: string }
export interface Payment { id: string; date: string; amount: number; tdsAmount: number; mode: string; reference: string; account: string | null; notes: string }
export interface CreditNote {
  id: string; number: string; fy: string; invoiceId: string; invoiceNumber: string; invoiceDate: string; customer: CustomerSnapshot; date: string; reason: string;
  lines: Array<Line & { lineId: string }>; withGst: boolean; interState: boolean; subTotal: number; taxTotal: number; cgst: number; sgst: number; igst: number; total: number; restock: boolean; createdAt: string;
}
export interface InvoiceDetail extends Invoice {
  payments: Payment[];
  creditNotes: CreditNote[];
  reminders: Array<{ channel: string; status: string; detail: string; at: string }>;
}
export interface PaymentRow { id: string; invoiceId: string; invoiceNumber: string; customer: string; date: string; amount: number; tdsAmount: number; mode: string; reference: string; account: string | null }

export interface SalesOrder {
  id: string; kind: 'quote' | 'order'; number: string; customerId: string; date: string; expiryDate: string; lines: Line[]; withGst: boolean;
  status: 'Draft' | 'Sent' | 'Accepted' | 'Declined'; notes: string; total: number; invoiceId: string | null; orderId: string | null; sourceId: string | null; sourceNumber: string | null; createdAt: string;
}
export interface Recurring {
  id: string; name: string; customerId: string; frequency: 'weekly' | 'monthly' | 'quarterly' | 'yearly'; startDate: string; endDate: string | null; nextDate: string;
  lines: LineInput[]; withGst: boolean; termsDays: number; branchId: string | null; notes: string; autoIssue: boolean; active: boolean; lastRunAt: string | null; generated: number;
}

export interface Vendor { id: string; name: string; gstin: string; phone: string; email: string; state: string; payable: number }
export interface PurchaseLine { id: string; itemId: string; name: string; type: 'Goods' | 'Services'; unit: string; qty: number; rate: number; taxRate: number; amount: number; received: number }
export interface Bill { id: string; number: string; vendorId: string; vendorName: string; vendorBillNo: string; date: string; dueDate: string; taxableAmount: number; taxAmount: number; amount: number; amountPaid: number; balance: number; status: 'Open' | 'Overdue' | 'Partially Paid' | 'Paid'; description: string; lines: PurchaseLine[]; purchaseOrderId: string | null; stockAdded: boolean }
export interface BillPayment {
  id: string; number: string; billId: string; billNumber: string; vendorBillNo: string; vendorId: string; vendorName: string; date: string;
  amount: number; tdsAmount: number; mode: string; reference: string; accountId: string | null; accountName: string | null; notes: string;
}
export interface PurchaseOrder {
  id: string; number: string; vendorId: string; vendorName: string; branchId: string | null; date: string; expectedDate: string | null; lines: PurchaseLine[];
  status: 'Draft' | 'Issued' | 'Partially Received' | 'Received' | 'Cancelled'; subTotal: number; taxTotal: number; total: number; notes: string; billId: string | null; createdAt: string;
}
export interface Expense { id: string; date: string; category: string; description: string; vendorId: string | null; vendorName: string | null; amount: number; taxAmount: number; total: number; accountId: string | null; accountName: string | null; reference: string }
export interface BankAccount { id: string; name: string; bank: string; accountNo: string; type: 'Bank' | 'Cash' | 'Card'; openingBalance: number; balance: number }
export interface BankTxn { id: string; accountId: string; date: string; description: string; amount: number; category: string; refType: string; refId: string | null }

export interface StaffUser { id: string; name: string; email: string; phone?: string; role: UserRole; branchId: string | null; active: boolean; mustChangePassword: boolean; lastLoginAt: string | null; linked?: boolean }
export interface AuditEntry { id: number; actor: string; actorType?: string; action: string; entity: string; entityId: string; details: Record<string, unknown>; ip: string; at: string }
export interface Notification { kind: string; tone: 'red' | 'amber' | 'blue'; text: string; link: string }

export interface Dashboard {
  fy: string; receivable: number; overdue: number; overdueCount: number; openCount: number; fySales: number; todaySales: number; lowStock: number;
  monthly: Array<{ month: string; invoiced: number; collected: number }>; topItems: Array<{ name: string; amount: number }>;
  /** One entry per day so far this month, for the revenue chart. */
  daily: Array<{ day: string; invoiced: number }>;
  thisMonthSales: number; lastMonthSales: number; lastMonthToDate: number;
  payable: number | null; payableOverdue: number | null; payableOverdueCount: number | null;
  cash: Array<{ id: string; name: string; type: string; balance: number }> | null;
  overdueList: Array<{ id: string; number: string; customer: string; dueDate: string; balance: number; days: number }>;
  lowStockList: Array<{ id: string; name: string; unit: string; stock: number; reorderLevel: number }>;
}

/**
 * One row of the invoice list. Deliberately thinner than `Invoice`: no lines, no terms, and only the parts
 * of the customer a row shows -- a shop five years in should not download all of it to read one page.
 */
export interface InvoiceListRow {
  id: string; number: string | null; fy: string; customerId: string; date: string; dueDate: string;
  branchId: string | null; status: string; paymentStatus: InvoiceStatus; withGst: boolean; docType: string;
  total: number; amountPaid: number; amountCredited: number; balance: number; subTotal: number; taxTotal: number;
  publicToken: string | null; source: string | null;
  customer: { name: string; companyName: string; customId: string; gstin: string; phone: string; email: string };
}

export interface InvoicePage {
  rows: InvoiceListRow[];
  /** Matching the current filters, which is what the pager counts. */
  total: number;
  /** Across every invoice the shop has, whatever the filters -- the tab badges and the figures above the list. */
  byStatus: Record<string, { count: number; paid: number; balance: number }>;
  allCount: number;
  fys: string[];
}

/* ---- platform ---- */
export interface Shop {
  id: string; shopName: string; ownerName: string; email: string; phone: string; city: string; planId: string; planName: string;
  licenseStart: string; licenseEnd: string; active: boolean; revenue: number; users: number; createdAt: string;
}
export interface PlanCompare { perMonth: number; perYear: number; annualEffectiveMonthly: number; monthlyTwelve: number; annualSaving: number; monthlyUpliftPct: number }
export interface Plan { id: string; name: string; pricePerYear: number; pricePerMonth: number; trialDays: number | null; maxUsers: number; maxBranches: number; maxInvoicesPerMonth: number | null; compare: PlanCompare }
export interface PlatformConfig { customerIdPrefix: string; fyStartMonth: number; autoResetInvoiceNumbering: boolean; taxSlabs: TaxSlab[] }

export type { InvoiceStatus };

export type { BalanceSheet, CashFlow, GeneralLedger, Journal, LedgerAccount, ProfitAndLoss, TrialBalance } from '../../shared/accounting';
export interface OrgSummary { id: string; name: string; role: UserRole; gstin: string; state: string; active: boolean; licenseExpired: boolean; current: boolean; home: boolean }
export interface RoleSetting { role: UserRole; permissions: Permission[]; defaults: Permission[]; customized: boolean; updatedAt: string | null; members: number }
export interface AuditPage { rows: AuditEntry[]; nextCursor: string | null; facets: { entities: Array<{ value: string; count: number }>; actors: Array<{ value: string; count: number }> } | null }
export interface SalesBy {
  from: string; to: string;
  byCustomer: Array<{ id: string; name: string; gstin: string; count: number; net: number; tax: number; total: number; due: number }>;
  byItem: Array<{ itemId: string; name: string; hsn: string; unit: string; qty: number; amount: number; invoices: number; cost: number | null; profit: number | null }>;
}
export interface Ageing {
  kind: 'receivable' | 'payable'; asOf: string; buckets: string[]; total: number; totals: number[];
  parties: Array<{ id: string; name: string; buckets: number[]; total: number; documents: number }>;
  documents: Array<{ id: string; number: string; party: string; date: string; dueDate: string | null; balance: number; bucket: string; daysOverdue: number }>;
}

export type ChallanStatus = 'Packed' | 'Dispatched' | 'Delivered' | 'Invoiced' | 'Cancelled';
export interface DeliveryChallan {
  id: string; number: string; customerId: string; customer: CustomerSnapshot; date: string; purpose: 'Supply' | 'Job work' | 'On approval' | 'Sales return' | 'Other';
  salesOrderId: string | null; salesOrderNumber: string | null; invoiceId: string | null; invoiceNumber: string | null;
  lines: Array<{ itemId: string; name: string; hsn: string; unit: string; qty: number; rate: number }>; value: number; status: ChallanStatus;
  transporter: string; vehicleNo: string; lrNo: string; receivedBy: string; notes: string; dispatchedAt: string | null; deliveredAt: string | null; createdAt: string;
}

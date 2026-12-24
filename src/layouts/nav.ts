import { IS_APP } from '@/lib/platform';
import {
  LayoutDashboard, ShoppingCart, ShoppingBag, Boxes, Landmark, BarChart3, Settings, FileText, UserRound, ClipboardList, Receipt, Wallet,
  Truck, Package, ScanLine, BookOpen, NotebookPen, History, Wallet as WalletIcon, Landmark as Bank, FileSignature, SlidersHorizontal, ArrowLeftRight, Warehouse, Repeat, IndianRupee, FileMinus, Building2, Printer, Users, Wrench, BrainCircuit, RefreshCw, MapPin, MapPinned, type LucideIcon, Puzzle, TrendingUp, Gift, Tag, Headset, ShieldCheck, Fingerprint, LayoutGrid, Contact, HandCoins, Sparkles } from 'lucide-react';
import type { NavItem } from './Sidebar';
import { featureForPage } from '../../shared/features';
import type { PaletteAction } from './CommandPalette';
import type { Permission } from '../../shared/permissions';

type Can = (p: Permission) => boolean;

const CHILD_ICONS: Record<string, LucideIcon> = {
  Customers: UserRound, Quotes: FileSignature, 'Sales Orders': ClipboardList, Invoices: FileText, 'Delivery Challans': Truck, 'Payments Received': IndianRupee,
  'Credit Notes': FileMinus, 'Offers & loyalty': Gift, 'Recurring Invoices': Repeat, 'Point of Sale': ScanLine, 'My Day (field)': MapPin, 'Field Team': MapPinned, Vendors: Truck, 'Purchase Orders': ClipboardList,
  Bills: Receipt, 'Barcode labels': Tag, 'Payments Made': IndianRupee, Expenses: WalletIcon, Items: Package, Warehouses: Warehouse, 'Warehouse licences': ShieldCheck, 'Stock Adjustments': SlidersHorizontal,
  Transfers: ArrowLeftRight, 'Smart Reorder': BrainCircuit, 'Stock Summary': Boxes, 'Chart of Accounts': BookOpen, 'Manual Journals': NotebookPen, 'General Ledger': BookOpen, Banking: Bank, 'Tally & Import': RefreshCw,
  'Today’s rates': TrendingUp, 'Import & export': RefreshCw,
};

/** Sidebar information architecture. Order and grouping follow how a shop actually works through a day. */
/** has: the shop has an add-on feature (shared/features.ts). */
export interface NavFlags { has?: (feature: string) => boolean; dailyRates?: boolean }

/** Links to pages of add-on features the shop doesn't have are left out of the sidebar, + New menu and palette. */
/** Pages that are on the website only, left out of the CorpusLite phone app (shop essentials only). */
const WEB_ONLY = /^\/app\/(sales\/(quotes|orders|challans|credit-notes|recurring|offers)|field|banking|accounting|inventory\/reorder|reports\/gst|features|team|billing|audit)(\/|$|\?)/;
/** In the phone app: pages that are only on the website (their links are left out of the app). */
export const isWebOnly = (to: string) => IS_APP && WEB_ONLY.test(to);
const featureOk = (to: string, has?: (feature: string) => boolean) => {
  if (isWebOnly(to)) return false;
  const f = featureForPage(to.split('?')[0]!);
  return !f || !has || has(f.key);
};

export function buildNav(can: Can, flags: NavFlags = {}): NavItem[] {
  const items: NavItem[] = [{ label: 'Dashboard', icon: LayoutDashboard, to: '/app', end: true }];
  // Only staff whose role touches sales see the Sales menu (a warehouse login doesn't need quotes or payments).
  const sales = can('sales.write') || can('payments.write') || can('customers.write') || can('reports.read') || can('accounting.read');
  // Tally & Import sits under Accounting for those who keep the books; staff who only manage customers or items
  // find it as "Import & export" in their own menu instead of a whole Accounting menu they can't otherwise use.
  const books = can('accounting.read') || can('banking.read');
  const importer = can('accounting.read') || can('reports.read') || can('customers.write') || can('items.write');
  const importLink = { label: 'Import & export', to: '/app/accounting/tally' };
  if (sales) items.push({
    label: 'Sales', icon: ShoppingCart,
    children: [
      { label: 'Customers', to: '/app/sales/customers' },
      { label: 'Quotes', to: '/app/sales/quotes' },
      { label: 'Sales Orders', to: '/app/sales/orders' },
      { label: 'Delivery Challans', to: '/app/sales/challans' },
      { label: 'Invoices', to: '/app/sales/invoices' },
      { label: 'Payments Received', to: '/app/sales/payments' },
      { label: 'Credit Notes', to: '/app/sales/credit-notes' },
      { label: 'Offers & loyalty', to: '/app/sales/offers' },
      ...(can('admin') ? [{ label: 'Recurring Invoices', to: '/app/sales/recurring' }] : []),
      ...(can('sales.write') ? [{ label: 'Point of Sale', to: '/app/pos' }] : []),
      { label: 'My Day (field)', to: '/app/field' },
      ...(can('field.view') ? [{ label: 'Field Team', to: '/app/field/team' }] : []),
      ...(!books && importer && !can('items.write') ? [importLink] : []),
    ],
  });
  if (can('purchases.read')) {
    items.push({
      label: 'Purchases', icon: ShoppingBag,
      children: [
        { label: 'Vendors', to: '/app/purchases/vendors' },
        { label: 'Purchase Orders', to: '/app/purchases/orders' },
        { label: 'Bills', to: '/app/purchases/bills' },
        { label: 'Payments Made', to: '/app/purchases/payments' },
        { label: 'Expenses', to: '/app/purchases/expenses' },
      ],
    });
  }
  items.push({
    label: 'Inventory', icon: Boxes,
    children: [
      { label: 'Items', to: '/app/items' },
      { label: 'Barcode labels', to: '/app/items/labels' },
      ...(flags.dailyRates && can('items.write') ? [{ label: 'Today’s rates', to: '/app/items/rates' }] : []),
      ...(can('items.write') || can('purchases.read') || can('reports.read') ? [{ label: 'Smart Reorder', to: '/app/inventory/reorder' }] : []),
      { label: 'Warehouses', to: '/app/inventory/warehouses' },
      ...(can('licenses.read') ? [{ label: 'Warehouse licences', to: '/app/licenses' }] : []),
      { label: 'Stock Adjustments', to: '/app/inventory/adjustments' },
      { label: 'Transfers', to: '/app/inventory/transfers' },
      { label: 'Stock Summary', to: '/app/inventory/stock-summary' },
      ...(!books && importer && can('items.write') ? [importLink] : []),
    ],
  });
  const accounting = [
    ...(can('accounting.read') ? [{ label: 'Chart of Accounts', to: '/app/accounting/accounts' }, { label: 'Manual Journals', to: '/app/accounting/journals' }, { label: 'General Ledger', to: '/app/accounting/ledger' }] : []),
    ...(can('banking.read') ? [{ label: 'Banking', to: '/app/banking' }] : []),
    ...(importer ? [{ label: 'Tally & Import', to: '/app/accounting/tally' }] : []),
  ];
  if (books && accounting.length) items.push({ label: 'Accounting', icon: Landmark, children: accounting });
  items.push({ label: 'Operations', icon: LayoutGrid, to: '/app/operations' }); // services hub: people, field, stock, help
  items.push({ label: 'Explore Solutions', icon: Sparkles, to: '/app/solutions' }); // what the product can do, and what it costs
  items.push({ label: 'Attendance', icon: Fingerprint, to: '/app/attendance' }); // included for every business
  items.push({ label: 'HR', icon: Contact, to: '/app/hr' }); // HR & people add-on
  // Microfinance add-on. A collector holds only lending.collect, and the page is their whole job, so they get it too.
  if (can('lending.read') || can('lending.collect')) items.push({ label: 'Microfinance', icon: HandCoins, to: '/app/microfinance' });
  if (can('reports.read')) items.push({ label: 'Reports', icon: BarChart3, to: '/app/reports' });
  if (can('admin')) items.push({ label: 'Settings', icon: Settings, to: '/app/organization' });
  else if (can('audit.read')) items.push({ label: 'Audit Log', icon: History, to: '/app/audit' });
  return items
    .map((it) => (it.children ? { ...it, children: it.children.filter((c) => featureOk(c.to, flags.has)).map((c) => ({ ...c, icon: CHILD_ICONS[c.label] })) } : it))
    .filter((it) => (it.children ? it.children.length > 0 : featureOk(it.to!, flags.has)));
}

export interface CreateLink { label: string; icon: LucideIcon; to: string; keys?: string }

/** "+ New" menu, grouped like the sidebar. */
export function buildCreate(can: Can, has?: (feature: string) => boolean): Array<{ title: string; links: CreateLink[] }> {
  const cols = [
    { title: 'Sales', links: [
      can('sales.write') && { label: 'Invoice', icon: FileText, to: '/app/sales/invoices/new', keys: 'N' },
      can('sales.write') && { label: 'Quote', icon: FileSignature, to: '/app/sales/quotes?new=1' },
      can('sales.write') && { label: 'Sales order', icon: ClipboardList, to: '/app/sales/orders?new=1' },
      can('sales.write') && { label: 'Delivery challan', icon: Truck, to: '/app/sales/challans?new=1' },
      can('customers.write') && { label: 'Customer', icon: UserRound, to: '/app/sales/customers?new=1' },
      can('sales.write') && { label: 'POS sale', icon: ScanLine, to: '/app/pos' },
    ] },
    { title: 'Purchases', links: [
      can('purchases.write') && { label: 'Bill', icon: Receipt, to: '/app/purchases/bills?new=1' },
      can('purchases.write') && { label: 'Purchase order', icon: ClipboardList, to: '/app/purchases/orders?new=1' },
      can('purchases.write') && { label: 'Vendor', icon: Truck, to: '/app/purchases/vendors?new=1' },
      can('purchases.write') && { label: 'Expense', icon: Wallet, to: '/app/purchases/expenses?new=1' },
    ] },
    { title: 'Inventory', links: [
      can('items.write') && { label: 'Item', icon: Package, to: '/app/items/new' },
      can('items.write') && { label: 'Service', icon: Wrench, to: '/app/items/new?type=Services' },
      can('items.write') && { label: 'Stock adjustment', icon: SlidersHorizontal, to: '/app/inventory/adjustments?new=1' },
      can('items.write') && { label: 'Transfer', icon: ArrowLeftRight, to: '/app/inventory/transfers?new=1' },
    ] },
  ];
  return cols.map((c) => ({ ...c, links: (c.links.filter(Boolean) as CreateLink[]).filter((l) => featureOk(l.to, has)) })).filter((c) => c.links.length);
}

/** Command palette actions: everything in the sidebar plus the create shortcuts. */
export function buildActions(can: Can, flags: NavFlags = {}): PaletteAction[] {
  const out: PaletteAction[] = [];
  const add = (cond: boolean, group: string, label: string, icon: LucideIcon, to: string, keywords = '', meta?: string) => cond && featureOk(to, flags.has) && out.push({ group, label, icon, to, keywords, meta });
  add(can('sales.write'), 'Create', 'New invoice', FileText, '/app/sales/invoices/new', 'bill sale gst', 'N');
  add(can('customers.write'), 'Create', 'New customer', UserRound, '/app/sales/customers?new=1', 'client party');
  add(can('items.write'), 'Create', 'New item', Package, '/app/items/new', 'product goods sku');
  add(can('sales.write'), 'Create', 'New quote', FileSignature, '/app/sales/quotes?new=1', 'estimate quotation proforma');
  add(can('sales.write'), 'Create', 'New sales order', ClipboardList, '/app/sales/orders?new=1', 'order booking');
  add(can('purchases.write'), 'Create', 'New bill', Receipt, '/app/purchases/bills?new=1', 'purchase vendor payable');
  add(can('purchases.write'), 'Create', 'New purchase order', ClipboardList, '/app/purchases/orders?new=1', 'po restock');
  add(can('purchases.write'), 'Create', 'Record expense', Wallet, '/app/purchases/expenses?new=1', 'rent salary electricity');
  add(can('sales.write'), 'Create', 'POS sale', ScanLine, '/app/pos', 'counter retail scan');
  add(true, 'Go to', 'Dashboard', LayoutDashboard, '/app', 'home overview');
  add(true, 'Go to', 'Customers', UserRound, '/app/sales/customers');
  add(true, 'Go to', 'Quotes', FileSignature, '/app/sales/quotes', 'estimates quotations');
  add(true, 'Go to', 'Sales orders', ClipboardList, '/app/sales/orders');
  add(true, 'Go to', 'Invoices', FileText, '/app/sales/invoices');
  add(true, 'Go to', 'Payments received', IndianRupee, '/app/sales/payments', 'collections receipts');
  add(true, 'Go to', 'Credit notes', FileMinus, '/app/sales/credit-notes', 'returns refund');
  add(can('admin'), 'Go to', 'Recurring invoices', Repeat, '/app/sales/recurring', 'subscription monthly');
  add(true, 'Go to', 'Offers & loyalty', Gift, '/app/sales/offers', 'festival diwali discount sale loyalty points rewards');
  add(can('purchases.read'), 'Go to', 'Vendors', Truck, '/app/purchases/vendors', 'suppliers');
  add(can('purchases.read'), 'Go to', 'Purchase orders', ClipboardList, '/app/purchases/orders', 'po');
  add(can('purchases.read'), 'Go to', 'Bills', Receipt, '/app/purchases/bills', 'payables');
  add(can('purchases.read'), 'Go to', 'Payments made', IndianRupee, '/app/purchases/payments', 'vendor payments payables ageing');
  add(can('purchases.read'), 'Go to', 'Expenses', Wallet, '/app/purchases/expenses');
  add(true, 'Go to', 'Items', Package, '/app/items', 'inventory products catalogue stock');
  add(true, 'Go to', 'Barcode labels', Tag, '/app/items/labels', 'print barcode label sticker roll a4 price tag');
  add(can('items.write'), 'Go to', 'Today’s rates', TrendingUp, '/app/items/rates', 'daily price rate board update prices vegetable gold silver steel');
  add(true, 'Go to', 'Warehouses', Warehouse, '/app/inventory/warehouses', 'branches godown store locations');
  add(can('licenses.read'), 'Go to', 'Warehouse licences', ShieldCheck, '/app/licenses', 'licence license fssai fire noc bond permit expiry renewal compliance capacity seats');
  add(true, 'Go to', 'Stock adjustments', SlidersHorizontal, '/app/inventory/adjustments', 'stock count damaged expired write off');
  add(true, 'Go to', 'Transfers', ArrowLeftRight, '/app/inventory/transfers', 'move stock between branches in transit');
  add(can('items.write') || can('purchases.read'), 'Go to', 'Smart Reorder', BrainCircuit, '/app/inventory/reorder', 'reorder low stock purchase suggestions dead stock expiry AI');
  add(true, 'Go to', 'Attendance', Fingerprint, '/app/attendance', 'staff attendance check in check out fingerprint thumb scanner present absent hours');
  add(true, 'Go to', 'Leave tracker', Fingerprint, '/app/attendance?tab=leave', 'leave apply approve holiday casual sick balance');
  add(true, 'Go to', 'HR: My space', Contact, '/app/hr', 'hr people zoho my space overview dashboard announcements birthdays');
  add(true, 'Go to', 'HR: Employees', Contact, '/app/hr/employees', 'hr employee directory profile staff department designation manager');
  add(true, 'Go to', 'HR: Time logs', Contact, '/app/hr/time/logs', 'hr time tracker timer timesheet hours project job');
  add(true, 'Go to', 'HR: Timesheets', Contact, '/app/hr/time/timesheets', 'hr timesheet approve week');
  add(true, 'Go to', 'HR: Approvals', Contact, '/app/hr/approvals', 'hr approvals pending approve reject leave timesheet claim travel');
  add(true, 'Go to', 'HR: Expense claims', Contact, '/app/hr/claims', 'hr claim expense reimbursement');
  add(true, 'Go to', 'HR: Travel', Contact, '/app/hr/travel', 'hr travel trip request');
  add(true, 'Go to', 'HR: Objectives', Contact, '/app/hr/performance', 'hr okr objectives goals key results performance review');
  add(true, 'Go to', 'HR: Services', Contact, '/app/hr/operations', 'hr operations services letters files pay onboarding offboarding');
  add(true, 'Go to', 'HR: Reports', Contact, '/app/hr/reports', 'hr reports headcount');
  add(can('lending.read') || can('lending.collect'), 'Go to', 'Microfinance', HandCoins, '/app/microfinance', 'loan lending borrower microfinance daily finance chit instalment emi collection collector interest moneylender');
  add(can('lending.read'), 'Go to', 'Borrowers', HandCoins, '/app/microfinance?tab=borrowers', 'borrower lending customer loan party aadhaar area');
  add(can('lending.read'), 'Go to', 'Loans given', HandCoins, '/app/microfinance?tab=loans', 'loan book principal outstanding instalment overdue write off');
  add(can('lending.read') || can('lending.collect'), 'Go to', 'Today’s collection round', HandCoins, '/app/microfinance', 'collect round sheet daily collection receipt');
  add(can('lending.read'), 'Reports', 'Overdue loans', BarChart3, '/app/microfinance?tab=reports', 'overdue ageing late lending arrears');
  add(true, 'Go to', 'Operations', LayoutGrid, '/app/operations', 'operations services hub hr people field stock');
  add(true, 'Go to', 'Explore Solutions', Sparkles, '/app/solutions', 'solutions marketplace products modules store buy explore invoicing accounting microfinance what can it do pricing');
  add(true, 'Go to', 'My Day (field visits)', MapPin, '/app/field', 'salesman check in visit gps start day');
  add(can('field.view'), 'Go to', 'Field Team', MapPinned, '/app/field/team', 'salesman tracking map route gps team');
  add(true, 'Go to', 'Tally & Import', RefreshCw, '/app/accounting/tally', 'tally export import xml vyapar busy excel csv migrate');
  add(true, 'Go to', 'Delivery Challans', Truck, '/app/sales/challans', 'dispatch delivery order tracking vehicle');
  add(true, 'Go to', 'Stock summary', Boxes, '/app/inventory/stock-summary', 'inventory valuation closing stock report');
  add(can('items.write'), 'Create', 'Record stock count', SlidersHorizontal, '/app/inventory/adjustments?new=1&mode=count', 'physical count audit');
  add(true, 'Go to', 'Low stock', Boxes, '/app/items?tab=stock', 'reorder expiry batches alerts');
  add(can('banking.read'), 'Go to', 'Banking', Landmark, '/app/banking', 'cash bank accounts');
  add(can('reports.read'), 'Go to', 'Reports', BarChart3, '/app/reports', 'all reports export pdf excel');
  add(can('reports.read'), 'Reports', 'Profit & Loss', BarChart3, '/app/reports/profit-loss', 'pnl income statement profit loss');
  add(can('reports.read'), 'Reports', 'Balance Sheet', BarChart3, '/app/reports/balance-sheet', 'assets liabilities equity');
  add(can('reports.read'), 'Reports', 'Cash Flow', BarChart3, '/app/reports/cash-flow', 'cash bank money in out');
  add(can('reports.read'), 'Reports', 'Sales by Customer', BarChart3, '/app/reports/sales-by-customer', 'top customers');
  add(can('reports.read'), 'Reports', 'Sales by Item', BarChart3, '/app/reports/sales-by-item', 'best sellers products');
  add(can('reports.read'), 'Reports', 'Receivables Ageing', BarChart3, '/app/reports/receivables', 'outstanding overdue aging');
  add(can('reports.read') && can('purchases.read'), 'Reports', 'Payables Ageing', BarChart3, '/app/reports/payables', 'vendor outstanding aging');
  add(can('reports.read'), 'Reports', 'GST returns', BarChart3, '/app/reports/gst', 'gstr-1 gstr-3b hsn');
  add(can('accounting.read'), 'Reports', 'Trial Balance', BarChart3, '/app/reports/trial-balance', 'debit credit');
  add(can('accounting.read'), 'Go to', 'Chart of accounts', BookOpen, '/app/accounting/accounts', 'ledger accounts coa');
  add(can('accounting.read'), 'Go to', 'Manual journals', NotebookPen, '/app/accounting/journals', 'journal entry jv adjustment');
  add(can('accounting.read'), 'Go to', 'General ledger', BookOpen, '/app/accounting/ledger', 'account statement');
  add(can('accounting.write'), 'Create', 'New journal entry', NotebookPen, '/app/accounting/journals?new=1', 'jv manual');
  add(can('audit.read'), 'Settings', 'Audit log', History, '/app/audit', 'activity changes who history');
  add(can('admin'), 'Settings', 'Organisation profile', Building2, '/app/organization', 'logo gstin upi address');
  add(can('admin'), 'Settings', 'Print settings', Printer, '/app/print-settings', 'invoice template thermal barcode label');
  add(can('admin'), 'Settings', 'Users & roles', Users, '/app/team', 'staff team branch warehouse');
  add(true, 'Settings', 'Help & support', Headset, '/app/support', 'help chat bot call back callback support phone agent');
  add(can('admin'), 'Settings', 'Features & add-ons', Puzzle, '/app/features', 'plan price pricing add-on modules subscription turn on upgrade');
  return out;
}

/**
 * Who may open a page, matching what the sidebar offers. Pages opened from a shared link or an old bookmark
 * show a friendly "no access" screen instead of a page full of failed requests. The server enforces the same
 * permissions on every request; this is only for the user's benefit.
 */
const ROUTE_RULES: Array<[RegExp, (can: Can) => boolean]> = [
  [/^\/app\/purchases(\/|$)/, (can) => can('purchases.read')],
  [/^\/app\/accounting\/(accounts|journals|ledger)/, (can) => can('accounting.read')],
  [/^\/app\/accounting\/tally/, (can) => can('accounting.read') || can('reports.read') || can('customers.write') || can('items.write')],
  [/^\/app\/banking/, (can) => can('banking.read')],
  [/^\/app\/reports/, (can) => can('reports.read')],
  [/^\/app\/inventory\/reorder/, (can) => can('items.write') || can('purchases.read') || can('reports.read')],
  [/^\/app\/field\/team/, (can) => can('field.view')],
  [/^\/app\/(pos|sales\/invoices\/new|sales\/invoices\/[^/]+\/edit)/, (can) => can('sales.write')],
  [/^\/app\/items\/(new|rates|[^/]+\/edit)/, (can) => can('items.write')],
  [/^\/app\/(sales\/recurring|organization|team|print-settings|financial-years|billing|features)/, (can) => can('admin')],
  [/^\/app\/licenses/, (can) => can('licenses.read')],
  [/^\/app\/microfinance/, (can) => can('lending.read') || can('lending.collect')],
  [/^\/app\/inventory\/pricing/, (can) => can('items.write')],
  [/^\/app\/audit/, (can) => can('audit.read') || can('admin')],
];
export function canOpen(pathname: string, can: Can): boolean {
  const rule = ROUTE_RULES.find(([re]) => re.test(pathname));
  return rule ? rule[1](can) : true;
}

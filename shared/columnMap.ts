/* Column mapping for imports from other software (Tally, Vyapar, Busy, Zoho, Marg, Excel sheets).
   The offline matcher handles common header names; AI handles the rest. Shared by the API and the UI. */

export type ImportKind = 'customers' | 'vendors' | 'items' | 'invoices' | 'payments' | 'payments_made' | 'expenses' | 'bills' | 'credit_notes' | 'sales_orders' | 'purchase_orders' | 'journals';
export interface FieldDef { key: string; label: string; required?: boolean; synonyms: string[] }

export const IMPORT_FIELDS: Record<ImportKind, FieldDef[]> = {
  customers: [
    { key: 'name', label: 'Name', required: true, synonyms: ['name', 'customer name', 'party name', 'party', 'ledger name', 'ledger', 'contact name', 'customer', 'display name', 'buyer'] },
    { key: 'company', label: 'Company', synonyms: ['company', 'company name', 'business name', 'firm', 'firm name', 'trade name', 'organisation', 'organization'] },
    { key: 'gstin', label: 'GSTIN', synonyms: ['gstin', 'gst no', 'gst number', 'gstin/uin', 'gst in', 'gst', 'tax id', 'gst registration'] },
    { key: 'phone', label: 'Phone', synonyms: ['phone', 'mobile', 'mobile no', 'phone no', 'contact no', 'contact number', 'whatsapp', 'cell', 'telephone'] },
    { key: 'email', label: 'Email', synonyms: ['email', 'e-mail', 'email id', 'mail'] },
    { key: 'state', label: 'State', synonyms: ['state', 'state name', 'place of supply', 'region'] },
    { key: 'address', label: 'Address', synonyms: ['address', 'billing address', 'address line 1', 'street', 'city', 'location'] },
  ],
  vendors: [
    { key: 'name', label: 'Name', required: true, synonyms: ['name', 'vendor name', 'supplier name', 'supplier', 'vendor', 'party name', 'party', 'ledger name', 'company name', 'firm name'] },
    { key: 'gstin', label: 'GSTIN', synonyms: ['gstin', 'gst no', 'gst number', 'gstin/uin', 'gst', 'tax id'] },
    { key: 'phone', label: 'Phone', synonyms: ['phone', 'mobile', 'mobile no', 'contact no', 'contact number', 'telephone'] },
    { key: 'email', label: 'Email', synonyms: ['email', 'e-mail', 'email id'] },
    { key: 'state', label: 'State', synonyms: ['state', 'state name', 'region'] },
  ],
  items: [
    { key: 'name', label: 'Item name', required: true, synonyms: ['name', 'item name', 'item', 'product name', 'product', 'stock item', 'description', 'particulars', 'item description'] },
    { key: 'sku', label: 'SKU / code', synonyms: ['sku', 'item code', 'code', 'product code', 'part no', 'model no', 'alias', 'item number', 'item no', 'product number', 'item code sku', 'sku code', 'article code', 'article no'] },
    { key: 'barcode', label: 'Barcode', synonyms: ['barcode', 'ean', 'upc', 'bar code'] },
    { key: 'unit', label: 'Unit', synonyms: ['unit', 'uom', 'units', 'base unit', 'unit of measure'] },
    { key: 'hsn', label: 'HSN/SAC', synonyms: ['hsn', 'hsn code', 'hsn/sac', 'sac', 'hsn sac'] },
    { key: 'cost', label: 'Cost price', synonyms: ['cost', 'cost price', 'purchase price', 'purchase rate', 'buying price', 'landing cost', 'standard cost'] },
    { key: 'sp1', label: 'Selling price', synonyms: ['price', 'selling price', 'sale price', 'sales price', 'rate', 'sp', 'standard price', 'retail price', 'our price'] },
    { key: 'mrp', label: 'MRP', synonyms: ['mrp', 'm r p', 'max retail price', 'maximum retail price', 'mrp rs', 'mrp inr'] },
    { key: 'category', label: 'Category', synonyms: ['category', 'product category', 'item category', 'group', 'item group', 'stock group', 'department', 'section', 'type'] },
    { key: 'brand', label: 'Brand', synonyms: ['brand', 'make', 'manufacturer', 'company', 'brand name'] },
    { key: 'tax_rate', label: 'GST %', synonyms: ['gst', 'gst %', 'gst rate', 'tax', 'tax %', 'tax rate', 'igst', 'igst %', 'gst percent', 'tax gst', 'gst tax', 'tax slab', 'gst slab'] },
    { key: 'stock', label: 'Opening stock', synonyms: ['stock', 'opening stock', 'quantity', 'qty', 'opening qty', 'closing stock', 'current stock', 'stock quantity', 'stock qty', 'qty in hand', 'quantity in hand', 'balance qty', 'in stock'] },
    // Which store or warehouse the opening stock sits in. Blank, or a name that isn't one of the shop's branches,
    // falls back to the main branch, so a sheet without the column imports exactly as it always did.
    { key: 'branch', label: 'Store / warehouse', synonyms: ['warehouse', 'warehouse name', 'godown', 'godown name', 'branch', 'branch name', 'store', 'store name', 'location', 'stock location', 'site'] },
    { key: 'reorder_level', label: 'Reorder level', synonyms: ['reorder level', 'min stock', 'minimum stock', 'minimum stock level', 'min stock level', 'minimum stock qty', 'reorder', 'reorder point', 'reorder qty', 'min qty', 'minimum qty', 'safety stock'] },
    // Not "S.No" / "Sl No": in most sheets those count rows. ("Serial No" is checked on import: 1, 2, 3… is ignored.)
    { key: 'serials', label: 'IMEI / serial no.', synonyms: ['imei', 'imei no', 'imei number', 'imei numbers', 'imei 1', 'imei1', 'imei no 1', 'imei/serial', 'imei / serial', 'imei/serial no', 'imei serial no', 'serial no', 'serial number', 'serial numbers', 'serial nos', 'device serial', 'serial no imei'] },
    { key: 'imei2', label: 'IMEI 2 (dual SIM)', synonyms: ['imei 2', 'imei2', 'imei no 2', 'second imei'] },
  ],
  /*
   * Past sales, one row per line of a bill. Rows that carry the same invoice number become one invoice, in the
   * order they appear, which is how every other package exports a sales register — Tally's "Sales Register",
   * Vyapar's "Sale" sheet and Zoho's "Invoice.csv" all look like this.
   *
   * A bill with no number still imports: the rows are taken as one invoice each, because that is the only
   * reading that cannot silently merge two different customers' sales into one document.
   */
  invoices: [
    { key: 'number', label: 'Invoice no.', synonyms: ['invoice no', 'invoice number', 'bill no', 'bill number', 'voucher no', 'voucher number', 'invoice id', 'doc no', 'document no', 'document number', 'inv no', 'reference no'] },
    { key: 'date', label: 'Invoice date', required: true, synonyms: ['date', 'invoice date', 'bill date', 'voucher date', 'transaction date', 'inv date', 'sale date'] },
    { key: 'customer', label: 'Customer', required: true, synonyms: ['customer', 'customer name', 'party', 'party name', 'buyer', 'buyer name', 'ledger name', 'account name', 'bill to', 'client'] },
    { key: 'customer_gstin', label: 'Customer GSTIN', synonyms: ['gstin', 'customer gstin', 'party gstin', 'gst no', 'gst number', 'buyer gstin', 'gstin/uin'] },
    { key: 'customer_state', label: 'Place of supply', synonyms: ['state', 'state name', 'place of supply', 'customer state', 'pos'] },
    { key: 'item', label: 'Item', required: true, synonyms: ['item', 'item name', 'product', 'product name', 'description', 'particulars', 'stock item', 'service', 'item description'] },
    { key: 'hsn', label: 'HSN/SAC', synonyms: ['hsn', 'hsn code', 'hsn/sac', 'sac', 'hsn sac'] },
    { key: 'qty', label: 'Quantity', synonyms: ['qty', 'quantity', 'nos', 'units', 'billed qty', 'quantity sold'] },
    { key: 'rate', label: 'Rate', required: true, synonyms: ['rate', 'price', 'unit price', 'selling price', 'rate per unit', 'amount per unit'] },
    { key: 'discount', label: 'Discount %', synonyms: ['discount', 'discount %', 'disc', 'disc %', 'discount percent'] },
    { key: 'tax_rate', label: 'GST %', synonyms: ['gst', 'gst %', 'gst rate', 'tax', 'tax %', 'tax rate', 'igst %', 'igst', 'gst percent'] },
    { key: 'notes', label: 'Notes', synonyms: ['notes', 'narration', 'remarks', 'comment', 'description of goods'] },
  ],
  /*
   * Money already received against invoices on the books. The invoice number ties a row to its document;
   * everything else describes the receipt. Shops keep these in a bank statement or a receipts register, so
   * the synonyms lean on what those look like.
   */
  payments: [
    { key: 'invoice', label: 'Invoice number', required: true, synonyms: ['invoice', 'invoice no', 'invoice number', 'bill no', 'bill number', 'inv no', 'document no', 'voucher no', 'against invoice', 'reference invoice', 'invoice ref', 'against'] },
    { key: 'date', label: 'Date received', synonyms: ['date', 'payment date', 'date received', 'received on', 'receipt date', 'txn date', 'transaction date', 'value date', 'paid on'] },
    { key: 'amount', label: 'Amount received', required: true, synonyms: ['amount', 'amount received', 'received', 'payment', 'payment amount', 'paid', 'paid amount', 'credit', 'receipt amount', 'amt', 'deposit'] },
    { key: 'mode', label: 'Paid by', synonyms: ['mode', 'payment mode', 'paid by', 'method', 'payment method', 'payment type', 'instrument', 'through'] },
    { key: 'reference', label: 'Reference', synonyms: ['reference', 'ref', 'ref no', 'reference no', 'utr', 'utr no', 'cheque no', 'chq no', 'transaction id', 'txn id', 'upi ref', 'rrn'] },
    { key: 'tds', label: 'TDS deducted', synonyms: ['tds', 'tds amount', 'tds deducted', 'tax deducted', 'tds deduction', 'withholding'] },
    { key: 'notes', label: 'Notes', synonyms: ['notes', 'note', 'remarks', 'remark', 'narration', 'particulars', 'comment'] },
  ],
  /** The same, for money paid out against purchase bills. */
  payments_made: [
    { key: 'bill', label: 'Bill number', required: true, synonyms: ['bill', 'bill no', 'bill number', 'invoice no', 'invoice number', 'supplier invoice', 'supplier bill no', 'purchase bill no', 'document no', 'voucher no', 'against bill', 'against'] },
    { key: 'date', label: 'Date paid', synonyms: ['date', 'payment date', 'date paid', 'paid on', 'txn date', 'transaction date', 'value date'] },
    { key: 'amount', label: 'Amount paid', required: true, synonyms: ['amount', 'amount paid', 'paid', 'paid amount', 'payment', 'payment amount', 'debit', 'amt', 'withdrawal'] },
    { key: 'mode', label: 'Paid by', synonyms: ['mode', 'payment mode', 'paid by', 'method', 'payment method', 'payment type', 'instrument', 'through'] },
    { key: 'reference', label: 'Reference', synonyms: ['reference', 'ref', 'ref no', 'reference no', 'utr', 'utr no', 'cheque no', 'chq no', 'transaction id', 'txn id'] },
    { key: 'tds', label: 'TDS deducted', synonyms: ['tds', 'tds amount', 'tds deducted', 'tax deducted', 'withholding'] },
    { key: 'notes', label: 'Notes', synonyms: ['notes', 'note', 'remarks', 'remark', 'narration', 'particulars'] },
  ],
  /*
   * Purchase bills already received, one row per line, grouped by the supplier's bill number the same way
   * past sales are grouped. A row with no item column is taken as a lump-sum bill -- a phone bill, a freight
   * charge -- which is how a good half of a shop's payables actually arrive.
   */
  bills: [
    { key: 'number', label: 'Bill no.', synonyms: ['bill no', 'bill number', 'invoice no', 'invoice number', 'supplier invoice', 'supplier bill no', 'vendor bill no', 'voucher no', 'document no', 'purchase bill no'] },
    { key: 'date', label: 'Bill date', required: true, synonyms: ['date', 'bill date', 'invoice date', 'voucher date', 'purchase date', 'transaction date'] },
    { key: 'due_date', label: 'Due date', synonyms: ['due date', 'payment due', 'due on', 'credit due date'] },
    { key: 'vendor', label: 'Supplier', required: true, synonyms: ['vendor', 'vendor name', 'supplier', 'supplier name', 'party', 'party name', 'ledger name', 'account name', 'seller', 'bill from'] },
    { key: 'item', label: 'Item', synonyms: ['item', 'item name', 'product', 'product name', 'description', 'particulars', 'stock item', 'service'] },
    { key: 'hsn', label: 'HSN/SAC', synonyms: ['hsn', 'hsn code', 'hsn/sac', 'sac', 'hsn sac'] },
    { key: 'qty', label: 'Quantity', synonyms: ['qty', 'quantity', 'nos', 'units', 'received qty'] },
    { key: 'rate', label: 'Rate', synonyms: ['rate', 'price', 'unit price', 'purchase rate', 'cost', 'rate per unit'] },
    { key: 'tax_rate', label: 'GST %', synonyms: ['gst', 'gst %', 'gst rate', 'tax', 'tax %', 'tax rate', 'igst', 'gst percent'] },
    { key: 'amount', label: 'Taxable amount', synonyms: ['taxable amount', 'taxable value', 'net amount', 'basic amount', 'amount before tax', 'assessable value'] },
    { key: 'tax_amount', label: 'GST amount', synonyms: ['gst amount', 'tax amount', 'total gst', 'gst value'] },
    { key: 'notes', label: 'Notes', synonyms: ['notes', 'note', 'remarks', 'narration', 'comment'] },
  ],
  /*
   * Returns and reductions against invoices already issued. A credit note is never free-standing: it names
   * the invoice it reverses, and the row's item says which line of it. A row with no item is read as the
   * whole invoice coming back.
   */
  credit_notes: [
    { key: 'invoice', label: 'Invoice number', required: true, synonyms: ['invoice', 'invoice no', 'invoice number', 'against invoice', 'original invoice', 'bill no', 'bill number', 'ref invoice', 'invoice ref', 'against'] },
    { key: 'date', label: 'Date', required: true, synonyms: ['date', 'credit note date', 'return date', 'cn date', 'voucher date', 'transaction date'] },
    { key: 'reason', label: 'Reason', synonyms: ['reason', 'credit reason', 'return reason', 'nature', 'narration', 'purpose'] },
    { key: 'item', label: 'Item', synonyms: ['item', 'item name', 'product', 'product name', 'description', 'particulars', 'stock item'] },
    { key: 'qty', label: 'Quantity returned', synonyms: ['qty', 'quantity', 'returned qty', 'return qty', 'nos', 'units'] },
    { key: 'rate', label: 'Rate', synonyms: ['rate', 'price', 'unit price', 'rate per unit'] },
    { key: 'notes', label: 'Notes', synonyms: ['notes', 'note', 'remarks', 'remark', 'comment'] },
  ],
  /** Orders taken but not yet billed, one row per line, grouped by order number. */
  sales_orders: [
    { key: 'number', label: 'Order no.', synonyms: ['order no', 'order number', 'so no', 'so number', 'sales order no', 'quote no', 'quotation no', 'document no', 'voucher no', 'reference no'] },
    { key: 'date', label: 'Order date', required: true, synonyms: ['date', 'order date', 'so date', 'quote date', 'transaction date'] },
    { key: 'expiry_date', label: 'Valid until', synonyms: ['expiry date', 'valid until', 'valid till', 'expires on', 'delivery date', 'expected date', 'due date'] },
    { key: 'customer', label: 'Customer', required: true, synonyms: ['customer', 'customer name', 'party', 'party name', 'buyer', 'buyer name', 'ledger name', 'account name', 'bill to', 'client'] },
    { key: 'item', label: 'Item', required: true, synonyms: ['item', 'item name', 'product', 'product name', 'description', 'particulars', 'stock item', 'service'] },
    { key: 'hsn', label: 'HSN/SAC', synonyms: ['hsn', 'hsn code', 'hsn/sac', 'sac', 'hsn sac'] },
    { key: 'qty', label: 'Quantity', synonyms: ['qty', 'quantity', 'nos', 'units', 'ordered qty'] },
    { key: 'rate', label: 'Rate', required: true, synonyms: ['rate', 'price', 'unit price', 'selling price', 'rate per unit'] },
    { key: 'tax_rate', label: 'GST %', synonyms: ['gst', 'gst %', 'gst rate', 'tax', 'tax %', 'tax rate', 'igst', 'gst percent'] },
    { key: 'notes', label: 'Notes', synonyms: ['notes', 'note', 'remarks', 'narration', 'comment'] },
  ],
  /** Orders placed with suppliers but not yet received, one row per line, grouped by order number. */
  purchase_orders: [
    { key: 'number', label: 'Order no.', synonyms: ['order no', 'order number', 'po no', 'po number', 'purchase order no', 'indent no', 'document no', 'voucher no', 'reference no'] },
    { key: 'date', label: 'Order date', required: true, synonyms: ['date', 'order date', 'po date', 'indent date', 'transaction date'] },
    { key: 'expected_date', label: 'Expected on', synonyms: ['expected date', 'expected on', 'delivery date', 'due date', 'expected delivery', 'required by'] },
    { key: 'vendor', label: 'Supplier', required: true, synonyms: ['vendor', 'vendor name', 'supplier', 'supplier name', 'party', 'party name', 'ledger name', 'account name', 'seller'] },
    { key: 'item', label: 'Item', required: true, synonyms: ['item', 'item name', 'product', 'product name', 'description', 'particulars', 'stock item', 'service'] },
    { key: 'hsn', label: 'HSN/SAC', synonyms: ['hsn', 'hsn code', 'hsn/sac', 'sac', 'hsn sac'] },
    { key: 'qty', label: 'Quantity', synonyms: ['qty', 'quantity', 'nos', 'units', 'ordered qty'] },
    { key: 'rate', label: 'Rate', synonyms: ['rate', 'price', 'unit price', 'purchase rate', 'cost', 'rate per unit'] },
    { key: 'tax_rate', label: 'GST %', synonyms: ['gst', 'gst %', 'gst rate', 'tax', 'tax %', 'tax rate', 'igst', 'gst percent'] },
    { key: 'notes', label: 'Notes', synonyms: ['notes', 'note', 'remarks', 'narration', 'comment'] },
  ],
  /*
   * Journal vouchers, one row per line, grouped by voucher number. Accounts are matched by the name or code
   * already in the chart of accounts and are never created from a sheet: the chart is the shape of the books,
   * and a typo inventing "Sundry Dabtors" would be worse than a rejected row.
   */
  journals: [
    { key: 'number', label: 'Voucher no.', synonyms: ['voucher no', 'voucher number', 'journal no', 'journal number', 'jv no', 'entry no', 'document no', 'reference no', 'ref no'] },
    { key: 'date', label: 'Date', required: true, synonyms: ['date', 'voucher date', 'journal date', 'entry date', 'transaction date', 'posting date'] },
    { key: 'account', label: 'Account', required: true, synonyms: ['account', 'account name', 'ledger', 'ledger name', 'particulars', 'head', 'account head', 'gl account', 'account code'] },
    { key: 'debit', label: 'Debit', synonyms: ['debit', 'debit amount', 'dr', 'dr amount', 'debit rs'] },
    { key: 'credit', label: 'Credit', synonyms: ['credit', 'credit amount', 'cr', 'cr amount', 'credit rs'] },
    { key: 'notes', label: 'Narration', synonyms: ['narration', 'notes', 'note', 'remarks', 'description', 'comment'] },
  ],
  /** Money spent that is not a supplier bill: rent, fuel, tea, repairs. */
  expenses: [
    { key: 'date', label: 'Date', required: true, synonyms: ['date', 'expense date', 'spent on', 'paid on', 'txn date', 'transaction date', 'voucher date'] },
    { key: 'amount', label: 'Amount', required: true, synonyms: ['amount', 'amount spent', 'total', 'expense', 'expense amount', 'paid', 'paid amount', 'debit', 'amt', 'value'] },
    { key: 'category', label: 'Category', synonyms: ['category', 'expense category', 'head', 'expense head', 'account', 'ledger', 'ledger name', 'group', 'nature'] },
    { key: 'vendor', label: 'Paid to', synonyms: ['vendor', 'vendor name', 'supplier', 'paid to', 'payee', 'party', 'party name', 'merchant'] },
    { key: 'mode', label: 'Paid by', synonyms: ['mode', 'payment mode', 'paid by', 'method', 'payment method', 'instrument', 'through'] },
    { key: 'reference', label: 'Reference', synonyms: ['reference', 'ref', 'ref no', 'receipt no', 'voucher no', 'utr', 'cheque no'] },
    // A column headed plainly "GST" on an expense sheet is the tax, not a registration number, and a header
    // of "GST %" is tidied to "gst" before it gets here -- so the rate claims it and GSTIN asks by name.
    { key: 'gstin', label: 'Supplier GSTIN', synonyms: ['gstin', 'gst no', 'gst number', 'supplier gstin', 'vendor gstin', 'gst registration'] },
    { key: 'tax_rate', label: 'GST %', synonyms: ['gst', 'gst %', 'gst rate', 'tax', 'tax %', 'tax rate', 'gst percent'] },
    { key: 'notes', label: 'Notes', synonyms: ['notes', 'note', 'remarks', 'remark', 'narration', 'particulars'] },
  ],
};

/*
 * "#" is how half the world writes "number" in a column heading, and it was being thrown away with the rest of
 * the punctuation -- so "Invoice #" normalised to "invoice" and matched none of the invoice-number synonyms.
 * Our own invoice export heads that column "Invoice #", so exporting and importing again lost every number, and
 * a payments file that named those invoices then matched nothing at all. It is read as the word it stands for.
 */
const norm = (s: string) => s.toLowerCase().replace(/#/g, ' no ').replace(/[^a-z0-9%/]+/g, ' ').trim();

/** Best guess of which file column holds each field, from header names alone. */
export function guessMapping(kind: ImportKind, headers: string[]): Record<string, string | null> {
  const used = new Set<string>();
  const out: Record<string, string | null> = Object.fromEntries(IMPORT_FIELDS[kind].map((f) => [f.key, null]));
  // Exact header names first for every field, so "HSN Code" goes to HSN before "code" can claim it for SKU.
  for (const f of IMPORT_FIELDS[kind]) {
    const hit = headers.find((h) => !used.has(h) && f.synonyms.includes(norm(h)));
    if (hit) { out[f.key] = hit; used.add(hit); }
  }
  /*
   * The same again ignoring punctuation and spacing, before any looser guess is allowed to run. A heading
   * written "Item Code / SKU" or "Tax / GST" is an exact name for one field; left to the substring pass below
   * it would be claimed by whichever field happens to list a word inside it -- "Product Category" went to the
   * item name, because "product" names that field.
   */
  const squash = (v: string) => norm(v).replace(/[^a-z0-9%]/g, '');
  for (const f of IMPORT_FIELDS[kind]) {
    if (out[f.key]) continue;
    const hit = headers.find((h) => !used.has(h) && f.synonyms.some((s) => squash(s) === squash(h)));
    if (hit) { out[f.key] = hit; used.add(hit); }
  }
  for (const f of IMPORT_FIELDS[kind]) {
    if (out[f.key]) continue;
    const hit = headers.find((h) => !used.has(h) && f.synonyms.some((s) => s.length > 3 && s.includes(' ') && norm(h).includes(s)))
      ?? headers.find((h) => !used.has(h) && f.synonyms.some((s) => s.length > 3 && norm(h).split(' ').includes(s)));
    if (hit) { out[f.key] = hit; used.add(hit); }
  }
  return out;
}

/** Which kind of list a file most likely is, from its headers. */
export function guessKind(headers: string[]): ImportKind {
  const h = headers.map(norm).join(' ');
  // A bill number or a voucher date beside a party and a rate is a sales register, not a list of anything.
  if (/invoice no|invoice number|bill no|voucher no|invoice date|bill date|voucher date/.test(h)) return 'invoices';
  if (/hsn|sku|item|product|stock|uom|unit|price|rate/.test(h) && !/supplier|vendor/.test(h)) return 'items';
  if (/supplier|vendor|creditor/.test(h)) return 'vendors';
  return 'customers';
}

/** Applies a mapping: rows keyed by the file's headers → rows keyed by our field keys. */
export function applyMapping(rows: Array<Record<string, string>>, mapping: Record<string, string | null>): Array<Record<string, string>> {
  return rows.map((r) => Object.fromEntries(Object.entries(mapping).filter(([, h]) => h).map(([k, h]) => [k, (r[h!] ?? '').trim()])));
}

/**
 * The number inside a spreadsheet cell: "₹1,250.00", "1,25,000", "1250/-", "18%".
 *
 * Also the shapes that used to be read wrongly and silently, which in a money column is the worst kind of
 * wrong there is -- the shop's books end up off and nothing says so:
 *
 *   (500)      accounting brackets, how Tally and most packages write a negative -- was read as +500
 *   500-       a trailing minus, how some ERPs write one -- was read as +500
 *   1 250.00   a space for the thousands separator -- was read as 1
 *   1.2E3      scientific notation, which Excel falls back on -- was read as 1.2
 *
 * NaN, not 0, when there is no number in the cell: the callers tell an empty cell from a zero that way.
 */
export const cleanNumber = (v: string | undefined) => {
  let s = (v ?? '').trim();
  if (!s) return NaN;

  let negative = false;
  // (500) is minus five hundred, the way every accounting package writes it.
  const inBrackets = /^\((.*)\)$/.exec(s);
  if (inBrackets) { negative = true; s = inBrackets[1]!.trim(); }
  // A minus after the number, as some ERPs write it. Not "1250/-", where the dash is part of the rupee mark.
  if (/\d\s*-\s*$/.test(s)) { negative = true; s = s.replace(/-\s*$/, '').trim(); }
  // A minus parted from its number by a space.
  if (/^-\s+\d/.test(s)) { negative = true; s = s.replace(/^-\s+/, ''); }

  s = s.replace(/,/g, '');
  // A space or an apostrophe standing in for a thousands separator, but only between a digit and three more,
  // so "2 x 500" is not quietly turned into 2500.
  let before: string;
  do {
    before = s;
    s = s.replace(/(\d)[ '\u00a0\u202f](\d{3})(?!\d)/, '$1$2');
  } while (s !== before);

  const m = s.match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/);
  if (!m) return NaN;
  const n = Number(m[0]);
  if (!Number.isFinite(n)) return NaN;
  return negative ? -Math.abs(n) : n;
};

/** What a column was read as, for telling the person what we understood of their file. */
export interface ColumnReport { mapped: Array<{ from: string; to: string }>; ignored: string[] }

/**
 * Fills our own field names into rows that came from somebody else's spreadsheet, and says what it understood.
 *
 * The Data Transfer screen has long mapped columns for a file of any shape. The Import button on the Customers
 * and Items pages did not: it looked for the exact names our export writes, so a sheet headed "Customer Name"
 * or "Item Name" -- which is to say almost every sheet a shop already owns -- imported as row after row of
 * "Name is required". Both doors now use the one list of synonyms above, so neither can drift from the other.
 *
 * The file's own columns are left in place and only empty fields are filled, so a file our export wrote reads
 * exactly as it always did, and the hand-written fallbacks in the importers keep working.
 */
export function fillCanonical(
  rows: Array<Record<string, string>>,
  kind: ImportKind,
  /** What the person chose by hand on the mapping step: our field name -> their heading. Overrides the guess. */
  override?: Record<string, string>,
): { rows: Array<Record<string, string>>; columns: ColumnReport } {
  const report: ColumnReport = { mapped: [], ignored: [] };
  if (!rows.length) return { rows, columns: report };
  const headers = Object.keys(rows[0]!);
  const mapping = guessMapping(kind, headers);
  /*
   * A correction the person made by hand wins over our guess, and naming no column clears the guess rather
   * than falling back to it -- otherwise saying "this column is not the SKU" would quietly have no effect.
   */
  const sameHeader = (a: string, b: string) => norm(a).replace(/[^a-z0-9%/]/g, '') === norm(b).replace(/[^a-z0-9%/]/g, '');
  for (const [field, header] of Object.entries(override ?? {})) {
    if (!(field in mapping)) continue;
    // The person picked from the headings as their file writes them ("GST %"); by the time a row reaches the
    // server those have been tidied ("gst"). Match them the same way everything else here is matched.
    mapping[field] = header ? headers.find((h) => sameHeader(h, header)) ?? null : null;
  }
  const claimed = new Set<string>();
  for (const [field, header] of Object.entries(mapping)) {
    if (!header) continue;
    claimed.add(header);
    if (norm(header) !== norm(field)) report.mapped.push({ from: header, to: field });
    for (const row of rows) if (!row[field]) row[field] = (row[header] ?? '').trim();
  }
  report.ignored = headers.filter((h) => !claimed.has(h) && (rows[0]![h] ?? '') !== '');
  return { rows, columns: report };
}

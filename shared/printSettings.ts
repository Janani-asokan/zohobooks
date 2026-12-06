/* Print settings for thermal receipts and barcode labels — shared by the API (validation, defaults) and the UI. */
import type { LabelLayout } from './labelLayout';

export type ThermalTheme = 'compact' | 'advanced' | 'simple' | 'classic';
export type PaperSize = '2in' | '3in';

export interface ThermalSettings {
  theme: ThermalTheme;
  paper: PaperSize;
  showLogo: boolean;
  showPartyBalance: boolean;
  showItemDescription: boolean;
  showTime: boolean;
  showGstin: boolean;
  showHsn: boolean;
  showTaxBreakup: boolean;
  showSavings: boolean;
  showUpiQr: boolean;
  footer: string;
  /** A promotional line printed on every receipt, e.g. "Diwali sale: 10% off all toys till 5 Nov". */
  promo: string;
  /**
   * Page width sent to the printer. 'roll' (default): the full roll, 58 / 80 mm. 'printable': only the printed width,
   * 48 / 72 mm, for printers whose driver paper is that narrow (POS-58 drivers often are). If the page sent is wider
   * than the driver's paper, the printer shrinks the whole receipt to fit.
   */
  pageWidth?: 'roll' | 'printable';
}

export const BARCODE_FIELDS = ['businessName', 'itemCode', 'itemName', 'mrp', 'sellingPrice', 'category', 'brand', 'unit'] as const;
export type BarcodeFieldKey = (typeof BARCODE_FIELDS)[number];
export const BARCODE_FIELD_LABEL: Record<BarcodeFieldKey, string> = {
  businessName: 'Business Name', itemCode: 'Item Code', itemName: 'Item Name', mrp: 'MRP', sellingPrice: 'Selling Price', category: 'Category', brand: 'Brand', unit: 'Unit',
};
export const MAX_BARCODE_FIELDS = 6;

export interface BarcodeField { key: BarcodeFieldKey; enabled: boolean; size: number; bold: boolean }

export type PrinterType = 'a4' | 'label';
export interface LabelSize { id: string; printer: PrinterType; w: number; h: number; perRow: number; rowsPerPage?: number; label: string }

/** Common label stock. Label-printer sizes print one row per "page"; A4 sizes fill a sheet. */
export const LABEL_SIZES: LabelSize[] = [
  { id: '50x25-2', printer: 'label', w: 50, h: 25, perRow: 2, label: '50 x 25mm (2 Labels/Row)' },
  { id: '50x25-1', printer: 'label', w: 50, h: 25, perRow: 1, label: '50 x 25mm (1 Label/Row)' },
  { id: '38x25-2', printer: 'label', w: 38, h: 25, perRow: 2, label: '38 x 25mm (2 Labels/Row)' },
  { id: '35x22-3', printer: 'label', w: 35, h: 22, perRow: 3, label: '35 x 22mm (3 Labels/Row)' },
  { id: '75x50-1', printer: 'label', w: 75, h: 50, perRow: 1, label: '75 x 50mm (1 Label/Row)' },
  { id: '100x50-1', printer: 'label', w: 100, h: 50, perRow: 1, label: '100 x 50mm (1 Label/Row)' },
  { id: 'a4-65', printer: 'a4', w: 38, h: 21, perRow: 5, rowsPerPage: 13, label: '38 x 21mm (65 per A4 sheet)' },
  { id: 'a4-40', printer: 'a4', w: 48, h: 25, perRow: 4, rowsPerPage: 10, label: '48 x 25mm (40 per A4 sheet)' },
  { id: 'a4-24', printer: 'a4', w: 63, h: 34, perRow: 3, rowsPerPage: 8, label: '63 x 34mm (24 per A4 sheet)' },
  { id: 'a4-12', printer: 'a4', w: 99, h: 46, perRow: 2, rowsPerPage: 6, label: '99 x 46mm (12 per A4 sheet)' },
];
export const labelSize = (id: string) => LABEL_SIZES.find((l) => l.id === id) ?? LABEL_SIZES[0]!;

export interface BarcodeSettings {
  printer: PrinterType; labelSize: string; fields: BarcodeField[]; barcodeHeight: number;
  /** Label stock, size, labels across, gaps and turn (Label studio). Older settings have only labelSize. */
  layout?: LabelLayout;
}

/* ---------------- A4 / A5 tax invoice ---------------- */
export type InvoiceTemplate = 'standard' | 'modern' | 'compact';
export type InvoicePaper = 'a4' | 'a5';
export const INVOICE_FIELDS = ['logo', 'hsn', 'unit', 'discount', 'taxBreakup', 'amountInWords', 'bankDetails', 'upiQr', 'terms', 'notes', 'signature', 'shipTo', 'placeOfSupply', 'eInvoice',
  'itemDetails', 'mrp', 'previousBalance', 'paymentStamp', 'hsnSummary', 'companyPhone', 'companyEmail', 'dueDate'] as const;
export type InvoiceFieldKey = (typeof INVOICE_FIELDS)[number];
export const INVOICE_FIELD_LABEL: Record<InvoiceFieldKey, string> = {
  logo: 'Logo', hsn: 'HSN / SAC column', unit: 'Unit column', discount: 'Discount column', taxBreakup: 'Tax breakup by rate', amountInWords: 'Amount in words',
  bankDetails: 'Bank details', upiQr: 'UPI QR code', terms: 'Terms and conditions', notes: 'Customer notes', signature: 'Authorised signatory',
  shipTo: 'Ship-to address', placeOfSupply: 'Place of supply', eInvoice: 'E-invoice IRN and QR',
  itemDetails: 'Trade details under each item (purity, schedule, warranty …)', mrp: 'MRP of each item', previousBalance: 'Previous balance and total outstanding',
  paymentStamp: 'Paid / partly paid / due stamp', hsnSummary: 'HSN-wise tax summary',
  companyPhone: 'Your phone number', companyEmail: 'Your email address', dueDate: 'Due date',
};

/** How the logo is cut on the invoice: as uploaded, or framed as a rectangle, square, rounded box, oval or circle. */
export const LOGO_SHAPES = ['original', 'rectangle', 'square', 'rounded', 'oval', 'circle'] as const;
export type LogoShape = (typeof LOGO_SHAPES)[number];
export const LOGO_SHAPE_LABEL: Record<LogoShape, string> = { original: 'As uploaded', rectangle: 'Rectangle', square: 'Square', rounded: 'Rounded', oval: 'Oval', circle: 'Circle' };
export type LogoSize = 's' | 'm' | 'l';
/** Column headings the shop can rename on its invoices ('' = the standard word). */
export const COLUMN_LABEL_KEYS = ['item', 'qty', 'rate', 'amount'] as const;
export type ColumnLabelKey = (typeof COLUMN_LABEL_KEYS)[number];
export const COLUMN_LABEL_DEFAULT: Record<ColumnLabelKey, string> = { item: 'Item', qty: 'Qty', rate: 'Rate', amount: 'Amount' };

/**
 * Fields GST law requires on a tax invoice (CMP-06, -09, -12, -14). They can't be switched off: saved settings are
 * corrected on every read and write. (A5 shows the unit with the quantity instead of in its own column.)
 */
export const MANDATORY_INVOICE_FIELDS: readonly InvoiceFieldKey[] = ['hsn', 'unit', 'placeOfSupply', 'signature', 'eInvoice'];
const OFF_BY_DEFAULT: readonly InvoiceFieldKey[] = ['mrp', 'hsnSummary'];
export interface InvoicePrintSettings {
  template: InvoiceTemplate;
  paper: InvoicePaper;
  /** Hex colour used for the title and rules. Everything else prints in black for B/W printers. */
  color: string;
  fields: Record<InvoiceFieldKey, boolean>;
  terms: string;
  signatoryLabel: string;
  /** Signature or stamp image (data URL). */
  signatureImage: string;
  /** A promotional line printed on every invoice (FUN-09), e.g. a festival offer. */
  promo: string;
  /**
   * What the Print button prints for a bill: the A4 / A5 tax invoice, or a 58 mm / 80 mm receipt. Each computer can
   * choose its own (Print settings → Thermal receipts → Bills on this computer). PDFs and emails stay A4 / A5.
   */
  printAs: BillPrintAs;
  logoShape: LogoShape;
  logoSize: LogoSize;
  /** A line printed under the business name, e.g. "Wholesale & retail dealers in electricals". */
  headerText: string;
  /** Renamed column headings, e.g. "Product" instead of "Item". */
  columnLabels: Partial<Record<ColumnLabelKey, string>>;
}
export type BillPrintAs = 'a4' | 'a5' | '2in' | '3in';
export const BILL_PRINT_AS: readonly BillPrintAs[] = ['a4', 'a5', '2in', '3in'];

export interface PrintSettings { thermal: ThermalSettings; barcode: BarcodeSettings; invoice: InvoicePrintSettings }

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  thermal: {
    theme: 'compact', paper: '2in', showLogo: true, showPartyBalance: false, showItemDescription: true, showTime: false,
    showGstin: true, showHsn: false, showTaxBreakup: true, showSavings: true, showUpiQr: false, footer: '', promo: '', pageWidth: 'roll',
  },
  barcode: {
    printer: 'label',
    labelSize: '38x25-2',   // 3-inch roll, 2 across (the TVS LP 46 Lite's usual roll)
    barcodeHeight: 40,
    fields: [
      { key: 'businessName', enabled: true, size: 22, bold: true },
      { key: 'itemCode', enabled: true, size: 22, bold: false },
      { key: 'itemName', enabled: true, size: 22, bold: false },
      { key: 'mrp', enabled: true, size: 22, bold: false },
      { key: 'sellingPrice', enabled: true, size: 22, bold: false },
      { key: 'category', enabled: false, size: 18, bold: false },
      { key: 'brand', enabled: false, size: 18, bold: false },
      { key: 'unit', enabled: false, size: 18, bold: false },
    ],
  },
  invoice: {
    template: 'standard', paper: 'a4', color: '#A9475A',
    fields: Object.fromEntries(INVOICE_FIELDS.map((k) => [k, !OFF_BY_DEFAULT.includes(k)])) as Record<InvoiceFieldKey, boolean>,
    terms: 'Goods once sold will not be taken back.\nInterest at 18% p.a. is charged on payments received after the due date.\nSubject to local jurisdiction.',
    signatoryLabel: 'Authorised Signatory',
    signatureImage: '',
    promo: '',
    printAs: '2in',   // bills print as 58 mm receipts unless the shop or the computer chooses otherwise
    logoShape: 'original',
    logoSize: 'm',
    headerText: '',
    columnLabels: {},
  },
};

/** Fill in anything missing (older saved settings, new fields) from the defaults. */
export function withPrintDefaults(saved: unknown): PrintSettings {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<PrintSettings>;
  const d = DEFAULT_PRINT_SETTINGS;
  const savedFields = Array.isArray(s.barcode?.fields) ? s.barcode!.fields : [];
  const fields = [
    ...savedFields.filter((f) => BARCODE_FIELDS.includes(f.key)),
    ...d.barcode.fields.filter((f) => !savedFields.some((x) => x.key === f.key)),
  ];
  return {
    thermal: { ...d.thermal, ...(s.thermal ?? {}) },
    barcode: { ...d.barcode, ...(s.barcode ?? {}), fields },
    invoice: { ...d.invoice, ...(s.invoice ?? {}), fields: { ...d.invoice.fields, ...(s.invoice?.fields ?? {}), ...Object.fromEntries(MANDATORY_INVOICE_FIELDS.map((k) => [k, true])) } },
  };
}

/** Printable width of the paper roll in mm (2″ = 58mm roll, 3″ = 80mm roll). */
export const paperWidthMm = (p: PaperSize) => (p === '2in' ? 48 : 72);
/** Page width sent to the printer for a receipt (see ThermalSettings.pageWidth). */
export const rollPageMm = (p: PaperSize, pageWidth?: 'roll' | 'printable') => (pageWidth === 'printable' ? paperWidthMm(p) : p === '2in' ? 58 : 80);

/** Font size setting → millimetres on the label (22 ≈ 2.9mm ≈ 8pt). */
export const labelFontMm = (size: number) => Math.round(size * 0.13 * 100) / 100;

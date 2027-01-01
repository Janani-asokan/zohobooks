import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api, ApiError } from './client';
import { withPending } from '@/lib/outbox';
import { useToast } from '@/context/ToastContext';
import type {
  AuditEntry, BankAccount, BankTxn, Bill, BillPayment, Branch, CreditNote, Customer, Dashboard, Invoice, InvoiceDetail, Item, Notification, Organization,
  ItemFacets, ItemSerial, PaymentRow, StockAdjustment, StockTransfer, Plan, PurchaseOrder, Expense, PlatformConfig, Recurring, SalesOrder, Shop, StaffUser, TaxSlab, Vendor,
} from './types';
import type { PrintSettings } from '../../shared/printSettings';
import type { InvoicePage } from './types';
import type { DeliveryChallan, Journal, LedgerAccount, OrgSummary, RoleSetting } from './types';

const S = '/shop';
const q = <T,>(key: QueryKey, url: string, enabled = true) => ({ queryKey: key, queryFn: () => api.get<T>(url), enabled });

/* ---------- shop reads ---------- */
export const useOrg = () => useQuery(q<Organization>(['org'], `${S}/organization`));
export const useTaxSlabs = () => useQuery({ ...q<TaxSlab[]>(['taxSlabs'], `${S}/tax-slabs`), staleTime: 5 * 60_000 });
export const useBranches = () => useQuery(q<Branch[]>(['branches'], `${S}/branches`));
export const useItems = () => useQuery({ queryKey: ['items'], queryFn: async () => {
  const list = await api.get<Item[]>(`${S}/items`);
  // Items added on this device while offline: their GST rate comes from the (saved) tax slabs.
  const slabs = await api.get<TaxSlab[]>(`${S}/tax-slabs`).catch(() => [] as TaxSlab[]);
  return withPending(list, 'item', (b) => ({ taxRate: slabs.find((x) => x.id === b.taxSlabId)?.rate ?? 0 }));
} });
/**
 * Items priced for one branch: where a transfer or pricing rule set a selling price at that branch, it replaces the
 * standard price (SP1), so billing screens pre-fill what the branch actually sells at.
 */
export function useBranchItems(branchId: string | null | undefined) {
  const items = useItems();
  const prices = useQuery({ ...q<Record<string, { price: number | null }>>(['branchPrices', branchId], `${S}/stock/branch-prices?branchId=${branchId}`, !!branchId), staleTime: 60_000 });
  const data = useMemo(() => {
    const p = prices.data;
    if (!items.data || !p) return items.data;
    return items.data.map((it) => (p[it.id]?.price != null ? { ...it, sp1: p[it.id]!.price!, branchPrice: true } : it));
  }, [items.data, prices.data]);
  return { ...items, data };
}
export const useItemFacets = () => useQuery(q<ItemFacets>(['itemFacets'], `${S}/items/facets`));
export const usePurchaseOrders = (enabled = true) => useQuery(q<PurchaseOrder[]>(['purchaseOrders'], `${S}/purchase-orders`, enabled));
export const useExpenses = (enabled = true) => useQuery(q<Expense[]>(['expenses'], `${S}/expenses`, enabled));
export const usePrintSettings = () => useQuery({ ...q<PrintSettings>(['printSettings'], `${S}/print-settings`), staleTime: 5 * 60_000 });
export const useCustomers = () => useQuery({ queryKey: ['customers'], queryFn: async () => withPending(await api.get<Customer[]>(`${S}/customers`), 'customer') });
/** Customers a picker should offer: not archived, plus the one already chosen (so an old draft still shows it). */
export const pickable = <T extends { id: string; archived?: boolean }>(list: T[], selectedId?: string | null) => list.filter((c) => !c.archived || c.id === selectedId);
/**
 * Every invoice in full, lines and all. Heavy by nature: use useInvoicePage for a list, and this only where
 * the lines are actually needed -- pass a limit wherever a bound will do.
 */
export const useInvoices = (limit?: number, enabled = true) =>
  useQuery(q<Invoice[]>(['invoices', limit ?? 'all'], `${S}/invoices${limit ? `?limit=${limit}` : ''}`, enabled));

/**
 * One page of the invoice list, filtered and counted on the server.
 *
 * Prefer this to useInvoices anywhere a screen shows a list: useInvoices fetches every invoice the shop has
 * ever issued, lines and all.
 */
export const useInvoicePage = (f: {
  tab?: string; q?: string; fy?: string; branch?: string; mode?: string;
  limit?: number; offset?: number; issued?: boolean;
}, enabled = true) => {
  const p = new URLSearchParams();
  const fields: Record<string, string | number | undefined> = { ...f, issued: f.issued ? '1' : undefined };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== '') p.set(k, String(v));
  const qs = p.toString();
  return useQuery(q<InvoicePage>(['invoicePage', qs], `${S}/invoices/page?${qs}`, enabled));
};

/** The financial years this shop has invoices in. Cheaper than fetching the invoices to find out. */
export const useInvoiceYears = () => useQuery(q<string[]>(['invoiceYears'], `${S}/invoices/years`));

/** A customer's most recent issued invoice, with its lines, for "repeat last bill". */
export const useLastBill = (customerId?: string) =>
  useQuery(q<{ invoice: Invoice | null }>(['lastBill', customerId], `${S}/invoices/last?customerId=${customerId ?? ''}`, !!customerId));
export const useInvoice = (id?: string) => useQuery(q<InvoiceDetail>(['invoice', id], `${S}/invoices/${id}`, !!id));
export const usePayments = () => useQuery(q<PaymentRow[]>(['payments'], `${S}/payments`));
export const useCreditNotes = () => useQuery(q<CreditNote[]>(['creditNotes'], `${S}/credit-notes`));
export const useSalesOrders = (kind: 'order' | 'quote' = 'order', enabled = true) => useQuery(q<SalesOrder[]>(['salesOrders', kind], `${S}/sales-orders?kind=${kind}`, enabled));
export const useRecurring = () => useQuery(q<Recurring[]>(['recurring'], `${S}/recurring`));
export const useVendors = (enabled = true) => useQuery({ queryKey: ['vendors'], queryFn: async () => withPending(await api.get<Vendor[]>(`${S}/vendors`), 'vendor'), enabled });
export const useBills = (enabled = true) => useQuery(q<Bill[]>(['bills'], `${S}/bills`, enabled));
export const useBillPayments = () => useQuery(q<BillPayment[]>(['billPayments'], `${S}/bill-payments`));
export const useStockAdjustments = () => useQuery(q<StockAdjustment[]>(['stockAdjustments'], `${S}/stock/adjustments`));
export const useChallans = () => useQuery(q<DeliveryChallan[]>(['challans'], `${S}/delivery-challans`));
export const useStockTransfers = () => useQuery(q<StockTransfer[]>(['stockTransfers'], `${S}/stock/transfers`));
export const useItemSerials = (id: string | undefined) => useQuery({ ...q<ItemSerial[]>(['serials', id], `${S}/items/${id}/serials`), enabled: !!id });
export const useBankAccounts = () => useQuery(q<BankAccount[]>(['bankAccounts'], `${S}/bank-accounts`));
export const useBankTxns = (enabled = true) => useQuery(q<BankTxn[]>(['bankTxns'], `${S}/bank-transactions`, enabled));
export const useStaff = (enabled = true) => useQuery(q<StaffUser[]>(['staff'], `${S}/staff`, enabled));
export const useAccounts = (enabled = true) => useQuery(q<LedgerAccount[]>(['accounts'], `${S}/accounting/accounts`, enabled));
export const useJournals = () => useQuery(q<Journal[]>(['journals'], `${S}/accounting/journals`));
export const useRoles = (enabled = true) => useQuery(q<RoleSetting[]>(['roles'], `${S}/roles`, enabled));
export const useOrgs = () => useQuery(q<OrgSummary[]>(['orgs'], '/auth/orgs'));
export const useDashboard = () => useQuery(q<Dashboard>(['dashboard'], `${S}/dashboard`));
export const useNotifications = () => useQuery({ ...q<Notification[]>(['notifications'], `${S}/notifications`), refetchInterval: 5 * 60_000 });
export const useNextCustomerId = (enabled: boolean) => useQuery({ ...q<{ customId: string }>(['nextCustomerId'], `${S}/customers/next-id`, enabled), staleTime: 0 });
export const useNextInvoiceNumber = (date: string) => useQuery({ ...q<{ number: string; fy: string }>(['nextInvoiceNumber', date], `${S}/invoices/next-number?date=${date}`), staleTime: 0 });
export const useStockAlerts = (days = 30) => useQuery(q<{ lowStock: Array<{ itemId: string; name: string; unit: string; stock: number; reorderLevel: number }>; expiring: Array<{ itemId: string; name: string; batchNo: string; expiryDate: string; qty: number; branch: string }> }>(['stockAlerts', days], `${S}/stock/alerts?days=${days}`));
export const useMovements = (itemId?: string) =>
  useQuery(q<{ movements: Array<{ id: number; at: string; branch: string; qty: number; reason: string; batchNo: string; note: string; user: string }>; batches: Array<{ id: string; branch: string; batchNo: string; expiryDate: string | null; qty: number }> }>(['movements', itemId], `${S}/items/${itemId}/movements`, !!itemId));

/* ---------- platform reads ---------- */
export const usePlatformOverview = () => useQuery(q<{ shops: Shop[]; totalRevenue: number; monthly: Array<{ month: string; revenue: number }> }>(['platform', 'overview'], '/platform/overview'));
export const usePlatformConfig = () => useQuery(q<PlatformConfig>(['platform', 'config'], '/platform/config'));
export const usePlans = () => useQuery(q<Plan[]>(['platform', 'plans'], '/platform/plans'));
export const usePlatformAudit = () => useQuery(q<AuditEntry[]>(['platform', 'audit'], '/platform/audit'));
export const usePlatformPayments = () => useQuery(q<Array<{ id: string; shopName: string; planName: string; years: number; amount: number; method: string; reference: string; status: string; paidAt: string | null; createdAt: string }>>(['platform', 'payments'], '/platform/payments'));
export const useBackups = () => useQuery(q<{ enabled: boolean; keep: number; files: Array<{ name: string; bytes: number; createdAt: string }> }>(['platform', 'backups'], '/platform/backups'));

/**
 * Mutation with automatic cache invalidation and error toast.
 * Pass the query keys whose data changes.
 */
export function useMut<TVars, TOut = unknown>(fn: (v: TVars) => Promise<TOut>, invalidate: QueryKey[], opts: { success?: string | ((out: TOut, v: TVars) => string); silentError?: boolean } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation<TOut, ApiError, TVars>({
    mutationFn: fn,
    onSuccess: (out, v) => {
      for (const k of invalidate) qc.invalidateQueries({ queryKey: k });
      // Kept on this device (no internet): say so instead of "saved".
      if ((out as { offline?: boolean } | null)?.offline) toast('info', 'Saved on this device', 'No internet right now. It is sent to the server by itself when the connection is back.');
      else if (opts.success) toast('success', typeof opts.success === 'function' ? opts.success(out, v) : opts.success);
    },
    onError: (e) => {
      if (!opts.silentError && !e.details) toast('error', e.message);
      else if (!opts.silentError && e.details) toast('error', 'Please fix the highlighted fields', e.message);
    },
  });
}

/** Keys touched by anything that changes invoices/money. */
export const SALES_KEYS: QueryKey[] = [['invoices'], ['invoice'], ['dashboard'], ['customers'], ['payments'], ['creditNotes'], ['notifications'], ['bankAccounts'], ['bankTxns'], ['items'], ['salesOrders'], ['nextInvoiceNumber'], ['stockAlerts'], ['movements'], ['loyalty'], ['loyalty-customers']];

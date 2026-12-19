import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { LoanQuote, LoanStatus, LoanType, ScheduleRow } from '../../shared/lending';

/* The microfinance module's reads and writes, kept together so the screens stay about the screen. */

const S = '/shop/lending';

export interface Area { code: string; name: string; active: boolean }

export interface Borrower {
  id: string; code: string; name: string; fatherName: string; mobile: string; address: string;
  areaCode: string; guarantor: string; aadhaarLast4: string;
  status: 'Pending Verification' | 'Verified' | 'Manual Verification Approved' | 'Verification Failed';
  statusNote: string; createdAt: string;
  activeLoans?: number; outstanding?: number;
}

export interface Loan {
  id: string; number: string; borrowerId: string; borrowerName: string; borrowerCode: string; borrowerMobile: string; areaCode: string;
  loanType: LoanType; principal: number; monthlyRate: number; periods: number;
  instalment: number; upfrontInterest: number; processingFee: number; netDisbursed: number; cashRounding: number;
  apr: number; lateFee: number; borrowDate: string; firstDue: string; maturity: string; status: LoanStatus;
  collectorId: string | null; collectorName: string; disbursementMode: string; accountId: string | null;
  existingLoan: boolean; notes: string; closedAt: string | null; closureReason: string;
  paid: number; balance: number; overdue: number; penaltyDue: number;
  instalmentsPaid: number; instalmentsBehind: number; oldestOverdueDue: string | null; settled: boolean;
  scheduledToday: number;
}

export interface LoanReceipt {
  id: string; receiptNo: string; date: string; at: string; amount: number; mode: string; reference: string;
  kind: string; principalPart: number; penaltyPart: number; balanceAfter: number; collectorName: string;
  status: 'Posted' | 'Reversed'; reversedReason: string;
}

export interface LoanCharge { id: string; kind: string; amount: number; instalment: number | null; reason: string; date: string }

export interface LoanDetail extends Loan {
  ackReference: string;
  schedule: Array<ScheduleRow & { paid: boolean; part: number; overdue: boolean }>;
  payments: LoanReceipt[];
  charges: LoanCharge[];
}

export interface Sheet { date: string; toCollect: number; collected: number; receipts: number; loans: Loan[] }

export interface Overview {
  asOf: string; activeLoans: number; borrowers: number; outstanding: number;
  overdueLoans: number; overdueAmount: number; penaltyDue: number; dueToday: number;
  month: { collected: number; given: number; earned: number; loans: number };
}

export interface OverdueReport {
  asOf: string; total: number;
  buckets: Array<{ bucket: string; loans: number; amount: number }>;
  loans: Array<Loan & { bucket: string }>;
}

export interface CollectionsReport {
  from: string; to: string; total: number;
  rows: Array<{ date: string; collector: string; receipts: number; amount: number; principal: number; penalty: number }>;
}

/* ---------- reads ---------- */

export const useAreas = () => useQuery({ queryKey: ['lendAreas'], queryFn: () => api.get<Area[]>(`${S}/areas`) });

export const useBorrowers = (f: { q?: string; area?: string; status?: string } = {}) => {
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  if (f.area) p.set('area', f.area);
  if (f.status) p.set('status', f.status);
  return useQuery({ queryKey: ['lendBorrowers', f.q ?? '', f.area ?? '', f.status ?? ''], queryFn: () => api.get<Borrower[]>(`${S}/borrowers?${p}`) });
};

export const useBorrower = (id: string | undefined) =>
  useQuery({ queryKey: ['lendBorrower', id], queryFn: () => api.get<Borrower & { loans: Loan[] }>(`${S}/borrowers/${id}`), enabled: !!id });

export const useLoans = (f: { status?: string; borrower?: string; area?: string; collector?: string; overdue?: boolean } = {}) => {
  const p = new URLSearchParams();
  if (f.status) p.set('status', f.status);
  if (f.borrower) p.set('borrower', f.borrower);
  if (f.area) p.set('area', f.area);
  if (f.collector) p.set('collector', f.collector);
  if (f.overdue) p.set('overdue', '1');
  return useQuery({ queryKey: ['lendLoans', p.toString()], queryFn: () => api.get<Loan[]>(`${S}/loans?${p}`) });
};

export const useLoan = (id: string | undefined) =>
  useQuery({ queryKey: ['lendLoan', id], queryFn: () => api.get<LoanDetail>(`${S}/loans/${id}`), enabled: !!id });

export const useSheet = (f: { date?: string; collector?: string; area?: string } = {}) => {
  const p = new URLSearchParams();
  if (f.date) p.set('date', f.date);
  if (f.collector) p.set('collector', f.collector);
  if (f.area) p.set('area', f.area);
  return useQuery({ queryKey: ['lendSheet', p.toString()], queryFn: () => api.get<Sheet>(`${S}/collections?${p}`) });
};

export const useLendingOverview = () => useQuery({ queryKey: ['lendOverview'], queryFn: () => api.get<Overview>(`${S}/overview`) });
export const useOverdueReport = () => useQuery({ queryKey: ['lendOverdue'], queryFn: () => api.get<OverdueReport>(`${S}/reports/overdue`) });
export const useCollectionsReport = (from: string, to: string) =>
  useQuery({ queryKey: ['lendCollections', from, to], queryFn: () => api.get<CollectionsReport>(`${S}/reports/collections?from=${from}&to=${to}`) });
export const useCollectors = () =>
  useQuery({ queryKey: ['lendCollectors'], queryFn: () => api.get<Array<{ id: string; name: string; role: string }>>(`${S}/collectors`) });

/* ---------- writes ---------- */

/** Everything the module writes touches the same few lists, so one invalidation keeps every screen honest. */
export function useLendingMut<TVars, TOut>(fn: (v: TVars) => Promise<TOut>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const k of ['lendAreas', 'lendBorrowers', 'lendBorrower', 'lendLoans', 'lendLoan', 'lendSheet', 'lendOverview', 'lendOverdue', 'lendCollections']) {
        void qc.invalidateQueries({ queryKey: [k] });
      }
    },
  });
}

export const quoteLoan = (body: unknown) => api.post<LoanQuote>(`${S}/quote`, body as object);
export const createArea = (body: unknown) => api.post<Area>(`${S}/areas`, body as object);
export const updateArea = (code: string, body: unknown) => api.patch<Area>(`${S}/areas/${code}`, body as object);
export const createBorrower = (body: unknown) => api.post<Borrower>(`${S}/borrowers`, body as object);
export const updateBorrower = (id: string, body: unknown) => api.patch<Borrower>(`${S}/borrowers/${id}`, body as object);
export const createLoan = (body: unknown) => api.post<Loan>(`${S}/loans`, body as object);
export const collect = (loanId: string, body: unknown) =>
  api.post<{ id: string; receiptNo: string; amount: number; principalPart: number; penaltyPart: number; balanceAfter: number; closed: boolean; duplicate?: boolean }>(`${S}/loans/${loanId}/payments`, body as object);
export const addCharge = (loanId: string, body: unknown) => api.post<LoanCharge>(`${S}/loans/${loanId}/charges`, body as object);
export const closeLoan = (loanId: string, body: unknown) => api.post<{ ok: boolean; status: string; writtenOff: number }>(`${S}/loans/${loanId}/close`, body as object);
export const reverseReceipt = (id: string, reason: string) => api.post<{ ok: boolean; receiptNo: string }>(`${S}/payments/${id}/reverse`, { reason });

import { useEffect, useMemo, useRef, useState } from 'react';
import { GstinField, fillEmpty } from '@/components/GstinField';
import { BusinessPicker } from '@/components/BusinessPicker';
import { LicenseGatePrompt, isLicenseBlock, type LicenseBlock, type LicenseChoice } from '@/components/LicenseGatePrompt';
import { StockOverridePrompt, type StockBlock } from '@/components/StockOverridePrompt';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Building2, UserRound, Info, Save, Send, Plus, Wallet, Loader2, AlertTriangle, Wand2, Mic, FileUp, History } from 'lucide-react';
import { api, ApiError, fieldErrors } from '@/api/client';
import { SALES_KEYS, useBranchItems, useBranches, useCustomers, useInvoice, useLastBill, useItems, useMut, useNextInvoiceNumber, useOrg, useSalesOrders, pickable } from '@/api/hooks';
import { type Customer, type Invoice } from '@/api/types';
import { useQueryClient } from '@tanstack/react-query';
import { useShopUser } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { ConfirmModal, Field, Modal, PageHeader, Toggle } from '@/components/ui';
import { Menu } from '@/components/Menu';
import { FullPageSpinner } from '@/components/ProtectedRoute';
import { AddGstinDialog } from '@/components/AddGstin';
import { BillOptionsCard, convertRates, LineItemsEditor, priceFor, TaxModeToggle, TotalsPanel, emptyLine, toDraft, toInput, useCalcLines, type BillOptions, type DraftLine } from '@/components/LineItems';
import { useShortcuts } from '@/components/useShortcuts';
import { SmartUpload, type FillRow, type PendingFile } from '@/components/SmartUpload';
import { QuickBill, type ParsedBill } from '@/components/QuickBill';
import { VoiceBar } from '@/components/VoiceBar';
import { speechEngine } from '@/lib/speech';
import { useAiEnabled } from '@/components/Assistant';
import { attachFile } from '@/components/Attachments';
import { useDocLines } from '@/lib/docLines';
import { matchParty } from '@/lib/match';
import { uid } from '@/lib/format';
import type { ExtractResult } from '../../../shared/extract';
import { addDays, fmtDate, todayISO } from '@/lib/format';
import { fyLabel } from '@/lib/fy';
import { INDIAN_STATES, canonicalState, isInterState } from '../../../shared/gst';
import { OffersSummary, PointsBox, usePromo } from '@/components/OffersLoyalty';
import { payable, pointsEarned, priceBill } from '../../../shared/offers';
import { computeTotals } from '../../../shared/calc';
import { QuickCustomerModal } from '@/components/QuickAdd';

const TERMS = [
  { label: 'Due on receipt', days: 0 }, { label: 'Net 7', days: 7 }, { label: 'Net 15', days: 15 }, { label: 'Net 30', days: 30 }, { label: 'Net 45', days: 45 },
];

export default function InvoiceForm() {
  const { id } = useParams();
  const existing = useInvoice(id);
  if (id && !existing.data) return <FullPageSpinner />;
  return <Form key={id ?? 'new'} existing={existing.data} />;
}

function Form({ existing }: { existing?: Invoice }) {
  const me = useShopUser();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const org = useOrg().data;
  const { data: customers = [] } = useCustomers();
  const { data: branches = [] } = useBranches();
  const { data: items = [] } = useItems();
  const orders = useSalesOrders('order', me.has('quotes_orders'));
  const quotes = useSalesOrders('quote', me.has('quotes_orders'));
  const fromSO = params.get('fromSO') ? [...(orders.data ?? []), ...(quotes.data ?? [])].find((s) => s.id === params.get('fromSO')) : undefined;

  const qc = useQueryClient();
  // A new invoice starts with the customer and branch of this user's last bill on this device (shown, and easy to change).
  const lastKey = `corpus.lastInvoice.${me.user.id}`;
  const remembered = useMemo(() => {
    if (existing || params.get('fromSO') || params.get('customer')) return null;
    try { return JSON.parse(localStorage.getItem(lastKey) ?? 'null') as { customerId?: string; branchId?: string } | null; } catch { return null; }
  }, []);
  const [customerId, setCustomerId] = useState(existing?.customerId ?? params.get('customer') ?? remembered?.customerId ?? '');
  const [fromLast, setFromLast] = useState(!!remembered?.customerId);
  const customer = customers.find((c) => c.id === customerId);
  const [date, setDate] = useState(existing?.date ?? todayISO());
  const [terms, setTerms] = useState(15);
  const [dueDate, setDueDate] = useState(existing?.dueDate ?? addDays(todayISO(), 15));
  const [branchId, setBranchId] = useState(existing?.branchId ?? remembered?.branchId ?? me.user.branchId ?? '');
  const [withGst, setWithGst] = useState(existing?.withGst ?? true);
  const [reverseCharge, setReverseCharge] = useState(existing?.reverseCharge ?? false);
  const [tcsRate, setTcsRate] = useState(existing?.tcsRate ?? 0);
  const [lines, setLines] = useState<DraftLine[]>(() => existing?.lines.map(toDraft) ?? [emptyLine('SP1')]);
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [docTerms, setDocTerms] = useState(existing?.terms ?? '');
  // Trade details asked on each invoice (patient and doctor, vehicle number …), from the business type.
  const invFields = org?.invoiceFields ?? [];
  const [invExtra, setInvExtra] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(existing?.extra ?? {}).map(([k, v]) => [k, String(v)])));
  const [shipTo, setShipTo] = useState(existing?.shipTo ?? null);
  /*
   * Who receives the goods when they are delivered to another state, which is what decides the place of
   * supply. We cannot read it off an address, so the invoice asks, and only when the two states differ.
   */
  const [posBasis, setPosBasis] = useState<'bill_to' | 'ship_to'>(existing?.posBasis ?? 'bill_to');
  const [billOpts, setBillOpts] = useState<BillOptions>({ pricesIncludeTax: existing?.pricesIncludeTax ?? false, billDiscount: existing?.billDiscount ?? null });
  const [touched, setTouched] = useState(false);
  const [serverErr, setServerErr] = useState<Record<string, string>>({});
  const nextNo = useNextInvoiceNumber(date);
  const [finishAsk, setFinishAsk] = useState(false);
  // "Repeat last bill": the customer's latest issued invoice, refilled at today's prices for this branch.
  const branchItems = useBranchItems(branchId).data ?? [];
  // Asked for by customer rather than found in a list of every invoice the shop has ever issued.
  const lastBill = useLastBill(!existing && customerId ? customerId : undefined).data?.invoice ?? undefined;
  const noItemsYet = lines.every((l) => !l.itemId);
  const repeatLast = () => {
    if (!lastBill) return;
    const again = lastBill.lines.flatMap((l) => {
      const it = branchItems.find((i) => i.id === l.itemId);
      return it ? [{ ...emptyLine('SP1'), itemId: it.id, qty: l.qty, rate: priceFor(it, 'SP1', withGst && billOpts.pricesIncludeTax), note: l.note }] : [];
    });
    if (!again.length) return toast('error', 'The items on that bill are no longer sold');
    setLines([...again, emptyLine('SP1')]);
    const dropped = lastBill.lines.length - again.length;
    toast('success', `Filled from ${lastBill.number}`, `${again.length} item${again.length > 1 ? 's' : ''} at today’s prices${dropped ? ` · ${dropped} no longer sold` : ''}. Check the quantities.`);
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('tr[data-line] input[aria-label="Quantity"]')?.select());
  };

  useEffect(() => { if (branches.length && (!branchId || !branches.some((b) => b.id === branchId))) setBranchId(branches.find((b) => b.isPrimary)?.id ?? branches[0]!.id); }, [branches, branchId]);
  useEffect(() => { if (fromLast && customers.length && !customers.some((c) => c.id === customerId && !c.archived)) { setCustomerId(''); setFromLast(false); } }, [customers]);
  useEffect(() => {
    if (fromSO && !existing) {
      setCustomerId(fromSO.customerId);
      setWithGst(fromSO.withGst);
      setNotes(fromSO.notes);
      setLines(fromSO.lines.map(toDraft));
    }
  }, [fromSO, existing]);
  useEffect(() => { if (org?.compositionScheme) setWithGst(false); }, [org?.compositionScheme]);
  // "Sell on invoice" from the item drawer pre-fills the first line.
  const preItem = params.get('item');
  useEffect(() => {
    const it = preItem && !existing ? items.find((i) => i.id === preItem) : undefined;
    if (it) setLines((ls) => (ls.length === 1 && !ls[0]!.itemId ? [{ ...ls[0]!, itemId: it.id, rate: it.sp1, tier: 'SP1' }] : ls));
  }, [preItem, items, existing]);

  const calc = useCalcLines(lines);
  // Festival offers and loyalty points (shop add-on), worked out the same way the server will.
  const promo = usePromo(customerId, date);
  const [skip, setSkip] = useState<string[]>(existing?.offersSkipped ?? []);
  const [usePoints, setUsePoints] = useState({ on: (existing?.loyalty?.pointsUsed ?? 0) > 0, points: existing?.loyalty?.pointsUsed ?? 0 });
  const pricedBase = priceBill({ lines: calc, withGst, pricesIncludeTax: withGst && billOpts.pricesIncludeTax, billDiscount: billOpts.billDiscount, offers: promo.offers, skip });
  // An issued bill being edited already holds its points, so the customer can use them again here.
  const pointsHave = promo.balance + (existing?.status === 'Issued' ? (existing.loyalty?.pointsUsed ?? 0) - (existing.loyalty?.pointsEarned ?? 0) : 0);
  const redeem = promo.loyaltyOn && customerId && usePoints.on && usePoints.points > 0 ? { points: usePoints.points, pointValue: promo.settings.pointValue } : null;
  const priced = redeem ? priceBill({ lines: calc, withGst, pricesIncludeTax: withGst && billOpts.pricesIncludeTax, billDiscount: billOpts.billDiscount, offers: promo.offers, skip, redeem }) : pricedBase;
  /*
   * The place of supply this bill will actually be saved with -- the delivery state when the goods go to the
   * buyer's own premises there, otherwise the buyer's own state. The server decides the same way; if this
   * disagreed with it, the screen would show CGST + SGST while the printed invoice carried IGST.
   */
  const shipState = posBasis === 'ship_to' ? canonicalState(shipTo?.state ?? '') : '';
  const posState = shipState || customer?.state || org?.state || '';
  const interState = !!org && !!customer && isInterState(org.state, posState || org.state);
  const gstBlocked = org?.compositionScheme ? 'Composition dealers issue a Bill of Supply without GST' : org && !org.gstin ? 'Add your GSTIN in Organization profile to charge GST' : undefined;

  const selectCustomer = (cid: string, fresh?: Customer, focusItems = false) => {
    setCustomerId(cid);
    setFromLast(false);
    // Straight on to the items: the cursor goes to the first empty item box.
    if (focusItems && cid) requestAnimationFrame(() => document.querySelector<HTMLInputElement>('tr.line-blank input')?.focus());
    const c = fresh ?? customers.find((x) => x.id === cid);
    if (!c) return;
    // One selling price for every customer (price tiers are not used): lines keep their rates.
    if (c.type === 'Business' && !gstBlocked) setWithGst(true);
  };

  const filled = lines.filter((l) => l.itemId);
  const invalidLines = useMemo(() => new Set(lines.filter((l) => (l.itemId ? l.qty <= 0 : filled.length === 0)).map((l) => l.key)), [lines, filled.length]);
  const errs = {
    customer: !customerId ? 'Select a customer' : '',
    lines: filled.length === 0 ? 'Add at least one item' : filled.some((l) => l.qty <= 0) ? 'Quantity must be at least 1' : '',
    due: dueDate < date ? 'Due date can’t be before invoice date' : '',
  };

  const keys = SALES_KEYS;
  const create = useMut((b: Record<string, unknown>) => api.post<Invoice>('/shop/invoices', b), keys, { silentError: true });
  const update = useMut((b: Record<string, unknown>) => api.put<Invoice>(`/shop/invoices/${existing!.id}`, b), keys, { silentError: true });
  const busy = create.isPending || update.isPending;

  const docLines = useDocLines(false);
  const [invFile, setInvFile] = useState<PendingFile | null>(null);
  const fillRows = (r: ExtractResult): FillRow[] => {
    const c = matchParty(customers, r.data.party);
    const who = r.data.party.companyName || r.data.party.name;
    return [
      { key: 'customer', label: 'Customer', value: c ? c.companyName || c.name : who ? `${who} (not found)` : null, display: c ? `${c.companyName || c.name} · matched` : who ? `${who}\nNot in your customers. Add them first, or pick one.` : undefined, current: customer ? customer.companyName || customer.name : '' },
      { key: 'ref', label: 'Their reference (added to notes)', value: r.data.documentNumber, current: notes },
      { key: 'lines', label: 'Item lines', value: docLines.count(r) || null, display: `${docLines.count(r)} line${docLines.count(r) === 1 ? '' : 's'} (see below)` },
    ];
  };
  const applyFill = async (keys: Set<string>, r: ExtractResult, file: PendingFile) => {
    const c = keys.has('customer') ? matchParty(customers, r.data.party) : null;
    const tier = 'SP1' as const; // one selling price for every customer
    if (c) selectCustomer(c.id);
    if (keys.has('ref') && r.data.documentNumber) setNotes((n) => [n, `Your ref: ${r.data.documentNumber}`].filter(Boolean).join('\n'));
    if (keys.has('lines')) {
      const { lines: got, skipped } = await docLines.resolve(r);
      if (got.length) setLines(got.map((x) => ({ key: uid('ln_'), itemId: x.item.id, qty: x.qty, tier, rate: x.rate ?? (tier === 'SP1' ? x.item.sp1 : tier === 'SP2' ? x.item.sp2 : x.item.sp3), discount: x.discount })));
      if (skipped) toast('info', `${skipped} line${skipped > 1 ? 's' : ''} not added`, 'Those items aren’t in your catalogue.');
    }
    setInvFile(file);
  };
  const aiOn = useAiEnabled();
  /** Lines and options from "Type or speak the bill". */
  const applyQuick = (b: ParsedBill) => {
    const c = b.customer ? customers.find((x) => x.id === b.customer!.id) : undefined;
    if (c) selectCustomer(c.id);
    const tier = 'SP1' as const; // one selling price for every customer
    const inclusive = b.pricesIncludeTax ?? billOpts.pricesIncludeTax;
    if (b.lines.length) {
      const fresh = b.lines.map((l) => {
        const it = items.find((i) => i.id === l.itemId);
        return { key: uid('ln_'), itemId: l.itemId, qty: l.qty, tier, discount: l.discount, rate: l.rate ?? (it ? priceFor(it, tier, withGst && inclusive) : 0) };
      });
      setLines((ls) => [...ls.filter((l) => l.itemId), ...fresh]);
    }
    if (b.billDiscount || b.pricesIncludeTax !== null) setBillOpts((o) => ({ pricesIncludeTax: b.pricesIncludeTax ?? o.pricesIncludeTax, billDiscount: b.billDiscount ?? o.billDiscount }));
    if (b.notes) setNotes((n) => [n, b.notes].filter(Boolean).join('\n'));
  };
  // Continuous voice billing: each item said goes on the invoice at once; "remove last" takes it off again.
  const [voiceOn, setVoiceOn] = useState(false);
  const voiceAdds = useRef<string[]>([]);
  const voiceAdd = (itemId: string, qty: number) => {
    const it = items.find((i) => i.id === itemId);
    if (!it) return;
    const line = { ...emptyLine('SP1'), itemId, qty, rate: priceFor(it, 'SP1', withGst && billOpts.pricesIncludeTax) };
    voiceAdds.current.push(line.key);
    setLines((ls) => [...ls.filter((l) => l.itemId), line]);
  };
  const voiceUndo = () => { const k = voiceAdds.current.pop(); if (k) setLines((ls) => ls.filter((l) => l.key !== k)); };
  const [newCust, setNewCust] = useState(false);
  const [askGstin, setAskGstin] = useState(false);
  const [quick, setQuick] = useState<null | 'speak' | 'file'>(null);
  const [creditPrompt, setCreditPrompt] = useState<{ mode: 'issue' | 'issue-pay'; message: string; lic: LicenseChoice } | null>(null);
  const [stockPrompt, setStockPrompt] = useState<{ mode: 'issue' | 'issue-pay'; block: StockBlock; credit: boolean; lic: LicenseChoice } | null>(null);
  const [licPrompt, setLicPrompt] = useState<{ mode: 'issue' | 'issue-pay'; block: LicenseBlock; credit: boolean; lic: LicenseChoice } | null>(null);
  const save = (mode: 'draft' | 'issue' | 'issue-pay', overrideCreditLimit = false, lic: LicenseChoice = {}) => {
    setTouched(true);
    setServerErr({});
    if (Object.values(errs).some(Boolean)) return toast('error', 'Please fix the highlighted fields');
    // A ₹0 line on an issued bill is almost always a missed price; ask once (free samples are fine).
    const free = lines.filter((l) => l.itemId && (l.rate ?? 0) === 0);
    if (mode !== 'draft' && !overrideCreditLimit && free.length && !window.confirm(`${free.length === 1 ? 'One item has' : `${free.length} items have`} a rate of ₹0. Issue the invoice with ${free.length === 1 ? 'it' : 'them'} free?`)) return;
    const body = { customerId, date, dueDate, branchId: branchId || null, lines: toInput(lines), withGst, reverseCharge, tcsRate, notes, terms: docTerms, shipTo: shipTo && (shipTo.name || shipTo.address) ? shipTo : null, posBasis, salesOrderId: fromSO?.id ?? existing?.salesOrderId ?? null, issue: mode !== 'draft', overrideCreditLimit, ...lic, pricesIncludeTax: withGst && billOpts.pricesIncludeTax, billDiscount: billOpts.billDiscount,
      ...(promo.on ? { skipOffers: skip, redeemPoints: redeem ? redeem.points : 0 } : {}),
      extra: Object.fromEntries(invFields.filter((x) => (invExtra[x.key] ?? '').trim()).map((x) => [x.key, invExtra[x.key]!.trim()])),
      // Shown in Offline changes if this is kept on the device (the server ignores it).
      offlineLabel: `${mode === 'draft' ? 'Draft invoice' : existing ? `Changes to ${existing.number ?? 'draft'}` : 'Invoice'} for ${customer ? customer.companyName || customer.name : 'customer'}` };
    const remember = () => { try { localStorage.setItem(lastKey, JSON.stringify({ customerId, branchId })); } catch { /* private window */ } };
    const onSuccess = (inv: Invoice & { offline?: boolean; licenseWarnings?: Array<{ label: string; licenseNumber: string; statusLabel: string; daysToExpiry: number }> }) => {
      remember();
      // No internet: the invoice is kept on this device and gets its number when it reaches the server.
      if (inv.offline) {
        if (mode === 'issue-pay') toast('info', 'Record the payment once it is sent', 'The invoice is saved on this device; open it after the internet is back to record the payment.');
        if (invFile) toast('info', 'Attach the file again later', 'Files can’t be kept offline.');
        navigate(existing ? `/app/sales/invoices/${existing.id}` : '/app/sales/invoices');
        return;
      }
      toast('success', inv.status === 'Draft' ? 'Draft saved' : existing?.status === 'Issued' ? 'Invoice updated' : 'Invoice issued', inv.number ?? undefined);
      for (const w of inv.licenseWarnings ?? []) toast('info', `${w.label} ${w.licenseNumber}: ${w.statusLabel.toLowerCase()}`, w.daysToExpiry >= 0 ? `Expires in ${w.daysToExpiry} days. Renew it to keep billing.` : 'Renew it before the grace period ends, or invoices will be blocked.');
      if (invFile) void attachFile('invoice', inv.id, invFile.file.name, invFile.dataUrl).catch(() => undefined);
      navigate(`/app/sales/invoices/${inv.id}${mode === 'issue-pay' ? '?pay=1' : ''}`);
    };
    const onError = (err: Error) => {
      if (err instanceof ApiError && err.code === 'credit_limit' && mode !== 'draft') return setCreditPrompt({ mode, message: err.message, lic });
      if (err instanceof ApiError && err.code === 'insufficient_stock' && mode !== 'draft') return setStockPrompt({ mode, block: { message: err.message, details: (err.details ?? {}) as StockBlock['details'] }, credit: overrideCreditLimit, lic });
      if (err instanceof ApiError && isLicenseBlock(err.code) && mode !== 'draft') return setLicPrompt({ mode, block: { code: err.code, message: err.message, details: err.details ?? {} } as unknown as LicenseBlock, credit: overrideCreditLimit, lic });
      if (/GSTIN/.test(err.message) && org && !org.gstin) return setAskGstin(true);
      const f = fieldErrors(err); setServerErr(f); toast('error', err.message);
    };
    if (existing) update.mutate(body, { onSuccess, onError });
    else create.mutate(body, { onSuccess, onError });
  };

  useShortcuts({ 'mod+enter': () => !busy && save('issue') });

  const isIssued = existing?.status === 'Issued';
  const number = existing?.number ?? (nextNo.data ? `${nextNo.data.number} (on issue)` : '…');

  return (
    <div className="page" style={{ maxWidth: 1240 }}>
      <PageHeader
        crumbs={<><Link to="/app/sales/invoices">Invoices</Link> / {existing ? existing.number ?? 'Draft' : 'New'}</>}
        title={existing ? `Edit ${existing.number ?? 'draft'}` : 'New Invoice'}
        subtitle={fromSO ? `Converting ${fromSO.kind === 'quote' ? 'quote' : 'sales order'} ${fromSO.number}` : `Financial year ${fyLabel(date, me.platform.fyStartMonth)}`}
        actions={!existing ? (
          // "Type or speak the bill" and "Fill from a PO or enquiry" live here, out of the way of the form.
          <Menu label="Quick fill" icon={Wand2} align="right">
            {(close) => (
              <>
                {aiOn && <button type="button" className="dropdown-item" role="menuitem" onClick={() => { close(); setQuick('speak'); }}><Mic size={16} /> Type or speak the bill</button>}
                <button type="button" className="dropdown-item" role="menuitem" onClick={() => { close(); setQuick('file'); }}><FileUp size={16} /> Fill from a PO or enquiry (PDF / photo)</button>
              </>
            )}
          </Menu>
        ) : undefined}
      />

      {isIssued && (
        <div className="row small" style={{ gap: 8, padding: '10px 14px', borderRadius: 8, background: 'var(--amber-50)', color: 'var(--amber-700)', marginBottom: 14 }}>
          <AlertTriangle size={15} /> This invoice is already issued. Editing keeps its number and re-applies stock. Once it has payments or credit notes, raise a credit note instead.
        </div>
      )}

      <div className="card">
        <div className="card-body">
          {invFile && <div className="small muted" style={{ marginBottom: 12 }}><FileUp size={13} style={{ verticalAlign: -2 }} /> {invFile.file.name} will be attached to this invoice.</div>}
          <div className="form-grid">
            <Field label="Customer" required error={(touched ? errs.customer : '') || serverErr.customerId}>
              <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                <select style={{ flex: 1, minWidth: 0 }} className={`select ${touched && errs.customer ? 'invalid' : ''}`} value={customerId} onChange={(e) => selectCustomer(e.target.value, undefined, true)} autoFocus={!existing && !remembered?.customerId} aria-label="Customer">
                  <option value="">Select a customer…</option>
                  <optgroup label="Business (B2B)">{pickable(customers, customerId).filter((c) => c.type === 'Business').map((c) => <option key={c.id} value={c.id}>{c.companyName} · {c.customId}</option>)}</optgroup>
                  <optgroup label="Individuals">{pickable(customers, customerId).filter((c) => c.type === 'Individual').map((c) => <option key={c.id} value={c.id}>{c.name} · {c.customId}</option>)}</optgroup>
                </select>
                {me.can('customers.write') && <button type="button" className="btn btn-secondary" title="New customer" aria-label="New customer" onClick={() => setNewCust(true)}><Plus size={15} /></button>}
              </div>
              {fromLast && customer && <div className="small muted" style={{ marginTop: 4 }}>Same customer as your last bill · <button type="button" className="link-btn" onClick={() => { setCustomerId(''); setFromLast(false); document.querySelector<HTMLSelectElement>('select[aria-label="Customer"]')?.focus(); }}>Change</button></div>}
              {lastBill && noItemsYet && (
                <button type="button" className="btn btn-soft btn-sm" style={{ marginTop: 8 }} onClick={repeatLast}>
                  <History size={14} /> Repeat last bill · {lastBill.number} ({lastBill.lines.length} item{lastBill.lines.length > 1 ? 's' : ''}, {fmtDate(lastBill.date)})
                </button>
              )}
            </Field>
            <div>
              {customer && (
                <div className="card" style={{ boxShadow: 'none', padding: '12px 14px', background: customer.type === 'Business' ? 'var(--violet-50)' : 'var(--ink-50)', borderColor: 'transparent', marginTop: 22 }}>
                  <div className="row" style={{ gap: 10 }}>
                    {customer.type === 'Business' ? <Building2 size={18} style={{ color: 'var(--violet-600)' }} /> : <UserRound size={18} className="muted" />}
                    <div className="small" style={{ lineHeight: 1.5 }}>
                      <strong style={{ color: 'var(--ink-900)' }}>{customer.companyName || customer.name}</strong> <span className="chip mono">{customer.customId}</span>
                      <div className="muted">{customer.type === 'Business' ? `GSTIN ${customer.gstin}` : 'Individual (B2C)'} · {customer.state}{customer.due > 0 ? ` · ₹${customer.due.toLocaleString('en-IN')} outstanding` : ''}</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
            <Field label="Invoice #" hint={existing?.number ? 'Invoice numbers are permanent' : me.platform.autoResetInvoiceNumbering ? 'Assigned when issued · resets every 1 April' : 'Assigned when issued · continuous'}>
              <input className="input" readOnly value={number} style={{ fontWeight: 600, fontFamily: 'ui-monospace, Menlo, monospace' }} />
            </Field>
            <BusinessPicker label="Billing from" hint="Stock is taken from here. Pick another business to bill from it." branchId={branchId} onBranch={setBranchId} dirty={lines.some((l) => l.itemId)} />
            <Field label="Invoice date" required>
              <input className="input" type="date" value={date} max={new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)} onChange={(e) => { setDate(e.target.value); setDueDate(addDays(e.target.value, terms)); }} disabled={isIssued} />
            </Field>
            <div className="form-grid" style={{ gap: 12 }}>
              <Field label="Terms"><select className="select" value={terms} onChange={(e) => { const d = Number(e.target.value); setTerms(d); setDueDate(addDays(date, d)); }}>{TERMS.map((t) => <option key={t.days} value={t.days}>{t.label}</option>)}</select></Field>
              <Field label="Due date" error={(touched ? errs.due : '') || serverErr.dueDate}><input className={`input ${touched && errs.due ? 'invalid' : ''}`} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
            </div>
          </div>
        </div>

        <div className="card-body" style={{ borderTop: '1px solid var(--border)', paddingTop: 18 }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
            <TaxModeToggle withGst={withGst} onChange={setWithGst} disabled={gstBlocked} gstinMissing={!!org && !org.gstin && !org.compositionScheme} />
            <AddGstinDialog open={askGstin} onClose={() => setAskGstin(false)} onAdded={() => setWithGst(true)} />
            {speechEngine() && !voiceOn && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setVoiceOn(true)} title="Keep talking: items go on the invoice as you say them"><Mic size={15} /> Voice billing</button>}
            <span className="row small muted" style={{ gap: 6 }}>
              <Info size={14} />
              {gstBlocked && org && !org.gstin && !org.compositionScheme ? <button type="button" className="link-btn" onClick={() => setAskGstin(true)}>Add your GSTIN to charge GST</button> : gstBlocked ?? (withGst ? (interState ? 'Inter-state supply → IGST' : 'Intra-state supply → CGST + SGST') : 'Totals shown without any tax')}
            </span>
          </div>
          {voiceOn && <VoiceBar items={items} autoStart onStop={() => setVoiceOn(false)} onAdd={voiceAdd} onUndo={voiceUndo} aiOn={aiOn} onAi={applyQuick} />}
          <LineItemsEditor lines={lines} onChange={setLines} defaultTier="SP1" withGst={withGst} invalidKeys={touched ? invalidLines : undefined} branchId={branchId} inclusive={withGst && billOpts.pricesIncludeTax}
            onFinish={busy ? undefined : () => setFinishAsk(true)} />
          {touched && errs.lines && <div className="field-error" style={{ marginTop: 8 }}>{errs.lines}</div>}

          <div className="grid-2 mt-24" style={{ alignItems: 'start' }}>
            <div className="stack" style={{ gap: 14 }}>
              {invFields.length > 0 && (
                <div className="trade-fields">
                  {invFields.map((x) => (
                    <Field key={x.key} label={x.label} hint={x.help} error={serverErr[`extra.${x.key}`]}>
                      <input id={`inv-extra-${x.key}`} className="input" value={invExtra[x.key] ?? ''} onChange={(e) => setInvExtra({ ...invExtra, [x.key]: e.target.value })} />
                    </Field>
                  ))}
                </div>
              )}
              <Field label="Customer notes" hint="Printed on the invoice">
                <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Thanks for your business." />
              </Field>
              <Field label="Terms and conditions" hint="Leave blank to use the default terms from Print settings">
                <textarea className="textarea" rows={3} maxLength={1500} value={docTerms} onChange={(e) => setDocTerms(e.target.value)} placeholder="Default terms" />
              </Field>
              <div className="card" style={{ padding: 14, boxShadow: 'none' }}>
                <div className="row between">
                  <div><div className="strong" style={{ color: 'var(--ink-900)' }}>Ship to a different address</div><div className="small muted">Printed next to the billing address</div></div>
                  <Toggle checked={!!shipTo} onChange={(v) => setShipTo(v ? { name: customer?.companyName || customer?.name || '', address: '', state: customer?.state ?? '', gstin: '' } : null)} />
                </div>
                {shipTo && (
                  <div className="form-grid" style={{ marginTop: 12 }}>
                    <Field label="Name"><input className="input" value={shipTo.name} maxLength={120} onChange={(e) => setShipTo({ ...shipTo, name: e.target.value })} /></Field>
                    <Field label="State"><select className="select" value={shipTo.state} onChange={(e) => setShipTo({ ...shipTo, state: e.target.value })}><option value="">Select</option>{INDIAN_STATES.map((st) => <option key={st}>{st}</option>)}</select></Field>
                    <Field label="Address" className="span-all"><textarea className="textarea" rows={2} maxLength={500} value={shipTo.address} onChange={(e) => setShipTo({ ...shipTo, address: e.target.value })} /></Field>
                    <div className="span-all">
                      <GstinField value={shipTo.gstin ?? ''} label="GSTIN of the delivery address (optional)" optionalHint="If the goods go to another registered business"
                        onChange={(g) => setShipTo((t) => (t ? { ...t, gstin: g } : t))}
                        onFill={(d) => setShipTo((t) => {
                          if (!t) return t;
                          // The name starts as the customer's; a registered delivery address gets its own name.
                          const defaultName = !t.name.trim() || t.name === (customer?.companyName || customer?.name);
                          return { ...t, name: defaultName && (d.tradeName || d.legalName) ? d.tradeName || d.legalName : t.name, address: fillEmpty(t.address, d.address), state: d.state || t.state };
                        })} />
                    </div>
                    {(() => {
                      const from = canonicalState(customer?.state ?? '');
                      const to = canonicalState(shipTo.state ?? '');
                      if (!to || !from || to === from) return null;
                      return (
                        <div className="span-all pos-ask">
                          <div style={{ fontWeight: 600, marginBottom: 2 }}>These goods are going to {to}, but the bill is to a customer in {from}.</div>
                          <div className="small muted" style={{ marginBottom: 8 }}>Who takes delivery there? This decides which tax goes on the invoice.</div>
                          <label className="pos-ask-opt">
                            <input type="radio" name="posBasis" checked={posBasis === 'ship_to'} onChange={() => setPosBasis('ship_to')} />
                            <span><strong>My customer’s own branch, godown or site in {to}.</strong><br />
                              <span className="small muted">The sale ends in {to}, so this is an inter-state supply and carries IGST.</span></span>
                          </label>
                          <label className="pos-ask-opt">
                            <input type="radio" name="posBasis" checked={posBasis === 'bill_to'} onChange={() => setPosBasis('bill_to')} />
                            <span><strong>Somebody else, because my customer asked me to send it there.</strong><br />
                              <span className="small muted">Your customer is treated as receiving it in {from}, so the tax stays CGST + SGST.</span></span>
                          </label>
                          <div className="small muted" style={{ marginTop: 6 }}>Not sure? Leave the second one. It is how this bill would have been raised before, and it is the common case.</div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
              {withGst && (
                <div className="card" style={{ padding: 14, boxShadow: 'none' }}>
                  <div className="row between">
                    <div><div className="strong" style={{ color: 'var(--ink-900)' }}>Reverse charge</div><div className="small muted">The recipient pays GST to the government (RCM)</div></div>
                    <Toggle checked={reverseCharge} onChange={setReverseCharge} />
                  </div>
                  <div className="divider" style={{ margin: '12px 0' }} />
                  <div className="row between">
                    <div><div className="strong" style={{ color: 'var(--ink-900)' }}>TCS</div><div className="small muted">Tax collected at source, if applicable</div></div>
                    <select className="select" style={{ width: 120 }} value={tcsRate} onChange={(e) => setTcsRate(Number(e.target.value))} aria-label="TCS rate">{[0, 0.1, 1, 5].map((r) => <option key={r} value={r}>{r ? `${r}%` : 'None'}</option>)}</select>
                  </div>
                </div>
              )}
            </div>
            <div className="stack" style={{ gap: 14 }}>
              <BillOptionsCard value={billOpts} withGst={withGst} onChange={(v) => { if (v.pricesIncludeTax !== billOpts.pricesIncludeTax) setLines((ls) => convertRates(ls, items, v.pricesIncludeTax)); setBillOpts(v); }} />
              <TotalsPanel lines={calc} withGst={withGst} interState={interState} tcsRate={withGst ? tcsRate : 0} options={billOpts} reverseCharge={withGst && reverseCharge}
                priced={promo.on ? { lines: priced.lines, billOff: billOpts.billDiscount?.value
                  ? computeTotals(priceBill({ lines: calc, withGst, pricesIncludeTax: withGst && billOpts.pricesIncludeTax, billDiscount: null, offers: promo.offers, skip }).lines, withGst, interState).subTotal - computeTotals(pricedBase.lines, withGst, interState).subTotal
                  : 0, summary: (
                  <div className="stack" style={{ gap: 8, margin: '6px 0' }}>
                    <OffersSummary applied={priced.applied} offers={promo.offers} skipped={skip} onSkip={(id) => setSkip((x) => [...x, id])} onUndo={(id) => setSkip((x) => x.filter((y) => y !== id))} />
                    {promo.loyaltyOn && customerId && <PointsBox settings={promo.settings} balance={pointsHave} payable={payable(pricedBase.lines, withGst)} use={usePoints.on} points={usePoints.points}
                      onChange={(on, points) => setUsePoints({ on, points })} earn={pointsEarned(promo.settings, computeTotals(priced.lines, withGst, interState).total)} />}
                  </div>
                ) } : undefined} />
            </div>
          </div>
        </div>

        <div className="card-footer doc-footer">
          <button className="btn btn-ghost" onClick={() => navigate(-1)}>Cancel</button>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {(!existing || existing.status === 'Draft') && <button className="btn btn-secondary" disabled={busy} onClick={() => save('draft')}><Save size={15} /> Save as Draft</button>}
            {(!existing || existing.status === 'Draft') && me.can('payments.write') && <button className="btn btn-secondary" disabled={busy} onClick={() => save('issue-pay')}><Wallet size={15} /> Issue &amp; record payment</button>}
            <button className="btn btn-primary" disabled={busy} onClick={() => save('issue')} title="Ctrl Enter">{busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />} {isIssued ? 'Save invoice' : 'Issue invoice'}</button>
          </div>
        </div>
      </div>
      <ConfirmModal open={finishAsk} onClose={() => setFinishAsk(false)} title="Issue this invoice now?" confirmLabel="Issue invoice" tone="primary"
        text={<>{customer ? (customer.companyName || customer.name) : 'No customer chosen yet'} · {lines.filter((l) => l.itemId).length} item{lines.filter((l) => l.itemId).length === 1 ? '' : 's'}. Press Enter again to issue, or Esc to keep editing.</>}
        onConfirm={() => { setFinishAsk(false); save('issue'); }} />
      <ConfirmModal open={!!creditPrompt} onClose={() => setCreditPrompt(null)} title="Over the credit limit" confirmLabel="Issue anyway"
        text={<>{creditPrompt?.message} Issue the invoice anyway? This is recorded in the audit log.</>}
        onConfirm={() => { const { mode: m, lic } = creditPrompt!; setCreditPrompt(null); save(m, true, lic); }} />
      {stockPrompt && <StockOverridePrompt block={stockPrompt.block} onClose={() => setStockPrompt(null)}
        onOverride={(reason) => { const { mode: m, credit, lic } = stockPrompt; setStockPrompt(null); save(m, credit, { ...lic, stockOverride: { reason } }); }} />}
      {licPrompt && <LicenseGatePrompt block={licPrompt.block} onClose={() => setLicPrompt(null)} onRetry={(c) => { const { mode: m, credit, lic } = licPrompt; setLicPrompt(null); save(m, credit, { ...lic, ...c }); }} />}
      <Modal open={quick === 'speak'} onClose={() => setQuick(null)} size="lg" title="Type or speak the bill" subtitle="Say or type the items, customer, discount and payment. AI finds your items and customer and fills the invoice for you to check.">
        {quick === 'speak' && <QuickBill context="invoice" bare onApply={(b) => { applyQuick(b); setQuick(null); }} />}
      </Modal>
      <Modal open={quick === 'file'} onClose={() => setQuick(null)} size="lg" title="Fill from a purchase order or enquiry" subtitle="Upload the customer’s PO, enquiry or a photo of their list. The customer and items are filled in; the file is kept with the invoice.">
        {quick === 'file' && <SmartUpload kind="invoice" toRows={fillRows} onApply={(k, r, f) => { void applyFill(k, r, f); setQuick(null); }} extra={docLines.extra}
          title="Choose a file" hint="PDF, photo or screenshot. You check what was read before it fills the invoice." />}
      </Modal>
      <QuickCustomerModal open={newCust} onClose={() => setNewCust(false)} defaultState={org?.state ?? ''}
        onCreated={(c) => { qc.setQueryData<Customer[]>(['customers'], (list) => (list ? [...list.filter((x) => x.id !== c.id), c] : [c])); selectCustomer(c.id, c, true); }} />
    </div>
  );
}

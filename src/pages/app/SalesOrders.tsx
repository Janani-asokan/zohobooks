import { useEffect, useMemo, useState } from 'react';
import { ExportMenu } from '@/components/ExportMenu';
import { salesDocTable } from '@/lib/docPdf';
import { PdfButton } from '@/components/PdfButton';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, ClipboardList, LayoutGrid, List, ArrowRight, FileText, Pencil, Trash2, Send, CheckCircle2, FilePen, FileSignature, XCircle, Truck, Upload } from 'lucide-react';
import { api } from '@/api/client';
import { useCustomers, useItems, useMut, useOrg, useSalesOrders, pickable } from '@/api/hooks';
import { RememberedNote, RepeatLastButton, focusFirstItem, latestFor, remembered } from '@/components/BillHelpers';
import type { SalesOrder } from '@/api/types';
import { useShopUser } from '@/context/AuthContext';
import { Badge, ConfirmModal, EmptyState, Field, Modal, PageHeader, SearchInput, Segmented } from '@/components/ui';
import { LineItemsEditor, TaxModeToggle, TotalsPanel, emptyLine, priceFor, toDraft, toInput, useCalcLines, type DraftLine } from '@/components/LineItems';
import { addDays, fmtDate, money, todayISO } from '@/lib/format';
import { isInterState } from '../../../shared/gst';
import { Hint } from '@/components/kit';
import { SmartUpload, type FillRow, type PendingFile } from '@/components/SmartUpload';
import { Attachments, attachFile } from '@/components/Attachments';
import { useDocLines } from '@/lib/docLines';
import { matchParty } from '@/lib/match';
import { uid } from '@/lib/format';
import type { ExtractResult } from '../../../shared/extract';
import { CsvImport } from '@/components/CsvImport';

/* One row per line of an order; rows sharing an order number become one order. */
const SO_TEMPLATE = 'Order no.,Order date,Valid until,Customer,Item,HSN/SAC,Quantity,Rate,GST %,Notes\r\nSO-2026-014,08/04/2026,22/04/2026,Ravi Kumar,Ceiling fan 1200mm,8414,5,1899,18,\r\nSO-2026-014,08/04/2026,22/04/2026,Ravi Kumar,Installation,995,5,250,18,\r\n';

type SalesOrderStatus = SalesOrder['status'];

const STAGES: Array<{ status: SalesOrderStatus; icon: typeof FilePen; tone: string; hint: string }> = [
  { status: 'Draft', icon: FilePen, tone: 'gray', hint: 'Being prepared' },
  { status: 'Sent', icon: Send, tone: 'blue', hint: 'Shared with customer' },
  { status: 'Accepted', icon: CheckCircle2, tone: 'green', hint: 'Ready to invoice' },
];

const COPY = {
  quote: {
    title: 'Quotes', one: 'quote', number: 'Quote #', newLabel: 'New Quote', date: 'Quote date', search: 'Search quote # or customer…',
    subtitle: 'Price a job for a customer. Accepted quotes become sales orders or invoices in one click.',
    empty: 'No quotes yet', emptyText: 'Send your customer a price before you bill them.', modalSub: 'An estimate for your customer. Nothing is reserved or billed.',
  },
  order: {
    title: 'Sales Orders', one: 'sales order', number: 'Order #', newLabel: 'New Sales Order', date: 'Order date', search: 'Search order # or customer…',
    subtitle: 'Confirmed orders waiting to be delivered and invoiced.',
    empty: 'No sales orders yet', emptyText: 'Record a confirmed order, or convert an accepted quote.', modalSub: 'A confirmed order. Stock moves when it is invoiced.',
  },
};

export default function SalesOrders({ kind = 'order' }: { kind?: 'quote' | 'order' }) {
  const [importOpen, setImportOpen] = useState(false);
  const me = useShopUser();
  const canWrite = me.can('sales.write');
  const L = COPY[kind];
  const { data: orders = [], isLoading } = useSalesOrders(kind);
  const { data: customerList = [] } = useCustomers();
  const org = useOrg().data;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<'board' | 'list'>('board');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState<{ id?: string } | null>(null);
  const [del, setDel] = useState<SalesOrder | null>(null);

  // form state
  const [customerId, setCustomerId] = useState('');
  const [date, setDate] = useState(todayISO());
  const [expiry, setExpiry] = useState(addDays(todayISO(), 30));
  const [withGst, setWithGst] = useState(true);
  const [lines, setLines] = useState<DraftLine[]>([emptyLine('SP1')]);
  const [notes, setNotes] = useState('');
  const [touched, setTouched] = useState(false);
  const customer = customerList.find((c) => c.id === customerId);
  // Last customer on this screen (quotes and orders separately), the customer's last one to repeat, finish with Enter.
  const memory = remembered<{ customerId: string }>(`corpus.last.${kind}.${me.user.id}`);
  const [fromLast, setFromLast] = useState(false);
  const [finishAsk, setFinishAsk] = useState(false);
  const allItems = useItems().data ?? [];
  const lastDoc = !modal?.id && customerId ? latestFor(orders, (o) => o.customerId === customerId && o.lines.length > 0) : undefined;
  const repeatLast = () => {
    if (!lastDoc) return;
    const again = lastDoc.lines.flatMap((l) => { const it = allItems.find((i) => i.id === l.itemId); return it ? [{ ...emptyLine('SP1'), itemId: it.id, qty: l.qty, rate: priceFor(it, 'SP1'), note: l.note }] : []; });
    if (!again.length) return;
    setLines([...again, emptyLine('SP1')]);
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('tr[data-line] input[aria-label="Quantity"]')?.select());
  };
  useEffect(() => { if (fromLast && customerList.length && !customerList.some((c) => c.id === customerId)) { setCustomerId(''); setFromLast(false); } }, [customerList, fromLast]);
  const pickCustomer = (cid: string) => {
    setCustomerId(cid);
    setFromLast(false);
    const c = customerList.find((x) => x.id === cid);
    if (c?.type === 'Business' && org?.gstin && !org.compositionScheme) setWithGst(true);
    if (cid) focusFirstItem();
  };
  const calc = useCalcLines(lines);
  const keys = [['salesOrders']];
  const createSO = useMut((b: Record<string, unknown>) => api.post<SalesOrder>('/shop/sales-orders', { ...b, kind }), keys, { success: (r) => (r.status === 'Sent' ? `${r.number} saved as sent` : `${r.number} saved as draft`) });
  const updateSO = useMut((v: { id: string; b: Record<string, unknown> }) => api.put<SalesOrder>(`/shop/sales-orders/${v.id}`, { ...v.b, kind }), keys, { success: (r) => `${r.number} updated` });
  const convertQuote = useMut((id: string) => api.post<SalesOrder>(`/shop/sales-orders/${id}/convert`, {}), keys, { success: (r) => `Sales order ${r.number} created` });
  const moveSO = useMut((v: { id: string; status: SalesOrderStatus }) => api.patch<SalesOrder>(`/shop/sales-orders/${v.id}/status`, { status: v.status }), keys, { success: (r) => `${r.number} moved to ${r.status}` });
  const removeSO = useMut((id: string) => api.del(`/shop/sales-orders/${id}`), keys, { success: `${kind === 'quote' ? 'Quote' : 'Sales order'} deleted` });

  const docLines = useDocLines(false);
  const [soFile, setSoFile] = useState<PendingFile | null>(null);
  const soRows = (r: ExtractResult): FillRow[] => {
    const c = matchParty(customerList, r.data.party);
    const who = r.data.party.companyName || r.data.party.name;
    return [
      { key: 'customer', label: 'Customer', value: c ? c.companyName || c.name : who ? `${who} (not found)` : null, display: c ? `${c.companyName || c.name} · matched` : who ? `${who}\nNot in your customers. Add them first, or pick one.` : undefined, current: customer ? customer.companyName || customer.name : '' },
      { key: 'ref', label: 'Their reference (added to notes)', value: r.data.documentNumber, current: notes },
      { key: 'expiry', label: kind === 'quote' ? 'Valid till' : 'Deliver by', value: r.data.dueDate && r.data.dueDate >= todayISO() ? r.data.dueDate : null, display: r.data.dueDate ? fmtDate(r.data.dueDate) : undefined, current: fmtDate(expiry) },
      { key: 'lines', label: 'Item lines', value: docLines.count(r) || null, display: `${docLines.count(r)} line${docLines.count(r) === 1 ? '' : 's'} (see below)` },
    ];
  };
  const applySo = async (keys: Set<string>, r: ExtractResult, file: PendingFile) => {
    const c = keys.has('customer') ? matchParty(customerList, r.data.party) : null;
    if (c) setCustomerId(c.id);
    const tier = 'SP1' as const; // one selling price for every customer
    if (keys.has('expiry') && r.data.dueDate && r.data.dueDate >= todayISO()) setExpiry(r.data.dueDate);
    if (keys.has('ref') && r.data.documentNumber) setNotes((n) => [n, `Your ref: ${r.data.documentNumber}`].filter(Boolean).join('\n'));
    if (keys.has('lines')) {
      const { lines: got } = await docLines.resolve(r);
      if (got.length) setLines(got.map((x) => ({ key: uid('ln_'), itemId: x.item.id, qty: x.qty, tier, rate: x.rate ?? (tier === 'SP1' ? x.item.sp1 : tier === 'SP2' ? x.item.sp2 : x.item.sp3), discount: x.discount })));
    }
    setSoFile(file);
  };

  const open = (so?: SalesOrder) => {
    setSoFile(null);
    const last = so ? null : memory.read();
    // The list may still be loading when the form opens: keep the remembered customer, checked again below once it loads.
    const lastOk = !!last?.customerId && (!customerList.length || customerList.some((c) => c.id === last.customerId));
    setCustomerId(so?.customerId ?? (lastOk ? last!.customerId : ''));
    setFromLast(!so && lastOk);
    setDate(so?.date ?? todayISO());
    setExpiry(so?.expiryDate ?? addDays(todayISO(), 30));
    setWithGst(so?.withGst ?? true);
    setLines(so ? so.lines.map(toDraft) : [emptyLine('SP1')]);
    setNotes(so?.notes ?? '');
    setTouched(false);
    setModal({ id: so?.id });
  };
  useEffect(() => {
    if (params.get('new')) {
      open();
      // "Take order" from a field visit pre-picks the customer.
      const cust = params.get('customer');
      if (cust) { setCustomerId(cust); setFromLast(false); }
      params.delete('new');
      params.delete('customer');
      setParams(params, { replace: true });
    }
  }, []);

  const filled = lines.filter((l) => l.itemId);
  const errs = { customer: !customerId ? 'Select a customer' : '', lines: filled.length === 0 ? 'Add at least one item' : '' };

  const save = (status: SalesOrderStatus) => {
    setTouched(true);
    if (errs.customer || errs.lines) return;
    const b = { customerId, date, expiryDate: expiry, withGst, lines: toInput(lines), notes, status };
    memory.save({ customerId });
    if (modal?.id) updateSO.mutate({ id: modal.id, b }, { onSuccess: () => setModal(null) });
    else createSO.mutate(b, { onSuccess: (so) => { setModal(null); if (soFile) void attachFile('sales_order', so.id, soFile.file.name, soFile.dataUrl).catch(() => undefined); } });
  };

  const move = (so: SalesOrder, status: SalesOrderStatus) => moveSO.mutate({ id: so.id, status });

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return orders
      .map((so) => ({ so, c: customerList.find((c) => c.id === so.customerId), total: so.total, invoiced: !!so.invoiceId || !!so.orderId }))
      .filter((r) => !s || [r.so.number, r.c?.name ?? '', r.c?.companyName ?? ''].some((v) => v.toLowerCase().includes(s)));
  }, [orders, customerList, q]);

  const card = (r: (typeof rows)[number]) => {
    const idx = STAGES.findIndex((s) => s.status === r.so.status);
    return (
      <div key={r.so.id} className="card" style={{ padding: 14, boxShadow: 'var(--shadow-xs)' }}>
        <div className="row between">
          <span className="strong" style={{ color: 'var(--brand-600)', fontWeight: 600 }}>{r.so.number}</span>
          <span className="small muted">{fmtDate(r.so.date)}</span>
        </div>
        <div style={{ fontWeight: 600, color: 'var(--ink-900)', marginTop: 6 }}>{r.c?.companyName || r.c?.name}</div>
        <div className="small muted">{r.so.lines.length} item{r.so.lines.length > 1 ? 's' : ''} · {kind === 'quote' ? 'valid till' : 'deliver by'} {fmtDate(r.so.expiryDate)}{r.so.sourceNumber ? ` · from ${r.so.sourceNumber}` : ''}</div>
        <div className="row between" style={{ marginTop: 10 }}>
          <span style={{ fontWeight: 600, fontSize: 16, color: 'var(--ink-900)' }}>{money(r.total)}</span>
          {r.so.withGst ? <Badge tone="green" plain>GST</Badge> : <Badge tone="amber" plain>Net</Badge>}
        </div>
        <div className="row" style={{ marginTop: 12, gap: 6, borderTop: '1px solid var(--ink-150)', paddingTop: 10 }}>
          {canWrite && !r.invoiced && <button className="icon-btn sm" title="Edit" onClick={() => open(r.so)}><Pencil size={14} /></button>}
          {canWrite && !r.invoiced && <button className="icon-btn sm danger" title="Delete" onClick={() => setDel(r.so)}><Trash2 size={14} /></button>}
          <PdfButton iconOnly table={() => salesDocTable(r.so, r.c?.companyName || r.c?.name || 'Customer')} />
          <span style={{ marginLeft: 'auto' }} />
          {!canWrite ? null : idx < STAGES.length - 1 ? (
            <button className="btn btn-secondary btn-sm" onClick={() => move(r.so, STAGES[idx + 1]!.status)}>
              Mark {STAGES[idx + 1]!.status} <ArrowRight size={13} />
            </button>
          ) : r.so.invoiceId ? (
            <Link to={`/app/sales/invoices/${r.so.invoiceId}`}><Badge tone="green" plain>Invoiced →</Badge></Link>
          ) : r.so.orderId ? (
            <Link to="/app/sales/orders"><Badge tone="green" plain>Ordered →</Badge></Link>
          ) : (
            <div className="row" style={{ gap: 6 }}>
              {kind === 'quote' && <button className="btn btn-secondary btn-sm" disabled={convertQuote.isPending} onClick={() => convertQuote.mutate(r.so.id)}><FileSignature size={13} /> To order</button>}
              {kind === 'order' && <button className="btn btn-secondary btn-sm" title="Make a delivery challan with these items" onClick={() => navigate(`/app/sales/challans?fromSO=${r.so.id}`)}><Truck size={13} /> Challan</button>}
              <button className="btn btn-primary btn-sm" onClick={() => navigate(`/app/sales/invoices/new?fromSO=${r.so.id}`)}>
                <FileText size={13} /> {kind === 'quote' ? 'To invoice' : 'Convert to invoice'}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="page">
      <PageHeader
        title={L.title}
        crumbs={<>Sales <span>/</span> {L.title}</>}
        subtitle={L.subtitle}
        actions={<>{canWrite && <button className="btn btn-secondary" onClick={() => setImportOpen(true)}><Upload size={15} /> Import</button>}<ExportMenu disabled={!rows.length} table={() => ({
          title: L.title, subtitle: `${rows.length} ${L.title.toLowerCase()}`, filename: L.title.toLowerCase().replace(/\s+/g, '-'),
          columns: [{ label: 'Date' }, { label: 'Number' }, { label: 'Customer' }, { label: kind === 'quote' ? 'Valid till' : 'Deliver by' }, { label: 'Status' }, { label: 'Items' }, { label: 'Total', money: true }],
          rows: rows.map((r) => ({ cells: [fmtDate(r.so.date), r.so.number, r.c?.companyName || r.c?.name || '', fmtDate(r.so.expiryDate), r.so.status, String(r.so.lines.length), r.total] })),
        })} />{canWrite && <button className="btn btn-primary" onClick={() => open()}><Plus size={16} /> {L.newLabel}</button>}</>}
      />
      {kind === 'quote' && (
        <Hint id="quotes" title="Quote, order, invoice">
          <p>When the customer accepts, turn the quote into a <strong>sales order</strong> to track delivery, or straight into an <strong>invoice</strong>. Lines, prices and notes carry over; nothing is typed twice. Neither quotes nor orders move stock.</p>
        </Hint>
      )}

      <div className="row between" style={{ marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
        <SearchInput value={q} onChange={setQ} placeholder={L.search} />
        <Segmented value={view} onChange={setView} options={[{ value: 'board', label: 'Pipeline', icon: LayoutGrid }, { value: 'list', label: 'List', icon: List }]} />
      </div>

      {isLoading ? <div className="skeleton" style={{ height: 240 }} /> : orders.length === 0 ? (
        <div className="card">
          <EmptyState icon={ClipboardList} title={L.empty} text={L.emptyText} action={canWrite && <button className="btn btn-primary" onClick={() => open()}><Plus size={15} /> {L.newLabel}</button>} />
        </div>
      ) : view === 'board' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
          {STAGES.map((st) => {
            const list = rows.filter((r) => r.so.status === st.status);
            return (
              <div key={st.status} style={{ background: 'var(--ink-100)', borderRadius: 'var(--radius)', padding: 12, minHeight: 200 }}>
                <div className="row between" style={{ padding: '2px 4px 12px' }}>
                  <div className="row" style={{ gap: 8 }}>
                    <span className={`stat-icon tone-${st.tone === 'gray' ? 'blue' : st.tone}`} style={{ width: 28, height: 28, borderRadius: 8 }}><st.icon size={14} /></span>
                    <div>
                      <div style={{ fontWeight: 600, color: 'var(--ink-900)' }}>{st.status} <span className="chip" style={{ marginLeft: 4 }}>{list.length}</span></div>
                      <div className="small muted">{st.hint}</div>
                    </div>
                  </div>
                  <span className="small strong">{money(list.reduce((s, r) => s + r.total, 0))}</span>
                </div>
                <div className="stack" style={{ gap: 10 }}>
                  {list.map(card)}
                  {list.length === 0 && <div className="small muted" style={{ textAlign: 'center', padding: 24, border: '1.5px dashed var(--ink-300)', borderRadius: 8 }}>Nothing here</div>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th><th>{L.number}</th><th>Customer</th><th>Status</th><th>{kind === 'quote' ? 'Valid till' : 'Deliver by'}</th><th className="num">Amount</th><th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.so.id}>
                    <td>{fmtDate(r.so.date)}</td>
                    <td className="strong" style={{ color: 'var(--brand-600)' }}>{r.so.number}</td>
                    <td>{r.c?.companyName || r.c?.name}</td>
                    <td>
                      <select className="select" style={{ height: 32, width: 130 }} value={r.so.status} disabled={!canWrite || r.invoiced} onChange={(e) => move(r.so, e.target.value as SalesOrderStatus)}>
                        {STAGES.map((s) => <option key={s.status}>{s.status}</option>)}
                        {kind === 'quote' && <option>Declined</option>}
                      </select>
                    </td>
                    <td className="muted">{fmtDate(r.so.expiryDate)}</td>
                    <td className="num strong">{money(r.total)}</td>
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>
                      {canWrite && !r.invoiced && <button className="icon-btn" title="Edit" onClick={() => open(r.so)}><Pencil size={15} /></button>}
                      {canWrite && kind === 'quote' && r.so.status === 'Accepted' && !r.invoiced && <button className="icon-btn" title="Convert to sales order" onClick={() => convertQuote.mutate(r.so.id)}><FileSignature size={15} /></button>}
                      {canWrite && r.so.status === 'Accepted' && !r.invoiced && <button className="icon-btn" title="Convert to invoice" onClick={() => navigate(`/app/sales/invoices/new?fromSO=${r.so.id}`)}><FileText size={15} /></button>}
                      {canWrite && kind === 'order' && !r.invoiced && <button className="icon-btn" title="Delivery challan" onClick={() => navigate(`/app/sales/challans?fromSO=${r.so.id}`)}><Truck size={15} /></button>}
                      {canWrite && kind === 'quote' && r.so.status === 'Sent' && <button className="icon-btn" title="Mark declined" onClick={() => move(r.so, 'Declined')}><XCircle size={15} /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        size="xl"
        title={modal?.id ? `Edit ${L.one}` : `New ${L.one}`}
        subtitle={L.modalSub}
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setModal(null)}>Cancel</button>
            <button className="btn btn-secondary" disabled={createSO.isPending || updateSO.isPending} onClick={() => save('Draft')}>Save as Draft</button>
            <button className="btn btn-primary" disabled={createSO.isPending || updateSO.isPending} onClick={() => save('Sent')}><Send size={15} /> Save &amp; mark Sent</button>
          </>
        }
      >
        {!modal?.id ? (
          <div style={{ marginBottom: 16 }}>
            <SmartUpload kind="order" toRows={soRows} onApply={(k, r, f) => void applySo(k, r, f)} extra={docLines.extra}
              title="Fill from an enquiry or purchase order" hint="Upload what the customer sent: an enquiry, their PO, or a photo of a handwritten list." />
            {soFile && <div className="small muted" style={{ marginTop: 6 }}>{soFile.file.name} will be kept with this {L.one}.</div>}
          </div>
        ) : (
          <div style={{ marginBottom: 16 }}><Attachments entity="sales_order" entityId={modal.id} canWrite={canWrite} title="Files" /></div>
        )}
        <div className="form-grid cols-3">
          <Field label="Customer" required error={touched ? errs.customer : ''}>
            <select className={`select ${touched && errs.customer ? 'invalid' : ''}`} value={customerId} onChange={(e) => pickCustomer(e.target.value)} aria-label="Customer">
              <option value="">Select customer…</option>
              {pickable(customerList, customerId).map((c) => <option key={c.id} value={c.id}>{c.companyName || c.name} · {c.customId}</option>)}
            </select>
            {fromLast && customer && <RememberedNote what="customer" onChange={() => { setCustomerId(''); setFromLast(false); document.querySelector<HTMLSelectElement>('select[aria-label="Customer"]')?.focus(); }} />}
            {lastDoc && lines.every((l) => !l.itemId) && <RepeatLastButton doc={lastDoc} label={kind === 'quote' ? 'Repeat last quote' : 'Repeat last order'} onClick={repeatLast} />}
          </Field>
          <Field label={L.date}><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={kind === 'quote' ? 'Valid till' : 'Deliver by'}><input className="input" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>
        </div>
        <div style={{ margin: '18px 0 14px' }}>
          <TaxModeToggle withGst={withGst} onChange={setWithGst} disabled={org?.compositionScheme ? 'Composition scheme' : org && !org.gstin ? 'Add GSTIN in Organization profile' : undefined} gstinMissing={!!org && !org.gstin && !org.compositionScheme} />
        </div>
        <LineItemsEditor lines={lines} onChange={setLines} defaultTier="SP1" withGst={withGst} onFinish={() => setFinishAsk(true)} />
        {touched && errs.lines && <div className="field-error" style={{ marginTop: 8 }}>{errs.lines}</div>}
        <div className="grid-2 mt-16" style={{ alignItems: 'start' }}>
          <Field label="Notes"><textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <TotalsPanel lines={calc} withGst={withGst} interState={!!org && !!customer && isInterState(org.state, customer.state || org.state)} />
        </div>
      </Modal>

      <ConfirmModal open={finishAsk} onClose={() => setFinishAsk(false)} tone="primary" title={`Save this ${L.one} now?`} confirmLabel="Save & mark Sent"
        text={<>{customer ? customer.companyName || customer.name : 'No customer chosen yet'} · {lines.filter((l) => l.itemId).length} item{lines.filter((l) => l.itemId).length === 1 ? '' : 's'}. Press Enter again to save, or Esc to keep editing.</>}
        onConfirm={() => save('Sent')} />
      <ConfirmModal
        open={!!del}
        onClose={() => setDel(null)}
        title={`Delete ${L.one}?`}
        text={`${del?.number} will be permanently removed.`}
        onConfirm={() => removeSO.mutate(del!.id)}
      />
      <CsvImport kind="sales_orders" open={importOpen} onClose={() => setImportOpen(false)} endpoint="/shop/sales-orders/import" title="Import sales orders" template={SO_TEMPLATE} invalidate={['salesOrders', 'items']} />
    </div>
  );
}

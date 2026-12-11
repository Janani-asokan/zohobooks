import { SendSmsDialog, useSmsStatus } from '@/components/SendSms';
import { PendingStrip } from '@/components/PendingStrip';
import { PUBLIC_ORIGIN } from '@/lib/platform';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Pencil, Printer, Wallet, Trash2, FileX, Share2, MessageCircle, Mail, Link2, Bell, FileJson, Truck, Ban, Send, Receipt, Undo2, Loader2, Download, ExternalLink, BadgeCheck, Sparkles, Copy, Check, FileSpreadsheet, Sheet, MessageSquareText } from 'lucide-react';
import { api, download, fieldErrors } from '@/api/client';
import { SALES_KEYS, useBankAccounts, useBranches, useInvoice, useMut, useOrg, usePrintSettings } from '@/api/hooks';
import { billPrint, billPrintName, sameBill, shopBill, preparePrint, printInvoice, printRoute, setBillPrinter, type BillPrinter, type PrintPaper, type Roll } from '@/lib/printInvoice';
import { withPrintDefaults } from '../../../shared/printSettings';
import { waDigits, waLink as waShare } from '../../../shared/support';
import type { InvoiceDetail, Organization } from '@/api/types';
import { downloadInvoicePdf, exportCsv, exportXlsx, lastPdfFailure, type ReportTable } from '@/lib/report';
import { SendReport } from '@/components/ExportMenu';
import { useShopUser } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { ConfirmModal, EmptyState, Field, Modal, Segmented } from '@/components/ui';
import { StatusBadge } from '@/components/StatusBadge';
import { TaxInvoice, printOrgFrom, type PrintBundle } from '@/components/TaxInvoice';
import { Attachments } from '@/components/Attachments';
import { Menu } from '@/components/Menu';
import { fmtDate, money, todayISO } from '@/lib/format';
import { useQuery } from '@tanstack/react-query';
import { useAiEnabled, useAiStatus } from '@/components/Assistant';

const shareUrl = (token: string) => `${PUBLIC_ORIGIN}/share/${token}`;

export function whatsappText(inv: InvoiceDetail, org: Pick<Organization, 'companyName' | 'upiId'>, reminder = false) {
  const who = inv.customer.companyName || inv.customer.name;
  const link = inv.publicToken ? shareUrl(inv.publicToken) : '';
  const lines = reminder
    ? [`Dear ${who},`, `This is a gentle reminder that invoice ${inv.number} dated ${fmtDate(inv.date)} has ${money(inv.balance)} due${inv.paymentStatus === 'Overdue' ? ` (was due on ${fmtDate(inv.dueDate)})` : ` by ${fmtDate(inv.dueDate)}`}.`]
    : [`Dear ${who},`, `Thank you for your business! Here is invoice ${inv.number} for ${money(inv.total)}.`];
  if (link) lines.push(`View / download: ${link}`);
  if (org.upiId && inv.balance > 0) lines.push(`Pay by UPI: ${org.upiId}`);
  lines.push(`— ${org.companyName}`);
  return lines.join('\n');
}

/**
 * The WhatsApp link for a customer's phone. waDigits understands a plain 10-digit mobile, one written with +91, 0 or
 * spaces, and a number from another country; anything it can't read gives '' and we return '' here, so the caller
 * hides the button instead of opening WhatsApp on an empty chooser, which is what used to happen.
 */
export const waLink = (phone: string, text: string) => {
  const digits = waDigits(phone ?? '');
  return digits ? waShare(digits, text) : '';
};

export default function InvoiceView() {
  const { id } = useParams();
  const me = useShopUser();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const q = useInvoice(id);
  const org = useOrg().data;
  const printCfg = withPrintDefaults(usePrintSettings().data);
  const bundle = useQuery({ queryKey: ['invoice', id, 'print'], enabled: !!id, queryFn: () => api.get<PrintBundle>(`/shop/invoices/${id}/print-data`) });
  const branches = useBranches().data ?? [];
  const accounts = useBankAccounts().data ?? [];
  const inv = q.data;

  const [payOpen, setPayOpen] = useState(false);
  const [pay, setPay] = useState({ amount: '', tdsAmount: '', mode: 'UPI' as 'Cash' | 'UPI' | 'Card' | 'Bank Transfer' | 'Cheque', reference: '', date: todayISO(), accountId: '' });
  const [payErr, setPayErr] = useState<Record<string, string>>({});
  const [cnOpen, setCnOpen] = useState(false);
  const [cnReason, setCnReason] = useState<'Sales return' | 'Post-sale discount' | 'Deficiency in service' | 'Correction in invoice' | 'Other'>('Sales return');
  const [cnQty, setCnQty] = useState<Record<string, string>>({});
  const [cnRestock, setCnRestock] = useState(true);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [delOpen, setDelOpen] = useState(false);
  const [delPayment, setDelPayment] = useState<string | null>(null);
  const [ewbOpen, setEwbOpen] = useState(false);
  const [ewb, setEwb] = useState({ distanceKm: '', vehicleNo: '', transporterName: '', transporterId: '' });
  const [ewbErr, setEwbErr] = useState('');
  const [mailOpen, setMailOpen] = useState(false);
  const [mail, setMail] = useState({ to: '', cc: '', message: '' });
  const [refsOpen, setRefsOpen] = useState(false);
  const [refs, setRefs] = useState({ irn: '', ackNo: '', ackDate: '', signedQr: '', ewayBillNo: '', ewayDate: '', vehicleNo: '' });
  const [refsErr, setRefsErr] = useState<Record<string, string>>({});
  const [pdfBusy, setPdfBusy] = useState(false);

  const keys = SALES_KEYS;
  // Bills by SMS (MSG91), when it is switched on for the platform.
  const smsOn = useSmsStatus().data?.on ?? false;
  const [smsOpen, setSmsOpen] = useState(false);
  const payMut = useMut((b: Record<string, unknown>) => api.post(`/shop/invoices/${id}/payments`, b), keys, { silentError: true });
  const delPay = useMut((pid: string) => api.del(`/shop/payments/${pid}`), keys, { success: 'Payment removed' });
  const renewLink = useMut(() => api.post<{ publicToken: string }>(`/shop/invoices/${id}/share-link/renew`, {}), keys, { success: 'Old link turned off. A new link is ready to share.' });
  const cnMut = useMut((b: Record<string, unknown>) => api.post<{ number: string }>('/shop/credit-notes', b), keys, { success: (r) => `Credit note ${r.number} created` });
  const cancelMut = useMut((reason: string) => api.post(`/shop/invoices/${id}/cancel`, { reason }), keys, { success: 'Invoice cancelled — stock restored' });
  const delMut = useMut(() => api.del(`/shop/invoices/${id}`), keys, { success: 'Draft deleted' });
  const issueMut = useMut((b: Record<string, unknown>) => api.put(`/shop/invoices/${id}`, b), keys, { success: 'Invoice issued' });
  const [sendXl, setSendXl] = useState(false);
  const mailMut = useMut((b: typeof mail) => api.post<{ status: string; detail: string }>(`/shop/invoices/${id}/email`, b), [['invoice']], { silentError: true });
  const refsMut = useMut((b: typeof refs) => api.put(`/shop/invoices/${id}/gst-refs`, b), keys, { silentError: true });
  const aiOn = useAiEnabled();
  const aiKnown = useAiStatus();
  const [aiRemind, setAiRemind] = useState(false);
  // "Send reminder" from the dashboard plan lands here with ?remind=1.
  useEffect(() => {
    if (!inv || aiKnown === undefined || !params.get('remind')) return;
    params.delete('remind'); setParams(params, { replace: true });
    if (inv.status !== 'Issued' || inv.balance <= 0) return;
    if (aiKnown) setAiRemind(true); else toast('info', 'Send a reminder', 'Use Share → WhatsApp payment reminder.');
  }, [inv?.id, aiKnown]);
  const remind = useMut((channel: 'email' | 'whatsapp') => api.post<{ status: string; detail: string }>(`/shop/invoices/${id}/reminders`, { channel }), [['invoice']], {});

  useEffect(() => {
    if (!inv) return;
    if (params.get('pay') && inv.status === 'Issued' && inv.balance > 0) { openPay(); params.delete('pay'); setParams(params, { replace: true }); }
    if (params.get('print')) { params.delete('print'); setParams(params, { replace: true }); const b = billPrint(printCfg.invoice.printAs); doPrint(b.paper, b.roll); }
  }, [inv?.id]);

  if (q.isError) return <div className="page"><div className="card"><EmptyState icon={FileX} title="Invoice not found" text={q.error.message} action={<Link to="/app/sales/invoices" className="btn btn-primary">Back to invoices</Link>} /></div></div>;
  if (!inv || !org) return <div className="page"><div className="skeleton" style={{ height: 600 }} /></div>;

  function doPrint(paper: PrintPaper, roll?: Roll) {
    printInvoice(id!, paper, roll).catch((e) => toast('error', 'Could not print', e.message));
  }
  // Opening the menu starts loading the two likeliest prints, so the click prints straight away.
  const warmPrint = () => { preparePrint(id!, printCfg.invoice.paper); preparePrint(id!, 'thermal', printCfg.thermal.paper); };
  const rolls: Roll[] = printCfg.thermal.paper === '2in' ? ['2in', '3in'] : ['3in', '2in'];
  const downloadPdf = (paper: PrintPaper = 'a4') => {
    setPdfBusy(true);
    downloadInvoicePdf(id!, `${inv?.number ?? 'draft-invoice'}.pdf`, paper)
      .then((how) => how === 'print' ? toast('info', 'Print window opened (the server could not make the PDF)', `Choose “Save as PDF” to keep a copy. Reason: ${lastPdfFailure}`) : toast('success', 'PDF downloaded'))
      .catch((e) => toast('error', 'PDF not ready', e.message))
      .finally(() => setPdfBusy(false));
  };
  const openPay = () => { setPay({ amount: String(inv.balance), tdsAmount: '', mode: 'UPI', reference: '', date: todayISO(), accountId: '' }); setPayErr({}); setPayOpen(true); };
  const savePay = () => {
    const amount = Number(pay.amount);
    const tds = Number(pay.tdsAmount || 0);
    if (!(amount > 0)) return setPayErr({ amount: 'Enter the amount received' });
    if (amount + tds > inv.balance + 0.009) return setPayErr({ amount: `More than the balance due (${money(inv.balance)})` });
    payMut.mutate({ amount, tdsAmount: tds, mode: pay.mode, reference: pay.reference, date: pay.date, accountId: pay.accountId || null }, {
      onSuccess: (r) => { setPayOpen(false); if (!(r as { offline?: boolean } | null)?.offline) toast('success', 'Payment recorded', `${money(amount)} via ${pay.mode}`); },
      onError: (e) => { setPayErr(fieldErrors(e)); toast('error', e.message); },
    });
  };

  const credited = new Map<string, number>();
  for (const cn of inv.creditNotes) for (const l of cn.lines) credited.set(l.lineId, (credited.get(l.lineId) ?? 0) + l.qty);
  const saveCn = () => {
    const lines = inv.lines.map((l) => ({ lineId: l.id, qty: Number(cnQty[l.id] || 0) })).filter((l) => l.qty > 0);
    if (!lines.length) return toast('error', 'Enter a quantity for at least one line');
    cnMut.mutate({ invoiceId: inv.id, date: todayISO(), reason: cnReason, restock: cnRestock, lines }, { onSuccess: () => setCnOpen(false) });
  };

  const branchRow = branches.find((b) => b.id === inv.branchId);
  const branchInfo = branchRow ? { name: branchRow.name, address: branchRow.address, phone: branchRow.phone } : null;
  const canSell = me.can('sales.write');
  const editable = canSell && (inv.status === 'Draft' || (inv.status === 'Issued' && inv.amountPaid === 0 && inv.amountCredited === 0));
  const hasGoods = inv.lines.some((l) => l.type === 'Goods');
  const phone = inv.customer.phone;

  return (
    <div className="page" style={{ maxWidth: 1240 }}>
      {inv.status === 'Issued' && <SendSmsDialog invoiceId={inv.id} number={inv.number ?? ''} phone={inv.customer.phone} open={smsOpen} onClose={() => setSmsOpen(false)} />}
      <PendingStrip what={['change to this invoice', 'changes to this invoice']} match={(e) => e.url.includes(inv.id)} />
      <div className="row between no-print" style={{ marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
        <div className="row">
          <button className="icon-btn" onClick={() => navigate('/app/sales/invoices')} aria-label="Back"><ArrowLeft size={18} /></button>
          <div>
            <div className="row" style={{ gap: 10 }}>
              <h1 style={{ fontSize: 20, fontWeight: 600 }}>{inv.number ?? 'Draft invoice'}</h1>
              <StatusBadge status={inv.paymentStatus} />
              {inv.source !== 'app' && <span className="chip">{inv.source === 'pos' ? 'POS' : 'Recurring'}</span>}
              {inv.madeOfflineAt && <span className="chip" title="Billed at the counter without internet; saved when the connection came back">Made offline · {new Date(inv.madeOfflineAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
            </div>
            <div className="small muted">{inv.customer.companyName || inv.customer.name} · {money(inv.total)}{inv.balance > 0 && inv.status === 'Issued' ? ` · ${money(inv.balance)} due` : ''}</div>
          </div>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {inv.status === 'Draft' && canSell && (
            <button className="btn btn-primary" disabled={issueMut.isPending} onClick={() => issueMut.mutate({ customerId: inv.customerId, date: inv.date, dueDate: inv.dueDate, branchId: inv.branchId, lines: inv.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, tier: l.tier, rate: l.rate, discount: l.discount, ...(l.serials?.length ? { serials: l.serials } : {}), ...(l.note ? { note: l.note } : {}) })), withGst: inv.withGst, reverseCharge: inv.reverseCharge, tcsRate: inv.tcsRate, notes: inv.notes, issue: true })}>
              <Send size={15} /> Issue invoice
            </button>
          )}
          {editable && <Link to={`/app/sales/invoices/${inv.id}/edit`} className="btn btn-secondary"><Pencil size={15} /> Edit</Link>}
          {inv.status === 'Issued' && inv.balance > 0 && me.can('payments.write') && <button className="btn btn-primary" onClick={openPay}><Wallet size={15} /> Record payment</button>}
          {inv.status === 'Issued' && (
            <Menu label="Share" icon={Share2}>
              {(close) => (
                <>
                  {waLink(phone, '') && <a className="dropdown-item" href={waLink(phone, whatsappText(inv, org))} target="_blank" rel="noreferrer" onClick={close}><MessageCircle size={16} /> Send on WhatsApp</a>}
                  {smsOn && canSell && <button type="button" className="dropdown-item" onClick={() => { close(); setSmsOpen(true); }}><MessageSquareText size={16} /> Send SMS</button>}
                  {inv.balance > 0 && waLink(phone, '') && (
                    <a className="dropdown-item" href={waLink(phone, whatsappText(inv, org, true))} target="_blank" rel="noreferrer" onClick={() => { close(); remind.mutate('whatsapp'); }}><Bell size={16} /> WhatsApp payment reminder</a>
                  )}
                  {inv.balance > 0 && aiOn && (canSell || me.can('payments.write')) && <button className="dropdown-item" onClick={() => { close(); setAiRemind(true); }}><Sparkles size={16} /> Write a reminder with AI</button>}
                  {canSell && <button className="dropdown-item" onClick={() => { close(); setMail({ to: inv.customer.email, cc: '', message: '' }); setMailOpen(true); }}><Mail size={16} /> Email invoice with PDF</button>}
                  {me.can('reports.read') && <button className="dropdown-item" onClick={() => { close(); setSendXl(true); }}><FileSpreadsheet size={16} /> Email as Excel or CSV</button>}
                  <a className="dropdown-item" href={`mailto:${inv.customer.email}?subject=${encodeURIComponent(`Invoice ${inv.number} from ${org.companyName}`)}&body=${encodeURIComponent(whatsappText(inv, org))}`} onClick={close}><ExternalLink size={16} /> Email from my mail app</a>
                  {inv.balance > 0 && canSell && (
                    <button className="dropdown-item" onClick={() => { close(); remind.mutate('email', { onSuccess: (r) => toast(r.status === 'sent' ? 'success' : 'info', r.status === 'sent' ? 'Reminder emailed' : 'Reminder not emailed', r.detail) }); }}><Send size={16} /> Email reminder (from server)</button>
                  )}
                  <div className="dropdown-sep" />
                  <button className="dropdown-item" onClick={() => { close(); navigator.clipboard?.writeText(shareUrl(inv.publicToken!)); toast('success', 'Link copied', 'Anyone with the link can view this invoice.'); }}><Link2 size={16} /> Copy public link</button>
                  {canSell && <button className="dropdown-item" onClick={() => { close(); if (window.confirm('Turn off the current link? Anyone who has it will no longer be able to open this invoice. A new link is made for you to share.')) renewLink.mutate(undefined); }}><Link2 size={16} /> Turn off link and make a new one</button>}
                </>
              )}
            </Menu>
          )}
          <Menu label="Print" icon={Printer} onOpen={warmPrint}>
            {(close) => (
              <>
                <button className="dropdown-item" onClick={() => { close(); doPrint('a4'); }}><Printer size={16} /> Print A4</button>
                <button className="dropdown-item" onClick={() => { close(); doPrint('a5'); }}><Printer size={16} /> Print A5</button>
                {rolls.map((r) => (
                  <button key={r} className="dropdown-item" onClick={() => { close(); doPrint('thermal', r); }}><Receipt size={16} /> Print receipt {r === '2in' ? '58mm (2″)' : '80mm (3″)'}</button>
                ))}
                <div className="dropdown-sep" />
                <div className="dropdown-label small muted" style={{ padding: '4px 12px' }}>Print buttons on this computer print:</div>
                {([{ paper: 'a4' }, { paper: 'a5' }, { paper: 'thermal', roll: '2in' }, { paper: 'thermal', roll: '3in' }] as BillPrinter[]).map((b) => {
                  const on = sameBill(billPrint(printCfg.invoice.printAs), b);
                  const shop = sameBill(shopBill(printCfg.invoice.printAs), b);
                  return <button key={billPrintName(b)} className="dropdown-item" role="menuitemradio" aria-checked={on} onClick={() => { close(); setBillPrinter(shop ? null : b); toast('success', `Print buttons on this computer now print ${billPrintName(b)}`); }}>
                    <Check size={16} style={{ visibility: on ? 'visible' : 'hidden' }} /> {billPrintName(b)}{shop ? ' (shop default)' : ''}
                  </button>;
                })}
                <div className="dropdown-sep" />
                <button className="dropdown-item" disabled={pdfBusy} onClick={() => { close(); downloadPdf(printCfg.invoice.paper); }}><Download size={16} /> Download PDF</button>
                <button className="dropdown-item" onClick={() => { close(); exportXlsx(invoiceTable(inv)); }}><FileSpreadsheet size={16} /> Download Excel</button>
                <button className="dropdown-item" onClick={() => { close(); exportCsv(invoiceTable(inv)); }}><Sheet size={16} /> Download CSV</button>
                <Link className="dropdown-item" to={printRoute(inv.id, printCfg.invoice.paper)} onClick={close}><ExternalLink size={16} /> Open print view</Link>
                {me.can('admin') && <><div className="dropdown-sep" /><button className="dropdown-item" onClick={() => { close(); navigate('/app/print-settings'); }}><Pencil size={16} /> Invoice layout settings</button></>}
              </>
            )}
          </Menu>
          {(inv.status === 'Issued' || inv.status === 'Draft') && (
            <Menu label="More" icon={Receipt}>
              {(close) => (
                <>
                  {inv.status === 'Issued' && canSell && <button className="dropdown-item" onClick={() => { close(); setCnQty({}); setCnRestock(true); setCnOpen(true); }}><Undo2 size={16} /> Create credit note</button>}
                  {inv.status === 'Issued' && inv.customer.gstin && <button className="dropdown-item" onClick={() => { close(); download(`/shop/invoices/${inv.id}/einvoice.json`, `einvoice-${inv.number}.json`).then(() => toast('success', 'E-invoice JSON downloaded', 'Upload it on the IRP portal (einvoice1.gst.gov.in).')).catch((e) => toast('error', e.message)); }}><FileJson size={16} /> E-invoice JSON</button>}
                  {inv.status === 'Issued' && hasGoods && <button className="dropdown-item" onClick={() => { close(); setEwbErr(''); setEwbOpen(true); }}><Truck size={16} /> E-way bill JSON</button>}
                  {inv.status === 'Issued' && canSell && <button className="dropdown-item" onClick={() => { close(); setRefs({ irn: inv.einvoice?.irn ?? '', ackNo: inv.einvoice?.ackNo ?? '', ackDate: inv.einvoice?.ackDate ?? '', signedQr: inv.einvoice?.signedQr ?? '', ewayBillNo: inv.eway?.number ?? '', ewayDate: inv.eway?.date ?? '', vehicleNo: inv.eway?.vehicleNo ?? '' }); setRefsErr({}); setRefsOpen(true); }}><BadgeCheck size={16} /> Record IRN / e-way bill no.</button>}
                  <div className="dropdown-sep" />
                  {inv.status === 'Issued' && canSell && <button className="dropdown-item danger" onClick={() => { close(); setCancelReason(''); setCancelOpen(true); }}><Ban size={16} /> Cancel invoice</button>}
                  {inv.status === 'Draft' && canSell && <button className="dropdown-item danger" onClick={() => { close(); setDelOpen(true); }}><Trash2 size={16} /> Delete draft</button>}
                </>
              )}
            </Menu>
          )}
        </div>
      </div>

      <div className="grid-3-1" style={{ gridTemplateColumns: 'minmax(0, 1fr) 320px', alignItems: 'start' }}>
        <div>
          <div className="paper-stage">
            <div className="paper-scale" style={{ ['--paper-zoom' as string]: printCfg.invoice.paper === 'a5' ? 1 : 0.86 }}>
              {/* The same bundle as Print and the PDF: an issued invoice shows the details it was issued with. */}
              {bundle.data ? <TaxInvoice inv={inv} org={bundle.data.org} branch={bundle.data.branch} s={bundle.data.settings.invoice}
                extras={{ itemFields: bundle.data.itemFields, invoiceFields: bundle.data.invoiceFields, previousBalance: bundle.data.previousBalance }} />
                : <TaxInvoice inv={inv} org={printOrgFrom(org)} branch={branchInfo} s={printCfg.invoice} />}
            </div>
          </div>
        </div>

        <aside className="stack no-print" style={{ position: 'sticky', top: 84 }}>
          <div className="card">
            <div className="card-header"><h3>Payments</h3>{inv.status === 'Issued' && <span className="small strong">{money(inv.amountPaid)}</span>}</div>
            <div className="card-body" style={{ padding: 14 }}>
              {inv.payments.length === 0 && <p className="small muted">No payments yet.</p>}
              {inv.payments.map((p) => (
                <div key={p.id} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--ink-150)' }}>
                  <div>
                    <div className="strong" style={{ color: 'var(--ink-900)' }}>{money(p.amount)}{p.tdsAmount > 0 && <span className="small muted"> + TDS {money(p.tdsAmount)}</span>}</div>
                    <div className="small muted">{fmtDate(p.date)} · {p.mode}{p.reference ? ` · ${p.reference}` : ''}{p.account ? ` → ${p.account}` : ''}</div>
                  </div>
                  {me.can('payments.write') && <button className="icon-btn sm danger" title="Remove payment" onClick={() => setDelPayment(p.id)}><Trash2 size={13} /></button>}
                </div>
              ))}
            </div>
          </div>
          {inv.creditNotes.length > 0 && (
            <div className="card">
              <div className="card-header"><h3>Credit notes</h3><span className="small strong">{money(inv.amountCredited)}</span></div>
              <div className="card-body" style={{ padding: 14 }}>
                {inv.creditNotes.map((cn) => (
                  <div key={cn.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--ink-150)' }}>
                    <div className="row between"><span className="strong">{cn.number}</span><span className="strong">{money(cn.total)}</span></div>
                    <div className="small muted">{fmtDate(cn.date)} · {cn.reason}{cn.restock ? ' · restocked' : ''}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {me.can('items.cost') && inv.status !== 'Cancelled' && <BillProfit id={inv.id} />}
          <div className="card"><div className="card-body" style={{ padding: 14 }}><Attachments entity="invoice" entityId={inv.id} canWrite={canSell} title="Files" /></div></div>
          <div className="card">
            <div className="card-header"><h3>Activity</h3></div>
            <div className="card-body" style={{ padding: 14 }}>
              <div className="timeline">
                <div className="timeline-item"><div className="small strong">Created</div><div className="small muted">{new Date(inv.createdAt).toLocaleString('en-IN')}</div></div>
                {inv.issuedAt && <div className="timeline-item"><div className="small strong">Issued {inv.number}</div><div className="small muted">{new Date(inv.issuedAt).toLocaleString('en-IN')}</div></div>}
                {inv.reminders.map((r, i) => <div key={i} className="timeline-item"><div className="small strong">Reminder · {r.channel}</div><div className="small muted">{new Date(r.at).toLocaleString('en-IN')} · {r.detail}</div></div>)}
                {inv.cancelledAt && <div className="timeline-item"><div className="small strong" style={{ color: 'var(--red-600)' }}>Cancelled</div><div className="small muted">{inv.cancelReason}</div></div>}
              </div>
            </div>
          </div>
        </aside>
      </div>

      <Modal open={payOpen} onClose={() => setPayOpen(false)} title="Record payment" subtitle={`${inv.number} · balance ${money(inv.balance)}`}
        footer={<><button className="btn btn-secondary" onClick={() => setPayOpen(false)}>Cancel</button><button className="btn btn-primary" disabled={payMut.isPending} onClick={savePay}>{payMut.isPending && <Loader2 size={15} className="spin" />} Save payment</button></>}>
        <div className="form-grid">
          <Field label="Amount received" required error={payErr.amount}><div className="input-addon"><span>₹</span><input className={`input ${payErr.amount ? 'invalid' : ''}`} type="number" min={0} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} autoFocus /></div></Field>
          <Field label="Payment date"><input className="input" type="date" value={pay.date} max={todayISO()} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></Field>
          <Field label="Mode" className="span-all">
            <Segmented value={pay.mode} onChange={(v) => setPay({ ...pay, mode: v })} options={(['UPI', 'Cash', 'Card', 'Bank Transfer', 'Cheque'] as const).map((m) => ({ value: m, label: m }))} />
          </Field>
          <Field label="Reference" hint="UTR / cheque / card slip number"><input className="input" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field>
          <Field label="Deposit to"><select className="select" value={pay.accountId} onChange={(e) => setPay({ ...pay, accountId: e.target.value })}><option value="">Auto ({pay.mode === 'Cash' ? 'cash account' : 'bank account'})</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          {inv.customer.gstin && <Field label="TDS deducted by customer" hint="Counts towards settling the invoice"><div className="input-addon"><span>₹</span><input className="input" type="number" min={0} value={pay.tdsAmount} onChange={(e) => setPay({ ...pay, tdsAmount: e.target.value })} /></div></Field>}
        </div>
      </Modal>

      <Modal open={cnOpen} onClose={() => setCnOpen(false)} size="lg" title="Create credit note" subtitle={`Against ${inv.number}. Reduces the amount the customer owes and is reported in GSTR-1.`}
        footer={<><button className="btn btn-secondary" onClick={() => setCnOpen(false)}>Cancel</button><button className="btn btn-primary" disabled={cnMut.isPending} onClick={saveCn}>Create credit note</button></>}>
        <div className="form-grid" style={{ marginBottom: 14 }}>
          <Field label="Reason"><select className="select" value={cnReason} onChange={(e) => setCnReason(e.target.value as typeof cnReason)}>{['Sales return', 'Post-sale discount', 'Deficiency in service', 'Correction in invoice', 'Other'].map((r) => <option key={r}>{r}</option>)}</select></Field>
          <Field label="Stock"><label className="row" style={{ gap: 8, height: 40 }}><input type="checkbox" className="checkbox" checked={cnRestock} onChange={(e) => setCnRestock(e.target.checked)} /> Return goods to stock</label></Field>
        </div>
        <table className="table">
          <thead><tr><th>Item</th><th className="num">Invoiced</th><th className="num">Already credited</th><th className="num" style={{ width: 120 }}>Credit qty</th></tr></thead>
          <tbody>
            {inv.lines.map((l) => {
              const left = l.qty - (credited.get(l.id) ?? 0);
              return (
                <tr key={l.id}>
                  <td className="strong">{l.name}<div className="muted">{money(l.rate)} each</div></td>
                  <td className="num">{l.qty}</td>
                  <td className="num muted">{credited.get(l.id) ?? 0}</td>
                  <td className="num"><input className="input" type="number" min={0} max={left} disabled={left <= 0} value={cnQty[l.id] ?? ''} placeholder={left > 0 ? `max ${left}` : '—'} onChange={(e) => setCnQty({ ...cnQty, [l.id]: String(Math.min(left, Math.max(0, Number(e.target.value)))) })} style={{ textAlign: 'right' }} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Modal>

      <Modal open={ewbOpen} onClose={() => setEwbOpen(false)} title="E-way bill details" subtitle="Required for moving goods worth over ₹50,000. Downloads JSON for the e-way bill portal’s bulk upload."
        footer={<><button className="btn btn-secondary" onClick={() => setEwbOpen(false)}>Cancel</button><button className="btn btn-primary" onClick={() => {
          setEwbErr('');
          download(`/shop/invoices/${inv.id}/ewaybill.json`, `ewaybill-${inv.number}.json`, { method: 'POST', body: { distanceKm: Number(ewb.distanceKm || 0), vehicleNo: ewb.vehicleNo, transporterName: ewb.transporterName || undefined, transporterId: ewb.transporterId || undefined, mode: 1 } })
            .then(() => { setEwbOpen(false); toast('success', 'E-way bill JSON downloaded', 'Upload it on ewaybillgst.gov.in → Bulk generation.'); })
            .catch((e) => setEwbErr(e.message));
        }}>Download JSON</button></>}>
        <div className="form-grid">
          <Field label="Vehicle number" required><input className="input" value={ewb.vehicleNo} onChange={(e) => setEwb({ ...ewb, vehicleNo: e.target.value.toUpperCase() })} placeholder="TN01AB1234" /></Field>
          <Field label="Distance (km)" required><input className="input" type="number" min={0} value={ewb.distanceKm} onChange={(e) => setEwb({ ...ewb, distanceKm: e.target.value })} /></Field>
          <Field label="Transporter name"><input className="input" value={ewb.transporterName} onChange={(e) => setEwb({ ...ewb, transporterName: e.target.value })} /></Field>
          <Field label="Transporter ID (GSTIN)"><input className="input" value={ewb.transporterId} onChange={(e) => setEwb({ ...ewb, transporterId: e.target.value.toUpperCase() })} maxLength={15} /></Field>
        </div>
        {ewbErr && <div className="field-error" style={{ marginTop: 10 }}>{ewbErr}</div>}
      </Modal>

      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel invoice?" subtitle="The number stays in your series (reported as cancelled in GSTR-1) and goods go back to stock."
        footer={<><button className="btn btn-secondary" onClick={() => setCancelOpen(false)}>Keep invoice</button><button className="btn btn-danger" disabled={cancelReason.trim().length < 3 || cancelMut.isPending} onClick={() => cancelMut.mutate(cancelReason, { onSuccess: () => setCancelOpen(false) })}>Cancel invoice</button></>}>
        <Field label="Reason" required><input className="input" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="e.g. Order cancelled by customer" autoFocus /></Field>
        {inv.amountPaid > 0 && <p className="field-error" style={{ marginTop: 10 }}>Remove the recorded payments first.</p>}
      </Modal>

      {sendXl && <SendReport via="email" table={invoiceTable(inv)} onClose={() => setSendXl(false)} />}
      <Modal open={mailOpen} onClose={() => setMailOpen(false)} title="Email invoice" subtitle={`${inv.number} goes as a PDF attachment, with a link to view it online.`}
        footer={<><button className="btn btn-secondary" onClick={() => setMailOpen(false)}>Cancel</button><button className="btn btn-primary" disabled={mailMut.isPending || !mail.to} onClick={() => mailMut.mutate(mail, {
          onSuccess: (r) => { setMailOpen(false); toast(r.status === 'sent' ? 'success' : 'info', r.status === 'sent' ? 'Invoice emailed' : 'Email not sent', r.detail); },
          onError: (e) => toast('error', e.message),
        })}>{mailMut.isPending ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Send</button></>}>
        <div className="form-grid">
          <Field label="To" required className="span-all"><input className="input" type="email" value={mail.to} onChange={(e) => setMail({ ...mail, to: e.target.value })} placeholder="customer@example.com" autoFocus /></Field>
          <Field label="Cc" className="span-all"><input className="input" type="email" value={mail.cc} onChange={(e) => setMail({ ...mail, cc: e.target.value })} /></Field>
          <Field label="Message" hint="Leave blank for the standard note with the amount and due date." className="span-all"><textarea className="textarea" rows={4} value={mail.message} onChange={(e) => setMail({ ...mail, message: e.target.value })} /></Field>
        </div>
      </Modal>

      <Modal open={refsOpen} onClose={() => setRefsOpen(false)} title="IRN and e-way bill" subtitle="After you upload to the IRP and the e-way bill portal, paste the numbers here. They print on the invoice with the e-invoice QR."
        footer={<><button className="btn btn-secondary" onClick={() => setRefsOpen(false)}>Cancel</button><button className="btn btn-primary" disabled={refsMut.isPending} onClick={() => refsMut.mutate(refs, {
          onSuccess: () => { setRefsOpen(false); toast('success', 'Saved', 'The invoice now shows these references.'); },
          onError: (e) => { setRefsErr(fieldErrors(e)); toast('error', e.message); },
        })}>Save</button></>}>
        <div className="form-grid">
          <Field label="IRN" hint="64 characters, from the IRP acknowledgement" error={refsErr.irn} className="span-all"><input className="input mono" value={refs.irn} onChange={(e) => setRefs({ ...refs, irn: e.target.value.trim() })} maxLength={64} /></Field>
          <Field label="Ack no." error={refsErr.ackNo}><input className="input" value={refs.ackNo} onChange={(e) => setRefs({ ...refs, ackNo: e.target.value })} /></Field>
          <Field label="Ack date" error={refsErr.ackDate}><input className="input" value={refs.ackDate} onChange={(e) => setRefs({ ...refs, ackDate: e.target.value })} placeholder="18-10-2026 14:05" /></Field>
          <Field label="Signed QR code" hint="Optional. Paste the SignedQRCode value; otherwise the QR encodes the IRN." className="span-all"><textarea className="textarea mono" rows={2} value={refs.signedQr} onChange={(e) => setRefs({ ...refs, signedQr: e.target.value.trim() })} /></Field>
          <Field label="E-way bill no." hint="12 digits" error={refsErr.ewayBillNo}><input className="input" inputMode="numeric" value={refs.ewayBillNo} onChange={(e) => setRefs({ ...refs, ewayBillNo: e.target.value.replace(/\D/g, '').slice(0, 12) })} /></Field>
          <Field label="Vehicle no."><input className="input" value={refs.vehicleNo} onChange={(e) => setRefs({ ...refs, vehicleNo: e.target.value.toUpperCase() })} placeholder="TN01AB1234" /></Field>
        </div>
      </Modal>

      <ConfirmModal open={delOpen} onClose={() => setDelOpen(false)} title="Delete draft?" text="Drafts have no invoice number yet, so deleting one leaves no gap in your series." onConfirm={() => delMut.mutate(undefined, { onSuccess: () => navigate('/app/sales/invoices') })} />
      {aiRemind && <AiReminder invoiceId={inv.id} phone={phone} onClose={() => setAiRemind(false)} onSent={() => remind.mutate('whatsapp')} />}
      <ConfirmModal open={!!delPayment} onClose={() => setDelPayment(null)} title="Remove payment?" confirmLabel="Remove" text="The invoice balance and the linked bank entry will be reversed." onConfirm={() => delPay.mutate(delPayment!)} />
    </div>
  );
}

/** Profit on this bill: sales (before GST) minus the item cost saved when it was billed. */
function BillProfit({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['invoiceProfit', id], queryFn: () => api.get<{ profit: { sales: number; cost: number; profit: number; margin: number } | null; lines: Array<{ name: string; qty: number; amount: number; cost: number; profit: number }> }>(`/shop/invoices/${id}/profit`) });
  const p = q.data?.profit;
  if (!p) return null;
  const loss = p.profit < 0;
  return (
    <div className="card">
      <div className="card-header"><h3>Profit on this bill</h3><span className={`small strong ${loss ? 'text-red' : 'text-green'}`}>{money(p.profit)}</span></div>
      <div className="card-body" style={{ padding: 14 }}>
        <div className="profit-bar" aria-hidden><span style={{ width: `${Math.max(0, Math.min(100, p.margin))}%` }} className={loss ? 'loss' : ''} /></div>
        <div className="row between small" style={{ marginTop: 8 }}><span className="muted">Sales (before GST)</span><span>{money(p.sales)}</span></div>
        <div className="row between small"><span className="muted">Cost of items</span><span>{money(p.cost)}</span></div>
        <div className="row between small strong"><span>{loss ? 'Loss' : 'Margin'}</span><span>{p.margin}%</span></div>
        {q.data!.lines.filter((l) => l.profit < 0).map((l) => <div key={l.name} className="small text-red" style={{ marginTop: 6 }}>{l.name} is sold below cost ({money(l.profit)})</div>)}
      </div>
    </div>
  );
}

/** AI-written WhatsApp reminder in the customer's language and the tone the shop wants, editable before sending. */
function AiReminder({ invoiceId, phone, onClose, onSent }: { invoiceId: string; phone: string; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const [tone, setTone] = useState<'friendly' | 'polite' | 'firm'>('polite');
  const [language, setLanguage] = useState(() => { try { return localStorage.getItem('c360.remind.lang') ?? 'English'; } catch { return 'English'; } });
  const [text, setText] = useState('');
  const gen = useMut(() => api.post<{ message: string }>('/shop/ai/reminder', { invoiceId, tone, language }), [], { silentError: true });
  const write = () => { try { localStorage.setItem('c360.remind.lang', language); } catch { /* private mode */ } gen.mutate(undefined, { onSuccess: (r) => setText(r.message), onError: (e) => toast('error', e.message) }); };
  useEffect(write, []);
  return (
    <Modal open onClose={onClose} title="Payment reminder" subtitle="Written by AI from this invoice. Edit anything before sending."
      footer={<>
        <button className="btn btn-secondary" disabled={!text} onClick={() => { navigator.clipboard?.writeText(text); toast('success', 'Message copied'); }}><Copy size={15} /> Copy</button>
        <a className={`btn btn-primary ${!text || !waLink(phone, '') ? 'disabled' : ''}`} title={waLink(phone, '') ? undefined : 'This customer has no WhatsApp number saved. Copy the message instead.'}
          href={text && waLink(phone, '') ? waLink(phone, text) : undefined} target="_blank" rel="noreferrer" onClick={() => { if (text) { onSent(); onClose(); } }}><MessageCircle size={15} /> Send on WhatsApp</a>
      </>}>
      <div className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <Segmented value={tone} onChange={setTone} options={[{ value: 'friendly', label: 'Friendly' }, { value: 'polite', label: 'Polite' }, { value: 'firm', label: 'Firm' }]} />
          <select className="select" style={{ width: 150 }} value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Language">
            {['English', 'Hinglish', 'Hindi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Marathi', 'Gujarati', 'Bengali'].map((l) => <option key={l}>{l}</option>)}
          </select>
          <button className="btn btn-soft" onClick={write} disabled={gen.isPending}>{gen.isPending ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />} Rewrite</button>
        </div>
        {gen.isPending && !text ? <div className="skeleton" style={{ height: 140 }} /> : <textarea className="textarea" rows={8} value={text} onChange={(e) => setText(e.target.value)} aria-label="Reminder message" />}
        {!phone && <div className="small muted">This customer has no phone number. Copy the message, or add their number to send on WhatsApp.</div>}
      </div>
    </Modal>
  );
}

/** The invoice as a table for Excel and CSV: one row per line, then the totals, the same figures as the PDF. */
function invoiceTable(inv: InvoiceDetail): ReportTable {
  const tax = inv.interState ? [['IGST', inv.igst]] as const : [['CGST', inv.cgst], ['SGST', inv.sgst]] as const;
  const blank = ['', '', '', '', '', ''];
  const total = (label: string, v: number, kind: 'sub' | 'total' = 'sub') => ({ cells: [label, ...blank, v] as Array<string | number | null>, kind });
  return {
    title: `Invoice ${inv.number ?? 'draft'}`,
    subtitle: `${inv.customer.companyName || inv.customer.name} · ${inv.date}${inv.customer.gstin ? ` · GSTIN ${inv.customer.gstin}` : ''}`,
    filename: `Invoice_${(inv.number ?? 'draft').replace(/[^\w-]+/g, '-')}`,
    columns: [{ label: 'Item' }, { label: 'HSN/SAC' }, { label: 'Qty', align: 'right' }, { label: 'Unit' }, { label: 'Rate', money: true }, { label: 'Discount %', align: 'right' }, { label: 'GST %', align: 'right' }, { label: 'Amount', money: true }],
    rows: [
      ...inv.lines.map((l) => ({ cells: [l.name, l.hsn, l.qty, l.unit, l.rate, l.discount, l.taxRate, l.amount] as Array<string | number | null> })),
      total('Sub total', inv.subTotal),
      ...(inv.discount ? [total('Discount', -inv.discount)] : []),
      ...tax.map(([k, v]) => total(k, v)),
      ...(inv.tcs ? [total('TCS', inv.tcs)] : []),
      ...(inv.roundOff ? [total('Round off', inv.roundOff)] : []),
      total('Total', inv.total, 'total'),
      ...(inv.amountPaid ? [total('Paid', inv.amountPaid)] : []),
      ...(inv.balance && inv.status === 'Issued' ? [total('Balance due', inv.balance)] : []),
    ],
    note: `Place of supply: ${inv.placeOfSupply}${inv.reverseCharge ? ' · Reverse charge' : ''}`,
  };
}

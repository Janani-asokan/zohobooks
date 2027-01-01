import { PUBLIC_ORIGIN } from '@/lib/platform';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, FileText, Printer, Send, X, MessageCircle, Upload } from 'lucide-react';
import { api } from '@/api/client';
import { useBranches, useInvoicePage, useOrg, usePrintSettings } from '@/api/hooks';
import { billPrint, billPrintName, printBill } from '@/lib/printInvoice';
import { withPrintDefaults } from '../../../shared/printSettings';
import type { InvoiceListRow, InvoiceStatus } from '@/api/types';
import { useShopUser } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { usePrefs } from '@/context/PrefsContext';
import { Badge, EmptyState, PageHeader, Pagination, SearchInput, useServerPagination } from '@/components/ui';
import { PendingStrip } from '@/components/PendingStrip';
import { StatusBadge } from '@/components/StatusBadge';
import { SavedViewsMenu, useSavedViews } from '@/components/SavedViews';
import { fmtDate, money, todayISO } from '@/lib/format';
import { daysUntil, fyLabel } from '@/lib/fy';
import { ExportMenu } from '@/components/ExportMenu';
import type { ReportTable } from '@/lib/report';
import { waLink } from './InvoiceView';
import { Hint } from '@/components/kit';
import { InvoicePanel } from '@/components/InvoicePanel';
import { CsvImport } from '@/components/CsvImport';

/* Past sales, one row per line of a bill; rows sharing an invoice number become one invoice. */
const INVOICE_TEMPLATE = 'Invoice no.,Invoice date,Customer,Customer GSTIN,Place of supply,Item,HSN/SAC,Quantity,Rate,Discount %,GST %,Notes\r\nINV-2026-001,01/04/2026,Ravi Kumar,33AABCU9603R1ZV,Tamil Nadu,Ceiling fan 1200mm,8414,2,1899,0,18,\r\nINV-2026-001,01/04/2026,Ravi Kumar,33AABCU9603R1ZV,Tamil Nadu,Installation,995,1,250,0,18,\r\n';

const TABS: Array<'All' | InvoiceStatus> = ['All', 'Draft', 'Sent', 'Partially Paid', 'Overdue', 'Paid', 'Void'];

function invoiceTable(rows: InvoiceListRow[], title = 'Invoices'): ReportTable {
  const sum = (f: (i: InvoiceListRow) => number) => rows.reduce((s, i) => s + f(i), 0);
  return {
    title, subtitle: `${rows.length} invoice${rows.length === 1 ? '' : 's'}`, filename: `invoices-${todayISO()}`, landscape: true,
    columns: [{ label: 'Invoice #' }, { label: 'Date' }, { label: 'Due' }, { label: 'Customer' }, { label: 'GSTIN' }, { label: 'Status' }, { label: 'Taxable', money: true }, { label: 'GST', money: true }, { label: 'Total', money: true }, { label: 'Paid', money: true }, { label: 'Balance', money: true }],
    rows: [
      ...rows.map((i) => ({ cells: [i.number ?? 'Draft', i.date, i.dueDate, i.customer.companyName || i.customer.name, i.customer.gstin || '', i.paymentStatus, i.subTotal, i.taxTotal, i.total, i.amountPaid, i.balance] as Array<string | number | null> })),
      { cells: ['Total', '', '', '', '', '', sum((i) => i.subTotal), sum((i) => i.taxTotal), sum((i) => i.total), sum((i) => i.amountPaid), sum((i) => i.balance)], kind: 'total' },
    ],
  };
}

export default function Invoices() {
  const [importOpen, setImportOpen] = useState(false);
  const me = useShopUser();
  const { t } = usePrefs();
  const toast = useToast();
  const shopPaper = withPrintDefaults(usePrintSettings().data).invoice.printAs;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  /*
   * The list is paged, filtered and counted on the server. It used to fetch every invoice the shop had ever
   * issued -- lines, customer snapshot and all -- to show twelve rows, which is fine for a new shop and
   * several megabytes for one a few years in.
   */
  const branches = useBranches().data ?? [];
  const org = useOrg().data;
  const sv = useSavedViews('invoices', { tab: 'All' as (typeof TABS)[number], q: '', fy: 'all', branch: 'all', mode: 'all' });
  const { tab, q, fy, branch, mode } = sv.filters;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const s = params.get('status');
    if (s && TABS.includes(s as InvoiceStatus)) { sv.setFilters({ tab: s as InvoiceStatus }); params.delete('status'); setParams(params, { replace: true }); }
    const qq = params.get('q');
    if (qq) { sv.setFilters({ q: qq, tab: 'All' }); params.delete('q'); setParams(params, { replace: true }); }
  }, []);
  const openId = params.get('i');
  const select = (id: string | null) => { if (id) params.set('i', id); else params.delete('i'); setParams(params, { replace: true }); };
  const closePanel = useCallback(() => select(null), [params]);

  // The search box is held back a moment so a query does not go out on every keystroke.
  const [typed, setTyped] = useState(q);
  useEffect(() => {
    const t = setTimeout(() => setTyped(q), 200);
    return () => clearTimeout(t);
  }, [q]);

  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [tab, typed, fy, branch, mode]);
  const { data, isLoading } = useInvoicePage({ tab, q: typed, fy, branch, mode, limit: 12, offset: (page - 1) * 12 });
  const rows = data?.rows ?? [];
  const fys = data?.fys ?? [];
  const pg = { ...useServerPagination(data?.total ?? 0, 12), page, setPage };

  /*
   * The figures above the list and the counts on the tabs cover every invoice the shop has, whatever is
   * filtered -- as they always have -- so the server sends them alongside the page.
   */
  const by = data?.byStatus;
  const sum = (st: InvoiceStatus[]) =>
    st.reduce((s, k) => s + (st.includes('Paid') ? by?.[k]?.paid ?? 0 : by?.[k]?.balance ?? 0), 0);
  const count = (st: (typeof TABS)[number]) => (st === 'All' ? data?.allCount ?? 0 : by?.[st]?.count ?? 0);
  /*
   * Exporting covers every invoice the filters match, not just the twelve on screen -- which is what it did
   * when the screen held them all. The rows are fetched when the user actually exports, not before.
   */
  const exportAll = async () => {
    const p = new URLSearchParams({ tab, q: typed, fy, branch, mode, limit: '5000' });
    const all = await api.get<{ rows: InvoiceListRow[] }>(`/shop/invoices/page?${p}`);
    return invoiceTable(all.rows);
  };
  const sel = rows.filter((r) => selected.has(r.id));
  const allOnPage = rows.length > 0 && rows.every((i) => selected.has(i.id));

  const emailReminders = async () => {
    const due = sel.filter((i) => i.status === 'Issued' && i.balance > 0);
    if (!due.length) return toast('info', 'No unpaid invoices selected');
    setSending(true);
    let sent = 0;
    for (const i of due) {
      try {
        const r = await api.post<{ status: string }>(`/shop/invoices/${i.id}/reminders`, { channel: 'email' });
        if (r.status === 'sent') sent++;
      } catch { /* continue with the rest */ }
    }
    setSending(false);
    toast(sent ? 'success' : 'info', `${sent} of ${due.length} reminders emailed`, sent < due.length ? 'Customers without email (or no SMTP on the server) were skipped.' : undefined);
  };

  return (
    <div className="page">
      <PageHeader
        title={t('nav.invoices')}
        crumbs={<>{t('nav.sales')} <span>/</span> {t('nav.invoices')}</>}
        subtitle={me.platform.autoResetInvoiceNumbering ? `Numbering for FY ${fyLabel(new Date(), me.platform.fyStartMonth)} restarts from 0001 every 1 April.` : 'Invoice numbering continues across financial years.'}
        actions={me.can('sales.write') && <>
          <button className="btn btn-secondary" onClick={() => setImportOpen(true)}><Upload size={15} /> Import</button>
          <Link to="/app/sales/invoices/new" className="btn btn-primary" title="Alt N"><Plus size={16} /> {t('shell.newInvoice')}</Link>
        </>}
      />
      <PendingStrip what={['invoice or payment', 'invoices or payments']} match={(e) => e.kind === 'invoice' || e.kind === 'invoice-edit' || e.kind === 'payment'} />
      <Hint id="invoices" title="Invoicing in three steps">
        <ol><li>Click <strong>New Invoice</strong>, choose the customer and scan or pick items.</li><li>Toggle <strong>GST / Net</strong> — inter-state sales switch to IGST automatically.</li><li>Issue it, then share by WhatsApp, print an A4 copy or send a payment link with UPI QR.</li></ol>
      </Hint>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 0, padding: 0 }}>
          {([
            ['Outstanding receivables', sum(['Sent', 'Partially Paid', 'Overdue']), 'var(--ink-900)', 'Sent'],
            ['Overdue', sum(['Overdue']), 'var(--red-600)', 'Overdue'],
            ['Collected (fully paid)', sum(['Paid']), 'var(--green-700)', 'Paid'],
            ['Drafts', by?.Draft?.balance ?? 0, 'var(--ink-500)', 'Draft'],
          ] as const).map(([l, v, c, tabKey], i) => (
            <button key={l} onClick={() => sv.setFilters({ tab: tabKey })} style={{ padding: '16px 20px', textAlign: 'left', background: 'none', border: 'none', borderLeft: i ? '1px solid var(--border)' : 'none', cursor: 'pointer', fontFamily: 'inherit' }}>
              <div className="small muted" style={{ fontWeight: 600 }}>{l}</div>
              <div style={{ fontSize: 20, fontWeight: 600, color: c, marginTop: 4 }}>{money(v)}</div>
            </button>
          ))}
        </div>
      </div>

      <div className={`split-page ${openId ? 'has-detail' : ''}`}>
      <div className="card">
        <div style={{ padding: '0 16px', overflowX: 'auto' }}>
          <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
            {TABS.map((tb) => <button key={tb} className={tab === tb ? 'active' : ''} onClick={() => { sv.setFilters({ tab: tb }); pg.setPage(1); }}>{tb === 'All' ? t('common.all') : t(`status.${tb}`, tb)} <span className="count">{count(tb)}</span></button>)}
          </div>
        </div>
        <div className="toolbar" style={{ borderTop: '1px solid var(--border)' }}>
          <div className="toolbar-left">
            <SearchInput value={q} onChange={(v) => { sv.setFilters({ q: v }); pg.setPage(1); }} placeholder="Search invoice #, customer, GSTIN…" />
            <select className="select" value={fy} onChange={(e) => sv.setFilters({ fy: e.target.value })} aria-label="Financial year"><option value="all">All financial years</option>{fys.map((f) => <option key={f} value={f}>FY {f}</option>)}</select>
            {branches.length > 1 && <select className="select" value={branch} onChange={(e) => sv.setFilters({ branch: e.target.value })} aria-label="Branch"><option value="all">All branches</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
            <select className="select" value={mode} onChange={(e) => sv.setFilters({ mode: e.target.value })} aria-label="Tax mode"><option value="all">GST &amp; net</option><option value="gst">With GST</option><option value="net">Net (no tax)</option></select>
          </div>
          <div className="toolbar-right">
            <SavedViewsMenu sv={sv} isActive={(f) => JSON.stringify(f) === JSON.stringify(sv.filters)} />
            <ExportMenu size="sm" disabled={!rows.length} table={exportAll} />
          </div>
        </div>
        {selected.size > 0 && (
          <div className="bulk-bar">
            {selected.size} selected · {money(sel.reduce((s, i) => s + i.total, 0))}
            <ExportMenu size="sm" table={() => invoiceTable(sel, 'Selected invoices')} />
            {me.can('sales.write') && <button className="btn btn-secondary btn-sm" disabled={sending} onClick={emailReminders}><Send size={14} /> Email reminders</button>}
            <button className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set())}><X size={14} /> Clear</button>
          </div>
        )}
        <div className="table-wrap">
          {isLoading ? <div style={{ padding: 16 }}><div className="skeleton" style={{ height: 280 }} /></div> : rows.length === 0 ? (
            <EmptyState icon={FileText} title="No invoices here" text="Invoices you create will show up in this list." action={me.can('sales.write') && <Link to="/app/sales/invoices/new" className="btn btn-primary"><Plus size={15} /> {t('shell.newInvoice')}</Link>} />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}><input type="checkbox" className="checkbox" checked={allOnPage} onChange={() => setSelected((s) => { const n = new Set(s); rows.forEach((i) => (allOnPage ? n.delete(i.id) : n.add(i.id))); return n; })} aria-label="Select all on page" /></th>
                  <th className="hide-split">{t('common.date')}</th><th>Invoice #</th><th>{t('common.customer')}</th><th className="hide-split">Type</th><th>{t('common.status')}</th><th className="hide-split">Due</th><th className="num">{t('common.amount')}</th><th className="num hide-split">Balance</th><th className="hide-split" />
                </tr>
              </thead>
              <tbody>
                {rows.map((inv) => {
                  const d = daysUntil(inv.dueDate);
                  return (
                    <tr key={inv.id} className={`clickable ${inv.id === openId ? 'row-selected' : ''}`} onClick={() => select(inv.id === openId ? null : inv.id)} onDoubleClick={() => navigate(`/app/sales/invoices/${inv.id}`)} aria-selected={inv.id === openId}>
                      <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="checkbox" checked={selected.has(inv.id)} onChange={() => setSelected((s) => { const n = new Set(s); n.has(inv.id) ? n.delete(inv.id) : n.add(inv.id); return n; })} aria-label={`Select ${inv.number ?? 'draft'}`} /></td>
                      <td className="hide-split">{fmtDate(inv.date)}</td>
                      <td className="strong" style={{ color: inv.number ? 'var(--brand-600)' : 'var(--ink-500)' }}>{inv.number ?? 'Draft'}{inv.source === 'pos' && <span className="chip" style={{ marginLeft: 6 }}>POS</span>}</td>
                      <td><div className="strong">{inv.customer.companyName || inv.customer.name}</div><div className="muted">{inv.customer.customId || 'Walk-in'}</div></td>
                      <td className="hide-split">{inv.docType === 'TAX INVOICE' ? <Badge tone="green" plain>GST</Badge> : inv.docType === 'BILL OF SUPPLY' ? <Badge tone="violet" plain>BoS</Badge> : <Badge tone="amber" plain>Net</Badge>}</td>
                      <td><StatusBadge status={inv.paymentStatus} /></td>
                      <td className="muted hide-split">{inv.status !== 'Issued' || inv.balance <= 0 ? '—' : d < 0 ? <span style={{ color: 'var(--red-600)' }}>{-d}d overdue</span> : d === 0 ? 'Today' : `in ${d}d`}</td>
                      <td className="num strong">{money(inv.total)}</td>
                      <td className="num hide-split">{inv.status === 'Issued' ? money(Math.max(0, inv.balance)) : '—'}</td>
                      <td className="num hide-split" style={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                        {inv.status === 'Issued' && inv.balance > 0 && org && waLink(inv.customer.phone, '') && (
                          <a className="icon-btn" title="WhatsApp reminder" target="_blank" rel="noreferrer" href={waLink(inv.customer.phone, `Dear ${inv.customer.companyName || inv.customer.name}, a gentle reminder that invoice ${inv.number} has ${money(inv.balance)} due. ${inv.publicToken ? `${PUBLIC_ORIGIN}/share/${inv.publicToken}` : ''} — ${org.companyName}`)}><MessageCircle size={15} /></a>
                        )}
                        <button className="icon-btn" title={`Print (${billPrintName(billPrint(shopPaper))})`} aria-label={`Print ${inv.number ?? 'invoice'}`} onClick={() => printBill(inv.id, shopPaper).catch((e) => toast('error', 'Could not print', e.message))}><Printer size={15} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <Pagination {...pg} />
      </div>
      {openId && <InvoicePanel key={openId} id={openId} onClose={closePanel} />}
      </div>
      <CsvImport kind="invoices" open={importOpen} onClose={() => setImportOpen(false)} endpoint="/shop/invoices/import" title="Import past invoices" template={INVOICE_TEMPLATE} invalidate={['invoices', 'customers', 'items']} />
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExportMenu } from '@/components/ExportMenu';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Users, Building2, UserRound, Pencil, Trash2, Lock, Mail, Phone, FileText, Upload, Loader2, Archive, ArchiveRestore } from 'lucide-react';
import { api, download, fieldErrors } from '@/api/client';
import { useCustomers, useMut, useNextCustomerId, useOrg } from '@/api/hooks';
import { type Customer } from '@/api/types';
import { useShopUser } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Badge, ConfirmModal, EmptyState, Field, Modal, PageHeader, Pagination, SearchInput, usePagination } from '@/components/ui';
import { CsvImport } from '@/components/CsvImport';
import { GstinField, fillEmpty } from '@/components/GstinField';
import { EmailFix } from '@/components/QuickAdd';
import { EMAIL_RE, initials, money } from '@/lib/format';
import { GSTIN_RE, INDIAN_STATES, gstinMatchesState } from '../../../shared/gst';
import { Hint } from '@/components/kit';
import { CustomerPanel } from '@/components/CustomerPanel';
import { SmartUpload, type PendingFile } from '@/components/SmartUpload';
import { attachFile } from '@/components/Attachments';
import { applyParty, partyRows } from '@/lib/partyFill';
import { MOBILE_RULE, isValidMobileOrEmpty, normalizeMobile } from '../../../shared/phone';

type Draft = Pick<Customer, 'type' | 'name' | 'companyName' | 'gstin' | 'email' | 'phone' | 'state' | 'address' | 'tier' | 'creditLimit'>;
const blank = (state: string): Draft => ({ type: 'Individual', name: '', companyName: '', gstin: '', email: '', phone: '', state, address: '', tier: 'SP1', creditLimit: 0 });
const CUSTOMER_TEMPLATE = 'Type,Name,Company,GSTIN,Phone,Email,State,Address,Tier\r\nIndividual,Ravi Kumar,,,9876543210,ravi@example.com,Tamil Nadu,Adyar Chennai 600020,SP1\r\nBusiness,Priya Raman,Nila Textiles,33AAFCN5678K1Z2,9444011223,accounts@nila.in,Tamil Nadu,T. Nagar Chennai 600017,SP2\r\n';

export default function Customers() {
  const me = useShopUser();
  const canWrite = me.can('customers.write');
  const org = useOrg();
  const orgState = org.data?.state ?? 'Tamil Nadu';
  const { data: customers = [], isLoading } = useCustomers();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [type, setType] = useState<'all' | Customer['type']>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [modal, setModal] = useState<{ mode: 'new' | 'edit'; c?: Customer } | null>(null);
  const [draft, setDraft] = useState<Draft>(blank(orgState));
  const [touched, setTouched] = useState(false);
  const [serverErr, setServerErr] = useState<Record<string, string>>({});
  const [del, setDel] = useState<Customer | null>(null);
  const [wipeAll, setWipeAll] = useState(false);
  const [kept, setKept] = useState<{ deleted: number; archived: number; kept: Array<{ id: string; name: string; reason: string }> } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [custFile, setCustFile] = useState<PendingFile | null>(null);
  const nextId = useNextCustomerId(modal?.mode === 'new');
  const selectedId = params.get('c');
  const selected = customers.find((c) => c.id === selectedId) ?? null;
  const select = (id: string | null) => { if (id) params.set('c', id); else params.delete('c'); setParams(params, { replace: true }); };
  const closePanel = useCallback(() => select(null), [params]);
  const openEdit = (c: Customer) => { setDraft({ type: c.type, name: c.name, companyName: c.companyName, gstin: c.gstin, email: c.email, phone: c.phone, state: c.state, address: c.address, tier: c.tier, creditLimit: c.creditLimit }); setTouched(false); setServerErr({}); setModal({ mode: 'edit', c }); };

  const keys = [['customers'], ['nextCustomerId']];
  const create = useMut((b: Draft) => api.post<Customer>('/shop/customers', b), keys, { silentError: true });
  const update = useMut((v: { id: string; body: Draft }) => api.put<Customer>(`/shop/customers/${v.id}`, v.body), keys, { silentError: true });
  const remove = useMut((id: string) => api.del(`/shop/customers/${id}`), keys, { success: 'Customer deleted' });
  const wipe = useMut(
    (b: { ids?: string[]; all?: boolean }) => api.post<{ deleted: number; archived: number; kept: Array<{ id: string; name: string; reason: string }> }>('/shop/customers/delete', { ...b, confirm: 'DELETE' }),
    keys,
    { success: (r) => (r.archived ? `${r.deleted} deleted · ${r.archived} kept and archived` : `${r.deleted} customer${r.deleted === 1 ? '' : 's'} deleted`) },
  );
  const archive = useMut((v: { id: string; archived: boolean }) => api.post<Customer>(`/shop/customers/${v.id}/archive`, { archived: v.archived }), keys, { success: (_r, v) => (v.archived ? 'Customer archived. Their invoices and history are kept.' : 'Customer restored') });
  const archivedCount = customers.filter((c) => c.archived).length;

  const openNew = () => {
    setDraft(blank(orgState));
    setTouched(false);
    setServerErr({});
    setCustFile(null);
    setModal({ mode: 'new' });
  };
  useEffect(() => {
    if (params.get('new')) {
      openNew();
      params.delete('new');
      setParams(params, { replace: true });
    }
  }, []);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return customers
      .filter((c) => c.archived === showArchived)
      .filter((c) => type === 'all' || c.type === type)
      .filter((c) => !s || [c.name, c.companyName, c.customId, c.email, c.phone, c.gstin].some((v) => v.toLowerCase().includes(s)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [customers, q, type, showArchived]);
  const pg = usePagination(rows, 8);

  const errs = {
    name: !draft.name.trim() ? 'Contact name is required' : '',
    companyName: draft.type === 'Business' && !draft.companyName.trim() ? 'Company name is required' : '',
    gstin: draft.type === 'Business' ? (!draft.gstin ? 'GST number is required for business customers' : !GSTIN_RE.test(draft.gstin) ? 'Invalid GSTIN (e.g. 33AABCA1234F1Z5)' : !gstinMatchesState(draft.gstin, draft.state) ? 'GSTIN state code doesn’t match the selected state' : '') : '',
    email: draft.email && !EMAIL_RE.test(draft.email) ? 'Enter a valid email' : '',
    phone: isValidMobileOrEmpty(draft.phone) ? '' : MOBILE_RULE,
  };
  const e = (k: keyof typeof errs) => (touched ? errs[k] : '') || serverErr[k] || '';

  const save = () => {
    setTouched(true);
    setServerErr({});
    if (Object.values(errs).some(Boolean)) return;
    const clean: Draft = { ...draft, name: draft.name.trim(), companyName: draft.type === 'Business' ? draft.companyName.trim() : '', gstin: draft.type === 'Business' ? draft.gstin : '' };
    const onError = (err: Error) => { const f = fieldErrors(err); setServerErr(f); toast('error', Object.keys(f).length ? 'Please fix the highlighted fields' : err.message); };
    if (modal?.mode === 'edit' && modal.c) {
      update.mutate({ id: modal.c.id, body: clean }, { onSuccess: (c) => { toast('success', 'Customer updated', c.companyName || c.name); setModal(null); }, onError });
    } else {
      create.mutate(clean, { onSuccess: (c) => { toast('success', 'Customer added', `${c.companyName || c.name} · ${c.customId}`); setModal(null); if (custFile) void attachFile('customer', c.id, custFile.file.name, custFile.dataUrl).catch(() => undefined); }, onError });
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="Customers"
        subtitle="Everyone you sell to — each gets a unique customer ID automatically."
        crumbs={<>Sales <span>/</span> Customers</>}
        actions={
          <>
            <ExportMenu disabled={!rows.length} table={() => ({
              title: 'Customers', subtitle: `${rows.length} customers`, filename: 'customers', landscape: true,
              columns: [{ label: 'ID' }, { label: 'Customer' }, { label: 'Type' }, { label: 'GSTIN' }, { label: 'Phone' }, { label: 'Email' }, { label: 'State' }, { label: 'Billed', money: true }, { label: 'Due', money: true }],
              rows: rows.map((c) => ({ cells: [c.customId, c.companyName || c.name, c.type, c.gstin || '', c.phone, c.email, c.state, c.billed, c.due] })),
            })} extra={[{ label: 'CSV for re-import', onClick: () => { download('/shop/customers/export.csv', 'customers.csv').catch((err) => toast('error', err.message)); } }]} />
            {canWrite && <button className="btn btn-secondary" onClick={() => setImportOpen(true)}><Upload size={15} /> Import</button>}
            {/* Emptying the list is the owner's: a salesperson has customers.write to keep it tidy, not to clear it. */}
            {me.user.role === 'Owner' && customers.length > 0 && (
              <button className="btn btn-secondary" style={{ color: 'var(--red-600)' }} onClick={() => setWipeAll(true)}><Trash2 size={15} /> Delete all</button>
            )}
            {canWrite && <button className="btn btn-primary" onClick={openNew} title="Alt C"><Plus size={16} /> New Customer</button>}
          </>
        }
      />
      <Hint id="customers" title="Customers & price levels">
        <p>Each customer gets an automatic ID (like ACS-1582). Business customers need a <strong>GSTIN</strong> for B2B tax invoices. Pick their <strong>price level</strong> (SP1 Standard, SP2 Loyal, SP3 New) once — invoices use it automatically. The “Due” column shows what they still owe you.</p>
      </Hint>

      <div className={`split-page ${selected ? 'has-detail' : ''}`}>
      <div className="card">
        <div className="toolbar">
          <div className="toolbar-left">
            <SearchInput value={q} onChange={(v) => { setQ(v); pg.setPage(1); }} placeholder="Search name, ID, phone, GSTIN…" />
            <div className="segmented">
              {(['all', 'Individual', 'Business'] as const).map((t) => (
                <button key={t} className={type === t ? 'active' : ''} onClick={() => { setType(t); pg.setPage(1); }}>
                  {t === 'all' ? 'All' : t}
                </button>
              ))}
            </div>
          </div>
          <div className="toolbar-right small muted row" style={{ gap: 10 }}>
            {(archivedCount > 0 || showArchived) && <button className={`btn btn-sm ${showArchived ? 'btn-soft' : 'btn-ghost'}`} onClick={() => { setShowArchived(!showArchived); pg.setPage(1); }}><Archive size={14} /> {showArchived ? 'Back to active customers' : `Archived (${archivedCount})`}</button>}
            {showArchived ? `${archivedCount} archived` : `${customers.length - archivedCount} customers`}
          </div>
        </div>
        <div className="table-wrap">
          {isLoading ? <div style={{ padding: 16 }}><div className="skeleton" style={{ height: 200 }} /></div> : rows.length === 0 ? (
            <EmptyState icon={Users} title={showArchived ? 'No archived customers match' : customers.length ? 'No customers match' : 'No customers yet'} text="Add individuals or GST-registered businesses, or import them from a spreadsheet." action={canWrite && <button className="btn btn-primary" onClick={openNew}><Plus size={15} /> New Customer</button>} />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th className="hide-split">Customer ID</th>
                  <th className="hide-split">Type</th>
                  <th className="hide-split">Contact</th>
                  <th className="num">Receivables</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pg.slice.map((c) => {
                  return (
                    <tr key={c.id} className={`row-click ${c.id === selectedId ? 'row-selected' : ''}`} onClick={() => select(c.id === selectedId ? null : c.id)} aria-selected={c.id === selectedId}>
                      <td>
                        <div className="name-cell">
                          <span className="avatar" style={c.type === 'Business' ? { background: 'var(--violet-50)', color: 'var(--violet-600)', borderRadius: 8 } : undefined}>{initials(c.companyName || c.name)}</span>
                          <div>
                            <div className="title">{c.companyName || c.name}</div>
                            <div className="sub">{c.type === 'Business' ? `${c.name} · GSTIN ${c.gstin}` : c.state}{c.archived && <> · <Badge tone="gray" plain>Archived</Badge></>}</div>
                          </div>
                        </div>
                      </td>
                      <td className="hide-split"><span className="chip mono">{c.customId}</span></td>
                      <td className="hide-split">{c.type === 'Business' ? <Badge tone="violet" plain>Business</Badge> : <Badge tone="gray" plain>Individual</Badge>}</td>
                      <td className="hide-split">
                        <div className="small row" style={{ gap: 6 }}><Phone size={12} className="muted" /> {c.phone}</div>
                        {c.email && <div className="small row muted" style={{ gap: 6 }}><Mail size={12} /> {c.email}</div>}
                      </td>
                      <td className="num">
                        <div className="strong">{money(c.due)}</div>
                        <div className="muted">{c.creditLimit > 0 && c.due > c.creditLimit ? <span style={{ color: 'var(--red-600)' }}>Over limit</span> : `${c.invoiceCount} invoice${c.invoiceCount === 1 ? "" : "s"}`}</div>
                      </td>
                      <td className="num hide-split" style={{ whiteSpace: 'nowrap' }} onClick={(ev) => ev.stopPropagation()}>
                        {me.can('sales.write') && <button className="icon-btn" title="New invoice" onClick={() => navigate(`/app/sales/invoices/new?customer=${c.id}`)}><FileText size={15} /></button>}
                        {canWrite && <button className="icon-btn" title="Edit" onClick={() => openEdit(c)}><Pencil size={15} /></button>}
                        {canWrite && (c.archived
                          ? <button className="icon-btn" title="Restore to active customers" aria-label="Restore" onClick={() => archive.mutate({ id: c.id, archived: false })}><ArchiveRestore size={15} /></button>
                          : c.invoiceCount > 0
                            ? <button className="icon-btn" title="Archive: hide from lists and pickers, keep all history" aria-label="Archive" onClick={() => archive.mutate({ id: c.id, archived: true })}><Archive size={15} /></button>
                            : <button className="icon-btn danger" title="Delete" aria-label="Delete" onClick={() => setDel(c)}><Trash2 size={15} /></button>)}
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
      {selected && <CustomerPanel key={selected.id} customer={selected} onClose={closePanel} onEdit={canWrite ? () => openEdit(selected) : undefined} />}
      </div>

      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        size="lg"
        title={modal?.mode === 'edit' ? 'Edit customer' : 'New customer'}
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setModal(null)}>Cancel</button>
            <button className="btn btn-primary" onClick={save} disabled={create.isPending || update.isPending}>{(create.isPending || update.isPending) && <Loader2 size={15} className="spin" />} {modal?.mode === 'edit' ? 'Save changes' : 'Save customer'}</button>
          </>
        }
      >
        {modal?.mode === 'new' && (
          <div style={{ marginBottom: 16 }}>
            <SmartUpload kind="customer" title="Fill from a GST certificate or visiting card"
              hint="Upload a GST certificate, visiting card, letterhead or their purchase order. Name, GSTIN, phone, email, state and address are filled in."
              toRows={(r) => partyRows(r.data.party, { ...draft }, true)}
              onApply={(keys, r, file) => { setDraft((d) => { const n = applyParty({ ...d }, keys, r.data.party, true); if (n.gstin) n.type = 'Business'; if (n.type === 'Business' && !n.companyName) n.companyName = n.name; return n; }); setCustFile(file); }} />
            {custFile && <div className="small muted" style={{ marginTop: 6 }}>{custFile.file.name} will be kept on the customer.</div>}
          </div>
        )}
        <div className="form-grid">
          <Field label="Customer ID" hint={modal?.mode === 'edit' ? 'IDs are permanent' : `Auto-assigned using the “${me.platform.customerIdPrefix}” prefix`}>
            <div className="input-group">
              <span className="lead"><Lock size={14} /></span>
              <input className="input" readOnly value={modal?.mode === 'edit' ? modal.c!.customId : nextId.data?.customId ?? '…'} style={{ fontWeight: 600, fontFamily: 'ui-monospace, Menlo, monospace' }} />
            </div>
          </Field>
          <Field label="Customer type" className="span-all">
            <div className="radio-cards">
              {(
                [
                  ['Individual', 'Individual', 'Walk-in / retail customer', UserRound],
                  ['Business', 'Business', 'GST-registered company (B2B)', Building2],
                ] as const
              ).map(([v, t, s, Icon]) => (
                <div key={v} className={`radio-card ${draft.type === v ? 'active' : ''}`} onClick={() => setDraft({ ...draft, type: v })}>
                  <span className="dot" />
                  <div>
                    <strong className="row" style={{ gap: 6 }}><Icon size={14} /> {t}</strong>
                    <span>{s}</span>
                  </div>
                </div>
              ))}
            </div>
          </Field>

          {draft.type === 'Business' && (
            <>
              <GstinField value={draft.gstin} required error={e('gstin')} forWhat="customer"
                onChange={(g) => setDraft((d) => ({ ...d, gstin: g }))}
                onFill={(f) => setDraft((d) => ({ ...d, companyName: fillEmpty(d.companyName, f.legalName || f.tradeName), address: fillEmpty(d.address, f.address), state: f.state || d.state }))} />
              <Field label="Company name" required error={e('companyName')} hint="Filled in by Validate; edit if they bill under another name">
                <input className={`input ${e('companyName') ? 'invalid' : ''}`} value={draft.companyName} onChange={(ev) => setDraft({ ...draft, companyName: ev.target.value })} placeholder="e.g. Nila Textiles" />
              </Field>
            </>
          )}

          <Field label={draft.type === 'Business' ? 'Contact person' : 'Full name'} required error={e('name')}>
            <input className={`input ${e('name') ? 'invalid' : ''}`} value={draft.name} onChange={(ev) => setDraft({ ...draft, name: ev.target.value })} autoFocus />
          </Field>
          <Field label="Mobile number" error={e('phone')} hint="Optional · 10 digits, for WhatsApp bills and reminders">
            <input className={`input ${e('phone') ? 'invalid' : ''}`} value={draft.phone} inputMode="tel" maxLength={18} autoComplete="tel"
              onChange={(ev) => setDraft({ ...draft, phone: ev.target.value.replace(/[^\d+ ()-]/g, '') })}
              onBlur={() => { const m = normalizeMobile(draft.phone); if (m !== null) setDraft((d) => ({ ...d, phone: m })); }} placeholder="98765 43210" />
          </Field>
          <Field label="Email" error={e('email')}>
            <input className={`input ${e('email') ? 'invalid' : ''}`} value={draft.email} onChange={(ev) => setDraft({ ...draft, email: ev.target.value })} placeholder="name@example.com" />
            <EmailFix value={draft.email} onChange={(v) => setDraft((d) => ({ ...d, email: v }))} />
          </Field>
          <Field label="State (place of supply)" hint={draft.state && draft.state !== orgState ? 'Inter-state → IGST applies' : 'Intra-state → CGST + SGST'}>
            <select className="select" value={draft.state} onChange={(ev) => setDraft({ ...draft, state: ev.target.value })}>
              {INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="Credit limit" hint="Invoices past this need confirmation. 0 = no limit">
            <div className="input-addon"><span>₹</span><input className="input" type="number" min={0} step={1000} value={draft.creditLimit || ''} placeholder="0" onChange={(ev) => setDraft({ ...draft, creditLimit: Math.max(0, Number(ev.target.value) || 0) })} /></div>
          </Field>
          <Field label="Billing address" className="span-all">
            <textarea className="textarea" value={draft.address} onChange={(ev) => setDraft({ ...draft, address: ev.target.value })} />
          </Field>
        </div>
      </Modal>

      <ConfirmModal
        open={!!del}
        onClose={() => setDel(null)}
        title="Delete customer?"
        typeToConfirm="DELETE"
        busy={remove.isPending}
        text={<>{del?.companyName || del?.name} ({del?.customId}) will be removed, along with any notes kept against them. Their ID won’t be reused. This cannot be undone.</>}
        onConfirm={() => remove.mutate(del!.id, { onSuccess: () => setDel(null) })}
      />

      <ConfirmModal open={wipeAll} onClose={() => setWipeAll(false)} title="Delete every customer?"
        typeToConfirm="DELETE" busy={wipe.isPending} confirmLabel={wipe.isPending ? 'Deleting…' : 'Delete'}
        text={<>All {customers.length} customers will be removed. Anyone still named on an invoice, order, challan, repeating invoice, licence or field visit is archived instead, so your records keep making sense — we’ll tell you which. This cannot be undone.</>}
        onConfirm={() => wipe.mutate({ all: true }, { onSuccess: (r) => { setWipeAll(false); if (r.archived) setKept(r); } })} />

      {/* Never let anyone quietly survive a delete without saying so. */}
      <Modal open={!!kept} onClose={() => setKept(null)} title="Some customers were kept" subtitle={`${kept?.deleted ?? 0} deleted · ${kept?.archived ?? 0} archived instead`}
        footer={<button className="btn btn-primary" onClick={() => setKept(null)}>Got it</button>}>
        <p className="muted">These are named on records that have to go on making sense, so they were archived — hidden from your lists and pickers — rather than removed.</p>
        <div className="imp-problems" style={{ marginTop: 10 }}>
          {(kept?.kept ?? []).map((k) => <div key={k.id} className="small"><strong>{k.name}</strong> — on {k.reason}</div>)}
        </div>
      </Modal>
      <CsvImport kind="customers" open={importOpen} onClose={() => setImportOpen(false)} endpoint="/shop/customers/import" title="Import customers" template={CUSTOMER_TEMPLATE} invalidate={['customers', 'nextCustomerId']} />
    </div>
  );
}

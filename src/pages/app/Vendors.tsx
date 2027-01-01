import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExportMenu } from '@/components/ExportMenu';
import { CsvImport } from '@/components/CsvImport';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Truck, Phone, Mail, ClipboardList, FileText, X, Upload, Trash2 } from 'lucide-react';
import { api, fieldErrors } from '@/api/client';
import { useBills, useMut, usePurchaseOrders, useVendors } from '@/api/hooks';
import { useShopUser } from '@/context/AuthContext';
import { ConfirmModal, EmptyState, Field, Modal, PageHeader, SearchInput, StatCard } from '@/components/ui';
import { GstinField, fillEmpty } from '@/components/GstinField';
import { Hint, Thumb } from '@/components/kit';
import { money, todayISO } from '@/lib/format';
import { GSTIN_RE, INDIAN_STATES, stateFromCode } from '../../../shared/gst';
import { PartyStatement } from '@/components/PartyStatement';
import { Attachments, attachFile } from '@/components/Attachments';
import { SmartUpload, type PendingFile } from '@/components/SmartUpload';
import { applyParty, partyRows } from '@/lib/partyFill';
import { useShopUser as useMe } from '@/context/AuthContext';
import type { Bill, Vendor } from '@/api/types';
import { EMAIL_RULE, VENDOR_PHONE_RULE, isValidEmailOrEmpty, isValidVendorPhoneOrEmpty } from '../../../shared/contact';
import { EmailInput, VendorPhoneInput } from '@/components/QuickAdd';

const VENDOR_TEMPLATE = 'Name,GSTIN,Phone,Email,State\r\nShankar Steels,33AABCS1234M1Z7,9840055555,shankar@example.com,Tamil Nadu\r\nNila Packaging,,044 2345 6789,nila@example.com,Tamil Nadu\r\n';

function VendorFiles({ id }: { id: string }) {
  const me = useMe();
  return <Attachments entity="vendor" entityId={id} canWrite={me.can('purchases.write')} title="Documents" />;
}

function VendorPanel({ v, bills, onClose }: { v: Vendor; bills: Bill[]; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal')) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const mine = bills.filter((b) => b.vendorId === v.id);
  const overdue = mine.filter((b) => b.status === 'Overdue' || (b.balance > 0 && b.dueDate < todayISO()));
  return (
    <aside className="split-panel" aria-label={`${v.name} details`}>
      <div className="split-panel-head">
        <div style={{ flex: 1, minWidth: 0 }}><h2>{v.name}</h2><div className="small muted">{v.gstin ? `GSTIN ${v.gstin}` : 'Unregistered'}{v.state ? ` · ${v.state}` : ''}</div></div>
        <button className="icon-btn" onClick={onClose} aria-label="Close panel" title="Esc"><X size={18} /></button>
      </div>
      <div className="split-panel-body stack" style={{ gap: 16 }}>
        <div className="kpi-row">
          <div><div className="k">You owe</div><div className="v">{money(v.payable)}</div></div>
          <div><div className="k">Overdue</div><div className="v">{money(overdue.reduce((s, b) => s + b.balance, 0))}</div></div>
          <div><div className="k">Bills</div><div className="v">{mine.length}</div></div>
          <div><div className="k">Billed to date</div><div className="v">{money(mine.reduce((s, b) => s + b.amount, 0))}</div></div>
        </div>
        <VendorFiles id={v.id} />
        <PartyStatement url={`/shop/vendors/${v.id}/statement`} name={v.name} debitLabel="Paid" creditLabel="Billed" linkFor={() => '/app/purchases/bills'} />
      </div>
    </aside>
  );
}

const blank = { name: '', gstin: '', phone: '', email: '', state: 'Tamil Nadu' };

export default function Vendors() {
  const me = useShopUser();
  const canWrite = me.can('purchases.write');
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data: vendors = [], isLoading } = useVendors();
  const bills = useBills().data ?? [];
  const orders = usePurchaseOrders().data ?? [];
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [vendor, setVendor] = useState(blank);
  const [touched, setTouched] = useState(false);
  const [serverErr, setServerErr] = useState<Record<string, string>>({});
  const [vendFile, setVendFile] = useState<PendingFile | null>(null);
  /** Removing a supplier for good. Anyone still on a bill, order, expense or payment is kept and named back. */
  const [del, setDel] = useState<{ ids?: string[]; all?: boolean; what: string } | null>(null);
  const [kept, setKept] = useState<{ deleted: number; kept: Array<{ id: string; name: string; reason: string }> } | null>(null);
  const selectedId = params.get('v');
  const selected = vendors.find((x) => x.id === selectedId) ?? null;
  const select = (id: string | null) => { if (id) params.set('v', id); else params.delete('v'); setParams(params, { replace: true }); };
  const closePanel = useCallback(() => select(null), [params]);
  const create = useMut((b: typeof blank) => api.post<Vendor>('/shop/vendors', b), [['vendors']], { success: 'Vendor added', silentError: true });
  const wipe = useMut(
    (b: { ids?: string[]; all?: boolean }) => api.post<{ deleted: number; kept: Array<{ id: string; name: string; reason: string }> }>('/shop/vendors/delete', { ...b, confirm: 'DELETE' }),
    [['vendors']],
    { success: (r) => (r.kept.length ? `${r.deleted} deleted · ${r.kept.length} kept` : `${r.deleted} vendor${r.deleted === 1 ? '' : 's'} deleted`) },
  );

  const start = () => { setVendor(blank); setTouched(false); setServerErr({}); setVendFile(null); setOpen(true); };
  useEffect(() => { if (params.get('new') && canWrite) { start(); setParams({}, { replace: true }); } }, [params]);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return vendors.filter((v) => !s || [v.name, v.gstin, v.phone, v.email].some((x) => x.toLowerCase().includes(s)));
  }, [vendors, q]);
  const errs = { name: !vendor.name.trim() ? 'Vendor name is required' : '', gstin: vendor.gstin && !GSTIN_RE.test(vendor.gstin) ? 'Invalid GSTIN (15 characters, e.g. 33ABCDE1234F1Z5)' : '',
    phone: isValidVendorPhoneOrEmpty(vendor.phone) ? '' : VENDOR_PHONE_RULE, email: isValidEmailOrEmpty(vendor.email) ? '' : EMAIL_RULE };
  const err = (k: keyof typeof errs) => (touched ? errs[k] : '') || serverErr[k] || '';
  const fyStart = (() => { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-04-01`; })();

  const [importOpen, setImportOpen] = useState(false);

  return (
    <div className="page">
      <PageHeader title="Vendors" subtitle="The suppliers you buy from — with what you owe each of them."
        actions={<><ExportMenu disabled={!rows.length} table={() => ({
          title: 'Vendors', subtitle: `${rows.length} vendors`, filename: 'vendors',
          columns: [{ label: 'Vendor' }, { label: 'GSTIN' }, { label: 'State' }, { label: 'Phone' }, { label: 'Email' }, { label: 'Payable', money: true }],
          rows: rows.map((v) => ({ cells: [v.name, v.gstin, v.state, v.phone, v.email, v.payable] })),
        })} />{canWrite && <button className="btn btn-secondary" onClick={() => setImportOpen(true)}><Upload size={15} /> Import</button>}{me.user.role === 'Owner' && vendors.length > 0 && <button className="btn btn-secondary" style={{ color: 'var(--red-600)' }} onClick={() => setDel({ all: true, what: 'every vendor' })}><Trash2 size={15} /> Delete all</button>}{canWrite && <button className="btn btn-primary" onClick={start}><Plus size={16} /> New Vendor</button>}</>} />
      <Hint id="vendors" title="Why add vendors?">
        <p>Vendors are needed for purchase orders, bills and expenses. Add their <strong>GSTIN</strong> so the GST you pay them is counted as input tax credit in GSTR-3B.</p>
      </Hint>
      <div className="stat-grid">
        <StatCard label="Vendors" value={vendors.length} icon={Truck} tone="violet" foot={`${vendors.filter((v) => v.gstin).length} GST registered`} />
        <StatCard label="Total payables" value={money(vendors.reduce((s, v) => s + v.payable, 0))} icon={FileText} tone="red" foot="Open bills across vendors" />
        <StatCard label="Purchases this FY" value={money(bills.filter((b) => b.date >= fyStart).reduce((s, b) => s + b.amount, 0))} icon={ClipboardList} tone="blue" foot="Bills since 1 April" />
        <StatCard label="Open purchase orders" value={orders.filter((o) => o.status === 'Issued' || o.status === 'Partially Received').length} icon={Truck} tone="green" foot="Awaiting goods" />
      </div>

      <div className={`split-page mt-16 ${selected ? 'has-detail' : ''}`}>
      <div className="card">
        <div className="toolbar"><div className="toolbar-left"><SearchInput value={q} onChange={setQ} placeholder="Search vendor, GSTIN, phone…" /></div></div>
        <div className="table-wrap">
          {isLoading ? <div className="skeleton" style={{ height: 200, margin: 16 }} /> : rows.length === 0 ? (
            <EmptyState icon={Truck} title={vendors.length ? 'No vendors match' : 'No vendors yet'} text="Add the suppliers you buy from." action={canWrite && <button className="btn btn-primary" onClick={start}><Plus size={15} /> New Vendor</button>} />
          ) : (
            <table className="table">
              <thead><tr><th>Vendor</th><th className="hide-split">GSTIN</th><th className="hide-split">State</th><th className="hide-split">Contact</th><th className="num">Bills</th><th className="num">Payables</th><th className="hide-split" /></tr></thead>
              <tbody>
                {rows.map((v) => (
                  <tr key={v.id} className={`row-click ${v.id === selectedId ? 'row-selected' : ''}`} onClick={() => select(v.id === selectedId ? null : v.id)} aria-selected={v.id === selectedId}>
                    <td><div className="name-cell"><Thumb name={v.name} size={36} /><span className="title">{v.name}</span></div></td>
                    <td className="hide-split">{v.gstin ? <span className="chip mono">{v.gstin}</span> : <span className="muted small">Unregistered</span>}</td>
                    <td className="muted hide-split">{v.state || '—'}</td>
                    <td className="hide-split">{v.phone && <div className="small row" style={{ gap: 4 }}><Phone size={12} /> {v.phone}</div>}{v.email && <div className="muted row" style={{ gap: 4 }}><Mail size={12} /> {v.email}</div>}</td>
                    <td className="num">{bills.filter((b) => b.vendorId === v.id).length}</td>
                    <td className="num strong" style={v.payable > 0 ? { color: 'var(--red-600)' } : undefined}>{money(v.payable)}</td>
                    <td className="num hide-split" onClick={(e) => e.stopPropagation()}>
                      {canWrite && <button className="btn btn-soft btn-sm" onClick={() => navigate('/app/purchases/orders?new=1')}>New PO</button>}
                      {canWrite && <button className="icon-btn danger" title="Delete permanently" aria-label={`Delete ${v.name}`} style={{ marginLeft: 6 }} onClick={() => setDel({ ids: [v.id], what: `“${v.name}”` })}><Trash2 size={15} /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {selected && <VendorPanel key={selected.id} v={selected} bills={bills} onClose={closePanel} />}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="New vendor" footer={<><button className="btn btn-secondary" onClick={() => setOpen(false)}>Cancel</button><button className="btn btn-primary" disabled={create.isPending} onClick={() => {
        setTouched(true); setServerErr({});
        if (Object.values(errs).some(Boolean)) return;
        create.mutate(vendor, { onSuccess: (v) => { setOpen(false); if (vendFile) void attachFile('vendor', v.id, vendFile.file.name, vendFile.dataUrl).catch(() => undefined); }, onError: (e) => setServerErr(fieldErrors(e)) });
      }}>Save vendor</button></>}>
        <div style={{ marginBottom: 16 }}>
          <SmartUpload kind="vendor" title="Fill from a GST certificate, visiting card or bill" hint="Name, GSTIN, phone, email and state are read from the document."
            toRows={(r) => partyRows(r.data.party, vendor, false)} onApply={(keys, r, file) => { setVendor((d) => applyParty({ ...d }, keys, r.data.party, false)); setVendFile(file); }} />
          {vendFile && <div className="small muted" style={{ marginTop: 6 }}>{vendFile.file.name} will be kept on the vendor.</div>}
        </div>
        <div className="form-grid">
          <div className="span-all">
            <GstinField value={vendor.gstin} error={err('gstin')} forWhat="vendor" label="GSTIN (needed to claim input tax credit)" optionalHint="Type or paste it, then Validate fills the name and state"
              onChange={(g) => setVendor((v) => ({ ...v, gstin: g, state: (g.length >= 2 && stateFromCode(g.slice(0, 2))) || v.state }))}
              onFill={(d) => setVendor((v) => ({ ...v, name: fillEmpty(v.name, d.legalName || d.tradeName), state: d.state || v.state }))} />
          </div>
          <Field label="Vendor name" required error={err('name')} className="span-all"><input className={`input ${err('name') ? 'invalid' : ''}`} value={vendor.name} onChange={(e) => setVendor({ ...vendor, name: e.target.value })} placeholder="e.g. Sri Balaji Distributors" /></Field>
          <Field label="State"><select className="select" value={vendor.state} onChange={(e) => setVendor({ ...vendor, state: e.target.value })}>{INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Phone" error={err('phone')} hint="Optional · mobile or landline with STD code"><VendorPhoneInput value={vendor.phone} invalid={!!err('phone')} onChange={(v) => setVendor({ ...vendor, phone: v })} /></Field>
          <Field label="Email" error={err('email')} hint="Optional"><EmailInput value={vendor.email} invalid={!!err('email')} onChange={(v) => setVendor({ ...vendor, email: v })} /></Field>
        </div>
      </Modal>

      <ConfirmModal open={!!del} onClose={() => setDel(null)} title={del?.all ? 'Delete every vendor?' : 'Delete for good?'}
        typeToConfirm="DELETE" busy={wipe.isPending} confirmLabel={wipe.isPending ? 'Deleting…' : 'Delete'}
        text={<>
          {del?.all ? <>Every one of your {vendors.length} vendors will be removed. </> : <>{del?.what} will be removed. </>}
          Anyone still named on a purchase bill, order, expense, payment, or the serial number of something they supplied is kept — we’ll tell you which. This cannot be undone.
        </>}
        onConfirm={() => wipe.mutate({ ids: del?.ids, all: del?.all }, { onSuccess: (r) => { setDel(null); if (r.kept.length) setKept(r); } })} />

      {/* Never let anyone quietly survive a delete without saying so. */}
      <Modal open={!!kept} onClose={() => setKept(null)} title="Some vendors were kept" subtitle={`${kept?.deleted ?? 0} deleted · ${kept?.kept.length ?? 0} kept`}
        footer={<button className="btn btn-primary" onClick={() => setKept(null)}>Got it</button>}>
        <p className="muted">These are named on purchase records that have to go on making sense, so they were left as they are.</p>
        <div className="imp-problems" style={{ marginTop: 10 }}>
          {(kept?.kept ?? []).map((k) => <div key={k.id} className="small"><strong>{k.name}</strong> — on {k.reason}</div>)}
        </div>
      </Modal>

      <CsvImport kind="vendors" open={importOpen} onClose={() => setImportOpen(false)} endpoint="/shop/vendors/import"
        title="Import vendors" template={VENDOR_TEMPLATE} invalidate={['vendors']} />
    </div>
  );
}

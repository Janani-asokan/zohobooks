import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileText, Loader2, Save } from 'lucide-react';
import { api } from '@/api/client';
import { Badge, Field } from '@/components/ui';
import { useToast } from '@/context/ToastContext';

interface Seller {
  legalName: string; gstin: string; cin: string; address: string; state: string; email: string; phone: string; sac: string;
  ready: boolean; gstinState: string | null; fromEnv: boolean; missing: string[];
}

/**
 * Super admin → Configuration → the supplier on a subscription tax invoice.
 *
 * Why this screen exists. GST is added to every subscription at checkout and collected from the shop. The tax
 * invoice that must go with it is only issued once a GSTIN is on file — and that used to mean an environment
 * variable on the server, so the gap between taking the tax and issuing the document was an SSH session
 * somebody had to remember to make. It stayed open for weeks. The state of it is now visible on the screen
 * where every other platform setting lives, and it says plainly when invoices are not being issued.
 */
export function SellerIdentityCard() {
  const q = useQuery({ queryKey: ['platform', 'seller'], queryFn: () => api.get<Seller>('/platform/seller') });
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ legalName: '', gstin: '', cin: '', address: '', state: '', email: '', phone: '', sac: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Record<string, string>>({});
  const s = q.data;
  useEffect(() => {
    if (s) setF({ legalName: s.legalName, gstin: s.gstin, cin: s.cin, address: s.address, state: s.state, email: s.email, phone: s.phone, sac: s.sac });
  }, [s]);

  const save = async () => {
    setBusy(true); setErr({});
    try {
      const r = await api.put<Seller>('/platform/seller', f);
      await qc.invalidateQueries({ queryKey: ['platform', 'seller'] });
      toast('success', r.ready ? 'Tax invoices are on' : 'Saved',
        r.ready ? 'Every subscription payment from now on gets a numbered GST invoice by email.' : `Still missing: ${r.missing.join(', ')}.`);
    } catch (e) {
      const f = (e as { fields?: Record<string, string> }).fields;
      if (f) setErr(f);
      toast('error', (e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <section className="card">
      <div className="card-header">
        <div className="row" style={{ gap: 14 }}>
          <span className="stat-icon tone-blue"><FileText size={19} /></span>
          <div>
            <h3>Us, on a subscription tax invoice</h3>
            <p>The supplier details printed on the GST invoice a shop receives for its own subscription.</p>
          </div>
        </div>
        {s && (s.ready
          ? <Badge tone="green"><CheckCircle2 size={14} /> Invoices are being issued</Badge>
          : <Badge tone="red"><AlertTriangle size={14} /> No invoices are being issued</Badge>)}
      </div>
      <div className="card-body">
        {s && !s.ready && (
          <p className="small" style={{ margin: '0 0 14px', color: 'var(--red-700, #a1251b)' }}>
            <strong>GST is being collected on every subscription and no invoice is going out with it.</strong>{' '}
            Still needed: {s.missing.join(', ')}. A tax invoice is only valid with a real GSTIN on it, so nothing
            is issued until one is here — we would rather send a shop nothing than something that looks official
            and isn’t.
          </p>
        )}
        {s?.fromEnv && (
          <p className="small muted" style={{ margin: '0 0 14px' }}>
            Some of these are also set on the server itself. Anything you fill in here wins; anything left empty
            falls back to the server’s value.
          </p>
        )}
        <div className="form-grid">
          <Field label="Legal name" hint="Exactly as registered, not the brand name.">
            <input className="input" value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} placeholder="Example Software Labs Private Limited" />
          </Field>
          <Field label="GSTIN" required error={err.gstin} hint="15 characters. This is what switches invoicing on.">
            <input className={`input mono ${err.gstin ? 'invalid' : ''}`} value={f.gstin} maxLength={15}
              onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '') })} placeholder="32AAAAA0000A1Z5" />
          </Field>
          <Field label="Registered address" hint="As on the GST certificate. It prints over several lines.">
            <textarea className="input" rows={3} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
          </Field>
          <Field label="State"><input className="input" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} placeholder="Kerala" /></Field>
          <Field label="CIN" hint="Company identification number, if you are a company."><input className="input mono" value={f.cin} onChange={(e) => setF({ ...f, cin: e.target.value.toUpperCase() })} /></Field>
          <Field label="SAC" hint="Service accounting code. 997331 is licensing of off-the-shelf software."><input className="input mono" value={f.sac} onChange={(e) => setF({ ...f, sac: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Email on the invoice"><input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Phone on the invoice"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        </div>
        {s?.gstinState && <p className="small muted" style={{ margin: '10px 0 0' }}>This GSTIN is registered in <strong>{s.gstinState}</strong>. Shops in that state are charged CGST + SGST; everyone else, IGST.</p>}
        <div className="row" style={{ gap: 10, marginTop: 14 }}>
          <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>
            {busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save
          </button>
        </div>
      </div>
    </section>
  );
}

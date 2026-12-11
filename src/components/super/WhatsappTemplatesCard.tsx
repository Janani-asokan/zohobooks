import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, MessageCircle, Save, X } from 'lucide-react';
import { api } from '@/api/client';
import { Badge, Field, Toggle } from '@/components/ui';
import { useToast } from '@/context/ToastContext';

type PayValue = 'customer' | 'shop' | 'invoice' | 'amount' | 'balance' | 'date';
interface WaView {
  apiReady: boolean;
  pay: { name: string; lang: string; enabled: boolean; vars: PayValue[] };
  otp: { name: string; lang: string; enabled: boolean; codeInButton: boolean };
  values: PayValue[];
}

/** What each value is, and what it looks like in a real message, so the order is easy to get right. */
const LABELS: Record<PayValue, [string, string]> = {
  customer: ['Customer name', 'Ravi Kumar'],
  shop: ['Shop name', 'Aravind Computer Store'],
  invoice: ['Invoice number', 'INV-2026-27-0019'],
  amount: ['Amount paid', '₹2,398.00'],
  balance: ['Balance left', '₹0.00'],
  date: ['Date', '11 Dec 2026'],
};

/**
 * Super admin → Configuration → WhatsApp messages. Two templates leave the platform: the confirmation a customer
 * gets when a shop records their payment, and the sign-in code.
 *
 * Only the template names, languages and variable order are set here. Meta will not deliver a template it has not
 * approved, and every WhatsApp Business account has its own, so these cannot be hard-coded. The access token and
 * phone number ID stay in the server's environment and never pass through this form.
 */
export function WhatsappTemplatesCard() {
  const q = useQuery({ queryKey: ['platform', 'whatsapp'], queryFn: () => api.get<WaView>('/platform/whatsapp') });
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<Omit<WaView, 'values' | 'apiReady'>>({
    pay: { name: '', lang: 'en', enabled: false, vars: ['customer', 'shop', 'invoice', 'amount', 'balance'] },
    otp: { name: '', lang: 'en_US', enabled: false, codeInButton: false },
  });
  const [busy, setBusy] = useState(false);
  const s = q.data;
  useEffect(() => { if (s) setF({ pay: s.pay, otp: s.otp }); }, [s]);

  const all = s?.values ?? (Object.keys(LABELS) as PayValue[]);
  const unused = all.filter((v) => !f.pay.vars.includes(v));
  const setVars = (vars: PayValue[]) => setF({ ...f, pay: { ...f.pay, vars } });
  const move = (i: number, by: number) => {
    const v = [...f.pay.vars];
    const j = i + by;
    if (j < 0 || j >= v.length) return;
    [v[i], v[j]] = [v[j]!, v[i]!];
    setVars(v);
  };

  const save = async () => {
    setBusy(true);
    try {
      await api.put('/platform/whatsapp', f);
      await qc.invalidateQueries({ queryKey: ['platform', 'whatsapp'] });
      toast('success', 'WhatsApp templates saved', [f.pay.enabled ? 'Payment confirmation: on.' : 'Payment confirmation: off.', f.otp.enabled ? 'Sign-in code: on.' : 'Sign-in code: off.'].join(' '));
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); }
  };

  // The template body as Meta will fill it in, so a wrong order shows up here rather than in a customer's chat.
  const preview = f.pay.vars.map((v, i) => `{{${i + 1}}} = ${LABELS[v][1]}`).join('   ·   ');

  return (
    <section className="card">
      <div className="card-header">
        <div className="row" style={{ gap: 14 }}>
          <span className="stat-icon tone-sage"><MessageCircle size={19} /></span>
          <div><h3>WhatsApp messages</h3><p>The payment confirmation a customer gets, and the sign-in code. Each one is an approved WhatsApp template.</p></div>
        </div>
        {s && <Badge tone={s.pay.enabled || s.otp.enabled ? 'green' : !s.apiReady ? 'gray' : 'amber'}>
          {!s.apiReady ? 'API not set up' : [s.pay.enabled && 'Payments on', s.otp.enabled && 'Sign-in on'].filter(Boolean).join(' · ') || 'Set up, switched off'}
        </Badge>}
      </div>
      <div className="card-body stack" style={{ gap: 12 }}>
        {s && !s.apiReady && (
          <div className="small" style={{ color: 'var(--amber-700, #92400e)' }}>
            The WhatsApp Business API is not configured on the server, so nothing can be sent yet. Set WHATSAPP_TOKEN and
            WHATSAPP_PHONE_ID in the server’s environment first; the names and settings below can be filled in now and saved once it is.
          </div>
        )}
        <div className="small muted">
          Get each template approved in WhatsApp Manager → Account tools → Message templates, then paste its exact name here.
          Meta rejects a template it has not approved, and the name is case-sensitive (lower case, digits and underscores).
        </div>

        <div className="small strong">Payment confirmation</div>
        <div className="small muted">Sent when a shop records a payment against an issued invoice, to the customer’s saved mobile number. A counter sale at the POS does not send one.</div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="Template name"><input className="input mono" style={{ width: 260, maxWidth: '100%' }} value={f.pay.name} onChange={(e) => setF({ ...f, pay: { ...f.pay, name: e.target.value.trim().toLowerCase() } })} placeholder="e.g. payment_received" /></Field>
          <Field label="Language code"><input className="input mono" style={{ width: 120 }} value={f.pay.lang} onChange={(e) => setF({ ...f, pay: { ...f.pay, lang: e.target.value.trim() } })} placeholder="en" /></Field>
        </div>
        <div className="small strong">Which value goes into {'{{1}}'}, {'{{2}}'} … (drag-free: use the arrows)</div>
        <div className="stack" style={{ gap: 6 }}>
          {f.pay.vars.map((v, i) => (
            <div key={v} className="row" style={{ gap: 8, alignItems: 'center' }}>
              <span className="mono small" style={{ width: 44 }}>{`{{${i + 1}}}`}</span>
              <span style={{ minWidth: 150 }}>{LABELS[v][0]}</span>
              <span className="small muted" style={{ flex: 1 }}>{LABELS[v][1]}</span>
              <button type="button" className="icon-btn" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
              <button type="button" className="icon-btn" title="Move down" disabled={i === f.pay.vars.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
              <button type="button" className="icon-btn" title="Remove" onClick={() => setVars(f.pay.vars.filter((x) => x !== v))}><X size={14} /></button>
            </div>
          ))}
          {!f.pay.vars.length && <div className="small muted">No values yet. Add the ones your template uses, in its order.</div>}
          {unused.length > 0 && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
              {unused.map((v) => <button key={v} type="button" className="btn btn-secondary btn-sm" onClick={() => setVars([...f.pay.vars, v])}>+ {LABELS[v][0]}</button>)}
            </div>
          )}
        </div>
        {!!f.pay.vars.length && <div className="small muted mono">{preview}</div>}
        <Toggle checked={f.pay.enabled} onChange={(v) => setF({ ...f, pay: { ...f.pay, enabled: v } })} label="Send a WhatsApp confirmation when a payment is recorded" />

        <div className="divider" />
        <div className="small strong">Sign-in code on WhatsApp</div>
        <div className="small muted">
          An authentication template, whose only body variable is the code. The sign-in page then offers “Send code on WhatsApp”
          beside the SMS option. If the template has a one-tap copy button, switch on the button copy below, otherwise Meta refuses the send.
        </div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="Template name"><input className="input mono" style={{ width: 260, maxWidth: '100%' }} value={f.otp.name} onChange={(e) => setF({ ...f, otp: { ...f.otp, name: e.target.value.trim().toLowerCase() } })} placeholder="e.g. login_code" /></Field>
          <Field label="Language code"><input className="input mono" style={{ width: 120 }} value={f.otp.lang} onChange={(e) => setF({ ...f, otp: { ...f.otp, lang: e.target.value.trim() } })} placeholder="en_US" /></Field>
        </div>
        <Toggle checked={f.otp.codeInButton} onChange={(v) => setF({ ...f, otp: { ...f.otp, codeInButton: v } })} label="The template has a one-tap copy button" />
        <Toggle checked={f.otp.enabled} onChange={(v) => setF({ ...f, otp: { ...f.otp, enabled: v } })} label="Offer sign-in codes on WhatsApp" />

        <div className="row">
          <button className="btn btn-primary" disabled={busy} onClick={() => void save()}><Save size={15} /> {busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </section>
  );
}

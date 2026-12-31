import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, MessageCircle, Pencil, RefreshCw, Save, Send, X } from 'lucide-react';
import { api } from '@/api/client';
import { Badge, Field, Toggle } from '@/components/ui';
import { useToast } from '@/context/ToastContext';

type PayValue = 'customer' | 'shop' | 'invoice' | 'amount' | 'balance' | 'date';
interface WaView {
  ready: boolean;
  integratedNumber: string;
  pay: { name: string; lang: string; enabled: boolean; vars: PayValue[] };
  otp: { widgetId: string; enabled: boolean; retryChannel: string; mode: 'widget' | 'template'; template: { name: string; lang: string } };
  values: PayValue[];
}
interface WaTemplate { name: string; language: string; status: string; body: string; variables: number; category: string }
type Result = { ok: boolean; error?: string; to?: string; said?: string; reqId?: string } | null;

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
 * Super admin → Configuration → WhatsApp (MSG91). Two things leave the platform on WhatsApp: the confirmation a
 * customer gets when a shop records their payment, and the sign-in code.
 *
 * Both use the MSG91 auth key already saved under SMS, so no key is entered or shown here. The sender number and
 * the templates are fetched from MSG91 rather than typed, which means a template that does not exist, or is not
 * approved yet, cannot be chosen at all — and the number of variables comes from the template itself.
 */
export function WhatsappTemplatesCard() {
  const q = useQuery({ queryKey: ['platform', 'whatsapp'], queryFn: () => api.get<WaView>('/platform/whatsapp') });
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<Omit<WaView, 'values' | 'ready'>>({
    integratedNumber: '', pay: { name: '', lang: '', enabled: false, vars: [] }, otp: { widgetId: '', enabled: false, retryChannel: '', mode: 'widget', template: { name: '', lang: '' } },
  });
  const [busy, setBusy] = useState('');
  const [phone, setPhone] = useState('');
  const [payTest, setPayTest] = useState<Result>(null);
  const [otpPhone, setOtpPhone] = useState('');
  // MSG91's own lists are a convenience, not the source of truth. If the account cannot read them — the lookup is
  // a different permission from sending, and it answers differently per account — the sender and the template can
  // be typed in exactly as MSG91 shows them, and everything else works the same.
  const [manual, setManual] = useState(false);
  const [otpTest, setOtpTest] = useState<Result>(null);
  const s = q.data;
  // Fill in over the defaults rather than replacing them. A server that leaves a field out -- an older one
  // during a deploy, say -- would otherwise hand an undefined straight to an input, which empties the box and
  // can white-screen the page; this way the worst case is a field showing its default.
  useEffect(() => {
    if (!s) return;
    setF((prev) => ({
      integratedNumber: s.integratedNumber ?? '',
      pay: { ...prev.pay, ...s.pay },
      otp: { ...prev.otp, ...s.otp, template: { ...prev.otp.template, ...s.otp?.template } },
    }));
  }, [s]);

  const numbers = useQuery({
    queryKey: ['platform', 'whatsapp', 'numbers'],
    queryFn: () => api.get<{ ok: boolean; error?: string; numbers: string[] }>('/platform/whatsapp/numbers'),
    enabled: !!s?.ready,
  });
  const templates = useQuery({
    queryKey: ['platform', 'whatsapp', 'templates', f.integratedNumber],
    queryFn: () => api.get<{ ok: boolean; error?: string; templates: WaTemplate[] }>(`/platform/whatsapp/templates?number=${encodeURIComponent(f.integratedNumber)}`),
    enabled: !!s?.ready && !!f.integratedNumber,
  });

  const chosen = templates.data?.templates.find((t) => t.name === f.pay.name && t.language === f.pay.lang);
  // Typing them in is offered as soon as a lookup fails, so a refused list never blocks the whole feature.
  const lookupFailed = (numbers.data && !numbers.data.ok) || (templates.data && !templates.data.ok) || numbers.isError || templates.isError;
  const byHand = manual || !!lookupFailed;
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
  // The template itself says how many variables it takes, so a mismatch is caught before anything is sent.
  const wrongCount = !!chosen && !!chosen.body && chosen.variables !== f.pay.vars.length;
  // WhatsApp will not deliver an authentication template as anything but a sign-in code, whatever MSG91 accepts.
  const authTemplate = (chosen?.category === 'AUTHENTICATION') || /(^|_)(otp|auth|authentication)(_|$)/i.test(f.pay.name);
  // MSG91 does not always return the template's text; without it the variable count cannot be checked here.
  const bodyUnknown = !!f.pay.name && !!chosen && !chosen.body;

  const save = async () => {
    setBusy('save');
    try {
      await api.put('/platform/whatsapp', f);
      await qc.invalidateQueries({ queryKey: ['platform', 'whatsapp'] });
      toast('success', 'WhatsApp settings saved', [f.pay.enabled ? 'Payment confirmation: on.' : 'Payment confirmation: off.', f.otp.enabled ? 'Sign-in codes: on.' : 'Sign-in codes: off.'].join(' '));
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(''); }
  };
  const runPayTest = async () => {
    setBusy('pay'); setPayTest(null);
    try { setPayTest(await api.post('/platform/whatsapp/test', { phone, name: f.pay.name, lang: f.pay.lang, vars: f.pay.vars, number: f.integratedNumber })); }
    catch (e) { setPayTest({ ok: false, error: (e as Error).message }); } finally { setBusy(''); }
  };
  const runOtpTest = async () => {
    setBusy('otp'); setOtpTest(null);
    try {
      setOtpTest(await api.post('/platform/whatsapp/otp-test', {
        phone: otpPhone, widgetId: f.otp.widgetId, retryChannel: f.otp.retryChannel,
        mode: f.otp.mode, templateName: f.otp.template.name, templateLang: f.otp.template.lang, number: f.integratedNumber,
      }));
    }
    catch (e) { setOtpTest({ ok: false, error: (e as Error).message }); } finally { setBusy(''); }
  };

  // MSG91 queues the message and answers at once, so a success here means it accepted the request — not that
  // WhatsApp delivered anything. Saying "sent" would have the super admin hunting the phone for a message that
  // WhatsApp refused further down the line.
  const result = (r: Result, good: string) => r && (
    <div className="small" style={{ color: r.ok ? 'var(--green-700, #15803d)' : 'var(--red-600)' }}>
      {r.ok
        ? <>
            {good}{r.to ? ` for ${r.to}` : ''}{r.said ? ` — “${r.said}”` : ''}.
            {r.reqId && <> Request ID <span className="mono">{r.reqId}</span>.</>}
            {' '}If nothing arrives on the phone, MSG91 took the request but did not deliver it. That is decided inside MSG91:
            for a sign-in code, by the widget’s Channels Configuration and the template behind each channel; for a payment
            confirmation, by the template’s category and its variable count. MSG91’s support can trace it from the request ID.
          </>
        : `MSG91 said: ${r.error}`}
    </div>
  );

  return (
    <section className="card">
      <div className="card-header">
        <div className="row" style={{ gap: 14 }}>
          <span className="stat-icon tone-sage"><MessageCircle size={19} /></span>
          <div><h3>WhatsApp (MSG91)</h3><p>The payment confirmation a customer gets, and sign-in codes on WhatsApp. Both use the MSG91 key saved under SMS.</p></div>
        </div>
        {s && <Badge tone={s.pay.enabled || s.otp.enabled ? 'green' : !s.ready ? 'gray' : 'amber'}>
          {!s.ready ? 'No MSG91 key' : [s.pay.enabled && 'Payments on', s.otp.enabled && 'Sign-in on'].filter(Boolean).join(' · ') || 'Set up, switched off'}
        </Badge>}
      </div>
      <div className="card-body stack" style={{ gap: 12 }}>
        {s && !s.ready && <div className="small" style={{ color: 'var(--red-600)' }}>Add the MSG91 auth key under SMS above. WhatsApp uses the same key, so there is nothing else to enter.</div>}

        {/* ---- Sender ---- */}
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="WhatsApp number that sends" hint={byHand ? 'With the country code, e.g. 919840012345' : 'Read from your MSG91 account'}>
            {byHand ? (
              <input className="input mono" style={{ width: 240 }} value={f.integratedNumber} disabled={!s?.ready} placeholder="919840012345"
                onChange={(e) => setF({ ...f, integratedNumber: e.target.value.replace(/\D/g, '') })} />
            ) : (
              <select className="select" style={{ width: 240 }} value={f.integratedNumber} disabled={!s?.ready}
                onChange={(e) => setF({ ...f, integratedNumber: e.target.value, pay: { ...f.pay, name: '', lang: '' } })}>
                <option value="">Choose a number…</option>
                {f.integratedNumber && !(numbers.data?.numbers ?? []).includes(f.integratedNumber) && <option value={f.integratedNumber}>{f.integratedNumber} (saved)</option>}
                {(numbers.data?.numbers ?? []).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            )}
          </Field>
          {!byHand && (
            <button type="button" className="btn btn-secondary btn-sm" disabled={!s?.ready || numbers.isFetching} onClick={() => void numbers.refetch()}>
              <RefreshCw size={14} /> {numbers.isFetching ? 'Loading…' : 'Reload'}
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setManual(!byHand); if (byHand) { void numbers.refetch(); void templates.refetch(); } }}>
            <Pencil size={14} /> {byHand ? 'Read them from MSG91 instead' : 'Type them in instead'}
          </button>
        </div>
        {numbers.data && !numbers.data.ok && <div className="small" style={{ color: 'var(--red-600)' }}>MSG91 would not list the numbers: {numbers.data.error}</div>}
        {numbers.data?.ok && !numbers.data.numbers.length && !byHand && <div className="small muted">MSG91 returned no WhatsApp numbers on this account.</div>}
        {byHand && <div className="small muted">Copy the sender and the template name from MSG91 → WhatsApp. Sending does not depend on these lists, so a test will still go out.</div>}

        <div className="divider" />

        {/* ---- Payment confirmation ---- */}
        <div className="small strong">Payment confirmation</div>
        <div className="small muted">Sent to the customer’s saved mobile number when a shop records a payment against an issued invoice, and when a counter sale is rung up at the POS. A walk-in bill with no customer saved against it sends nothing, because there is no number to send to.</div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {byHand ? (
            <>
              <Field label="Template name" hint="Exactly as MSG91 shows it">
                <input className="input mono" style={{ width: 260, maxWidth: '100%' }} value={f.pay.name} placeholder="payment_confirmation"
                  onChange={(e) => setF({ ...f, pay: { ...f.pay, name: e.target.value.trim() } })} />
              </Field>
              <Field label="Language" hint="The template's own code">
                <input className="input mono" style={{ width: 110 }} value={f.pay.lang} placeholder="en"
                  onChange={(e) => setF({ ...f, pay: { ...f.pay, lang: e.target.value.trim() } })} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Approved template" hint={templates.isFetching ? 'Loading from MSG91…' : 'Only approved templates are listed'}>
                <select className="select" style={{ width: 320, maxWidth: '100%' }} disabled={!f.integratedNumber}
                  value={f.pay.name ? `${f.pay.name}|${f.pay.lang}` : ''}
                  onChange={(e) => { const [name, lang] = e.target.value.split('|'); setF({ ...f, pay: { ...f.pay, name: name ?? '', lang: lang ?? '' } }); }}>
                  <option value="">Choose a template…</option>
                  {f.pay.name && !chosen && <option value={`${f.pay.name}|${f.pay.lang}`}>{f.pay.name} ({f.pay.lang}) — saved, not in the list</option>}
                  {(templates.data?.templates ?? []).map((t) => <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} ({t.language}){t.variables ? ` — ${t.variables} variable${t.variables > 1 ? 's' : ''}` : ''}</option>)}
                </select>
              </Field>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!f.integratedNumber || templates.isFetching} onClick={() => void templates.refetch()}>
                <RefreshCw size={14} /> Reload
              </button>
            </>
          )}
        </div>
        {templates.data && !templates.data.ok && !byHand && <div className="small" style={{ color: 'var(--red-600)' }}>MSG91 said: {templates.data.error}</div>}
        {chosen?.body && <div className="small muted" style={{ whiteSpace: 'pre-wrap', background: 'var(--light-grey)', padding: '8px 10px', borderRadius: 8 }}>{chosen.body}</div>}

        {!!f.pay.name && (
          <>
            <div className="small strong">Which value goes into {'{{1}}'}, {'{{2}}'} …</div>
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
              {unused.length > 0 && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                  {unused.map((v) => <button key={v} type="button" className="btn btn-secondary btn-sm" onClick={() => setVars([...f.pay.vars, v])}>+ {LABELS[v][0]}</button>)}
                </div>
              )}
            </div>
            {authTemplate && <div className="small" style={{ color: 'var(--red-600)' }}>
              This looks like an authentication template. WhatsApp only lets those carry a sign-in code, and they need a copy-code button,
              so it will never be delivered as a payment confirmation. Create a Utility template in MSG91 for this — the sign-in code
              below is the only thing an authentication template is for.
            </div>}
            {bodyUnknown && <div className="small muted">MSG91 did not return this template’s text, so the number of variables can’t be checked here. Match it to the template in MSG91 yourself.</div>}
            {wrongCount && <div className="small" style={{ color: 'var(--red-600)' }}>This template takes {chosen!.variables} variable{chosen!.variables === 1 ? '' : 's'}, but {f.pay.vars.length} {f.pay.vars.length === 1 ? 'is' : 'are'} listed. MSG91 will refuse the message until they match.</div>}
            <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <Field label="Send a test to" hint="Your own number; the sample values are obvious">
                <input className="input" style={{ width: 180 }} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98400 12345" />
              </Field>
              <button type="button" className="btn btn-secondary" disabled={!phone || !f.pay.name || busy === 'pay'} onClick={() => void runPayTest()}>
                <Send size={15} /> {busy === 'pay' ? 'Sending…' : 'Send test'}
              </button>
              {result(payTest, 'MSG91 accepted it')}
            </div>
          </>
        )}
        <Toggle checked={f.pay.enabled} onChange={(v) => setF({ ...f, pay: { ...f.pay, enabled: v } })} label="Send a WhatsApp confirmation when a payment is recorded" />

        <div className="divider" />

        {/* ---- Sign-in codes ---- */}
        <div className="small strong">Sign-in codes on WhatsApp</div>
        <div className="small muted">
          Your MSG91 OTP widget sends and checks the code; the channels it uses are set in MSG91 under Channels Configuration.
          If a code arrives by SMS but never on WhatsApp, WhatsApp is a <em>retry</em> channel there rather than the first one:
          MSG91 sends nothing on it until the retry names it. Put that channel’s name in the field below and it will be asked
          for every time; leave it empty when WhatsApp is already the first channel.
          The sign-in page then offers “Send code on WhatsApp” beside the SMS option. Turn captcha validation and invisible OTP
          off in the widget settings — MSG91 does not support either from a server.
        </div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="How the code is sent" hint={f.otp.mode === 'template' ? 'The same send payment confirmations use' : 'MSG91 makes and checks the code'}>
            <select className="select" style={{ width: 260 }} value={f.otp.mode}
              onChange={(e) => setF({ ...f, otp: { ...f.otp, mode: e.target.value as 'widget' | 'template' } })}>
              <option value="widget">MSG91's OTP widget</option>
              <option value="template">An approved WhatsApp template</option>
            </select>
          </Field>
        </div>
        {f.otp.mode === 'template' && (
          <div className="small muted">
            Use this when the widget will not deliver on WhatsApp. The code is made here, sent on the template below through the
            same call that payment confirmations use, and checked here — only a salted hash of it is ever stored. The template
            needs exactly one variable, which is the code.
          </div>
        )}
        {f.otp.mode === 'template' ? (
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {byHand ? (
              <>
                <Field label="Template name" hint="Exactly as MSG91 shows it">
                  <input className="input mono" style={{ width: 260, maxWidth: '100%' }} value={f.otp.template.name} placeholder="corpus_360_authentication_otp"
                    onChange={(e) => setF({ ...f, otp: { ...f.otp, template: { ...f.otp.template, name: e.target.value.trim() } } })} />
                </Field>
                <Field label="Language">
                  <input className="input mono" style={{ width: 110 }} value={f.otp.template.lang} placeholder="en"
                    onChange={(e) => setF({ ...f, otp: { ...f.otp, template: { ...f.otp.template, lang: e.target.value.trim() } } })} />
                </Field>
              </>
            ) : (
              <Field label="Template that carries the code" hint="Your authentication template belongs here">
                <select className="select" style={{ width: 340, maxWidth: '100%' }}
                  value={f.otp.template.name ? `${f.otp.template.name}|${f.otp.template.lang}` : ''}
                  onChange={(e) => { const [name, lang] = e.target.value.split('|'); setF({ ...f, otp: { ...f.otp, template: { name: name ?? '', lang: lang ?? '' } } }); }}>
                  <option value="">Choose a template…</option>
                  {f.otp.template.name && !(templates.data?.templates ?? []).some((t) => t.name === f.otp.template.name) &&
                    <option value={`${f.otp.template.name}|${f.otp.template.lang}`}>{f.otp.template.name} ({f.otp.template.lang}) — saved</option>}
                  {(templates.data?.templates ?? []).map((t) => <option key={`otp-${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} ({t.language})</option>)}
                </select>
              </Field>
            )}
          </div>
        ) : (
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="Widget ID" hint="MSG91 → OTP → Widgets → Widget Summary">
            <input className="input mono" style={{ width: 300, maxWidth: '100%' }} value={f.otp.widgetId}
              onChange={(e) => setF({ ...f, otp: { ...f.otp, widgetId: e.target.value.trim() } })} placeholder="e.g. 366c67724656383631313031" />
          </Field>
          <Field label="Retry channel" hint="Only if WhatsApp is a retry channel, not the first one">
            <input className="input mono" style={{ width: 140 }} value={f.otp.retryChannel} placeholder="(none)"
              onChange={(e) => setF({ ...f, otp: { ...f.otp, retryChannel: e.target.value.trim() } })} />
          </Field>
        </div>
        )}
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="Send a test code to">
            <input className="input" style={{ width: 180 }} value={otpPhone} onChange={(e) => setOtpPhone(e.target.value)} placeholder="98400 12345" />
          </Field>
          <button type="button" className="btn btn-secondary" disabled={!otpPhone || busy === 'otp' || (f.otp.mode === 'template' ? !f.otp.template.name : !f.otp.widgetId)} onClick={() => void runOtpTest()}>
            <Send size={15} /> {busy === 'otp' ? 'Sending…' : 'Send test code'}
          </button>
          {result(otpTest, 'MSG91 accepted the code')}
        </div>
        <Toggle checked={f.otp.enabled} onChange={(v) => setF({ ...f, otp: { ...f.otp, enabled: v } })} label="Offer sign-in codes on WhatsApp" />

        <div className="row">
          <button className="btn btn-primary" disabled={busy === 'save'} onClick={() => void save()}><Save size={15} /> {busy === 'save' ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </section>
  );
}

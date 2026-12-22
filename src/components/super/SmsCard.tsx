import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, MessageSquareText, Save, Send } from 'lucide-react';
import { api } from '@/api/client';
import { Badge, Field, Toggle } from '@/components/ui';
import { useToast } from '@/context/ToastContext';

type Vars = { name: string; shop: string; bill: string; amount: string; code: string };

interface SmsView { configured: boolean; keyEnd: string; templateId: string; enabled: boolean; dailyPerShop: number; vars: Vars; otpConfigured: boolean; otpTemplateId: string; otpEnabled: boolean; attendance: Att }
type AttVars = { staff: string; action: string; time: string; date: string; shop: string; location: string };
type Att = { templateId: string; enabled: boolean; vars: AttVars; outTemplateId: string; outVars: AttVars };
const ATT_LABELS: Array<[keyof AttVars, string, string]> = [['staff', 'Staff name', 'Ravi Kumar'], ['action', 'IN / OUT', 'IN'], ['time', 'Time', '09:05 AM'], ['date', 'Date', '30-11-2026'], ['shop', 'Shop name', 'Aravind Computer Store'], ['location', 'Location / branch', 'Head Office']];
const VAR_LABELS: Array<[keyof Vars, string, string]> = [
  ['name', 'Customer name', 'Ravi Kumar'], ['shop', 'Shop name', 'Aravind Computer Store'], ['bill', 'Bill number', 'INV-2026-27-0019'],
  ['amount', 'Amount', '707.00'], ['code', 'Link code (after /share/)', '24 letters and numbers'],
];

/**
 * Super admin → Configuration → SMS: bills by SMS through MSG91 with the DLT-approved template. Shops then get
 * "Send SMS" on invoices and at the counter. The MSG91 template's variables are matched to the five values here.
 */
export function SmsCard() {
  const q = useQuery({ queryKey: ['platform', 'sms'], queryFn: () => api.get<SmsView>('/platform/sms') });
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ authKey: '', templateId: '', enabled: false, dailyPerShop: 200, vars: { name: 'var1', shop: 'var2', bill: 'var3', amount: 'var4', code: 'var5' } as Vars, otpTemplateId: '', otpEnabled: false, attendance: { templateId: '', enabled: false, vars: { staff: 'var1', action: 'var2', time: 'var3', date: 'var4', shop: 'var5', location: '' }, outTemplateId: '', outVars: { staff: 'var1', action: 'var2', time: 'var3', date: 'var4', shop: 'var5', location: '' } } as Att });
  const [attKind, setAttKind] = useState<'in' | 'out'>('in');
  const [attPhone, setAttPhone] = useState('');
  const [attTest, setAttTest] = useState<{ ok: boolean; error?: string; to?: string } | null>(null);
  const [otpPhone, setOtpPhone] = useState('');
  const [otpTest, setOtpTest] = useState<{ ok: boolean; error?: string; to?: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [phone, setPhone] = useState('');
  const [test, setTest] = useState<{ ok: boolean; error?: string; to?: string } | null>(null);
  const s = q.data;
  useEffect(() => { if (s) setF((x) => ({ ...x, templateId: s.templateId, enabled: s.enabled, dailyPerShop: s.dailyPerShop, vars: s.vars, otpTemplateId: s.otpTemplateId, otpEnabled: s.otpEnabled, attendance: s.attendance })); }, [s]);
  const save = async () => {
    setBusy('save');
    try { await api.put('/platform/sms', f); await qc.invalidateQueries({ queryKey: ['platform', 'sms'] }); setF((x) => ({ ...x, authKey: '' })); toast('success', 'SMS settings saved', [f.enabled ? 'Bills by SMS: on.' : 'Bills by SMS: off.', f.otpEnabled ? 'Sign-in by OTP: on.' : 'Sign-in by OTP: off.'].join(' ')); }
    catch (e) { toast('error', (e as Error).message); } finally { setBusy(''); }
  };
  const runAttTest = async () => {
    setBusy('att'); setAttTest(null);
    try { setAttTest(await api.post('/platform/sms/attendance-test', { phone: attPhone, kind: attKind })); } catch (e) { setAttTest({ ok: false, error: (e as Error).message }); } finally { setBusy(''); }
  };
  const runOtpTest = async () => {
    setBusy('otp'); setOtpTest(null);
    try { setOtpTest(await api.post('/platform/sms/otp-test', { phone: otpPhone })); } catch (e) { setOtpTest({ ok: false, error: (e as Error).message }); } finally { setBusy(''); }
  };
  const runTest = async () => {
    setBusy('test'); setTest(null);
    try { setTest(await api.post('/platform/sms/test', { phone })); } catch (e) { setTest({ ok: false, error: (e as Error).message }); } finally { setBusy(''); }
  };
  return (
    <section className="card">
      <div className="card-header">
        <div className="row" style={{ gap: 14 }}>
          <span className="stat-icon tone-sage"><MessageSquareText size={19} /></span>
          <div><h3>SMS (MSG91)</h3><p>Sign-in OTPs, and bills by SMS (the customer gets the amount and a link to the bill). Each needs its own DLT-approved template.</p></div>
        </div>
        {s && <Badge tone={s.enabled || s.otpEnabled ? 'green' : s.configured || s.otpConfigured ? 'amber' : 'gray'}>{[s.enabled && 'Bills on', s.otpEnabled && 'OTP sign-in on'].filter(Boolean).join(' · ') || (s.configured || s.otpConfigured ? 'Set up, switched off' : 'Not set up')}</Badge>}
      </div>
      <div className="card-body stack" style={{ gap: 12 }}>
        <div className="small muted">1. Get the DLT template approved. 2. In MSG91 → SMS → Templates, add the same text with its DLT template ID; MSG91 names the variables (##var1## …). 3. Paste MSG91’s auth key (MSG91 → Authkey) and the MSG91 template ID here, match the variables, test, then switch it on.</div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="MSG91 auth key"><input className="input mono" type="password" autoComplete="off" style={{ width: 300, maxWidth: '100%' }} value={f.authKey} onChange={(e) => setF({ ...f, authKey: e.target.value.trim() })} placeholder={s?.keyEnd ? `Saved (…${s.keyEnd}), leave empty to keep` : 'Auth key'} /></Field>
          <Field label="Bill template ID (MSG91 → SMS → Templates)"><input className="input mono" style={{ width: 260, maxWidth: '100%' }} value={f.templateId} onChange={(e) => setF({ ...f, templateId: e.target.value.trim() })} placeholder="e.g. 6745ab…" /></Field>
          <Field label="SMS per shop per day"><input className="input" type="number" min={1} max={10000} style={{ width: 120 }} value={f.dailyPerShop} onChange={(e) => setF({ ...f, dailyPerShop: Math.max(1, Number(e.target.value) || 1) })} /></Field>
        </div>
        <div className="small strong">Which MSG91 variable holds which value (in the order of the DLT template)</div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          {VAR_LABELS.map(([k, label, eg]) => (
            <Field key={k} label={label} hint={`e.g. ${eg}`}><input className="input mono" style={{ width: 150 }} value={f.vars[k]} onChange={(e) => setF({ ...f, vars: { ...f.vars, [k]: e.target.value.trim() } })} /></Field>
          ))}
        </div>
        <Toggle checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} label="Shops can send bills by SMS" />
        <div className="divider" />
        <div className="small strong">Sign in with mobile OTP</div>
        <div className="small muted">The DLT-approved OTP template from MSG91 → OTP → Templates (“##OTP## is your OTP to log in to Corpus360 Lite…”). Shop logins with a mobile number (owners start with their sign-up number; staff numbers are added in Settings → Team) can then sign in with a 6-digit code instead of their password. Super admins always use their password.</div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="OTP template ID (MSG91 → OTP → Templates)"><input className="input mono" style={{ width: 300, maxWidth: '100%' }} value={f.otpTemplateId} onChange={(e) => setF({ ...f, otpTemplateId: e.target.value.trim() })} placeholder="e.g. 6b08fb…" /></Field>
        </div>
        <Toggle checked={f.otpEnabled} onChange={(v) => setF({ ...f, otpEnabled: v })} label="Show “Sign in with mobile OTP” on the sign-in page" />
        <div className="divider" />
        <div className="small strong">Staff punch in / out SMS to the owner</div>
        <div className="small muted">The DLT-approved attendance template (MSG91 → SMS → Templates). Shops switch it on in Attendance → Thumb scanner; the owner then gets an SMS at every punch. Match each value to its MSG91 variable; leave a box empty if the template doesn’t have that value.</div>
        <AttendanceTemplateHelp vars={f.attendance.vars} />
        <Field label="Punch IN template ID (or one template for both)"><input className="input mono" style={{ width: 300, maxWidth: '100%' }} value={f.attendance.templateId} onChange={(e) => setF({ ...f, attendance: { ...f.attendance, templateId: e.target.value.trim() } })} placeholder="MSG91 template ID" /></Field>
        <div className="small muted">Its variables, exactly as written in the template (capital letters matter):</div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          {ATT_LABELS.map(([k, label, eg]) => (
            <Field key={k} label={label} hint={`e.g. ${eg}`}><input className="input mono" style={{ width: 130 }} value={f.attendance.vars[k]} onChange={(e) => setF({ ...f, attendance: { ...f.attendance, vars: { ...f.attendance.vars, [k]: e.target.value.trim() } } })} /></Field>
          ))}
        </div>
        <Field label="Punch OUT template ID (leave empty if one template does both)"><input className="input mono" style={{ width: 300, maxWidth: '100%' }} value={f.attendance.outTemplateId} onChange={(e) => setF({ ...f, attendance: { ...f.attendance, outTemplateId: e.target.value.trim() } })} placeholder="MSG91 template ID" /></Field>
        {f.attendance.outTemplateId && (
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            {ATT_LABELS.map(([k, label, eg]) => (
              <Field key={k} label={`OUT: ${label}`} hint={`e.g. ${eg}`}><input className="input mono" style={{ width: 130 }} value={f.attendance.outVars[k]} onChange={(e) => setF({ ...f, attendance: { ...f.attendance, outVars: { ...f.attendance.outVars, [k]: e.target.value.trim() } } })} /></Field>
            ))}
          </div>
        )}
        <Toggle checked={f.attendance.enabled} onChange={(v) => setF({ ...f, attendance: { ...f.attendance, enabled: v } })} label="Shops can switch on punch SMS" />
        <div><button className="btn btn-primary" disabled={!!busy || (!f.templateId && !f.otpTemplateId && !f.attendance.templateId) || (!f.authKey && !s?.keyEnd)} onClick={() => void save()}>{busy === 'save' ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save</button></div>
        {s?.configured && (
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <Field label="Send a test bill SMS to"><input className="input" inputMode="tel" style={{ width: 200 }} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" /></Field>
            <button className="btn btn-secondary" disabled={!phone || !!busy} onClick={() => void runTest()}>{busy === 'test' ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Send test</button>
          </div>
        )}
        {s?.otpConfigured && (
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <Field label="Send a test OTP to"><input className="input" inputMode="tel" style={{ width: 200 }} value={otpPhone} onChange={(e) => setOtpPhone(e.target.value)} placeholder="98765 43210" /></Field>
            <button className="btn btn-secondary" disabled={!otpPhone || !!busy} onClick={() => void runOtpTest()}>{busy === 'otp' ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Send test OTP</button>
          </div>
        )}
        {s?.attendance.enabled && s.attendance.templateId && (
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <Field label="Send a test punch SMS to"><input className="input" inputMode="tel" style={{ width: 200 }} value={attPhone} onChange={(e) => setAttPhone(e.target.value)} placeholder="98765 43210" /></Field>
            {s.attendance.outTemplateId && <Field label="Which"><select className="select" value={attKind} onChange={(e) => setAttKind(e.target.value as 'in' | 'out')}><option value="in">Punch IN</option><option value="out">Punch OUT</option></select></Field>}
            <button className="btn btn-secondary" disabled={!attPhone || !!busy} onClick={() => void runAttTest()}>{busy === 'att' ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Send test punch SMS</button>
          </div>
        )}
        {attTest && (attTest.ok ? <div className="small" style={{ color: 'var(--green-700, #2f6b45)' }}>MSG91 accepted a sample (“Ravi Kumar … IN …”) for +{attTest.to}. If it doesn’t arrive, MSG91 → Reports shows why.</div>
          : <div className="small" style={{ color: 'var(--red-600, #b3261e)' }}>{attTest.error}</div>)}
        {otpTest && (otpTest.ok ? <div className="small" style={{ color: 'var(--green-700, #2f6b45)' }}>MSG91 sent an OTP to +{otpTest.to}. It should arrive within a minute. If it doesn’t, MSG91 → OTP → Logs shows why.</div>
          : <div className="small" style={{ color: 'var(--red-600, #b3261e)' }}>{otpTest.error}</div>)}
        {test && (test.ok ? <div className="small" style={{ color: 'var(--green-700, #2f6b45)' }}>MSG91 accepted it for +{test.to}. It should arrive in a minute (the link in a test SMS doesn’t open a real bill). If it doesn’t, MSG91 → Reports shows why: usually the template isn’t DLT-approved yet, the text or variables don’t match, or the sender ID isn’t linked.</div>
          : <div className="small" style={{ color: 'var(--red-600, #b3261e)' }}>{test.error}</div>)}
      </div>
    </section>
  );
}

/**
 * Getting a punch SMS live has one hard step and one trap, and neither is in this product: the text must be
 * approved on DLT by the telecom operator before a single message can go out, and the {#var#} placeholders are
 * filled strictly in the order they appear. A mapping that is out of order produces "Ravi Kumar punched
 * 09:05 AM at IN" -- discovered only after approval, and fixing it means applying for approval again.
 *
 * So the text to register is written out ready to copy, and the preview shows what a real punch would say,
 * built on the server by the same code that sends the real thing.
 */
function AttendanceTemplateHelp({ vars }: { vars: AttVars }) {
  const toast = useToast();
  const [preview, setPreview] = useState<{ text: string; payload: Record<string, string>; dltText: string; unmapped: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const look = async () => {
    setBusy(true);
    try { setPreview(await api.post('/platform/sms/attendance-preview', { vars, kind: 'in' })); }
    catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); }
  };
  const DLT = '{#var#} punched {#var#} at {#var#} on {#var#} at {#var#}. - Corpus360 Lite';
  return (
    <details className="small" style={{ background: 'var(--ink-50, #f6f7f8)', borderRadius: 10, padding: '10px 12px' }}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>How to get this approved (DLT), and what to register</summary>
      <ol style={{ margin: '10px 0 0', paddingLeft: 18, lineHeight: 1.7 }}>
        <li>
          In MSG91 → SMS → Templates, register this text exactly, as a <strong>transactional</strong> template:
          <div className="row" style={{ gap: 8, alignItems: 'center', margin: '6px 0', flexWrap: 'wrap' }}>
            <code className="mono" style={{ background: '#fff', padding: '6px 9px', borderRadius: 6, border: '1px solid var(--ink-100,#e6e6e6)' }}>{DLT}</code>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { void navigator.clipboard?.writeText(DLT); toast('success', 'Template text copied'); }}>Copy</button>
          </div>
          The five placeholders are filled, in this order: <strong>staff name</strong>, <strong>IN or OUT</strong>, <strong>time</strong>, <strong>date</strong>, <strong>shop</strong>. The order is not adjustable after approval, so keep it.
        </li>
        <li>Your DLT header (sender ID) must already be approved for the same entity. Approval usually takes a working day or two; MSG91 shows the status next to the template.</li>
        <li>Paste the approved template ID below, and set each variable box to the variable name MSG91 shows for that position — usually <code className="mono">var1</code> … <code className="mono">var5</code>.</li>
        <li>Press <strong>Check the wording</strong>, read the sentence, then save and send a real test.</li>
      </ol>
      <div className="row" style={{ gap: 10, marginTop: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void look()}>
          {busy ? <Loader2 size={14} className="spin" /> : null} Check the wording
        </button>
        {preview && <span className="muted">Nothing is sent — this is the message built by the same code that sends the real one.</span>}
      </div>
      {preview && (
        <div style={{ marginTop: 8 }}>
          <div style={{ background: '#fff', border: '1px solid var(--ink-100,#e6e6e6)', borderRadius: 8, padding: '8px 10px' }}>{preview.text}</div>
          <div className="muted mono" style={{ marginTop: 6, fontSize: 11 }}>MSG91 receives: {JSON.stringify(preview.payload)}</div>
          {preview.unmapped.length > 0 && (
            <div style={{ marginTop: 6, color: 'var(--red-700,#a1251b)' }}>
              The template needs {preview.unmapped.join(', ')}, but no variable name is set for {preview.unmapped.length > 1 ? 'those' : 'that'} — the SMS would go out with {preview.unmapped.length > 1 ? 'those parts' : 'that part'} blank.
            </div>
          )}
        </div>
      )}
    </details>
  );
}

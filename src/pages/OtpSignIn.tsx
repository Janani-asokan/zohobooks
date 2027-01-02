import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, Loader2, MessageCircle, MessageSquareText, Smartphone } from 'lucide-react';
import { api, ApiError } from '@/api/client';
import { Field } from '@/components/ui';
import type { Me } from '@/api/types';
import { PasswordInput } from '@/components/PasswordInput';
import { isStrongPassword, PASSWORD_RULE } from '../../shared/permissions';

const tenDigits = (v: string) => {
  const d = v.replace(/\D/g, '');
  const t = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(t) ? t : '';
};

/**
 * Sign in with a mobile OTP: the number on the login (shop owners start with their sign-up number; staff numbers are
 * set in Settings → Team), a 6-digit code valid 10 minutes. It comes by SMS (MSG91, DLT-approved template) or on
 * WhatsApp (an approved Meta template), whichever the super admin has switched on — both, when both are.
 */
export function OtpSignIn({ remember, onSignedIn, onUseEmail, channels }: { remember: boolean; onSignedIn: (phone: string, otp: string, remember: boolean) => Promise<Me>; onUseEmail: () => void; channels?: { sms: boolean; whatsapp: boolean } }) {
  const sms = channels?.sms ?? true;
  const wa = channels?.whatsapp ?? false;
  const [phone, setPhone] = useState('');
  const [sentBy, setSentBy] = useState<'sms' | 'whatsapp'>(sms ? 'sms' : 'whatsapp');
  const [sentTo, setSentTo] = useState('');
  const [otp, setOtp] = useState('');
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(t); }, [wait]);

  const send = async (channel: 'sms' | 'whatsapp' = sentBy, e?: FormEvent) => {
    e?.preventDefault();
    setError('');
    const m = tenDigits(phone);
    if (!m) { setError('Enter your 10-digit mobile number.'); return; }
    setBusy(true);
    try {
      const r = await api.post<{ sent: boolean; message: string; wait: number; channel?: 'sms' | 'whatsapp' }>('/auth/otp/send', { phone: m, channel });
      setSentTo(m); setSentBy(r.channel ?? channel); setOtp(''); setWait(r.wait ?? 30); setNote(r.message);
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Couldn’t send the code. Try again.'); }
    finally { setBusy(false); }
  };
  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^\d{4,8}$/.test(otp)) { setError(`Enter the 6-digit code from the ${sentBy === 'whatsapp' ? 'WhatsApp message' : 'SMS'}.`); return; }
    setBusy(true);
    try { await onSignedIn(sentTo, otp, remember); }
    catch (err) { setError(err instanceof ApiError ? err.message : 'Sign-in failed. Please try again.'); setBusy(false); }
  };

  const alert = error && <div className="login-alert" role="alert"><AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} /><span>{error}</span></div>;

  if (!sentTo) {
    return (
      <form className="login-form" onSubmit={(e) => void send(sms ? 'sms' : 'whatsapp', e)} noValidate>
        <Field label="Mobile number" required hint="The number on your Corpus360 Lite login">
          <div className="input-group">
            <span className="lead"><Smartphone size={16} /></span>
            <input className="input" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} style={{ height: 40 }} autoFocus />
          </div>
        </Field>
        {alert}
        {sms && (
          <button className="btn btn-primary btn-block login-btn" type="submit" disabled={busy}>
            {busy ? <><Loader2 size={18} className="spin" /> Sending…</> : <>Send OTP by SMS <MessageSquareText size={18} /></>}
          </button>
        )}
        {wa && (
          <button className={`btn btn-block login-btn ${sms ? 'btn-secondary' : 'btn-primary'}`} type="button" disabled={busy} onClick={() => void send('whatsapp')}>
            {busy ? <><Loader2 size={18} className="spin" /> Sending…</> : <>Send code on WhatsApp <MessageCircle size={18} /></>}
          </button>
        )}
        <p className="small muted" style={{ textAlign: 'center', margin: 0 }}><a href="#" onClick={(e) => { e.preventDefault(); onUseEmail(); }} style={{ fontWeight: 600 }}>Sign in with email and password instead</a></p>
      </form>
    );
  }
  return (
    <form className="login-form" onSubmit={verify} noValidate>
      <p className="small muted" style={{ margin: 0 }}>{note} Sent {sentBy === 'whatsapp' ? 'on WhatsApp' : 'by SMS'} to <strong>+91 {sentTo.slice(0, 5)} {sentTo.slice(5)}</strong>. <a href="#" onClick={(e) => { e.preventDefault(); setSentTo(''); setError(''); }}>Change</a></p>
      <Field label="OTP" required>
        <input className="input" style={{ height: 44, fontSize: 20, letterSpacing: 6, textAlign: 'center' }} inputMode="numeric" autoComplete="one-time-code" maxLength={8} placeholder="••••••" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} autoFocus />
      </Field>
      {alert}
      <button className="btn btn-primary btn-block login-btn" type="submit" disabled={busy}>
        {busy ? <><Loader2 size={18} className="spin" /> Signing in…</> : <>Verify and sign in <ArrowRight size={18} /></>}
      </button>
      <div className="row between small">
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy || wait > 0} onClick={() => void send(sentBy)}>{wait > 0 ? `Resend in ${wait}s` : 'Resend code'}</button>
        <a href="#" onClick={(e) => { e.preventDefault(); onUseEmail(); }}>Use email instead</a>
      </div>
      {/*
        The other channel, when there is one. Someone whose WhatsApp code never arrives — the number is not on
        WhatsApp, the template was not approved for their language, the message is sitting undelivered — could
        only press Resend, which sent it the same way again. There was no way across to SMS short of giving up
        on the mobile sign-in altogether, so this is the first thing to offer when a code does not turn up.
      */}
      {sms && wa && (
        <p className="small muted" style={{ margin: '2px 0 0' }}>
          Code not arrived?{' '}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy || wait > 0}
            onClick={() => void send(sentBy === 'whatsapp' ? 'sms' : 'whatsapp')}
          >
            {sentBy === 'whatsapp' ? 'Send it by SMS instead' : 'Send it on WhatsApp instead'}
          </button>
        </p>
      )}
    </form>
  );
}

/** Forgot password, by SMS: mobile → code → new password. */
export function ResetBySms({ onDone }: { onDone: (maskedEmail: string) => void }) {
  const [phone, setPhone] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [otp, setOtp] = useState('');
  const [pw, setPw] = useState('');
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(t); }, [wait]);
  const send = async () => {
    setError('');
    const m = tenDigits(phone);
    if (!m) { setError('Enter your 10-digit mobile number.'); return; }
    setBusy(true);
    try { const r = await api.post<{ wait: number }>('/auth/otp/send', { phone: m }); setSentTo(m); setWait(r.wait ?? 30); setOtp(''); }
    catch (err) { setError(err instanceof ApiError ? err.message : 'Couldn’t send the code. Try again.'); }
    finally { setBusy(false); }
  };
  const reset = async () => {
    setError('');
    if (!/^\d{4,8}$/.test(otp)) { setError('Enter the 6-digit code from the SMS.'); return; }
    if (!isStrongPassword(pw)) { setError(PASSWORD_RULE); return; }
    setBusy(true);
    try { const r = await api.post<{ email: string }>('/auth/otp/reset', { phone: sentTo, otp, password: pw }); onDone(r.email); }
    catch (err) { setError(err instanceof ApiError ? err.message : 'Couldn’t change the password. Try again.'); }
    finally { setBusy(false); }
  };
  const alert = error && <div className="login-alert" role="alert"><AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} /><span>{error}</span></div>;
  if (!sentTo) {
    return (
      <form className="stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); void send(); }} noValidate>
        <Field label="Mobile number" required hint="The number on your Corpus360 Lite login">
          <input className="input" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
        </Field>
        {alert}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : <MessageSquareText size={15} />} Send code by SMS</button>
      </form>
    );
  }
  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); void reset(); }} noValidate>
      <p className="small muted" style={{ margin: 0 }}>If this number is on a login, a code is on its way to <strong>+91 {sentTo.slice(0, 5)} {sentTo.slice(5)}</strong>. <a href="#" onClick={(e) => { e.preventDefault(); setSentTo(''); setError(''); }}>Change</a></p>
      <Field label="Code from the SMS" required>
        <input className="input" style={{ letterSpacing: 6, textAlign: 'center', fontSize: 18 }} inputMode="numeric" autoComplete="one-time-code" maxLength={8} placeholder="••••••" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} autoFocus />
      </Field>
      <Field label="New password" required hint={PASSWORD_RULE}>
        <PasswordInput value={pw} onChange={setPw} autoComplete="new-password" meter />
      </Field>
      {alert}
      <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy || wait > 0} onClick={() => void send()}>{wait > 0 ? `Resend in ${wait}s` : 'Resend code'}</button>
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy && <Loader2 size={15} className="spin" />} Save new password</button>
      </div>
    </form>
  );
}

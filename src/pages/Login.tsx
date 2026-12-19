import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Loader2, Mail, KeyRound, Languages, Smartphone } from 'lucide-react';
import { homeFor, useAuth } from '@/context/AuthContext';
import { usePrefs } from '@/context/PrefsContext';
import { useToast } from '@/context/ToastContext';
import { api, ApiError } from '@/api/client';
import { LOGIN_EMAIL_RE as EMAIL_RE } from '@/lib/format';
import { Field, Modal } from '@/components/ui';
import { PasswordInput } from '@/components/PasswordInput';
import { forgetLogin, lastLogin, rememberLogin } from '@/lib/lastLogin';
import { FullPageSpinner } from '@/components/ProtectedRoute';
import { LANGS } from '@/i18n';
import { AuthShell } from './AuthShell';
import { OtpSignIn, ResetBySms } from './OtpSignIn';
import { GoogleButton, useGoogleSignIn } from '@/components/GoogleButton';
import type { Me } from '@/api/types';

/** The server says whether demo mode is on (simple demo passwords) and which logins to offer. */
type DemoAccount = { label: string; email: string; password: string };

export default function Login() {
  const { me, loading: authLoading, login, loginWithOtp, loginWithGoogle } = useAuth();
  const google = useGoogleSignIn();
  const [mode, setMode] = useState<'email' | 'otp'>('email');
  const { t, lang, setLang } = usePrefs();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;

  // Signing in again on this device: the email is already filled in, so only the password is needed.
  const [known, setKnown] = useState(() => lastLogin());
  const [email, setEmail] = useState(() => known?.email ?? '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [touched, setTouched] = useState({ email: false, password: false });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [slowLogin, setSlowLogin] = useState(false);
  useEffect(() => {
    if (!loading) { setSlowLogin(false); return; }
    const t = setTimeout(() => setSlowLogin(true), 5000);
    return () => clearTimeout(t);
  }, [loading]);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotBy, setForgotBy] = useState<'email' | 'sms'>('email');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotTouched, setForgotTouched] = useState(false);
  const [forgotBusy, setForgotBusy] = useState(false);
  const [devLink, setDevLink] = useState('');
  const demo = useQuery({ queryKey: ['authDemo'], queryFn: () => api.get<{ enabled: boolean; accounts: DemoAccount[] }>('/auth/demo'), staleTime: Infinity, retry: false });
  const demoAccounts = demo.data?.enabled ? demo.data.accounts : [];
  const otpCfg = useQuery({ queryKey: ['authOtp'], queryFn: () => api.get<{ on: boolean; sms: boolean; whatsapp: boolean }>('/auth/otp'), staleTime: 5 * 60_000, retry: false }).data;
  const otpOn = otpCfg?.on ?? false;
  const otpChannels = { sms: otpCfg?.sms ?? false, whatsapp: otpCfg?.whatsapp ?? false };

  if (authLoading) return <FullPageSpinner />;
  if (me) return <Navigate to={from && from.startsWith(homeFor(me)) ? from : homeFor(me)} replace />;

  const emailErr = !email ? 'Email is required' : !EMAIL_RE.test(email) ? 'Enter a valid email address' : '';
  const passErr = !password ? 'Password is required' : '';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched({ email: true, password: true });
    setError('');
    if (emailErr || passErr) return;
    setLoading(true);
    try {
      // The server decides whether this is a Super Admin or a shop account.
      const m = await login(email, password, remember);
      rememberLogin(email, m.user.name);
      toast('success', 'Welcome back!', m.kind === 'super' ? 'Signed in to the platform console.' : `Signed in to ${m.shop.name}.`);
      navigate(from && from.startsWith(homeFor(m)) ? from : homeFor(m), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const signedIn = (m: Me) => {
    if (m.kind === 'user') rememberLogin(m.user.email, m.user.name);
    toast('success', 'Welcome back!', m.kind === 'super' ? 'Signed in to the platform console.' : `Signed in to ${m.shop.name}.`);
    navigate(from && from.startsWith(homeFor(m)) ? from : homeFor(m), { replace: true });
  };

  const withGoogle = async (credential: string) => {
    setError(''); setLoading(true);
    try { signedIn(await loginWithGoogle(credential, remember)); }
    catch (err) {
      // No login with this Google email yet: go to sign-up with the name and email filled in.
      if (err instanceof ApiError && err.code === 'google_no_account') navigate('/signup', { state: { google: { credential, ...(err.details as { email: string; name: string }) } } });
      else setError(err instanceof ApiError ? err.message : 'Google sign-in failed. Please try again.');
    } finally { setLoading(false); }
  };

  const forgotErr = !forgotEmail ? 'Email is required' : !EMAIL_RE.test(forgotEmail) ? 'Enter a valid email address' : '';
  const sendReset = async () => {
    setForgotTouched(true);
    if (forgotErr) return;
    setForgotBusy(true);
    try {
      const r = await api.post<{ ok: boolean; devResetUrl?: string }>('/auth/forgot', { email: forgotEmail });
      if (r.devResetUrl) setDevLink(r.devResetUrl);
      else {
        setForgotOpen(false);
        toast('success', 'Check your email', `If an account exists for ${forgotEmail}, a reset link is on its way.`);
      }
    } catch (err) {
      toast('error', err instanceof ApiError ? err.message : 'Could not send the link');
    } finally {
      setForgotBusy(false);
    }
  };

  return (
    <AuthShell>
      <div className="row between" style={{ marginBottom: 18 }}>
        <span />
        <label className="row small muted" style={{ gap: 6 }}>
          <Languages size={14} />
          <select className="select" style={{ height: 30, width: 'auto', fontSize: 12 }} value={lang} onChange={(e) => setLang(e.target.value as typeof lang)} aria-label="Language">
            {LANGS.map((l) => <option key={l.id} value={l.id}>{l.native}</option>)}
          </select>
        </label>
      </div>
      <h1>{t('login.title')}</h1>
      <p className="lead">{mode === 'otp' && otpOn ? `We’ll send a 6-digit code ${otpChannels.sms && otpChannels.whatsapp ? 'by SMS or on WhatsApp' : otpChannels.whatsapp ? 'on WhatsApp' : 'by SMS'} to the mobile number on your login.` : t('login.lead')}</p>

      {/* Three ways in: Google, email and password, or a code by SMS. */}
      {google.on && (
        <div className="auth-methods">
          <GoogleButton clientId={google.clientId} text="signin_with" onCredential={(c) => void withGoogle(c)} />
          <div className="or-line">or</div>
        </div>
      )}
      {otpOn && (
        <div className="segmented auth-switch" role="tablist" aria-label="Sign-in method">
          <button type="button" role="tab" aria-selected={mode === 'email'} className={mode === 'email' ? 'active' : ''} onClick={() => { setError(''); setMode('email'); }}><Mail size={15} /> Email</button>
          <button type="button" role="tab" aria-selected={mode === 'otp'} className={mode === 'otp' ? 'active' : ''} onClick={() => { setError(''); setMode('otp'); }}><Smartphone size={15} /> Mobile OTP</button>
        </div>
      )}
      {mode === 'otp' && otpOn ? (
        <OtpSignIn remember={remember} channels={otpChannels} onUseEmail={() => setMode('email')} onSignedIn={async (p, o, r) => { const m = await loginWithOtp(p, o, r); signedIn(m); return m; }} />
      ) : (
      <form className="login-form" onSubmit={submit} noValidate>
        <Field label={t('login.email')} required error={touched.email ? emailErr : ''}>
          <div className="input-group">
            <span className="lead"><Mail size={16} /></span>
            <input className={`input ${touched.email && emailErr ? 'invalid' : ''}`} type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => { if (email) setTouched((x) => ({ ...x, email: true })); }} style={{ height: 40 }} autoFocus={!known} />
          </div>
          {known && email === known.email && (
            <div className="small muted login-known">
              Welcome back{known.name ? `, ${known.name}` : ''}. <a href="#" onClick={(e) => { e.preventDefault(); forgetLogin(); setKnown(null); setEmail(''); }}>Not you? Use another email</a>
            </div>
          )}
        </Field>
        <Field label={t('login.password')} required error={touched.password ? passErr : ''}>
          <PasswordInput value={password} onChange={setPassword} invalid={touched.password && !!passErr} autoFocus={!!known} />
        </Field>
        <div className="row between small">
          <label className="row" style={{ gap: 8, cursor: 'pointer', color: 'var(--ink-600)' }}>
            <input type="checkbox" className="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> {t('login.remember')}
          </label>
          <a href="#" onClick={(e) => { e.preventDefault(); setForgotEmail(email); setForgotTouched(false); setDevLink(''); setForgotOpen(true); }} style={{ fontWeight: 600 }}>
            {t('login.forgot')}
          </a>
        </div>
        {error && (
          <div className="login-alert" role="alert">
            <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}
        <button className="btn btn-primary btn-block login-btn" type="submit" disabled={loading}>
          {loading ? <><Loader2 size={18} className="spin" /> {t('login.signingIn')}</> : <>{t('login.submit')} <ArrowRight size={18} /></>}
        </button>
        {slowLogin && <p className="small muted" role="status" style={{ textAlign: 'center', margin: 0 }}>Signing in is taking longer than usual. Check your internet connection.</p>}
        <p className="small muted" style={{ textAlign: 'center', margin: 0 }}>New to Corpus360 Lite? <Link to="/signup" style={{ fontWeight: 600 }}>Create your shop, free</Link></p>
      </form>
      )}

      {demoAccounts.length > 0 && (
      <div className="demo-creds">
        <div style={{ fontWeight: 600, color: 'var(--ink-800)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
          <KeyRound size={14} /> Demo accounts
        </div>
        {demoAccounts.map(({ label: who, email: e, password: p }) => (
          <div key={e} className="row between" style={{ marginTop: 3 }}>
            <span>{who} · {e} / {p}</span>
            <button type="button" onClick={() => { setEmail(e); setPassword(p); setError(''); }}>Use</button>
          </div>
        ))}
        <div className="small" style={{ marginTop: 8, color: 'var(--ink-500)' }}>Your role is detected from your account — no need to pick one.</div>
      </div>
      )}

      <Modal
        open={forgotOpen}
        onClose={() => setForgotOpen(false)}
        title="Reset your password"
        subtitle={forgotBy === 'sms' ? 'We’ll send a code by SMS to the mobile number on your login.' : 'We’ll email you a secure link that’s valid for 30 minutes.'}
        footer={
          forgotBy === 'sms' ? undefined : devLink ? (
            <button className="btn btn-primary" onClick={() => setForgotOpen(false)}>Done</button>
          ) : (
            <>
              <button className="btn btn-secondary" onClick={() => setForgotOpen(false)}>{t('common.cancel')}</button>
              <button className="btn btn-primary" disabled={forgotBusy} onClick={sendReset}>{forgotBusy && <Loader2 size={15} className="spin" />} Send reset link</button>
            </>
          )
        }
      >
        {otpOn && !devLink && (
          <div className="segmented" style={{ marginBottom: 14 }} role="tablist">
            <button type="button" className={forgotBy === 'email' ? 'active' : ''} onClick={() => setForgotBy('email')}>Email link</button>
            <button type="button" className={forgotBy === 'sms' ? 'active' : ''} onClick={() => setForgotBy('sms')}>SMS code</button>
          </div>
        )}
        {forgotBy === 'sms' && otpOn ? (
          <ResetBySms onDone={(masked) => { setForgotOpen(false); setForgotBy('email'); setPassword(''); toast('success', 'Password changed', `Sign in with your new password${masked ? ` (${masked})` : ''}.`); }} />
        ) : devLink ? (
          <div className="stack" style={{ gap: 10 }}>
            <p className="small muted">Email isn’t configured on this server (development mode), so here’s the link that would have been emailed:</p>
            <Link to={devLink.replace(/^https?:\/\/[^/]+/, '')} className="btn btn-secondary" onClick={() => setForgotOpen(false)}>Open reset link</Link>
          </div>
        ) : (
          <Field label={t('login.email')} required error={forgotTouched ? forgotErr : ''}>
            <input className={`input ${forgotTouched && forgotErr ? 'invalid' : ''}`} value={forgotEmail} onChange={(e) => setForgotEmail(e.target.value)} placeholder="you@company.com" autoFocus onKeyDown={(e) => e.key === 'Enter' && sendReset()} />
          </Field>
        )}
      </Modal>
    </AuthShell>
  );
}

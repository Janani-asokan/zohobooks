import path from 'node:path';

const env = process.env;
const bool = (v: string | undefined, d: boolean) => (v === undefined ? d : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()));

export const config = {
  env: env.NODE_ENV ?? 'development',
  isProd: env.NODE_ENV === 'production',
  port: Number(env.PORT ?? 4000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://ledgerly:ledgerly@localhost:5432/ledgerly',
  /**
   * Key that fingerprint templates are sealed with at rest (services/biometric.ts). 32 bytes, as 64 hex characters
   * or base64; generate one with `openssl rand -hex 32`. It is deliberately NOT in the database: a dump or a
   * restored backup must not carry the means to read the biometrics inside it. Without it the server refuses to
   * store a new fingerprint rather than quietly writing one in the clear.
   */
  biometricKey: env.BIOMETRIC_KEY ?? '',
  /**
   * Key that borrowers' Aadhaar numbers are sealed with at rest (services/aadhaar.ts). Same shape and the same
   * reasoning as BIOMETRIC_KEY, and deliberately a separate key: a lender's identity records and a shop's
   * fingerprints are different kinds of data and should not fall together.
   */
  aadhaarKey: env.AADHAAR_KEY ?? '',
  /** Public base URL used in emails, reset links and shared invoice links. */
  /** Render sets RENDER_EXTERNAL_URL automatically. */
  appUrl: (env.APP_URL ?? env.RENDER_EXTERNAL_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
  allowedOrigins: [
    ...(env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://localhost:4000,http://localhost:4173').split(',').map((s) => s.trim()),
    ...[env.APP_URL, env.RENDER_EXTERNAL_URL].filter((v): v is string => !!v).map((v) => v.replace(/\/$/, '')),
  ],
  /** The CorpusLite phone app's web view origins (iOS, Android). They call the API with a bearer token, no cookies. */
  appOrigins: (env.APP_ORIGINS ?? 'capacitor://localhost,https://localhost,ionic://localhost').split(',').map((s) => s.trim()).filter(Boolean),
  cookieSecure: bool(env.COOKIE_SECURE, env.NODE_ENV === 'production'),
  /** Self-service signup from the landing page: a new shop on the free trial plan. PUBLIC_SIGNUP=0 turns it off. */
  publicSignup: bool(env.PUBLIC_SIGNUP, true),
  /**
   * Email check on sign-up: 'auto' (default) asks for an emailed code only once an email provider is set up, so
   * sign-up never gets stuck on codes that cannot be delivered; 'on' always asks; 'off' never does.
   */
  signupVerify: (['on', 'off'].includes((env.SIGNUP_EMAIL_VERIFY ?? '').toLowerCase()) ? env.SIGNUP_EMAIL_VERIFY!.toLowerCase()
    : ['1', 'true', 'yes'].includes((env.SIGNUP_EMAIL_VERIFY ?? '').toLowerCase()) ? 'on'
    : ['0', 'false', 'no'].includes((env.SIGNUP_EMAIL_VERIFY ?? '').toLowerCase()) ? 'off' : 'auto') as 'auto' | 'on' | 'off',
  sessionDays: Number(env.SESSION_DAYS ?? 7),
  /** In development, password-reset links are returned in the API response so the flow is testable without SMTP. */
  exposeDevResetLinks: bool(env.EXPOSE_DEV_RESET_LINKS, env.NODE_ENV !== 'production'),
  lockout: { maxAttempts: Number(env.LOCKOUT_ATTEMPTS ?? 5), minutes: Number(env.LOCKOUT_MINUTES ?? 15) },
  backups: {
    dir: env.BACKUP_DIR ?? path.resolve(process.cwd(), 'backups'),
    keep: Number(env.BACKUP_KEEP ?? 14),
    enabled: bool(env.BACKUPS_ENABLED, env.NODE_ENV === 'production'),
  },
  jobs: { enabled: bool(env.JOBS_ENABLED, env.NODE_ENV !== 'test') },
  /** Outgoing email: Brevo or Resend (HTTPS, work on Render's free plan) or SMTP. The first one set is used. */
  mail: {
    brevoKey: env.BREVO_API_KEY ?? '',
    resendKey: env.RESEND_API_KEY ?? '',
    smtp: env.SMTP_HOST ? { host: env.SMTP_HOST, port: Number(env.SMTP_PORT ?? 587), user: env.SMTP_USER ?? '', pass: env.SMTP_PASS ?? '' } : null,
    /** Must be a sender address the provider has verified. */
    from: env.MAIL_FROM ?? env.SMTP_FROM ?? 'Corpus360 Lite <no-reply@corpus360.app>',
  },
  /*
   * Cashfree Payments, for shops paying their licence. Both keys are needed or online payment stays off and the
   * Billing page falls back to "contact us", rather than offering a button that cannot work.
   * CASHFREE_MODE is 'sandbox' (the default, test money) or 'production' (real money).
   */
  cashfree: env.CASHFREE_APP_ID && env.CASHFREE_SECRET_KEY
    ? { appId: env.CASHFREE_APP_ID, secretKey: env.CASHFREE_SECRET_KEY, mode: env.CASHFREE_MODE === 'production' ? 'production' : 'sandbox' }
    : null,
  /**
   * Us, as the supplier on the GST tax invoice a shop gets for its subscription. A tax invoice is only valid with
   * a real GSTIN on it, so SELLER_GSTIN is what switches invoicing on: without it the server refuses to issue a
   * document rather than put out one that looks official and isn't.
   */
  seller: {
    legalName: env.SELLER_LEGAL_NAME ?? 'Aleta Software Labs Private Limited',
    gstin: (env.SELLER_GSTIN ?? '').trim().toUpperCase(),
    cin: env.SELLER_CIN ?? '',
    address: env.SELLER_ADDRESS ?? '',
    state: env.SELLER_STATE ?? 'Kerala',
    email: env.SELLER_EMAIL ?? 'support@corpus360lite.com',
    phone: env.SELLER_PHONE ?? '',
    /** Service accounting code. 997331 is the licensing of off-the-shelf software. */
    sac: env.SELLER_SAC ?? '997331',
  },
  /** E-invoice (IRP) provider credentials — when absent, the app generates the JSON for manual upload only. */
  einvoice: env.EINVOICE_API_URL ? { url: env.EINVOICE_API_URL, clientId: env.EINVOICE_CLIENT_ID ?? '', clientSecret: env.EINVOICE_CLIENT_SECRET ?? '' } : null,
  /**
   * WhatsApp Business (Cloud) API from Meta, for the support inbox. TOKEN: a permanent system-user token;
   * PHONE_ID: the phone number's id; APP_SECRET: checks that webhook calls come from Meta; VERIFY_TOKEN: any secret
   * string, typed into Meta's webhook settings too. TEMPLATE: an approved template for replying after 24 hours.
   */
  whatsapp: env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID ? {
    token: env.WHATSAPP_TOKEN, phoneId: env.WHATSAPP_PHONE_ID, appSecret: env.WHATSAPP_APP_SECRET ?? '', verifyToken: env.WHATSAPP_VERIFY_TOKEN ?? '',
    template: env.WHATSAPP_TEMPLATE ?? '', templateLang: env.WHATSAPP_TEMPLATE_LANG ?? 'en', version: env.WHATSAPP_API_VERSION ?? 'v21.0',
  } : null,
  /**
   * MSG91's delivery reports, which say whether a sign-in code or bill message actually arrived. MSG91 publishes
   * no signature scheme for this callback, so the secret is the URL itself: put a long random string here (e.g.
   * `openssl rand -hex 24`) and give MSG91 the matching URL. Empty means the route answers 404 and nothing is
   * confirmed -- sends are still recorded as accepted, which is what we knew before.
   */
  msg91WebhookToken: env.MSG91_WEBHOOK_TOKEN ?? '',
  /**
   * GSTIN lookup (Validate next to a GST number fills in the legal name and address). Any provider that returns the
   * GST portal's taxpayer record (lgnm, tradeNam, sts, pradr …) works. GSTIN_LOOKUP_URL holds {gstin} and, if the
   * key goes in the address, {key}; otherwise the key is sent in the header GSTIN_LOOKUP_KEY_HEADER (default x-api-key).
   * Without it, Validate still checks the number offline (format, state, PAN, check digit).
   */
  gstLookup: env.GSTIN_LOOKUP_URL ? {
    url: env.GSTIN_LOOKUP_URL, key: env.GSTIN_LOOKUP_KEY ?? '', keyHeader: env.GSTIN_LOOKUP_KEY_HEADER ?? 'x-api-key',
  } : null,
  /**
   * Demo mode: the well-known demo passwords (owner123, admin123 …) work and the login page lists them.
   * On by default whenever demo data is seeded; set DEMO_SIMPLE_PASSWORDS=0 to turn it off.
   */
  demoSimplePasswords: bool(env.DEMO_SIMPLE_PASSWORDS, env.SEED_DEMO === '1'),
  /**
   * The super admin can reset any owner's password and download every shop's backup, so it is never a public demo
   * login unless DEMO_SUPER_ADMIN=1 (local testing). Otherwise it is left off the login page, its password is not
   * reset to the demo one, and if it still has the demo password it must set a new one on next sign-in.
   */
  demoSuperAdmin: bool(env.DEMO_SUPER_ADMIN, false),
  /** List the demo logins on the login page. Off by default: the demo passwords still work, but are not shown. */
  demoShowLogins: bool(env.DEMO_SHOW_LOGINS, false),
  /** Reads uploaded PDFs and photos into form fields. Without a key, an offline text reader and OCR are used. */
  ai: { apiKey: env.ANTHROPIC_API_KEY ?? '', model: env.AI_MODEL ?? 'claude-opus-5-5' },
  pdf: {
    /** Chromium used to print invoices to PDF. Empty = Playwright's own download (development). */
    chromiumPath: env.CHROMIUM_PATH ?? '',
    /** Where the headless browser loads the print page from. In production that is this server; in development, Vite. */
    renderOrigin: (env.RENDER_ORIGIN ?? (env.NODE_ENV === 'production' ? `http://127.0.0.1:${env.PORT ?? 4000}` : 'http://localhost:5173')).replace(/\/$/, ''),
  },
  staticDir: env.STATIC_DIR ?? path.resolve(process.cwd(), 'dist'),
};

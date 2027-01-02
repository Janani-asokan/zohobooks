import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import compression from 'compression';
import helmet from 'helmet';
import { csrfGuard, loadSession, rateLimit, requireShopUser } from './auth';
import { config } from './config';
import { query } from './db';
import { errorHandler, HttpError } from './http';
import { auditWrites } from './audit';
import { authRouter } from './routes/auth';
import { platformRouter } from './routes/platform';
import { kioskRouter } from './routes/kiosk';
import { publicRouter } from './routes/public';
import { idempotency } from './idempotency';
import { smsRouter } from './routes/shop/sms';
import { ANDROID_PATH, androidFile, BRIDGE_PATH, bridgeFile, DRIVER_PATH, driverFile, SCANNER_PHOTO_PATH, scannerPhotoFile } from './services/appDownloads';
import { catalogRouter } from './routes/shop/catalog';
import { labelsRouter } from './routes/shop/labels';
import { appDevicesRouter } from './routes/shop/appDevices';
import { supportRouter } from './routes/shop/support';
import { licensesRouter } from './routes/shop/licenses';
import { transfersRouter } from './routes/shop/transfers';
import { billingRouter, coreRouter } from './routes/shop/core';
import { moneyRouter } from './routes/shop/money';
import { purchasingRouter } from './routes/shop/purchasing';
import { reportsRouter } from './routes/shop/reports';
import { salesRouter } from './routes/shop/sales';
import { filesRouter } from './routes/shop/files';
import { challansRouter } from './routes/shop/challans';
import { financialYearRouter } from './routes/shop/financialYear';
import { offersRouter } from './routes/shop/offers';
import { dataRouter } from './routes/shop/dataTransfer';
import { fieldRouter } from './routes/shop/field';
import { attendanceRouter } from './routes/shop/attendance';
import { hrRouter } from './routes/shop/hr';
import { peopleRouter } from './routes/shop/people';
import { gstinRouter } from './routes/shop/gstin';
import { briefingRouter } from './routes/shop/briefing';
import { inventoryRouter } from './routes/shop/inventory';
import { accountingRouter } from './routes/shop/accounting';
import { lendingRouter } from './routes/shop/lending';
import { adminRouter } from './routes/shop/admin';
import { featuresRouter, marketplaceRouter } from './routes/shop/features';
import { featureGate } from './services/features';
import { aiContext } from './services/aiUsage';
import { outboundStore } from './services/outbound';
import { whatsappWebhookRouter } from './routes/whatsappWebhook';
import { cashfreeWebhookRouter } from './routes/cashfreeWebhook';
import { msg91WebhookRouter } from './routes/msg91Webhook';
import { isKnownPage, withPageMeta } from './services/pageMeta';

/** Lets the email and API-call logs record which shop and person a request was for. */
const shopOutboundCtx = (req: express.Request, _res: express.Response, next: express.NextFunction) => {
  const c = req.ctx as { shopId?: string; id?: string } | undefined;
  outboundStore.run({ shopId: c?.shopId ?? null, userId: c?.id ?? null }, next);
};

const apiLimit = rateLimit('api', 1200, 60_000);

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // Gzip JSON, HTML, JS and CSS: about a quarter of the bytes on slow mobile connections.
  app.use(compression({ threshold: 1024 }));
  // Security headers. Requests that arrived over https (behind Render's or Caddy's proxy, which says so in
  // X-Forwarded-Proto; "trust proxy" above makes req.secure read it) get HSTS and upgrade-insecure-requests. Plain-http
  // requests (the server's IP address, the PDF renderer on 127.0.0.1) don't: there the browser would rewrite every
  // script request to https, nothing answers, and the page stays blank.
  const securityHeaders = (https: boolean, desktop = false) => helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // wasm-unsafe-eval: voice billing's speech recogniser in the Windows app runs as WebAssembly in a worker.
        // The Windows app only (it says so in its user agent): its speech engine builds small functions at run time.
        scriptSrc: ["'self'", "'wasm-unsafe-eval'", ...(desktop ? ["'unsafe-eval'"] : []), 'https://sdk.cashfree.com', 'https://www.googletagmanager.com', 'https://accounts.google.com/gsi/client'],
        workerSrc: ["'self'", 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://accounts.google.com/gsi/style'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        // Map tiles for the field staff map (OpenStreetMap).
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org', 'https://tile.openstreetmap.de',
          'https://*.google-analytics.com', 'https://www.googletagmanager.com'],
        // The Corpus360 Print Helper on the shop's own PC (label printing straight to the printer).
        connectSrc: ["'self'", 'blob:', 'https://sdk.cashfree.com', 'https://api.cashfree.com', 'https://sandbox.cashfree.com', 'https://payments.cashfree.com', 'http://127.0.0.1:17361',
          // Mantra MFS100 / MFS110 thumb scanner service on the attendance kiosk PC (src/lib/thumbScanner.ts).
          // Mantra client service (http 8004 / https 8003, varies by version) and the Aadhaar RD Service (11100+), checked
          // by /scanner-check. Only this PC's own local services.
          'http://localhost:*', 'https://localhost:*', 'http://127.0.0.1:*', 'https://127.0.0.1:*',
          // Google Analytics (website only; src/lib/analytics.ts).
          'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com',
          // Sign in with Google (Google Identity Services).
          'https://accounts.google.com/gsi/'],
        frameSrc: ["'self'", 'https://sdk.cashfree.com', 'https://payments.cashfree.com', 'https://api.cashfree.com', 'https://sandbox.cashfree.com', 'https://accounts.google.com/gsi/'],
        // Cashfree's checkout window is an empty frame that its script fills by POSTing a form to Cashfree.
        // Without these, the frame opens blank and the shop can never pay.
        formAction: ["'self'", 'https://api.cashfree.com', 'https://sandbox.cashfree.com', 'https://payments.cashfree.com'],
        mediaSrc: ["'self'", 'blob:'],
        ...(https ? {} : { upgradeInsecureRequests: null }),
      },
    },
    hsts: https,
    crossOriginEmbedderPolicy: false,
    // Map tile servers (OpenStreetMap) refuse requests without a referrer; send only our origin, never the path.
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    // Google sign-in's popup has to talk back to this page.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  });
  const httpsHeaders = securityHeaders(true);
  const httpHeaders = securityHeaders(false);
  const desktopHttps = securityHeaders(true, true);
  const desktopHttp = securityHeaders(false, true);
  app.use((req, res, next) => {
    const desktop = /CorpusLiteDesktop\//.test(req.get('user-agent') ?? '');
    return (req.secure ? (desktop ? desktopHttps : httpsHeaders) : (desktop ? desktopHttp : httpHeaders))(req, res, next);
  });
  // Meta's WhatsApp webhook: before the JSON parser and the session/CSRF checks (it signs the raw body instead).
  app.use('/api/webhooks/whatsapp', whatsappWebhookRouter);
  // Cashfree's payment webhook, for the same reason: it signs the raw body.
  app.use('/api/webhooks/cashfree', cashfreeWebhookRouter);
  /*
   * MSG91's delivery reports, before the JSON parser for the same reason -- it reads the raw body, because MSG91
   * may send JSON or a form post and a wrong content-type must not lose the report. It has no signature to check;
   * a secret token in the URL is what MSG91 offers.
   */
  app.use('/api/webhooks/msg91', msg91WebhookRouter);
  // Uploads (files sent as base64) get a larger body limit than everything else.
  const smallJson = express.json({ limit: '3mb' });
  const uploadJson = express.json({ limit: '15mb' });
  const dataJson = express.json({ limit: '32mb' }); // Tally master exports and big item lists
  app.use((req, res, next) => (/^\/api\/shop\/(tally\/(preview|import)|data-import|support\/recordings)$|^\/api\/platform\/app-downloads\//.test(req.path) ? dataJson : /^\/api\/shop\/(extract|attachments|hr\/files)$/.test(req.path) ? uploadJson : smallJson)(req, res, next));

  app.get('/api/health', async (_req, res) => {
    await query('SELECT 1');
    res.json({ ok: true });
  });

  // CorpusLite phone app: its web view calls the API from its own origin (capacitor://localhost on iOS,
  // https://localhost on Android). Allowed for those origins only, without cookies (the app sends a bearer token).
  app.use('/api', (req, res, next) => {
    const o = req.headers.origin;
    if (o && config.appOrigins.includes(o)) {
      res.setHeader('Access-Control-Allow-Origin', o);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'content-type, x-requested-with, authorization, x-client, idempotency-key, x-made-offline-at, x-kiosk-key');
      // The app compares its clock with the server's (offline bills are dated by the device clock).
      res.setHeader('Access-Control-Expose-Headers', 'Date');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
  });
  // A ceiling for every address on the whole API (on top of the tighter per-route limits on sign-in, OTP, sign-up…):
  // generous for a busy shop with several counters, low enough to blunt floods and scraping.
  app.use('/api', (req, res, next) => (req.path === '/health' ? next() : apiLimit(req, res, next)));
  app.use('/api', loadSession, csrfGuard);
  app.use('/api/auth', authRouter);
  app.use('/api/public', publicRouter);
  app.use('/api/kiosk', kioskRouter);
  app.use('/api/platform', platformRouter);
  app.use('/api/billing', requireShopUser({ allowExpired: true }), billingRouter);
  // The add-on marketplace: list, ask for, order and settle. These and nothing else.
  const MARKETPLACE = /^\/features(\/|$)/;
  // The add-on marketplace stays open to a lapsed shop, exactly like the renewal page, so it can see what it
  // owns, choose what it wants and pay; the rest of /api/shop stays shut until the licence is live again.
  app.use('/api/shop', requireShopUser({ expiryExempt: [MARKETPLACE] }), idempotency, featureGate, aiContext, shopOutboundCtx, auditWrites, marketplaceRouter, featuresRouter, coreRouter, catalogRouter, labelsRouter, appDevicesRouter, supportRouter, licensesRouter, transfersRouter, salesRouter, moneyRouter, purchasingRouter, reportsRouter, filesRouter, challansRouter, offersRouter, dataRouter, fieldRouter, attendanceRouter, hrRouter, peopleRouter, gstinRouter, smsRouter, briefingRouter, inventoryRouter, accountingRouter, lendingRouter, financialYearRouter, adminRouter);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found', 'not_found')));
  app.use('/api', errorHandler);

  // The Android app the super admin uploaded (kept in the database, so it survives every update of the server).
  app.get(ANDROID_PATH, async (req, res, next) => {
    try {
      const f = await androidFile();
      if (!f) { res.status(404).type('text/plain').send('The Android app isn’t available for download yet.'); return; }
      if (req.headers['if-none-match'] === `"${f.sha256}"`) { res.status(304).end(); return; }
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', `attachment; filename="Corpus360-Lite-${f.version || 'app'}.apk"`);
      res.setHeader('ETag', `"${f.sha256}"`); res.setHeader('Cache-Control', 'no-cache');
      res.send(f.file);
    } catch (e) { next(e); }
  });

  // The Windows fingerprint bridge, built by CI and uploaded by the super admin. Kept in the database for the
  // same reason as the app: it has to survive every server update, and it is built on a machine we don't own.
  app.get(BRIDGE_PATH, async (req, res, next) => {
    try {
      const f = await bridgeFile();
      if (!f) { res.status(404).type('text/plain').send('The fingerprint setup isn’t available for download yet.'); return; }
      if (req.headers['if-none-match'] === `"${f.sha256}"`) { res.status(304).end(); return; }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="Corpus360-Fingerprint-Setup.exe"');
      res.setHeader('ETag', `"${f.sha256}"`); res.setHeader('Cache-Control', 'no-cache');
      res.send(f.file);
    } catch (e) { next(e); }
  });

  // The scanner maker's Windows driver, when we have been given the right to hand it out. Most of the time
  // there is no file here and the setup screen sends the shop to Mantra's own page instead.
  app.get(DRIVER_PATH, async (req, res, next) => {
    try {
      const f = await driverFile();
      if (!f) { res.status(404).type('text/plain').send('The scanner driver isn’t available here. Open the Attendance setup page for where to get it.'); return; }
      if (req.headers['if-none-match'] === `"${f.sha256}"`) { res.status(304).end(); return; }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
      res.setHeader('ETag', `"${f.sha256}"`); res.setHeader('Cache-Control', 'no-cache');
      res.send(f.file);
    } catch (e) { next(e); }
  });

  // Photographs of the scanner, shown on the home page. Public and cacheable: they are marketing images, and
  // the upload has already checked that what is stored is an image.
  app.get(`${SCANNER_PHOTO_PATH}/:slot`, async (req, res, next) => {
    try {
      const slot = Number(req.params.slot);
      const f = Number.isInteger(slot) ? await scannerPhotoFile(slot) : null;
      if (!f) { res.status(404).type('text/plain').send('No photo here yet.'); return; }
      res.setHeader('Content-Type', f.type);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(f.file);
    } catch (e) { next(e); }
  });

  // Production: serve the built SPA with history-API fallback.
  const index = path.join(config.staticDir, 'index.html');
  if (fs.existsSync(index)) {
    app.use(express.static(config.staticDir, {
      index: false,
      maxAge: '1h',
      setHeaders: (res, p) => {
        if (p.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache');
        // The print helper for Windows: always a download, always the latest build.
        else if (p.includes(`${path.sep}downloads${path.sep}`)) {
          res.setHeader('Cache-Control', 'no-cache');
          /*
           * The build still calls itself CorpusLite, but the product is Corpus360 Lite, and a shopkeeper who
           * downloads an installer should see the name they were sold. The file on disk keeps its build name;
           * only what the browser saves is renamed.
           */
          const SAVE_AS: Record<string, string> = {
            'CorpusLite-Setup.exe': 'Corpus360-Lite-Setup.exe',
            'CorpusLite.apk': 'Corpus360-Lite.apk',
          };
          const base = path.basename(p);
          res.setHeader('Content-Disposition', `attachment; filename="${SAVE_AS[base] ?? base}"`);
        }
        // Vite names these by content hash, so a changed file always gets a new name: cache for a year.
        else if (p.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    // A missing download must not fall through to the web page (it would save the page as an .exe).
    app.get('/downloads/*', (_req, res) => { res.status(404).type('text/plain').send('This download is not ready yet. Please try again in a few minutes.'); });
    /*
     * A request for a file that the build did not produce must say so, not quietly hand back the web page. Serving
     * index.html with a 200 is worse than a 404: the caller cannot tell the file is missing. It is how /favicon.ico,
     * /robots.txt and /sitemap.xml each came to answer crawlers with an HTML page, which left a stale icon in search
     * results and no sitemap at all. It would do the same to a search engine's verification file.
     *
     * Only names that end in a known file extension are treated this way; every other path is a page of the app
     * (/pricing, /policies/privacy-policy, /app/sales/invoices) and still gets index.html so the router can route it.
     */
    const STATIC_FILE = /\.(ico|txt|xml|json|webmanifest|png|jpe?g|gif|webp|avif|svg|js|mjs|css|map|woff2?|ttf|otf|eot|pdf|csv|xlsx?|zip|apk|aab|exe|dmg|wasm)$/i;
    /**
     * The page is read once and its title, description and canonical are rewritten for the address asked for.
     * An address we do not have gets the same page with a 404 status, so the router can draw the "page not
     * found" screen while a crawler is told the truth.
     */
    const indexHtml = fs.readFileSync(index, 'utf8');
    app.get('*', (req, res) => {
      if (STATIC_FILE.test(req.path)) { res.status(404).type('text/plain').send('Not found'); return; }
      const origin = config.appUrl || `${req.protocol}://${req.get('host') ?? ''}`;
      const known = isKnownPage(req.path);
      res.status(known ? 200 : 404).type('html').send(withPageMeta(indexHtml, origin, req.path));
    });
  }
  app.use(errorHandler);
  return app;
}

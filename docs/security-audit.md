# Security and reliability audit — 5 December 2026

Checked against the two "vibe-coded app" checklists (security and backend/code quality), item by item,
by reading the code and running checks — not by assumption. ✅ = in place, 🔧 = fixed in this audit,
⚠️ = known and accepted for now (with the reason).

## Security

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | API keys not in the frontend / hide API keys | ✅ | The browser bundle only reads `VITE_APP`, `VITE_API_BASE`, `VITE_GA_ID` (public). AI, email, SMS, payment and GST keys live on the server (`.env` or Super admin settings) and are never returned to the browser (tests check this for SMS and Analytics keys). |
| 2 | `.env` not pushed to GitHub / secrets in git history | ✅ | `.env` is in `.gitignore` and `.dockerignore`; the tracked `.env.app` and `deploy/digitalocean/site.env` hold only public values. A scan of the whole history for Anthropic, Brevo, Razorpay, AWS, GitHub tokens and private keys found none (one match is a placeholder in a comment). The Android upload key is kept outside the repo. |
| 3 | Check env variables | ✅ | Server config reads env vars with safe defaults; production sets `NODE_ENV=production`. |
| 4 | Proper authentication / hash passwords | ✅ | bcrypt (cost 11); equal-time check for unknown emails; lock-out after repeated failures; session cookies `HttpOnly`, `Secure` on HTTPS, `SameSite=Lax`; mobile OTP via MSG91 (5 tries, 30 s gap, 5/hour); Google ID tokens verified (signature, audience, issuer, expiry, verified email). |
| 5 | Protect admin routes / role checks | ✅ | `/api/platform/*` is behind `requireSuper`; shop routes check each permission (`perm(...)`, role checks for owner-only actions). |
| 6 | Users access only their own data (IDOR) | ✅ | Every shop table has PostgreSQL row-level security on `shop_id` (the schema test fails if a new table misses it) and queries also filter by `shop_id`; a tenancy test tries cross-shop reads. Kiosk keys are hashed and scoped to one shop. |
| 7 | SQL injection | ✅ | All queries use parameters (`$1…`). Every `${…}` inside SQL was reviewed: they are fixed code fragments (column lists, `ORDER BY` chosen from a list, placeholders), never user input. |
| 8 | XSS / sanitize forms | ✅ 🔧 | React escapes output; no `dangerouslySetInnerHTML`. Strict Content-Security-Policy (no inline scripts). Every API body is validated with zod. **Fixed:** the Bluetooth printer-test slip inserted the printer's name as HTML — now escaped. |
| 9 | CORS | ✅ | No `*`: only the site's own origins and the phone app's origins (which must use a bearer token; cookies are refused from there). CSRF header required on every write. |
| 10 | Rate limiting / DDoS | ✅ 🔧 | Per-route limits on sign-in, OTP, sign-up, password reset, kiosk punches etc. **Added:** a site-wide ceiling of 1,200 API requests per minute per address. **Fixed:** the limiter's memory now drops expired entries (it could grow without bound under a flood). Request bodies are size-capped (3–32 MB by route). |
| 11 | Security headers | ✅ | Helmet: CSP, HSTS on HTTPS, `X-Content-Type-Options`, frame and referrer policies, cross-origin opener policy. |
| 12 | Debug mode | ✅ | Production mode on; errors return a plain message (`Something went wrong`), never stack traces; no source maps in the production build. |
| 13 | Exposed files | ✅ | Only the built `dist/` is served; dotfiles ignored; unknown paths return the app, not files. Database port is not published (only the web server's 80/443 are). |
| 14 | Secure database | ✅ | Postgres only on the internal Docker network; separate app role with row-level security; daily backups. |
| 15 | Outdated / vulnerable packages | 🔧 ⚠️ | **Fixed** (13 → 5 advisories): express, body-parser, path-to-regexp, qs, compression, on-headers; nodemailer 6 → 10; fast-xml-parser 4 → 5; react-router 6 → 7 (open-redirect and ReDoS fixes). **Accepted:** `zod` 3 (memory use on oversized collections — mitigated by the request-size caps; moving to zod 4 means rewriting ~200 schemas, planned separately); `uuid` inside `vosk-browser` (voice library in the browser; the affected `buf` option isn't used). |
| 16 | Unused packages | 🔧 | Checked every dependency against the imports: **removed** `immer` (never used) and the `Poppins` font (no longer used after the switch to Inter, but still downloaded on every page). |
| 17 | Full security audit | ✅ | This document. |

## Backend, scale and code

| # | Item | Status | Notes |
|---|---|---|---|
| 11 | Database schema planning | ✅ | 52 ordered, additive migrations; foreign keys; check constraints; `ON DELETE RESTRICT` for business records. |
| 12 | N+1 queries / indexes | ✅ | Indexes on every `shop_id` + lookup column used by lists and reports; list endpoints use single queries with joins. |
| 13 | Caching | ✅ | Service-worker cache for the app shell and offline reads; server caches for GSTIN lookups (30 days), Google keys, Analytics (3 min), public pricing (5 min). |
| 14 | Error handling | ✅ | One error handler maps database errors to clear messages; the client shows them as toasts; offline writes are queued. |
| 15 | Logs and monitoring | ✅ | Audit log of every change; email log; outbound API log (Super admin → Logs); health endpoint used by the server's 5-minute self-heal. |
| 16 | Backups and rollback | ✅ | Daily database backups (`corpus360-backup`), restore script, and deployments are tagged by commit so an older version can be redeployed. |
| 17 | Tests | ✅ | 86 test files, 562 tests (API, tenancy, GST maths, offline sync, auth, OTP, kiosk…), plus a nightly run with a dated Excel report. |
| 18–20 | Structure, prompt-fix regressions, debuggability | ✅ | Shared code for GST maths and validation used by both server and app; every change is run against the full test suite before it ships. |

## Still on the to-do list

- Move from zod 3 to zod 4 (removes the last high-severity advisory).
- Real social-media pages for the footer icons (they point to sections of the site and the help desk until the pages exist).
- A written refund policy: the footer link opens the "Plans and payment" part of the Terms until one is approved.

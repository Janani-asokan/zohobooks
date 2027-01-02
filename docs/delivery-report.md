# Corpus360 — delivery report

**Brief:** *Full application audit, bug fixing, subscription repair, UI redesign and biometric attendance* (12 phases),
plus the product marketplace, the 3D brand/login redesign and the illustrated MFS100 setup guide.

**Branch:** `claude/blissful-hamilton-n7kcit` · **Live:** https://corpus360lite.com
**Tests:** 879 passing across 108 files (was 729 when this work started — 150 new).

Every item below is in one of four states, and nothing is claimed as verified that was not actually exercised:

| | |
|---|---|
| **FIXED AND VERIFIED** | Changed, tested, and seen working — in a browser against a running server, or against the live site. |
| **FIXED, NOT FULLY VERIFIED** | Changed and covered by tests, but one part of it could not be exercised here. The reason is given. |
| **BLOCKED — needs you** | Cannot be finished from here: it needs hardware, a password, a dashboard login or a decision. |
| **NOT DONE** | Still open. Said plainly rather than left out. |

---

## 1. What is live right now

The site is serving commit `542556c`. Everything up to and including it is deployed:

| Commit | What it does | State |
|---|---|---|
| `046dc0b` | A shop can buy an add-on itself; the Subscription page shows the plan it is on | **LIVE** |
| `7ef790d` | The scanner setup as seven drawn steps instead of a wall of text | **LIVE** |
| `7c4319b` | The scanner panel stops squeezing its own text to one word a line on a phone | **LIVE** |
| `67d78e7` | A punch SMS is tried again when the gateway never answers | **LIVE** |
| `27fc2ca` | The expiring-batches alert points at a page that exists | **LIVE** |
| `031dd36` | A shift that runs past midnight has its hours counted | **LIVE** |
| `b618464` | Tests that sweep every module for server errors and tenant leaks | **LIVE** |
| `542556c` | The sign-in page in three dimensions | **LIVE** |
| `e2af294` | **Microfinance rebuilt, and Explore Solutions** | **pushed, NOT deployed** |

**To deploy the last one:** wait for the *Server image* workflow on GitHub to finish (4–6 minutes after the push,
occasionally longer), then on the droplet:

```bash
corpus360-update --force
```

Running it before the image has finished building silently keeps the old version **and reports success**, so check
the workflow is green first.

---

## 2. Phase by phase

### Phase 1 & 7 — Full repository and module audit → **FIXED AND VERIFIED**

496 API endpoints across 35 routers were catalogued. A test now reads the endpoint list straight out of the source,
so endpoints added later are swept automatically without anyone remembering to update a list.

- **146 parameterless GET endpoints** called as the owner and as a warehouse login: no 500s, no HTML error pages.
- Permission boundaries hold: billing and bill-profit refuse a warehouse login; 25 shop endpoints refuse a
  signed-out visitor.
- **Tenant isolation** checked across HR, attendance, inventory, accounting, purchases and licences by creating a
  second shop and trying to read and write the first one's records from it. Every attempt returned 403 or 404 and
  left the record untouched.

Nothing needed fixing here. Covered by `server/test/moduleSweep.test.ts` and `server/test/tenancyModules.test.ts`.

### Phase 2 — Subscription plan switching → **FIXED AND VERIFIED**

One real defect, now fixed: the Subscription page **hid the Trial plan** (`WHERE id <> 'trial'`), so a shop on the
trial could not see the plan it was on. It now lists every plan with the trial shown and dimmed.

The transition logic itself was already correct, and 14 tests now pin it down so it stays that way:

- trial → standard keeps the trial's remaining days (5 + 365, not 365);
- renewing early **adds** to the time left (200 + 365), so paying early never loses days;
- renewing after expiry starts from today, so nobody pays for days they were locked out;
- a downgrade is immediate and deletes no users or branches — the next *staff* add is refused instead, with a
  message naming the limit;
- one payment can never be counted twice; an abandoned payment leaves the plan untouched.

Verified against the live site: the Subscription page now renders three plan cards with Trial dimmed (it was two).

### Phase 3 — Add-on payment → **FIXED AND VERIFIED** (one part not exercisable, see below)

A shop can now buy an add-on by itself rather than asking and waiting for someone to switch it on.

- Extends the existing payment table rather than creating a second one, so there is **one payment history and one
  GST invoice series** (`072_addon_payments.sql`).
- The price comes from the server's price list, never from the browser. A browser that sends its own price is
  ignored; a test proves it.
- The payment row is written **before** the customer sees a payment page, so an abandoned payment is visible
  rather than lost.
- One settlement function is shared by the browser's verify call and the Cashfree webhook, so whichever arrives
  first settles and the second does nothing. A replayed webhook changes nothing; an unsigned one is refused (401).
- Time bought is **added to whatever is left** of a period the shop already has, so renewing early never loses days.
- CGST/SGST or IGST is worked out from the place of supply and shown before paying.

Verified live: `/api/shop/features` returns `onlinePayments: true` and the correct place of supply.

> **Not exercisable here:** the demo shop (Aravind Computer Store) has every add-on already, granted
> complimentary, so there is nothing on it to sell and the Buy button could not be pressed against the real
> gateway. That is correct behaviour, not a failure — but it means **the live Buy → Cashfree → activated path has
> not been watched end to end with real money.** The 12 tests in `server/test/addonCheckout.test.ts` cover it
> against a stubbed gateway. Buying one cheap add-on on a real shop would close this.

### Phase 4 & 10 — Login redesign, 3D brand and design consistency → **FIXED AND VERIFIED**

The panel beside the sign-in form was a photograph on a flat green wash. It now holds the Corpus360 mark raised off
the page on a lit tile, with five glass tiles floating around it at different depths naming the real modules:
Invoices, Stock, GST returns, Accounts, Attendance.

- Built from CSS 3D transforms and the SVG mark already shipped — **no WebGL, no library, nothing added to the
  bundle**.
- Motion in three steps: anyone whose device asks for less motion gets the arrangement standing still; a touch
  screen gets a slow float and no tilt; a mouse tilts the whole scene a few degrees towards the pointer.
- The form card keeps its glass and gains the lit top edge and distance shadow it was missing.
- The sign-up form is taller than the window, so the brand column is pinned to the viewport — before this it grew
  with the page and pushed the lower tiles out of sight.
- **No wording changed anywhere**, and the sign-in path is untouched: same form, same fields, same requests.
- "Corpus360" → **"Corpus360 Lite"** on the sign-in heading and the sign-up prompt, as asked.

Verified at 1440×900, 1280×720 and 390×844, with reduced motion on, and on sign-up, password reset and forced
password change (which share the frame). A real sign-in was performed after the change. No console errors, no
horizontal overflow at any width. **Then verified again on the live site** after deployment: five tiles, the mark,
the correct heading, no page errors.

> **Worth knowing:** this is a public page and it changed. You were scolded over changed public content before.
> You chose "build and deploy it", so it is live — the CEO is seeing it at the same time as customers.

### Phase 5 — MFS100 biometric attendance → **FIXED, NOT FULLY VERIFIED**

Delivered earlier in the session and live: three-press enrolment with the quality of each press shown, the Windows
passkey/PIN prompt removed from check-in, the selfie removed, location permission explained before it is asked
for, and a seven-step illustrated setup guide drawn as pictures of the actual Windows screens the customer will
see — including the blue "Windows protected your PC" screen with **More info** and **Run anyway** circled, because
that is where people give up.

**Honest limits, repeated from earlier:**

- **Zero-install is not possible.** Windows ships no MFS100 driver, it is not on Windows Update, a browser cannot
  reach the USB device, and the template algorithm lives in Mantra's proprietary DLL. The minimum is **one install
  per PC**; today it is two. Getting to one needs **written permission from Mantra to redistribute their driver** —
  the installer already supports bundling it (`bridge/windows/installer/payload/`, `/DMantraSetup=`).
- **The final acceptance test on real hardware has NOT been run** — register a finger, re-scan, identify, check in
  and out, see both punches, receive the SMS. Only you can do that, and **no mock scans or simulated device
  responses were used to fake it.**
- The installer is **unsigned**, so SmartScreen will warn. A code-signing certificate is deferred.

### Phase 6 — SMS on punch in/out → **FIXED, NOT FULLY VERIFIED**

A punch SMS used to be given up on the moment the gateway failed to answer. It is now tried three times (immediate,
after 2s, after 6s), but **only for failures worth retrying** — a connection that never answered, or a 5xx from the
gateway. A gateway that answers "no" (bad template, no credit) is not retried, because retrying a refusal is just
noise. A final failure is written to the audit log with the number masked, and a failure does not count against the
daily limit. Eight tests in `server/test/punchSms.test.ts`.

> **BLOCKED — needs you:** the attendance SMS template is not configured, so the "SMS me when staff punch in or
> out" switch still reads *"Not available yet"*. It needs, in **Super admin → Configuration → SMS**: the MSG91 auth
> key, an **approved DLT template id**, and the switch turned on. I could not read or set the live platform SMS
> config because the live super-admin password was changed and I did not ask for it in chat. Until this is done,
> no real SMS has been sent, so the retry path has been proven only against a stubbed gateway.

### Phase 8 — Broken links, routing and dead buttons → **FIXED AND VERIFIED**

**71 routes walked in a real browser** (51 app, 12 public, 8 super-admin), plus a script that resolves every
`Link`, `navigate()` and nav-config target against the route table, handling `:params` and wildcards.

- **One real bug found and fixed:** the expiring-batches notification pointed at `/app/inventory`, which does not
  exist. It now goes to `/app/items?tab=stock`.
- Zero empty handlers, zero broken link targets, zero render crashes, zero 404s. Every `href="#"` has a real
  `onClick` with `preventDefault`.

**Deliberately not changed:** `/auth/me` returns 401 for a signed-out visitor, which logs a red line in the console
on every public page. The client handles it correctly. Changing it would alter the contract the global auth handler
depends on, and churn in authentication to silence a cosmetic console line is the wrong trade.

### Phase 9 — Data and calculation validation → **FIXED AND VERIFIED**

A real arithmetic bug found and fixed: **a shift that crossed midnight recorded zero hours.** A check-out with
nothing open on its own day is now paired back to the previous day when the shift is under 18 hours, and the hours
are credited to the day the shift *started* — so a night shift no longer creates a phantom second day.

A 33-hour gap is deliberately **not** joined, and the pairing never reaches back more than one day, so a forgotten
check-out cannot swallow the next day's work. 14 tests in `shared/attendance.test.ts` also pin down multi-session
days, a held finger not opening a second session, repeated check-outs adding nothing, and out-of-order marks.

GST, invoice numbering and the ledger were checked and were already correct.

**One correctness bug fixed in the ledger** while rebuilding microfinance: the loan disbursement voucher left out
the rounding on the cash payout, so any loan whose payout was rounded down posted a voucher short by that amount
and the trial balance would not tie. A test now asserts debits equal credits with lending data in the books.

### Phase 11 — Testing → **FIXED AND VERIFIED**

879 tests across 108 files, all passing (`npx vitest run --no-file-parallelism`, about 7 minutes — the test
database is shared, so never run two at once). 150 of them are new in this work.

### Phase 12 — This report.

---

## 3. The two things you chose

### Microfinance, rebuilt → **FIXED AND VERIFIED** (not yet deployed)

Microfinance had been **removed** from Corpus360 Lite: its route redirected away and every screen and endpoint was
deleted. What survived, invisibly, was the part that mattered most — five database tables with their row-level
security, and the ledger code that still turns a loan into a voucher. This rebuilds everything on top of that, so a
shop's **old lending data is readable again** rather than stranded.

**It is sold, not given.** It is an add-on at ₹299/month, so the feature gate turns the whole module off for a shop
that has not bought it — and it is purchasable through the Cashfree checkout built in Phase 3. The Collector role
is hirable again, but only where the module is on.

**How these loans actually work**, which is not how a bank loan works, and is the heart of the module: the interest
for the whole term is taken **before** the money is handed over. A borrower who signs for ₹10,000 at 3% a month over
100 days walks out with ₹9,000, and the instalments repay the principal only.

The arithmetic lives in `shared/lending.ts` with no database and no network, so the quote the owner reads before
pressing the button is computed by the same code the server then prices the loan with. **The browser's figures are
never trusted** — the server recomputes everything from the terms, and a test proves that a browser sending its own
instalment and interest is ignored.

Because the borrower never holds the full principal, the flat monthly rate understates the cost. Every loan
therefore states the **real annual cost against the money actually received** — 40.0% where the flat rate says 36%.

What is in it:

- **Borrowers** by area, with guarantor and Aadhaar. Codes are built from the area (BR0007), so the code tells a
  collector where the person lives.
- **Three kinds of loan** — Daily 100-day, Weekly, Monthly EMI — priced and laid out as a schedule before saving.
- **A collector's round for the day**: every borrower with money standing, the amount already filled in, one tap to
  take it.
- **Late charges, waivers, reversals and write-offs.**
- **Reports**: outstanding, overdue aged into 1–7 / 8–30 / 31–90 / over-90 days, and collections by day and collector.
- **A dashboard tile**: out on loan, overdue, collected today.
- Every loan, receipt and charge **posts itself to the same books** as the rest of the business.

Money rules the server decides alone, each with a test:

- a receipt clears late charges before principal and **never repays more than is owed**;
- a loan repaid in full **closes itself**;
- **nothing is ever deleted** — a wrong receipt is reversed, which leaves both rows in the books and reopens the
  loan if that receipt was the one that closed it;
- each receipt carries an id of its own, so **a collector's phone retrying on one bar of signal does not take the
  money twice**.

**A collector sees only their own round.** Every list narrows itself for a user holding only `lending.collect` —
their loans, their borrowers, their sheet — rather than refusing them, because a shorter screen is kinder than four
locked tabs. They cannot give a loan, raise a charge, reverse a receipt, write one off, or open the reports.
Six tests check exactly this.

**Aadhaar** is sealed with AES-256-GCM under `AADHAAR_KEY` (already in your `.env`), found again by a keyed hash so
duplicates are caught without the number being readable, and shown only as its last four digits. The whole number
never reaches a browser. Without the key the server **refuses to store one** rather than writing it in the clear.
The number's Verhoeff check digit is validated, so a mistyped number is caught before a loan is given against it.

Verified by driving a real browser against a running server: added an area, registered a borrower, gave a
₹10,000/100-day loan (quote showed ₹999 interest, ₹1 rounding, ₹9,000 handed over, 40.0% real cost), opened the
loan, saw the 100-instalment grid, collected ₹100, saw the receipt and the balance fall to ₹9,900. Zero console
errors. Checked at 390px with no overflow. 82 new tests (36 on the arithmetic, 46 on the API).

### Explore Solutions → **FIXED AND VERIFIED** (not yet deployed)

The Features page is a catalogue: every add-on, flat, with a price and a switch. That is right once you know what
you want, and wrong for an owner wondering whether the product does the thing their business needs at all —
"quotes_orders" and "tally" mean nothing until you know what they are for.

**Explore Solutions** sells solutions instead: **Invoicing & Sales, Accounting & Compliance, Microfinance**,
Inventory, Staff & People, AI, and Growing bigger. Each says what the business gets, separates what is **in every
plan** from what is for sale, shows what the whole solution costs a month, and marks what you already have.

Buying still happens on the Features page, which already knows how to price a term, apply GST and take a payment.
The new page **points at it** rather than growing a second checkout.

---

## 4. BLOCKED — things only you can do

1. **Deploy `e2af294`** — `corpus360-update --force` once the *Server image* workflow is green.
2. **Run the MFS100 acceptance test on the real device** — register, re-scan, identify, check in and out, see both
   punches, receive the SMS. This is the one thing that proves the biometric work, and it cannot be faked.
3. **Configure the attendance SMS template** — Super admin → Configuration → SMS: MSG91 auth key, approved DLT
   template id, switch on. Until then the punch-SMS switch reads "Not available yet".
4. **Add the seller details to `/opt/corpus360/.env`** and re-run the update: `SELLER_GSTIN`, `SELLER_ADDRESS`,
   `SELLER_CIN`. **Until this is done, GST is being collected on subscriptions with no invoice issued.** This is the
   most urgent item on the list.
5. **Security housekeeping, still outstanding:**
   - the **old leaked Cashfree key** has not been deleted from the Cashfree dashboard, and nor have the stray
     Secure ID keys;
   - the **Anthropic and Brevo keys have not been rotated** since they were exposed in the `.env` screenshot.
6. **Clear three stray test payment rows** from the demo shop's history:
   ```bash
   cd /opt/corpus360/src && docker compose --env-file /opt/corpus360/.env -p corpus360 exec -T db psql -U ledgerly -d ledgerly -c "DELETE FROM subscription_payments WHERE method='cashfree' AND status='created' AND shop_id=(SELECT shop_id FROM users WHERE email='owner@shop.com');"
   ```
7. **Take the public-copy change to the CEO** — the "selfie" claim was removed from the Landing page, the feature
   catalogue, Operations and the nav search index, because the feature no longer exists.
8. **Verify CIN `U72500KL2019PTC058934`, GSTIN `32AASCA5385P1ZW` and the incorporation date 23 July 2019** against
   the MCA and GST certificates.
9. **Decide on the Mantra letter** — asking for written permission to redistribute their driver, which is the only
   route from two installs to one. Offered twice; never answered.

---

## 5. NOT DONE — still open

- **Code-signing certificate** for the Windows installer (so SmartScreen stops warning).
- **Policy `.docx` originals** not edited (iOS → Windows, monthly → annual). A rerun of `scripts/build-policies.mjs`
  will revert `src/pages/policyDocs.ts` and undo those corrections.
- **Breaks and split shifts** in attendance.
- **DPDP consent and retention** for biometric and Aadhaar data — the encryption is done, the consent record and
  retention policy are not.
- **Installation, administrator and kiosk guides** for customers.
- **Windows (Electron) and Android app builds**, Search Console verification, an `og:image`.
- **`amalmr2021@gmail.com` account closure.**

---

## 6. Rules that were kept

For the record, since the brief was explicit about them:

- No API was replaced with a mock, no payment success was faked, no biometric device connectivity or fingerprint
  identification was simulated, and no mocked test is reported above as a hardware test.
- No existing functionality was silently removed; no subscription entitlement is hardcoded; no tenant isolation was
  bypassed; no biometric template or Aadhaar number is exposed.
- No duplicate payments or attendance punches are possible — both are protected by an idempotency key, with tests.
- The authentication architecture was not changed to achieve the visual design.
- No model identifier appears in any commit message, code comment or anything else pushed to the repository.

---

## 7. The website review (Dr. Amal M R, 17 December 2026) — re-checked

Every item in the PDF, checked again against the code on 19 December.

### Must fix: wrong or misleading content

| # | Item | State |
|---|---|---|
| 1 | "MADE IN LONDON" | **Fixed** — now "Made in India. Built for quality and growth." |
| 2 | "Every module, on every plan" | **Fixed** — heading is now "Every module, in one place", the "nothing is a mock-up" claim is gone, and every paid line is tagged *Add-on* with a link to pricing |
| 3 | Sample invoice arithmetic | **Fixed, and fixed properly** — the tax and total are now *computed* from the line items rather than typed in, so they cannot drift again. Recent transactions shows ₹9,019.50 for INV-0214, matching |
| 4 | About Us "monthly or annual" vs annual-only pricing | **Fixed** — About Us now says "an annual subscription" |
| 5 | iOS vs Windows, and the missing Android button | **Fixed** — iOS is gone everywhere (web, Android and Windows throughout), and the Android download button sits beside the Windows one on a computer, with a QR code to scan |

### Broken or empty links

| Link | State |
|---|---|
| Book a Demo | **Fixed** — opens the help desk |
| Contact Support | **Fixed** — opens the help desk |
| WhatsApp us | **Fixed** — `wa.me/917736172733` |
| Contact Us in the footer | **Fixed** — added under Company |
| About Us effective date | **Fixed** — 7 December 2026, like the rest |

### Consistency and branding

| Item | State |
|---|---|
| Copyright line | **Fixed** — "© 2026 Aleta Software Labs Private Limited. All rights reserved." |
| **Brand spelling** | **Fixed in this round** — see below |
| Footer tagline | **Fixed** — reuses the homepage line |
| Footer Product menu | **Fixed** — "WhatsApp Marketing" → "WhatsApp Bill Sharing", "Thermal Barcode Hub" → "Barcode Labels" |
| Footer Solutions menu | **Fixed** — the same six as the Industries section |
| Restaurant tables | **Fixed** — the animation now shows menu categories under the heading "Counter billing", matching the card |
| Sample data: Anitha M | **Fixed** — "Absent" in both the attendance and the employees mock-ups |

### Claims to soften

All four are now worded as the review suggested: "The database is backed up every day", "each business's records are kept apart", "Optional SMS alerts for every punch (charges may apply)", and prices carry "+ GST". The trial no longer says "50 invoices **a month**".

### Items to verify — **still open, and only you can close them**

- CIN `U72500KL2019PTC058934`, GSTIN `32AASCA5385P1ZW` and the incorporation date 23 July 2019 against the MCA and GST certificates.
- The remaining 14 policy documents, for the same three problems (monthly plans, iOS, add-on pricing).

---

## 8. One brand, one spelling

The review found the product written three ways. The app was the worst of it: the sidebar and the licence card
rendered **"corpus360"**, lowercase, from an outlined SVG wordmark that could not be edited without regenerating
it from the font.

The lockup now sets the name as **text** — "Corpus360 **Lite**", the same two-tone form the website header has
always used. Text scales with whatever size the lockup is given, stays selectable, can be read aloud by a screen
reader, and can be corrected in future without a font and a build script.

Changed to **Corpus360 Lite** across 40 files, including the places a customer actually meets the name:

- the **sidebar** and the **sign-in page**;
- the **licence card** and the licence welcome, in the app and in print;
- the **Cashfree checkout** — it said "Corpus360" on the payment page;
- **emails**: welcome, confirm your email, reset your password, shop closed;
- the **OTP notice**, the Google sign-in error, and "this number is already on a login";
- **support chat** system lines and the pre-filled WhatsApp messages;
- the scanner setup guide, the Android install steps, the Windows and Android download buttons, the print-helper
  and voice-model messages, and the PDF footer.

**Deliberately left alone**, because they are files on disk that existing links point at, not prose:
`CorpusLite-Setup.exe`, `CorpusLite.apk` and `Corpus360PrintHelper.exe`. Renaming them would break every download
link already in the wild. Say the word and they can be renamed with redirects from the old names.

**Worth knowing:** the hint under Super admin → Configuration → SMS now shows the DLT template as
"…to log in to Corpus360 Lite…". The server only sends MSG91 a template id and the variables — the wording that
actually reaches a phone is whatever DLT approved, so if your registered template says "Corpus360Lite", that is
what customers will see until you register new wording.

Verified in a browser at 1440×900: the sidebar, the sign-in page, the licence card, the subscription page and the
three plan cards all read "Corpus360 Lite", with no console errors and no overflow. The built bundle contains
"Corpus360 Lite" 98 times and the old lowercase card wordmark zero times. 879 tests pass.

---

# 9. The immersive 3D transformation

## 9.1 What was built

The site is now a hybrid, as the brief asked: real WebGL where it earns its place, CSS 3D
everywhere else, and a complete non-WebGL composition underneath both.

**New files**

| File | What it is |
| --- | --- |
| `src/styles/brand3d.css` | The design-token layer: one light direction, one elevation ladder, two glass recipes, three durations, three easing curves, two perspective depths, and the eight behaviours (`data-d-rise`, `data-d-present`, `data-d-drift`, `data-d-lay`, `data-d-tilt`, `.d-glass`, `.d-lit`, `.d-float`). |
| `src/lib/scroll3d.ts` | The animation engine: one `IntersectionObserver` and one `requestAnimationFrame` loop for the whole page. `track`, `trackTree`, `pointerTilt`. |
| `src/components/site/Stage3D.tsx` | The hero stage. Judges the device, lazy-loads the WebGL scene when it can, draws a full CSS composition when it cannot, and cross-fades between them. Also exports `Mark3D` for the sign-in page. |
| `src/components/site/webgl/BrandScene.tsx` | The WebGL scene: extruded brand mark, five product panels, light pools, accents. Its own lazy chunk. |
| `src/components/site/webgl/paintPanels.ts` | Paints the dashboard, invoice, stock, attendance and GST-returns screens into 2D canvases used as textures. |
| `src/components/site/ModuleArt.tsx` | Nine separate module illustrations — invoicing, accounting, sales, purchases, inventory, POS, attendance, HR, reports. No two are the same. |
| `src/styles/stage3d.css` | Layout and the CSS fallback composition, the product-showcase stack, the closing panel, and the app-shell depth pass. |

**Modified**: `src/main.tsx` (loads the two stylesheets), `src/pages/Landing.tsx` (hero stage,
nine-module showcase, new "See it running" section, closing panel), `src/components/BrandStage.tsx`
(sign-in page uses the dimensional mark), `package.json`.

## 9.2 Section by section

- **Hero** — left column is plain HTML and paints immediately; the right column is the 3D stage.
  The composition is the brand symbol extruded in three dimensions, a large dashboard panel that
  is the product's real dashboard (figures, sparkline, KPI strip), and four smaller panels —
  invoice, attendance, stock, GST returns — floating at different depths over three coloured light
  pools. Reflections are faked with additive light pools rather than shadow maps, which is a
  fraction of the cost.
- **Section A, what it is** — unchanged copy, now on the dimensional card treatment.
- **Section B, the nine modules** — each row has its own illustration. Inventory is a real
  three-faced carton, attendance is a register plus a scanner, reports is a chart stack, POS is a
  counter, and so on. Each frame tilts to the pointer and rises on scroll.
- **Section C, product showcase** — a new "See it running" section: the live demo window in front,
  two ghost windows stacked behind it, the whole stack tilting as you scroll past.
- **Section D, benefits** — the existing cards on the elevation ladder.
- **Section E, closing** — the brand mark on a lit glass tile with four rings radiating from it.

## 9.3 Your colours — and one thing you should know

**Nothing was repainted.** Every existing colour is exactly where it was.

There is a discrepancy you should see plainly. The brand system already in the code
(`src/styles/tokens.css`) is **navy #142D4E and emerald #15966A** — that is what the app, the
buttons, the sidebar and the marketing pages have always used. The palette in your brief lists
navy, orange and **lime green #7ED957**. The oranges match the logo exactly (`#FF7A14 → #E53A06`).
The lime does not exist anywhere in the current system, and the existing green is emerald, not
lime.

Rather than repaint a live product on an ambiguity, the new token layer maps your names onto what
is already there (`--d-navy`, `--d-orange`, `--d-emerald`) and introduces `--d-lime` **as light
only** — rim highlights on panels, one light pool in the 3D scene, the closing rings, a glow on
the empty states. No surface, button, border or text was recoloured. If you want lime promoted to
a real brand colour alongside emerald, say so and it is a token change, not a rebuild.

## 9.4 Three deliberate deviations

1. **No GSAP and no Framer Motion.** The brief asked for them "where appropriate". The page has
   roughly 120 animated elements; a ScrollTrigger per element means 120 scroll subscriptions and
   120 layout reads. `scroll3d.ts` is one observer and one rAF loop whose cost does not grow with
   the number of elements, and it is about 4 kB against roughly 70 kB gzipped for the two
   libraries. Every effect the brief listed is implemented; the machinery underneath is just
   cheaper.
2. **No `.glb` / `.gltf` assets.** All geometry is built at run time from `THREE.Shape` and
   `ExtrudeGeometry`, and the panel screens are painted into canvases. So Draco, Meshopt, KTX2 and
   Basis have nothing to compress — there is no model file and no texture file to download at all.
   The screens are also sharper than screenshots at any size and recolour from the tokens.
3. **`@react-three/drei` was installed, then removed** once the scene turned out not to need any
   of it. The dependencies are `three`, `@react-three/fiber` and `@types/three`.

## 9.5 Performance

- The WebGL scene is a **separate lazy chunk**: `BrandScene-*.js`, 837 kB raw / **226 kB gzipped**,
  fetched only after the capability gate passes and only for the hero. Nothing else on the site
  waits for it.
- **Capability gate** (`judgeDevice()`): refuses WebGL and draws the CSS composition instead when
  the visitor has reduced motion on, has Data Saver on, is on 2g, has no WebGL context, is on a
  software renderer (SwiftShader, llvmpipe), or has 2 or fewer cores or 2 GB or less of memory.
  Four cores or less, 4 GB or less, or a viewport under 760 px gets the `low` quality path: two
  fewer panels, no accents, no antialiasing, pixel ratio capped at 1.25.
- **Pixel ratio** capped at 1.8 on capable devices, and dropped to 1 automatically if the first two
  frames take longer than 46 ms.
- **`frameloop` is `never`** while the hero is off screen — the GPU does nothing at all once you
  scroll past it.
- Geometries, materials, textures and the canvases behind them are disposed on unmount.
  `webglcontextlost` falls back to the CSS composition permanently.
- Every CSS animation pauses (`.d-paused`) when its element leaves the viewport.
- The stage reserves its space with `aspect-ratio`, so nothing moves when the canvas arrives.

## 9.6 The authenticated app

Presentation surfaces got the treatment; operational surfaces did not, deliberately.

- **Dashboard welcome** — lifted onto the elevation ladder with a soft three-point light wash and a
  deeper drop shadow on the photo. Same gradient, same copy, same image.
- **Empty states** — a soft brand glow behind the icon and a drop shadow on the icon itself.
- **Sign-in** — the brand stage now carries the dimensional mark and floating module tiles. The
  form is untouched: same fields, same validation, same authentication, same routes.
- **Invoice tables, ledgers, the attendance register, reports and every data-entry form** — not
  touched. No 3D, no glow, no movement behind business figures.

## 9.7 Verification

| Check | Result |
| --- | --- |
| TypeScript | `tsc --noEmit` clean |
| Full test suite | `vitest run --no-file-parallelism` — **108 files, 879 tests, all passed** |
| Production build | succeeds; `BrandScene` splits into its own lazy chunk |
| Desktop 1440×950 | 9 module arts, CTA, showcase all render; horizontal overflow **0**; CLS **0** |
| Tablet 768×1024 | renders; overflow **0**; CLS **0** |
| Mobile 390×844 | hero copy and nav paint immediately above the fold; overflow **0**; CLS **0** |
| Reduced motion | composition intact, all movement stopped; CLS 0.006 |
| WebGL fallback | headless Chromium reports SwiftShader; the gate rejected it and drew the CSS composition, as designed |
| WebGL path | exercised with the gate temporarily bypassed and ANGLE/SwiftShader forced: canvas mounts, mark and all five panels render, no errors. The gate was then restored and re-checked. |
| Console | no page errors on the landing page, the sign-in page or the dashboard. One pre-existing 401 on the unauthenticated session probe, unrelated to this work. |
| Sign-in | owner@shop.com signs in and lands on the dashboard |
| Dashboard, invoices, attendance | load normally |

**Not verified**: real low-end hardware (the capability gate was exercised, the devices were not),
and a WebGL run on real GPU hardware — this container has no GPU, so the WebGL path was checked
through forced software rendering only.

## 9.8 Before and after

Before: a conventional two-column SaaS landing page — flat cards, one static hero illustration, the
same mock reused across module rows, no depth, no light, no scroll response.

After: a hero with a real extruded brand symbol and five product screens floating at different
depths under three coloured lights; nine distinct module illustrations that tilt to the pointer;
a stacked product-showcase section; a closing panel lit from the brand mark; and underneath all of
it a complete CSS composition for anyone whose device cannot or should not run WebGL. Colours,
copy, routes, APIs and authentication are exactly as they were.

---

# 10. Monthly billing, renewal and the fingerprint switch

*Brief: "CORPUS360 – CRITICAL BILLING, SUBSCRIPTION, AUTOMATIC RENEWAL AND BIOMETRIC ATTENDANCE LOGIC CORRECTION".*

## 10.1 The fingerprint switch did nothing

The shop reported that "attendance marking is happening without any fingerprint" and asked whether there is a
setting to turn it on and off. There was a setting — Attendance → Shifts & setup → "Fingerprint scanner" — and it
was wired end to end from the screen to `shops.attendance_method`. It enforced nothing.

In `server/src/routes/shop/attendance.ts`, `needs()` returned `{ selfie: false, biometric: false }` for every
mode, and the only use of the mode in the check-in path was line 134, which *waived* the location requirement
for a fingerprint shop. So choosing the scanner made check-in **less** strict, not more: anyone could open the
app and tap Check in with no finger ever touching the reader.

What it does now:

| | Manual attendance allowed | Fingerprint required |
|---|---|---|
| Tap Check in in a browser | Allowed, location recorded | **Refused** (`400 fingerprint_required`) |
| Punch carrying a reading from the shop's scanner | Allowed | Allowed |
| Same reading sent twice | Refused (replay) | Refused (replay) |
| Owner marks someone in by hand | Allowed, reason required, audited | Allowed, reason required, audited |

The refusal is specific: someone who has never registered a finger is told to register one, someone at a
computer with no reader is told to use the one the reader is plugged into, and both are told the owner can mark
them in by hand meanwhile. The Check in button is disabled until a finger has actually been read, so nobody
presses a button that cannot work. The by-hand route (`POST /attendance/manual`) is unchanged and is the audited
correction workflow the brief asks for: it demands a reason of at least three characters, stores
`method: 'manual'` with `marked_by`, and writes an audit row.

The two modes are now named for what they do — **Fingerprint required** and **Manual attendance allowed** —
because "Fingerprint scanner" described equipment, not a rule.

## 10.2 Monthly subscriptions, on calendar months

The stakeholder's words: "Add Monthly payment also · Like 1 Month · If a person is paying today. It should be
billed upto 31 · Next month onwards every 1st · It will renew · And slight more amount than Annual payment."

The month arithmetic is in `shared/billing.ts` and tested in `shared/billing.test.ts` (15 cases). **The last day
of a month is never hardcoded as 31.** It is computed as day 0 of the following month, so 30-day months,
February, leap years and the non-leap century year 2100 all come out right without a special case.

- Buy on 20 December → the first period is 20–31 December.
- Then 1–31 January, 1–28 February, 1–31 March, 1–30 April: always the 1st to that month's real last day.
- Buying while a licence still has time left starts the month after it ends, so paying early loses no days.
- A lapsed shop starts today and is not charged for the gap.

Prices come from the price list, never from code. `plans.price_per_month` is a column the super admin edits in
**Plans & limits**, beside the yearly price; zero means the plan is sold by the year only and the monthly option
is not offered for it. The seeded starting values are the yearly price over twelve plus a fifth, rounded to a
round hundred less one: Standard ₹1,199/month against ₹11,999/year, Premium ₹2,499/month against ₹24,999/year.

Every screen that offers the choice shows all six numbers the brief asks for — monthly price, annual price, what
a year works out to per month, what twelve months cost, the annual saving, and the GST and total at checkout:

> By the month ₹1,199 /month · By the year ₹11,999 /year · A year works out to ₹999.92 /month · Paying yearly
> saves ₹2,389 a year. Paying by the month costs 19.9% more than the same months bought as a year (₹14,388
> against ₹11,999). All prices are before GST.

**The part month is an explicit, configurable policy,** not a default buried in code. Super admin → Plans &
limits → Monthly billing offers "Charge only the days left in the month" (the default) or "Charge a whole
month", and whichever is set is what the shop is charged *and* what the shop is told before paying. A prorated
first period on 20 December reads "Only the 12 days left of this month are charged, out of 31"; the full-month
policy reads "A whole month is charged for the part month you are starting in (12 of 31 days)". Neither is
misrepresented as the other.

The period is worked out and written to the payment row when the order is created, and settlement applies *that*
period — so a payment that lands a day late still buys exactly what it was quoted and charged for. Settlement
stays idempotent: replaying an order does not buy a second month.

## 10.3 Automatic renewal — what the gateway actually supports

The brief says not to assume a saved payment method authorizes recurring charges, and to check what the gateway
really supports before implementing anything.

**This integration has no recurring mechanism, and none is in use.** Payments go through Cashfree's hosted
checkout (`createOrder` / `fetchOrder` in `server/src/services/cashfree.ts`, `payWith` in `src/lib/cashfree.ts`)
one order at a time. No mandate, UPI Autopay, eMandate or Subscriptions API is called anywhere in the codebase,
and no payment instrument is stored. There is therefore no standing authority to charge anyone.

So renewal is implemented as **notification plus one-tap checkout**, and labelled as exactly that:

- `runMonthlyRenewalNotices()` runs hourly. Three days before a month ends, and again once it has fallen due, it
  emails the owner the period that is coming up and a link to pay. At most one notice per shop per day.
- The email says in plain words: *"This is a reminder, not a charge: we do not hold any standing authority to
  take the money, so nothing is collected until you pay."*
- The Subscription page says the same before anyone commits: *"nothing is taken from your account on its own,
  because we hold no standing authority to charge you."*
- **No licence is ever extended without a settled payment.** A regression test asserts this directly: it runs
  the notice job against a shop whose month has ended and checks `license_end` is unchanged.
- Monthly shops are excluded from the 15/7/1-day yearly reminder, so nobody is told twice.
- A configurable grace period (default 5 days, Super admin → Monthly billing) keeps the workspace working after a
  month ends, so a late payment does not lock a shop out mid-trade.

**Not delivered, and why:** true auto-debit. Enabling it needs Cashfree Subscriptions (UPI Autopay / eMandate)
activated on the merchant account, which cannot be verified or switched on from the codebase. If that product is
active on the account, the renewal flow above is the place it would attach. Until then nothing in the product
claims a subscription renews by itself.

## 10.4 The Mantra driver link was dead

Attendance → Thumb scanner offered **Get the Mantra driver** pointing at
`download.mantratecapp.com/Index/Driver`, which now returns *404 – File or directory not found*. A setup step
that sends a customer to a 404 is worse than no button.

The address is no longer written into the page. It is set in Super admin → Configuration → Apps on the website,
beside the Android and bridge uploads, so it can be corrected in a minute without a release. The same screen
accepts a hosted `.exe` instead, for the day Mantra grants redistribution rights. With neither set, the setup
page says to ask support rather than offering a link that may have moved.

**Open for the business owner:** paste Mantra's current driver page into that field. Their download has moved at
least once, and no URL has been verified from this environment — the hosts are outside the sandbox's network
allowlist, so guessing one would have swapped a known 404 for an unknown one.

## 10.5 Add-ons follow the subscription

Add-ons can now be bought by the month on the same calendar months, so a shop paying monthly has **one** date to
remember rather than a separate renewal for every add-on it owns. The buy screen offers "By the year" or "By the
month" and shows both prices with the yearly saving; an add-on with no monthly price stays yearly-only and the
choice is not offered for it.

Worked example from the live screen, on 20 December: AI assistant · Plus is ₹999 a month or ₹9,990 a year
(saving ₹1,998). Bought monthly today it reads *"This payment covers 20 Dec 2026 – 31 Dec 2026. Only the 12 days
left of this month are charged, out of 31."* — ₹386.71 + GST = **₹456.32**. The next period is 1–31 January.

The same rules as the subscription apply: the period is quoted, charged and settled as one, so a late payment
still buys what it paid for; replaying an order does not buy a second month; buying while an add-on is still
running starts the day after it ends; and the part month follows the super admin's policy. `shop_features.cycle`
records which way each add-on is paid for, the card shows "monthly, paid to <date>", and its action button reads
"Pay for next month".

Renewal notices are **one email, not several**: the job now gathers the subscription and every monthly add-on
falling due within three days for a shop and lists them in a single message, because three separate emails about
the same 1st of the month is how people stop reading them. It still only notifies — a regression test asserts the
add-on's `ends_on` is unchanged after the job runs.

## 10.6 Still outstanding from this brief

Honest list of what is *not* covered: the multiple check-in/check-out state machine already pairs in/out per day
but has no debounce window; and the MFS100 V54 hardware acceptance test remains **NOT VERIFIED** — it needs the
physical device, and no mocked scan has been or will be reported as a hardware test.

## 10.7 Verification

| Check | Result |
|---|---|
| `shared/billing.test.ts` — calendar months, leap years, proration, price comparison, grace | 15/15 |
| `server/test/subscriptionPlans.test.ts` — monthly quote, settlement, period recorded, replay, notice-not-charge | 28/28 |
| `server/test/addonCheckout.test.ts` — monthly add-on quote, period, cycle recorded, replay, one notice | 19/19 |
| Full suite | 919/919 |
| `server/test/attendance.test.ts` — fingerprint required, refusals, replay, by-hand correction | 13/13 |
| `tsc --noEmit` | clean |
| Production build | succeeds |
| Billing page, real browser, both cycles | correct period, prices, tax and total; overflow 0; 0 page errors |
| Public pricing page, both tabs | real monthly rate and the yearly comparison on every paid plan |
| Add-on buy modal, real browser, both cycles | 20–31 Dec for ₹386.71 + GST = ₹456.32 on a ₹999/month add-on; overflow 0; 0 page errors |

# 11. The logo

## 11.1 What was wrong

The mark on the site was never the brand artwork. It was a drawing *of* it: `scripts/build-logo-c.mjs`
worked out arcs and a swirl with trigonometry and wrote the path data into `src/components/logoC.ts`, which
`BrandMark` then drew as an orange diamond badge with a white C. A second, older script
(`scripts/build-logo.mjs`) drew a different mark again, in a colour the product no longer uses, and would
have overwritten the favicon with it if anyone had run it. The 3D hero built a third version out of extruded
shapes. So "the logo" existed in three hand-made approximations and none of them was the artwork.

## 11.2 What changed

One master file now drives everything: `brand/corpus360-logo-master.png`, the supplied logo at 1024px with
the page behind it removed and the logo's own white kept inside the C — so it reads correctly on the white
pages and on the navy rail, which a plain cut-out would not.

`node scripts/build-brand.mjs` regenerates, from that one file: `favicon.ico` (16/32/48/64), `favicon-32`,
`favicon-48`, `icon-192`, `icon-512`, `icon-512-maskable`, `apple-touch-icon`, the five densities of Android
launcher icon (square, round and adaptive foreground), the eleven Android splash screens, the iOS app icon,
the Play listing icon, the Windows desktop icon (`.png` and `.ico`), the copies the app itself loads
(`corpus360-logo.webp`, 15 kB, and a PNG beside it), the SVG wrappers (`favicon.svg`, `icon.svg`,
`corpus360-c.svg`, `corpus360-mark.svg`) and the lockup. Chromium does the drawing, so every size is the same
picture as a browser renders it.

`BrandMark` now shows that picture instead of drawing one, which covers the sidebar, the sign-in and sign-up
pages, the policy header, the landing header and the app-icon tile in the hero. The 3D hero carries the
artwork as a texture on a plane that turns gently, in place of the extruded badge. The two stale drawing
scripts and `src/components/logoC.ts` are gone, so nothing can quietly put the old mark back.

## 11.3 Verification

| Check | Result |
|---|---|
| `server/test/brandIcons.test.ts` — real `.ico`, 16/32/48 present, every manifest icon exists | 16/16 |
| Sidebar, sign-in page, landing header, hero tile, real browser | the artwork at every size, 0 page errors |
| Icon sheet — favicon, phone icon, maskable, Apple touch, round launcher, splash | correct at every size |
| `tsc -b` and `tsc -p server/tsconfig.json` | clean |
| Production build | succeeds |

Not covered: the Android and Windows app binaries have not been rebuilt, so the new icons reach a phone or a
desktop only at the next app build. The web app, which is what corpus360lite.com serves, carries them now.

# 12. Duplicate punches, and stopping a renewal

Three things the briefs asked for that were still missing after section 10. Found by reading the code against
the brief line by line, not by guessing.

## 12.1 Duplicate-scan protection was half there

The kiosk had one minute hard-coded. The browser check-in had nothing at all: a finger resting on the reader,
or a second tap because the page looked slow, checked the person straight back out. The brief asks for
"configurable duplicate-scan protection and a sensible debounce interval" — configurable, and on every path.

`shops.punch_debounce_seconds` (default 60, 0–600, 0 means off) is now read by both the browser punch and the
kiosk punch, through one helper so they cannot drift apart. A repeat inside the window is refused with
`punch_too_soon` and **creates no mark at all**; it is checked after the fingerprint and permission rules, so
"you need a fingerprint" is never masked by "slow down". The owner sets it in Attendance → Shifts & setup:
Off, 30 seconds, 1, 2 or 5 minutes.

It does not limit how many times a person may punch in a day. Several check-ins and check-outs still work,
and there is a test that walks in–out–in–out to prove it.

## 12.2 A punch had to say whether it was in or out

The brief: "Do not ask employees to manually select check-in or check-out when using fingerprint
authentication." The kiosk already worked this out; `/attendance/mark` demanded a `kind`. It is now optional —
left out, the server takes the person's last punch of that day and alternates. Sent, it still has to agree
with where the day stands, so nothing that works today changes.

## 12.3 Nothing could be told to stop renewing

The brief's scenario 4 (customer cancels renewal) and the add-on rule ("stop including it in the next billing
period, maintain access until the end of the already-paid period, preserve its purchase history") had no
implementation at all. A shop could withdraw a *pending request*; there was no way to say "don't renew this"
about something already paid for.

`PUT /api/billing/renewal` and `PUT /api/shop/features/:key/renewal` now set `renews` on the shop and on the
add-on. What that does, and just as importantly what it does not:

- access runs to `license_end` (or the add-on's `ends_on`) **exactly as paid** — nothing stops early;
- no renewal notice is sent after it, in either the yearly or the monthly job;
- no row is deleted; the purchase history is untouched;
- paying for another period turns renewal back on, because that is the plainest way of saying carry on;
- only a **paid** add-on can be stopped — a complimentary or trial one is ours to end, not the shop's.

The billing screen says "Renewing" or "Not renewing" in full sentences, because "cancel subscription" normally
means "cut me off now" and here it does not. Each add-on card says "Renews after <date>" or "Ends <date>. It
keeps working until then and nothing you have entered is removed."

## 12.4 Verification

| Check | Result |
|---|---|
| `server/test/attendance.test.ts` — window refused, window off, several punches, auto in/out, who may change it | 17/17 |
| `server/test/thumbKiosk.test.ts` — the kiosk uses the shop's window, and off means off | 16/16 |
| `server/test/subscriptionPlans.test.ts` — stop keeps the end date, stops the notice, resumes, paying resumes | 36/36 |
| `server/test/addonCheckout.test.ts` — add-on keeps running to its date, row kept, left out of the notice | 26/26 |
| Full suite | 932/932 |
| `tsc -b`, server typecheck, production build | clean |
| Real browser: billing switch, add-on lines, debounce picker | all three change and save; 0 page errors |

Still outstanding, unchanged: the MFS100 V54 hardware acceptance test is **NOT VERIFIED** and needs the
physical device. No mocked scan has been or will be reported as a hardware test.

# 13. The fingerprint could be claimed rather than proved

PART 1 of the audit brief: *"Never accept a frontend boolean such as `fingerprintVerified=true` as proof of
biometric authentication. The backend must validate a trusted verification result originating from the
authorized local device connector."*

This was the one clause the code genuinely broke, and it mattered more than anything else outstanding.

## 13.1 What was wrong

`POST /api/shop/attendance/mark` accepted a reading of the shape
`{serial, model, quality, hash}`, where `hash` was a SHA-256 the **browser** had computed from the RD
Service's answer (`src/lib/rdService.ts`). The server's only check was that the hash had not been seen before
on this shop's marks. That stops a real reading being replayed; it does nothing about a reading that was never
taken. Sixty-four hexadecimal characters typed into the developer tools were indistinguishable from a finger
on the glass, so a shop that switched **Fingerprint required** on was no better protected than one that had
not — which is worse than not offering the setting, because the owner believes it.

The kiosk path was never affected: there the finger is read and matched on the server's side of the line,
authenticated by `X-Kiosk-Key`.

## 13.2 What changed

A scanner computer is now **paired** with the business, and only a paired computer can prove anything.

- `attendance_connectors` holds one row per paired computer, with a 32-byte signing key sealed by the same
  AES-256-GCM envelope as a fingerprint template (`sealTemplate`), so a database dump yields no usable key.
- `attendance_pair_codes` holds six-digit codes: one use, fifteen minutes, made by the owner.
- The Windows service exchanges a code for its key itself (`POST /api/kiosk/pair` → `bridge/windows/Pairing.cs`),
  stores it under `%PROGRAMDATA%\Corpus360` encrypted with Windows DPAPI at machine scope, and signs every
  capture: `HMAC-SHA256(key, connectorId | serial | hash | ts)`. **The key never passes through a browser.**
- `checkSignature()` (`server/src/services/connector.ts`) verifies the signature in constant time, that the
  connector belongs to *this* shop and has not been revoked, and that the reading is less than two minutes old.
- Where the shop requires a fingerprint, an unverified reading is refused with `reading_unverified` and a
  sentence that says what to do. Where it does not, the punch is still saved — and recorded as unverified.
- `attendance_marks.rd_verified` says, on the mark itself, whether the fingerprint was proved. The register
  shows "Fingerprint scanner (**not verified**)" for anything else, so no report ever presents a claimed
  reading as a biometric check-in. Kiosk punches are written `rd_verified = true`.

For the owner this is **one button**: "Pair this computer" asks the server for a code and hands it straight to
the service on that same machine. Nothing to copy, nothing to type, nothing to carry to another device — the
step shops kept abandoning.

A punch a phone held while the broadband was down keeps its signature; the signature is still checked in full,
and only its *age* is allowed to match how long the device waited (bounded by the same week `punchTime`
allows). Replay is still stopped by the capture hash being unique.

## 13.3 Verification

| Check | Result |
|---|---|
| Unsigned reading refused where a fingerprint is required | `400 reading_unverified`, "not signed by a paired scanner connector" |
| Forged signature refused | `400`, "signature does not match" |
| Signature older than the window refused | `400`, "too old to use" |
| Another business's connector refused | `400`, "not paired with this business" |
| A revoked connector stops counting at once | `400` |
| Pairing code is single-use and expires | `404` on the second use and after 15 minutes |
| Signing key never stored in the clear | `secret_v = 1`, blob contains none of the key |
| Held punch, five hours old, signed | accepted, `verified: true`, `late: true` |
| Kiosk punch | `rd_verified = true` without any signature |
| Only `attendance.manage` may pair or unpair | `403` for a sales role |
| `server/test/attendance.test.ts` | 21/21 |
| `server/test/connectorTrust.test.ts` (new) | 4/4 |
| `server/test/thumbKiosk.test.ts` | 16/16 |

The bridge itself is compiled by `.github/workflows/bridge.yml` on a Windows runner; **no runner has an MFS100
plugged into it, so signing on real hardware is NOT VERIFIED** and has to be run once on the shop PC. No mocked
scan has been reported as a hardware test.

# 14. The driver, the scan desk and bringing old data in

Three things were asked for together: a customer must be able to install the driver from inside the app, the
check-in screen must work the way a biometric attendance system actually works, and a shop must be able to
bring its existing records in rather than typing them again.

## 14.1 The setup screen never showed the driver when it mattered

The panel showed **one** problem at a time, and its "Chrome is blocking the scanner" state showed no download
at all — which is the state a new customer meets most often, because Chrome asks before any website may reach
anything on the computer. So the screen said something was wrong and offered nothing to do about it.

It is now a three-step checklist, on screen whenever something is missing, ticked off as each step is met:

1. **Install the Corpus360 Lite fingerprint service** — with the download and the warning Windows will show.
2. **Install the Mantra MFS100 driver** — with the download.
3. **Plug the scanner into a USB socket.**

Both downloads are there in every state, including the blocked one, because installing while Chrome is being
sorted out wastes nobody's time. The blocked state additionally gets the three clicks that fix it and a
**Show me this in pictures** button that opens the guide on a new drawing of Chrome's address bar and its
*Local network devices* switch.

The driver itself is now **ours to serve**: Super admin → Configuration → App downloads has an upload button
beside the link field, and accepts either Mantra's `.exe` or the `.zip` they hand out (checked by the file's
own first bytes, not its name). Shops then get one button, no second website, no search.

## 14.2 Check in was built around one person; a scanner desk is not

The Check in tab offered the signed-in user a button, and gated it on their location. For a shop with seven
staff sharing one reader that is the wrong shape entirely: each person would have to sign in, press a button
and sign out. And location is the wrong proof — a finger on the shop's own reader already says where the
person is.

Where the shop requires a fingerprint, the Check in tab is now **the scan desk**:

- nobody signs in. The finger is the identity: the reading is matched against the shop's enrolled fingers by
  the service on that computer, and the server punches whoever it turns out to be;
- **in or out is never asked.** The first scan of someone's day checks them in, their next checks them out,
  and so on through as many trips as they make;
- **one person after another.** Each card clears itself after a few seconds so the desk is never showing the
  last person's name to the next one, and the last dozen punches stay listed underneath;
- a finger the shop doesn't know is treated as a new employee at the desk, not an error: the screen offers to
  register them on the spot, with the same three-press registration the owner uses, then goes back to waiting;
- **no location, at all**, on this path;
- the punch is only taken with a reading signed by this paired computer (§13), so the desk cannot be used to
  mark somebody in who is not there.

Staff whose role can't run the desk see one sentence telling them where to put their finger, instead of a
button that would be refused.

## 14.3 Bringing old records in

The importer handled customers, vendors and items. It now also takes **past sales invoices**, and every kind
has an example file.

- **Sales register import.** One row per line of a bill, the bill number repeated down the rows — how Tally's
  Sales Register, Vyapar's Sale sheet and Zoho's Invoice.csv all export. Rows sharing a number become one
  invoice. Dates are read in all four shapes Indian software writes (`2026-04-01`, `01/04/2026`, `1-4-26`,
  `1 Apr 2026`).
- An imported bill **keeps its own number and date** — that is what the customer, the CA and the GST return
  already have. A number already in Corpus360 is skipped, never renumbered quietly.
- It **moves no stock**: a shop imports the stock that is on the shelf today, which is already net of these
  sales. Deducting them again would leave every item short by a year of trading.
- It **takes nothing out of the live number series**, so the next bill the shop writes carries on where their
  counter is set.
- Customers and items the file names but the shop doesn't have are created and counted, so a 400-row register
  doesn't fail on a missing item.
- **Example files**: one button per kind (customers, vendors, items, past sales) downloads a CSV with the
  right column names and a filled-in row, for a shop whose data is still in a notebook.

## 14.4 Verification

| Check | Result |
|---|---|
| `server/test/connectorTrust.test.ts` — desk gallery, desk punch in → out → in, unsigned/reused/unknown refused, repeat-touch window | 8/8 |
| Desk punches are recorded against the person whose finger it was, `rd_verified`, with the connector id | asserted |
| `server/test/importInvoices.test.ts` — grouping, totals, no stock movement, live numbering untouched, duplicates skipped, per-row errors, role refused | 7/7 |
| Date reader: four shapes in, rubbish out | asserted |
| Real browser: Check in tab on a fingerprint shop | three-step setup with both downloads, then the desk's waiting state; 0 page errors |
| Real browser: example files | `corpus360-items-example.csv` and `corpus360-invoices-example.csv` download with the right headers and sample rows |
| Full suite, `tsc -b`, server typecheck, production build | see below |

Still **NOT VERIFIED**, because it needs the physical device: a real MFS100 reading, signed by the paired
bridge, identifying a real person at the desk. Nothing here has been tested with a simulated scan.

## 15. Registering a finger: what was in the way

Reported from a live shop with the MFS100 plugged in: a red *Chrome is blocking the scanner* panel that would
not clear, a six-digit kiosk code offered instead of a registration, and no way to put a new employee on the
register from the page that registers fingers.

| What was wrong | Why | What it does now |
| --- | --- | --- |
| "Chrome is blocking the scanner", unclearable | The setup panel looked for the scanner every four seconds on its own. Chrome only shows its *allow local devices* box for a request the viewer set off; the page's own background look is refused silently, and enough refusals latch the permission shut for the whole site. The page was spending the permission before the shop ever saw it. | Nothing on this computer is touched while the answer is still "it will ask". The panel shows one button, **Allow this page to use the scanner**, and the request goes out under that click, so Chrome shows its box. Polling stops while the ball is in the viewer's court, and the permission's own change event starts the search again — no reload, no *Check again*. |
| Register offered a kiosk code | The register button had two outcomes: scanner ready, or a six-digit code for a tablet by the door — whatever the real reason was, including "Chrome has not been asked yet". | The modal now names the actual obstacle in one sentence per state (permission, service, driver, unplugged) and points at the panel above. The kiosk code is behind *The reader is on another device*, where the handful of shops that need it will look. |
| Only existing staff could be registered | The register listed `/shop/staff`, and adding someone meant Settings → Team → back. | **Add a person** on the register itself: name, mobile, role. Email is optional — a cleaner or a driver has a thumb and a mobile, not an address — and when it is left out the server parks one on the `.invalid` domain that RFC 2606 reserves so that nothing can be delivered to it, with a random password nobody holds. Verified by test that no password opens such a row. |

Not verified: the MFS100 itself. That still needs the physical reader on a Windows machine with the service
paired, and no mocked scan is reported here as a hardware test.

## 16. Why a biometric shop was still checking people in by location

Reported with a screenshot: the Check in tab showing *Checked in since 1:44 am*, a **Check out** button and
*Your location* — on a shop that had bought an MFS100, installed it and registered fingers.

The setting was right there and said `manual`. Nothing was broken; the shop had simply never been **asked**.
Every shop starts on `manual`, the switch lived on the *Shifts & setup* tab, and no screen ever raised the
question — so the default quietly became the answer, and staff got a button that records a location and proves
nothing about who pressed it.

| Change | Detail |
| --- | --- |
| The question is asked once, where it matters | Migration 078 adds `shops.attendance_method_set`, which separates *chose manual* from *was never asked*. Shops already running on fingerprints, or already marking attendance, count as having chosen and are never interrupted. |
| Asked in place of the button, not next to it | An owner who has not answered sees **How does this shop mark attendance?** on the Check in tab, with the two options described in a shopkeeper's words and the shop's own numbers ("5 of 6 already registered"). The weaker option is not handed out first. |
| Answering either way settles it | `PUT /shop/attendance/method` now sets the flag too, so a shop that deliberately chooses manual is not nagged. |
| Always a way back | A shop on manual sees one line above the check-in button — *anyone signed in can press Check in, and only their location is recorded* — with **Use the fingerprint scanner** next to it. No settings tab to find. |
| The page says what is true | The header subtitle now reads *Every check-in is a fingerprint on the shop's scanner*, *Check-in by hand, with location*, or *Choose how this shop marks attendance*. |

Once fingerprint is chosen, the behaviour already shipped in §14 takes over: the scan desk, several people at
one reader, automatic in→out→in per person, enrolment offered for an unknown finger, and a server that refuses
`fingerprint_required` for any punch without a signed reading. Covered by a test that switches the shop and
asserts a located tap is refused with that code.

## 17. The deploy that reported success and changed nothing

Twice in one day a deploy finished, the app logged `Corpus360 API listening on :10000 (production)`, and the
site went on serving the previous commit's bundle. The cause was 9 GB of old images and 3 GB of build cache on
a 24 GB disk: `docker pull` failed for want of space, the script fell through to the image already present, and
`docker compose up -d` restarted the app on it. Every signal said healthy, because the app *was* healthy — it
was simply the wrong one.

`deploy/digitalocean/update.sh` now:

- **frees space before the pull, not after.** The old clean-up ran at the end of a run and only removed images
  older than seven days, which never touched the ones yesterday's three deploys left behind. A deploy now
  checks for 6 GB first; short of that it clears aged leftovers, and if that is not enough, every image no
  container is using and the whole build cache. Running containers' images are never in scope, and volumes —
  the database — are never touched at all;
- **says why a pull failed.** `docker pull`'s error was going to `/dev/null`, so a failure left no trace and the
  next line of output was a cheerful restart. It is printed now;
- **checks that the app actually came up on the new image**, comparing the running container's image id with
  the one the run prepared, and prints a loud `ERROR: the app is still running the previous image. The site has
  NOT been updated.` with the command to force it, rather than ending on a success line.

Each branch of the new `make_room` was exercised against a stubbed `docker` and `df`: enough space (does
nothing), short but recoverable by the aged filter, recoverable only by a full clean, and unrecoverable (warns
and points at `du`).

## 18. GST was being collected with no invoice behind it

The longest-standing open item on this project, and the one with real consequences: 18% GST is added to every
subscription at checkout and collected, but the tax invoice that must accompany it is only issued once our
GSTIN is configured — and that lived in `SELLER_GSTIN` on the server. Turning invoicing on therefore required
an SSH session, a file edit and a container restart, so it stayed undone for weeks while money kept coming in.

The cause was where the setting lived, not what it did, so that is what changed.

| Change | Detail |
| --- | --- |
| Settable in Super admin | Migration 079 adds `platform_config.seller`. **Super admin → Configuration** now opens with *Us, on a subscription tax invoice*: legal name, GSTIN, registered address, state, CIN, SAC, email, phone. |
| The environment still works | `seller()` merges field by field — anything set in Super admin wins, anything blank falls back to `SELLER_*`. A server already configured behaves exactly as before. |
| It says when invoices are not going out | The card carries a red *No invoices are being issued* badge and names what is missing, in place of a setting whose absence was silent. |
| A bad GSTIN is refused, not stored | `invoicingReady()` now tests the GSTIN against `GSTIN_RE` rather than merely checking it is non-empty, so a typo switches invoicing off instead of printing a fake number on a tax document. |
| A wrong-state GSTIN is refused | The CGST/SGST-against-IGST split is computed against `SELLER_STATE_CODE` (32, Kerala). Saving a GSTIN registered elsewhere would charge every shop the wrong halves, so the save is rejected and says which state the number belongs to. |
| An invoice keeps the details it was raised with | `InvoiceData` now carries the seller, captured when the invoice is built, so re-rendering an old invoice cannot restamp it with today's GSTIN or address. |

Tests: three new cases in `server/test/licenseInvoice.test.ts` — the database/environment merge (GSTIN from Super
admin switches invoicing on while the legal name still comes from the environment, and a name set in Super
admin overrides it), a malformed GSTIN leaving invoicing off and assigning no number, and the wrong-state GSTIN
refused over the API with Karnataka named in the message. Checked in a browser end to end: the red badge, the
rejection, and the green *Invoices are being issued* after a valid save.

**What is still yours to do:** open Super admin → Configuration and enter the real GSTIN and registered address.
Nothing on the server needs touching and nothing needs restarting; the next payment after you save gets a
numbered invoice by email. The GSTIN and CIN we hold on file (`32AASCA5385P1ZW`, `U72500KL2019PTC058934`) have
never been verified against the registration certificate by anyone here, so check them against the certificate
before saving.

## 19. Rotating a leaked key

Two of the platform's keys were exposed in a screenshot of `/opt/corpus360/.env` and were still live weeks
later. The reason they were still live is worth naming plainly: replacing one meant an SSH session, a file edit
and a container restart. **A key that cannot be replaced in a minute is a key that does not get replaced.**

Migration 080 adds `platform_config.secrets`, and **Super admin → Configuration → API keys** now holds the
Anthropic key (assistant and bill reading) and the Brevo key (all outgoing email).

| Property | How |
| --- | --- |
| Takes effect without a restart | `applyStoredSecrets()` runs at boot and again on every save. The Anthropic client was memoised and would have gone on using the old key, so it now remembers which key built it and is rebuilt when that changes — the new key is in use on the next request. |
| The key never comes back to the browser | The API returns only `set`, `source` and the last four characters. Verified in a test that asserts the response body does not contain the key, and again in a browser: `{"anthropic":{"set":true,"source":"settings","tail":"…1234"}}`. |
| The audit trail records the change, not the value | A test asserts the audit row contains `{secret, action}` and not the key. |
| The environment stays the fallback | Clearing a key here hands control back to `ANTHROPIC_API_KEY` / `BREVO_API_KEY`. A server configured today is unaffected. |
| Not an accident away from turning email off | A key must be at least 8 characters; clearing is a separate, explicit button. |

Five tests in `server/test/platformSecrets.test.ts`: rotation reaching the running process and surviving a
reload, the key never leaving the server, the fallback when cleared, rejection of junk and of a shop owner, and
the audit row.

**What this does not do, and cannot:** it does not invalidate the leaked keys. That happens only in the
providers' own dashboards, and nobody here has or should have those logins. The order that avoids downtime is:
create a new key at the provider → paste it here → confirm the feature still works → **delete the old key at
the provider**. The last step is the one that actually closes the exposure; until it is done the leaked key
still works. Still outstanding for the same reason: the old Cashfree key pair in the Cashfree dashboard.

## 20. The attendance SMS template

The sending code has been finished and tested for some time; what was missing was the DLT registration, and
that is not something this project can do — the text of an Indian transactional SMS must be approved by the
telecom operator before a single message goes out. What the product *could* do was stop leaving the hard part
to be worked out from scratch.

The trap is the variable order. DLT fills `{#var#}` placeholders strictly in the order they appear, so a
mapping that is out of order produces *"Ravi Kumar punched 09:05 AM at IN"* — and that is discovered after
approval, when fixing it means applying again.

Super admin → Configuration → SMS now carries **How to get this approved (DLT), and what to register**:

- the exact text to register, with a Copy button:
  `{#var#} punched {#var#} at {#var#} on {#var#} at {#var#}. - Corpus360 Lite`;
- what fills each placeholder, in order: staff name, IN/OUT, time, date, shop;
- the four steps, including that the DLT header must be approved for the same entity;
- **Check the wording** — `POST /platform/sms/attendance-preview`, which builds the sentence and the exact
  MSG91 payload from the same `punchValues()` the real send uses, without sending anything and without needing
  an approved template. It also names any value the text needs that the mapping leaves blank.

Verified in a browser: the button returned *"Ravi Kumar punched IN at 09:34 AM on 22-12-2026 at Sri Krishna
Stores. - Corpus360 Lite"* with `{"var1":"Ravi Kumar","var2":"IN","var3":"09:34 AM","var4":"22-12-2026","var5":"Sri Krishna Stores"}`.
Three tests in `server/test/punchSms.test.ts` hold the placeholder count, the fill order, the payload and the
blank-value warning together.

**Still yours, and it cannot be automated:** register that text in MSG91 → SMS → Templates as a transactional
template under your approved DLT header, wait for approval (a working day or two), paste the template ID into
the card, map `var1`–`var5`, press *Check the wording*, save, and send the real test SMS. Until that is done,
**punch SMS is correctly reported as "Not available yet"** to shops rather than offering a switch that cannot work.

## 21. The device, the cost, and a driver upload that never worked

Feedback from the group: *"Biometric — add our device photo and add a comment like Integrate Biometric
Attendance system in affordable cost"*, *"Add Biometric device photos"*, *"And system specification to buy"*.

### The bug this uncovered

Testing the photo upload found that **the driver upload shipped in `983b5c5` could never have worked**. The
upload screen, the service, the validation and the download route were all there, but `app_downloads` carries
a check constraint allowing only `'android'` and `'bridge'`, so storing a `'driver'` row was refused by the
database. Anyone uploading the Mantra driver in Super admin got *"Invalid value:
app_downloads_platform_check"*, the file was never stored, and the setup panel's driver step could never go
green. Migration `081_scanner_photos.sql` widens the constraint — kept as a named list rather than dropped,
because this table is served to the public. Two tests now run the driver from upload to downloaded bytes, so
it cannot break silently again.

### What changed on the public site

The biometric row now leads with the message asked for: *"Integrate a biometric attendance system at an
affordable cost: one USB fingerprint scanner on the shop PC, and the whole team punches on it."*

A new section, **"What you need, and what it costs"** (`#biometric-kit`), answers the two questions a feature
list never does — what the thing is, and what has to be bought:

- **What to buy** — the Mantra MFS100 (we test against the V54), a Windows 10/11 PC you already bill on, one
  free USB port, two one-time downloads, and internet. Each line is something we have actually run. Nothing is
  claimed about the sensor that has not been verified here, because a specification on a sales page is a promise.
- **What it costs** — a one-time device purchase, no monthly charge per employee, no charge per punch, and
  attendance on every plan rather than a paid add-on. All four are true: `CORE_FEATURES` in `shared/features.ts`
  includes `attendance`.
- **No price is printed.** We do not sell the reader and dealer prices move, so the page says to buy from any
  Mantra dealer rather than quote a figure that could be wrong.

### The photographs

Three photo slots, uploaded in **Super admin → Configuration → App downloads** and served from
`/downloads/scanner-photo/1..3`. Uploaded rather than committed, so the picture follows the hardware we
recommend without waiting for a release.

Until a photo is uploaded the page shows a drawing that says *"A photograph of the device goes here."* That is
deliberate: a stand-in that is visibly a drawing is honest, and a stock photograph of hardware that is not ours
is not ours to publish.

Checks, because this is the one upload served to the whole internet with nobody signed in: JPEG, PNG or WebP
by **first bytes, not filename** (a renamed `.exe` is refused), 5 KB to 2.5 MB, slots 1–3 only, super admin
only. Five tests cover the upload, the public listing, the served bytes and content type, the refusals and the
removal.

Also fixed: the dev server proxied only `/api`, so in local development every `/downloads/...` path answered
with `index.html` and images came back blank. `vite.config.ts` now proxies `/downloads` too.

**Yours to do:** photograph the reader — on its own, in a hand, and plugged into a PC — and upload the three in
Super admin. Until then the drawn stand-in shows.

### 21.1 Plug-in steps, and why the photographs are not from Mantra's website

Asked to take real MFS100 V54 images off the web, including how to plug it into the port.

**I did not do that, and the reason is not a technical one.** Product photographs on a manufacturer's site are
that manufacturer's property. Putting them on a page that sells our software is republishing someone else's
copyrighted work for commercial gain, and the person exposed is Corpus360, not whoever copied the file.
Mantra's own hosts are also outside this environment's network policy, so they could not be fetched from here
in any case — but the licensing is the reason, and it would still apply from a machine that could reach them.

Three ways to get real photographs, in the order I would take them:

1. **Photograph the unit you already have.** It is on your desk, it works, and a picture of the reader on a
   real shop counter sells better than a catalogue shot on white. This is the one I recommend.
2. **Ask Mantra or your dealer for their marketing images.** Manufacturers usually hand resellers an asset
   pack with written permission. That permission is what makes the images safe to publish.
3. **Buy a stock photo licence**, if one exists for this device.

What I built instead, as original artwork: a three-step strip above the specification, each with a drawing —
the reader's fixed USB cable going into a port, the two one-time downloads with their ticks, and a thumb
resting on the sensor window. It answers "how do I plug it in" without using anyone else's pictures, and the
photo slots above stay ready for the real thing.

## 22. The card a shared link shows

The site had **no social preview tags at all**. Every time corpus360lite.com was shared — in a WhatsApp
group, on LinkedIn, in a message to a prospect — it arrived as a bare blue link with no picture, no title and
no description. For a business that reaches customers mostly by sharing a link, that is the first impression,
and it was blank.

- `public/og-image.png`, 1200x630 (the size all of them crop to), rendered from the brand master logo: the
  logo, the three-line promise, the one-line description, three capability chips and the address. 207 kB,
  comfortably under the size at which WhatsApp gives up and shows the bare link.
- Open Graph and Twitter card tags in `index.html`, with absolute URLs — a relative one resolves against the
  scraper's own host, not ours, and silently fetches nothing.
- A `canonical` link, which was also missing.

**Why they are in `index.html` and not in a React component:** WhatsApp, Facebook and LinkedIn do not run
JavaScript. A tag added after the page loads is a tag they never see. The honest consequence is one card for
the whole site rather than one per page; per-page cards would need server rendering or prerendering, which is
a larger change than this was.

Four tests in `src/lib/socialCard.test.ts` hold it: every tag present, all three URLs absolute, the PNG really
1200x630 and under 600 kB, and the plain description, title and canonical still there. Verified by fetching
the served HTML with no JavaScript run and reading the tags out of it, which is what a scraper does.

## 23. The scanner block that would not clear, part two

The shop reported the red *"Chrome is blocking the scanner"* box again, with the driver installed and the
MFS100 plugged in.

The earlier fix (`9cc4507`) stopped this page from spending the permission in the background, which was the
cause. What it could not do is undo a refusal Chrome had already stored. **Chrome remembers a refusal per
profile and per site, never asks a second time on its own, and the memory survives the reader being installed
afterwards.** So the shop whose permission was already spent stayed stuck: the page read "denied", refused to
try, and showed a box with no way out of it.

Worse, a stored "denied" is not always the truth about the machine. It can be stale, and some builds answer
for a permission they do not then enforce. Refusing to try left the owner with no way to prove it wrong.

The rule now: **look, don't touch, until the press is the viewer's own.**

- No press: unchanged — nothing is fetched, which is what kept the permission from being spent.
- A press, with the permission reading denied: **the scanner is tried for real**, and it is only called blocked
  if that attempt actually fails. For this shop that is likely to get straight through.
- When it genuinely is blocked, the wording now says what matters — Chrome does not ask twice once refused —
  and gives the site-settings path that is the only thing that clears it.
- The button changed from *"Ask Chrome again"*, which promised a prompt that will never appear, to *"Try the
  scanner anyway"*, which describes what it does.
- The Register modal no longer says "follow the two steps at the top of the page". It carries the answer.

Four tests in `src/lib/thumbScannerAccess.test.ts` hold both halves: nothing fetched without a gesture, a real
attempt with one, blocked still reported when the attempt truly fails, and the "does not ask again" wording
present — since the failure here was a page that trusted a permission answer over the hardware in front of it.

## 24. Why two deploys downloaded the right image and served the old one

The droplet's output told the story: `downloaded the ready-made image for 86058dd`, then
`Container corpus360-app-1 Running` — **Running, not Recreated**. Only caddy was replaced. Compose decided
the app container was up to date and left it on the previous image, even though the tag beneath it had just
been re-pointed to a freshly pulled one. The deploy reported success and the site kept serving the old build.

The end-of-run guard added in `0cbbb7a` should have caught it and did not, because of a second fault: it reads
the running container's image id, and when that read fails it falls back to the string `unknown` and the check
is skipped in silence. **"I could not check" was being treated as "it is fine."**

Both are fixed in `deploy/digitalocean/update.sh`:

- The image the app is running is read **before** anything re-points the tag. If the new image differs, the
  script recreates the app container itself (`up -d --force-recreate app`) instead of trusting compose to
  notice. When the image really is unchanged the ids match and nothing extra happens.
- `unknown` now prints a WARNING saying the deploy is unverified, with the commands to check by hand. It no
  longer passes quietly.
- On success the script prints the bundle filename read out of `/app/dist/index.html` **inside the running
  container**, so the output names what is actually being served rather than what was downloaded.

Tested against a stubbed `docker` in three cases: the image changed while the container is on the old one (the
live bug) → recreate; already on the new image → ordinary up, prints the bundle; the running container cannot
be read → recreate and warn.

**Note on sequencing:** a script installs the next version of itself, so the run that carries this fix still
used the old logic. The immediate unstick is one command, after which the fix applies to every deploy:

    cd /opt/corpus360/src/deploy/digitalocean && docker compose --env-file /opt/corpus360/.env up -d --force-recreate app

## 25. The financial year

**Asked for:** "on March 31 one financial year winds up / April 1 onwards new financial year. So a pop up will
be shown to the clients that day. Clicking on that new financial year will be started / All invoices, quotes
and all will be reset to 0 / Previous financial year data will be moved to archive / But still all data
should be available in all searches."

### What the shop sees

On the first sign-in on or after the 1st of April, the owner gets a modal: *"A new financial year has begun:
2027-28 — this shop is still working in 2026-27."* It lists exactly what pressing the button does, and
**Start 2027-28** does it. "Not now" closes it for that sign-in; it returns next time, because until the year
is opened, new documents are still being numbered into a year that has ended. Only a login that can
administer the shop sees it, and the server refuses anyone else.

There is also a **Settings → Financial years** page: the year in progress, the years closed with the dates
they ran between, and the same button when a rollover is waiting.

### Numbering: what actually resets

Before this work, only invoices and credit notes restarted each year. Quotes, sales orders, delivery challans,
purchase orders, bills, payments, journal vouchers, stock transfers and stock adjustments had been counting
straight up since the shop opened and would never have reset. All of them now restart with the year.

The year is part of the number — `QT-2027-28-0001` — and that is not decoration. Restarting a count without
it would hand out `QT-0001` a second time, to a different quote, which in a GST audit is two papers that
cannot be told apart. The migration also carries each existing counter across to its year-keyed name at its
current value, so no number already issued can be reissued on the day this ships.

A document is numbered into **the year it is dated**, not the year it is typed in: a challan dated the 31st of
March entered on the 2nd of April belongs to 2026-27. This is how invoices already worked, and the rest now
match.

Where the platform's auto-reset setting is off, every series counts continuously as before.

### "Archive", stated honestly

**No data is moved, copied or deleted at the turn of the year, and the word "archive" on this page means only
that the shop has finished with that year.** Last year's invoices, bills, payments and ledger entries stay in
the same tables, appear in every list and in every report covering their dates, and are still found by
searching for a number, a customer or an amount. A closed year's records are marked "All still here" on the
Financial years page, and the page says so in plain words.

This is a deliberate reading of the request. The two sentences asked for — move the data to archive, and keep
all of it available in all searches — can only both be true if "archive" is a view rather than a relocation.
Physically moving rows would break the second requirement, the books, and every report that spans a year
boundary. If what is wanted is instead a separate screen that opens one past year at a time, that is a
further piece of work; say so and it will be built on top of this.

### Tested

`server/test/financialYear.test.ts` (11 tests) and `src/lib/financialYear.test.ts` (9 tests) cover: every shop
having a year on record; the rollover becoming due and not becoming due; opening it closing the old one and
listing it; a second press being refused; a salesperson being refused; two years of quotes never sharing a
number; the count restarting at 1 in the new year; a backdated document numbering into its own year; a closed
year's documents still being listed and searchable; the closed year's counter not being wiped (the one thing
that could duplicate a number); and the prompt appearing only for someone who can act on it.

### Not verified

The rollover has been exercised by moving a test shop's recorded year backwards, not by waiting for the 1st of
April. The behaviour on the real date follows from the same comparison, but it has not been observed on a
real calendar turn.

## 26. Subscription: transactions, history, modules and stopping

**Asked for:** "Transaction History (Failed and Successful) / Subscription History / Current active
Subscription Modules / Etc / Cancel Subscription."

All four are now on one screen, **Settings → Billing**. Two of them needed real work behind them before the
screen could be honest.

### Failed transactions were never recorded

A subscription payment went from `created` to `paid` and **nothing ever marked one failed**. A refused card or
a UPI request the bank turned down left the row sitting at `created` for ever — indistinguishable from a
checkout somebody simply closed. A "Failed" tab built on the old data would have been permanently empty while
shops really were having payments refused.

The Cashfree webhook now handles failure events as well as successes, and records the gateway's own words and
code against the payment. Three rules it follows:

- The bank's reason is kept **verbatim**. Paraphrasing a decline is how people retry the thing that cannot work.
- A failure only ever applies to a payment still waiting. A late failure notice for an order that really was
  paid cannot undo an extended licence — there is a test for exactly this.
- A refusal and an abandoned checkout are shown as **different things**: "Failed", with the reason, versus "Not
  completed — the payment page was opened and never came back. Nothing was charged."

The transaction list also now says **what each payment bought**. Add-on purchases live in the same table, and
until this change the screen looked their `plan_id` up in the plan list — so buying fingerprint attendance was
labelled as though it were a Premium renewal.

### Subscription history did not exist for the plan

Add-ons have kept a full history since they existed. The plan kept none: nothing recorded that a shop was on
Standard until March and Premium after it. A `subscription_periods` table now records each stretch — plan,
dates, cycle, what was paid, and how the stretch came about (paid online, recorded by the provider, granted by
support, free trial). It is written at every point a licence is extended, not reconstructed from payments
afterwards, so a renewal taken over the phone is as visible to the shop as a card payment.

It was seeded from existing data, so the history does not start empty for a shop that has been paying for
years. It is also self-healing: a shop whose licence was extended by a route the table never saw gets the
stretch its licence proves, marked as taken from the licence rather than from a payment.

### Modules active now

Every add-on switched on, with its level, what it runs to, and whether it renews — built from the same rows
the entitlement check uses, so what this lists and what the app actually permits cannot drift apart. A
complimentary or trial module is marked as such and says "You are not being charged for this one", because a
shop reading "active" and then being asked to pay would rightly be confused.

### Cancelling

Deliberately still labelled **"Stop renewing"**, for the plan and for each paid add-on, with the consequence
written next to the button: nothing is switched off today, the subscription runs to the day it was paid to,
and nothing is deleted. We hold no standing authority to take money, so there is no mandate to cancel. A
button saying "Cancel subscription" would imply access ends now, which is not what happens and not what most
shops want on the day they press it.

### Tested

`server/test/cashfree.test.ts` gained five tests: a refusal is recorded with the bank's reason and code; the
shop's own screen shows failed and successful separately; a late failure never un-pays a settled order; a
failure with no reason attached still reads as a failure rather than an abandoned checkout; and a settled
payment writes exactly one subscription period, once. `src/components/billing/transactions.test.ts` covers the
bucketing, including that an unknown status is treated as unfinished rather than successful — being wrong in
the cautious direction, never claiming money arrived.

### Not verified

No real refused payment has been put through the live gateway. The failure path is driven by Cashfree's
`PAYMENT_FAILED_WEBHOOK` and the statuses they document; it is exercised by signed test deliveries, not by a
genuinely declined card.

## 27. Fingerprint consent (DPDP)

**Not asked for by name. Found while going through the pending list, and shipped because the gap was ours.**

Our own terms tell every shop, in writing, that they must "get valid consent from your customers and staff
where the DPDP Act requires it. That includes explicit consent from staff before you enrol fingerprints."

**The software then let them enrol anybody without recording a word of it.** A shop asked to show they had
consent had nothing to show. Under the DPDP Act the shop is the Data Fiduciary for its staff's fingerprints
and we are only the Processor — so a missing record is the shop's liability, created by a promise we made and
a feature we did not build.

### What now happens

- **The notice is read before the scan.** Five short points on one screen: the fingerprint is stored as
  numbers and not as a picture; it is used only to recognise them punching in at this shop; they can withdraw
  at any time and it is deleted; it is deleted when they leave; and who answers for it under the Act. The
  "agrees" button stays disabled until the statement is ticked.
- **The gate is on the server.** All four routes that could store a fingerprint refuse without a live
  consent — the scan, the scanner-ID link, the kiosk enrolment code, and the kiosk itself. Gating only the
  screen would be decorative; gating only the code generator would be walked around by enrolling at the kiosk.
  The kiosk checks again at the moment of enrolment, because a code outlives the moment it was issued and an
  agreement withdrawn in between must stop it.
- **Withdrawal really deletes.** Taking the agreement back nulls the stored templates in the same
  transaction — not a hidden row, the numbers are gone. The consent record itself stays, marked withdrawn, so
  the shop can show both that it asked and that it honoured the withdrawal. Attendance already recorded is
  untouched: those are the shop's wage records, not biometric data.
- **Leaving deletes too.** The notice promises it, so it happens rather than waiting for someone to remember:
  anyone inactive has their stored fingerprints cleared whenever the consent list is read.
- **The wording is versioned.** The notice lives in `shared/thumbConsent.ts` with a version stamped onto each
  consent, so an older agreement still says truthfully what was agreed to.

### People already enrolled

Five existing enrolments were backfilled with the version `before-consent-was-recorded`. They did agree in the
room — a fingerprint cannot be taken from an unwilling hand on a desk scanner — but we have no record of what
they were shown, and inventing one would be a lie. They are shown as "Not recorded" with a prompt to ask
properly, and they are not locked out of punching in, because refusing a working employee their own attendance
would help nobody. Taking a *new* fingerprint from them does require a real agreement.

### Tested

`server/test/thumbConsent.test.ts`, 13 tests: the notice travels with the list so the screen cannot invent its
own; all four enrolment routes refuse without consent, including the kiosk code; the record carries who agreed,
when, which wording and who witnessed it; a second agreement is not duplicated; the fingerprint is stored
sealed; withdrawal nulls every template and leaves the withdrawn record behind; registering is blocked again
afterwards; withdrawing a non-existent agreement is refused; a salesperson can do none of it; and a departed
employee's fingerprints are deleted.

### Not verified, and what is still the shop's job

This records consent. It does not make a shop lawful by itself — the shop still has to actually read the
notice to the person rather than tick the box for them, and no software can verify that. Nothing here has been
reviewed by a lawyer; it is a careful reading of the Act and of our own published terms, not legal advice.

## 28. Lunch was being deducted twice

**A wage bug, found while building split-shift support. Nobody reported it, which is the worrying part.**

### What was happening

Hours worked are the sum of a person's sittings: every check-in paired with the check-out that follows it. So
if someone punches out at one and back in at two, that hour is *already* missing from their hours — it was
never counted.

The shift's break was then subtracted again, on top.

On a 9-to-6 shift with an hour's break set, a person who punched out to eat worked eight honest hours and was
credited with **seven payable hours**. Every day. For every person who punches out. Over a month of 26 days
that is 26 hours — more than three days' pay — missing from the figure a shop pays salaries from.

It also made split shifts, which is how a great many Indian shops actually run, come out wrong: a morning
sitting and an evening sitting with three hours shut in between had a further hour taken off for a break
plainly already taken.

### The rule now

**The break is deducted only to the extent it has not already been taken.**

- Worked straight through: the full break comes off, exactly as before. Nothing changes for these shops.
- Punched out for an hour against an hour's break: nothing further comes off. Eight hours worked, eight payable.
- Punched out for twenty minutes against an hour's break: the remaining forty come off.
- A split shift with hours between sittings: nothing further comes off.

Long days are still capped at the shift's length, so overtime stays a decision the shop makes rather than
something that appears by itself in a total.

### Where it shows

Each day now records how many sittings it was made of and how long the person was punched out. On the
Attendance summary the hours column carries a second line — "2 sittings · 1h 00m break" — so an owner looking
at eight hours on a nine-hour shift can see why. The break field in Shift setup now says what it does: *only
taken off if they did not punch out for it.*

A gap that spans midnight is credited to the day the sitting belonged to, so the late-closing shops that
prompted the past-midnight pairing work are handled too.

### Tested

`shared/breaks.test.ts`, 10 tests: straight through, lunch punched out, a part-taken break, a split shift,
somebody coming and going three times, the overtime cap, a shop with no shift at all, a day too short to go
negative, the midnight crossing, and a three-day month total that was 180 minutes short before this change.
The existing suites were left asserting their old numbers deliberately — those days are worked straight
through, so their answers must not move, and they did not.

### Honest note

This changes payable-hour figures for any shop that both sets a break and has staff who punch out for it.
Their totals will go **up**, because they were wrong before, and a shop reconciling against an earlier export
will see a difference. That is the bug being removed, not a new one appearing. Past attendance marks are
untouched; only the arithmetic over them has changed.

## 29. The help that was missing for everything we just built

Three features shipped in the last few days — financial years, subscription history, fingerprint consent —
and the help knowledge base said nothing about any of them. Attendance had three entries out of twenty-seven,
none of them about the part that actually generates support calls: getting the scanner working.

Worse, the one scanner entry was **wrong**. It still told shops to "install its RD Service from the maker"
and said the scan proves "the person is the one already signed in" — both true a while ago, both untrue since
the zero-setup work. A customer following it would install the wrong thing and then expect to sign in before
punching. Stale help is worse than no help, because it is followed.

### What was added

Eight entries, each reaching the screen it talks about:

| Question a shop actually asks | Answers |
|---|---|
| "mantra mfs100 scanner not found" | the three things the computer needs, and the step-by-step pictures |
| "how to register fingerprint for new staff" | agreement first, then the finger, and why a poor reading is worth retaking |
| "staff wants to withdraw consent" | what the law needs, and that withdrawing deletes the fingerprint |
| "kiosk key lost" | make a new kiosk rather than hunt for a key shown once |
| "payable hours wrong after lunch break" | sittings, and the break only coming off if not already taken |
| "how to start new financial year" | numbers restart, nothing is moved or deleted |
| "my payment failed why" | the bank's reason, and what "not completed" means |
| "import customers from tally" | the export path in Tally and where to upload it |

The attendance feature guide was rewritten alongside them: it described punching "from their phone", which
this shop software no longer does, and said nothing about consent or registering a finger.

### Tested

Five tests in `shared/supportBot.test.ts` ask the questions in their natural wording and assert the right
entry comes back, plus a guard that walks **every** entry in the knowledge base and fails if one cannot be
reached by its own first keyword or has a link that is not an app route. An answer nobody can reach is not
help.

Verified through the running server, not only the matcher: all nine questions were put to
`/api/shop/support/chat` and each returned the right answer **with** its link, and all five link destinations
were opened and loaded.

### Honest note

The knowledge base is a keyword matcher, not a model. It answers what it has been given words for, and a
question phrased unusually still falls through to "talk to a person" — which is the right ending, not a
failure. These eight entries cover the questions this work created; they do not make the knowledge base
complete.

## 30. A shift can now have two sittings

**The other half of split shifts.** §28 fixed the arithmetic; this fixes the shape.

### What was wrong

A shop that shuts for the afternoon — open 9 to 1, shut, open again 4 to 9, which is how a great many Indian
retail shops actually run — had no way to say so. The only way to describe it was a **9-to-9 shift with a
three-hour break**.

The hours came out right. The shape was a fiction, and it cost the shop something real: **lateness was
measured against nine in the morning and nothing else.** Somebody who arrived on time, went home at one, and
strolled back at five instead of four was never once marked late. For a shop whose whole reason for buying an
attendance system is knowing who turns up when, that is the feature not working.

### What now happens

- A shift can carry an optional **second sitting**. One tick-box in Shift setup: *"The shop shuts in the
  middle of the day and opens again."*
- **Expected hours are both sittings added up.** 9–1 plus 4–9 is nine hours, and the shut hours are not
  deducted, because the shop being closed is not the staff's break.
- **Lateness is measured against each sitting.** On time in the morning and an hour late back is now fifty
  minutes late (an hour, less the ten-minute grace). Late for both adds up.
- **An early arrival is not lateness**, and a sitting nobody turned up for adds nothing — that is an absence
  for part of the day, which the hours already show, not a late arrival.
- Ticking the box **zeroes the suggested break**, because the gap between the sittings is the real break and
  the hour this form suggests for a straight-through shift would otherwise come off twice.

### Saying where the lateness came from

A first draft of this put "50 min late" underneath a nine o'clock arrival, which is simply a misreading —
they were on time. Each day now also carries how much of the lateness belonged to the first sitting, so the
register says **"50 min late back after the shop reopened"** instead. A one-sitting shift reads exactly as it
did before.

### Shops already set up the old way

Nothing moves under them. A 9-to-9 shift with a three-hour break still comes to nine payable hours and still
reports no lateness for a 9-to-1-and-4-to-9 day — there is a test asserting exactly that, because a change
that silently re-scored last month's attendance would be worse than the gap it closes. Describing the
afternoon properly is an improvement a shop opts into.

### Tested

`shared/splitShift.test.ts`, 12 tests: both sittings counted as the day's length, a late return caught, both
sittings' lateness summed, an early arrival not punished, a missed sitting staying silent, a one-sitting
shift behaving exactly as before, the sitting starts being recorded at all, a full day end to end on time and
then back late, the old three-hour-break description still giving the same answers, and the first-sitting
breakdown. Plus two server tests: a second sitting saved and read back, a half-described one refused, an
evening that starts before the morning ends refused, and switching a shop back to opening all day really
clearing it.

Verified in the browser as well: the tick-box, the two time fields, the subtitle moving from 13h to 9h as the
sittings were set, the shift saved and listed as "09:00 – 13:00 / then 16:00 – 21:00", and a real punched day
(9–1, back at 5, out at 9) reading 8h worked, 8h payable, **50 min late back after the shop reopened**.

### Not done

Lateness and hours are per day, so a shift whose second sitting runs past midnight is handled, but one whose
*first* sitting does is not a shape this allows — the evening must start after the morning ends. No shop has
asked for the other arrangement, and guessing at it would add a case nobody has tested against reality.

## 31. An audit of the arithmetic nobody had tested

I went looking for the files that carry calculations and have no tests, on the view that an untested
calculation is where a bug sits unnoticed. Three findings, two of them real.

### "undefined Paise" on a tax invoice

`amountInWords` puts the amount in words on every printed invoice and on our own subscription invoices. It
split the rupees from the paise **before** rounding:

```
99.999  →  99 rupees, Math.round(99.9) = 100 paise
```

A hundred is past the end of the tens table, so the invoice read **"Rupees Ninety Nine and undefined Paise
Only"**. On a legal document.

A negative amount was worse: `Math.floor(-500 / 1e7)` is `-1`, not `0`, so the function called itself with
`-1` for ever and the render died with a stack overflow.

**Both are now fixed** — round to paise first, then split, so a hundred paise becomes a rupee; and word a
negative as "Minus".

**Honest about reachability:** I could not reach either from the two places that call it today. Shop invoice
totals are `numeric(_, 2)` from the database and the subscription total is rounded before it is worded, so
neither a `.999` nor a negative gets there now. These were traps, not live faults. They were worth closing
because the function is deliberately shared, and the next caller — a credit note, a prorated line, a figure
nobody rounded — would have printed "undefined" on a customer's invoice or crashed the page.

### A repeated column heading silently lost data — this one is real

`parseCsvRaw` keys each row by its heading. A spreadsheet with two columns both called "Amount":

```
Name,Amount,Amount        →  { Name: 'Ravi', Amount: '250' }
Ravi,100,250                              the 100 is simply gone
```

The first column was overwritten and lost, and the import mapping screen offered "Amount" twice with both
choices pointing at the same data. For the bulk import of items and invoices this is a quiet wrong-data
import — the worst kind, because it looks like it worked. A repeat is now numbered, `Amount (2)`, so every
column stays reachable and the person can see the file has two.

### The chart of accounts was clean

No repeated keys or codes, every subtype valid for its type, every banking category pointing at a real
account. Nothing to fix — but it is a list, so nothing would have failed loudly if it went wrong: a repeated
key shadows an account and a repeated code puts two names on one line of a trial balance. There are now
guards.

### Tested

16 tests across `shared/amountWords.test.ts`, `shared/csv.test.ts` and `shared/accounting.test.ts`, including
a loop that words two thousand awkward fractions and asserts none of them produces "undefined" or "NaN".

### One thing I did not change, for you to decide

Exported CSVs do not escape cells that begin with `=`, `+`, `-` or `@`. Opened in Excel, such a cell is
treated as a formula — so a customer whose *name* is a formula could run something on the shop's computer.
The usual fix is to prefix those cells with an apostrophe, and I have not done it because the Customers
screen offers "CSV for re-import" and prefixing would corrupt that round trip. It needs a decision about
which exports are for reading and which are for re-importing, and that is yours rather than mine to guess.

## 32. Who can do what: an audit of the permission rules

Permissions had no tests at all. A mistake there is not a wrong number on a screen — it is a salesman seeing
the shop's margins, or an owner shut out of their own settings.

### What held up

Most of it was sound, and worth saying so plainly:

- **Administration stays with the owner.** No staff role has it, it is filtered out of the grantable list,
  and the endpoint that saves a role's permissions rejects it outright. Three separate defences.
- **The owner cannot be locked out.** The endpoint only accepts staff role names, so there is no way to
  save an empty permission list against Owner.
- Every permission appears exactly once in the roles matrix, so none is unreachable on that screen.
- A write permission already implied its read for purchases, banking and accounting.

### A role that could not do its job

The implied-read rule had not been extended to **warehouse licences**. The licence list and each licence are
behind `licenses.read`, while adding, renewing, suspending, changing capacity and granting grace periods sit
behind `licenses.write` and `licenses.override`.

So a shop that granted a role only the doing permissions got **a role that could renew nothing, because it
could not find anything to renew** — six endpoints it was allowed to call and no way to reach any of them.
Both now imply read, the same way the other three do.

**Lending is deliberately not in that list.** Its borrower and loan lists decide for themselves what a
collector may see, so `lending.write` genuinely does not depend on `lending.read`. There is a test holding
that distinction, so nobody tidies it away later.

### A helper that could only give a wrong answer

`shared/permissions.ts` exported `can(role, permission)`, which answered from the defaults alone. For any
shop that had customised a role it was wrong in **both** directions: still true for a permission the shop
had taken away, false for one it had granted. Nothing called it, which is the only reason it never did harm.

It is gone, with a comment where it stood saying what to use instead — the resolved list, which carries the
shop's own settings. Removing it is deliberate, not a tidy-up: leaving a plausible-looking helper that
returns the wrong answer is how a real permission bug gets written later.

### Tested

Eight tests in `shared/permissions.test.ts` — admin unreachable by every route including a custom grant, the
owner unaffected by an empty custom list, unknown strings dropped rather than carried about, no role holding
a permission that does not exist, the matrix covering everything exactly once, a collector limited to
collecting, sales staff not seeing cost, a viewer holding nothing that writes, Collector offered only to a
lending shop, and the password rule matching the hint shown beside it. Plus a server test putting each
implication through the real endpoint.

## 33. IGST on a local sale, because of how somebody typed a state

GST is what this product is for, and `shared/gst.ts` had no tests. The audit turned up one real fault.

### The fault

`isInterState(supplierState, placeOfSupply)` is a single boolean, and it decides between **CGST + SGST** and
**IGST** on every bill a shop issues. It compared the two as plain strings.

A state reaches the system in three forms: a name from a dropdown, the two digits at the front of a GSTIN,
and whatever somebody typed into a spreadsheet column. As plain strings, `Tamil Nadu`, `tamil nadu` and `33`
are three different states.

The customer form accepted **any** string for state — `z.string().trim().max(60)`, no check against the real
list. So a customer saved through the API, or imported by a path that did not normalise, could sit in the
database as `33` or `tamil nadu`. Every invoice to that customer was then computed as a sale across a state
line and **charged IGST on a local sale**. The customer cannot claim it the way they expected, the shop's
GSTR-1 is wrong, and nothing anywhere says so.

### Fixed at both ends

- **`canonicalState`** puts a state into one form: a two-digit code becomes its state, a name is matched
  without regard to case or surrounding space. `isInterState` compares the canonical forms, so the bills of
  customers **already stored** with an odd value come out right from now on without touching their data.
- **The customer form stores the canonical form**, so new and edited customers are saved one way.
- Anything we cannot place — a genuinely foreign place of supply — is kept as written rather than emptied.
  Emptying it would read as "same state" and charge the wrong tax in the other direction.

### What was already right

- The GSTIN check digit is the real GSTN mod-36 algorithm: it reproduces the check digit of the example
  GSTIN published in GSTN's own documentation, which is the only way to tell a correct implementation from a
  plausible one.
- The state table holds every current code exactly once, and neither of the two retired codes — 25 (the old
  Daman and Diu) and 28 (the old Andhra Pradesh).
- A GSTIN is read for its state, its PAN, who holds it, and whether a character was mistyped, and every
  branch says something useful rather than failing silently.

### Tested

13 tests in `shared/gst.test.ts`: every name round-tripping through its code, the retired codes staying out,
the three written forms of one state not charging IGST, genuinely different states still differing in every
form, an unrecognised place staying different, the published check digit, a proprietor read as an individual,
a pasted GSTIN in lower case with spaces, and the HSN nudges.

### Not changed

The customer form still *accepts* a state it cannot place, rather than rejecting it. Rejecting would be
stricter, but it would also start refusing saves for shops whose customer records already hold something
unusual, and that is a decision with a support cost attached — worth making deliberately rather than as part
of a bug fix.

## 34. Two safety nets in the feature catalogue that did not catch anything

`shared/features.ts` decides what a paying shop can open and what its AI use costs. Its own header said *"the
tests check that every entry is consistent"* — there were no tests. These are them, and writing them turned up
two faults. **Both are latent, not live**, and the report says so rather than dressing them up.

### A check that failed open

`hasFeature(ent, key, minLevel)` compared the position of the shop's level against the position of the level
asked for. `indexOf` answers **−1** for anything it cannot find, and two −1s compare equal — so:

- `hasFeature(ent, 'ai', 'Plus')` — the level misspelled — answered **true** for a shop on the cheaper level.
- `hasFeature(ent, 'ai', 'enterprise')` — a level that does not exist — answered **true** as well.

A gate written with a renamed or mistyped level opened the paid level to **every** shop instead of none. It now
requires both to be levels the feature really has, so an unreadable question fails shut.

**Not live:** no caller anywhere passes a level today — the one entry point, `me.has(key, minLevel)`, is called
without one everywhere. So no shop has been getting a paid level free. It is the next person writing
`me.has('ai', 'Plus')` who would have found this, in production.

### A fallback price that undercharged

`aiCost` charges an unlisted model at what the comment calls "the dearest known price, so usage is never
under-counted". It was one named model — and that model was **not** the dearest on every kind of token. Its
cached reads cost a quarter of the dearest's.

Cached reads are most of what an assistant does. For 100 million cache-read tokens an unlisted model was
counted at **US$25** where the dearest known model would have cost **US$100** — a quarter of the true figure,
in a function whose entire purpose is to not do that. The fallback now takes the highest of each column from
the table itself, so the promise stays true as models are added and nobody has to remember.

**Not live:** the configured model, `claude-opus-5-5`, is in the price table, so the fallback is not currently
reached. It exists for the day a model is swapped and the table is not updated — which is exactly when nobody
is watching.

### What held up

The catalogue itself was sound, and 17 tests now hold it that way: one entry per key, every level priced and
nothing priced that is not a level, AI credits only on the AI feature, capacity add-ons unlocking no screens
of their own, every path rule anchored so one feature cannot open another's, core billing kept off the add-on
list whatever a shop has stored, a dated model id read as its family, and the yearly price being ten months
rather than twelve for every level in the catalogue.

One of those tests guards something invisible: `/ai/field-summary` matches **both** the field rule and the AI
rule, and the winner is whichever entry comes first in the array. The order of the catalogue is load-bearing,
and reordering it would quietly move that path onto the AI add-on. The test fails if that order changes.

## 35. The same state fault on our own invoice, and the year a bill belongs to

Two more files with no tests of their own: `shared/licenseTax.ts`, the GST on what a shop pays **us**, and
`shared/fy.ts`, which decides which financial year a document belongs to and what its number is.

### The subscription invoice had the fault we had just fixed elsewhere

`licenseTax` read the shop's state with `stateCode(shopState)`, which matches names exactly. A shop saved as
`kerala` rather than `Kerala` produced no code at all, so the supply read as intra-state.

The amount charged was right either way — 18% is 18% — but **the invoice was wrong**: a shop in another state
whose state was stored in an odd form was shown CGST + SGST on a supply that was actually inter-state, which is
not a tax invoice they can rely on, and not what our own return should say.

It now goes through the `canonicalState` added in §33, so the subscription invoice and the shop's own bills
agree about where the shop is. The organisation profile also stores the canonical form now, as the customer
form does, so the two can't drift apart in the database.

### What `fy.ts` got right

Nothing was wrong here, and the tests say why each part is right rather than only that it is:

- `daysUntil` flattens the time of day on **both** sides, so a licence expiring today reads 0 whether it is
  looked at at nine in the morning or at midnight, and it copies the date it is handed instead of moving it.
- `fyLabel` keeps the leading zero at the turn of a century: `2099-00`, not `2099-0`.
- `fyRange` ends on 31 March whether or not it is a leap year.
- **A shop can switch the yearly restart on or off without ever issuing two bills with the same number.** The
  counter key changes with it (`invoice:all` against `invoice:2026-27`), and the year sits inside the number,
  so the new 1 cannot collide with the old 1. That is the property worth protecting in document numbering, and
  it now has a test naming it.

`fyRange`'s end is midnight on 31 March, which would drop that day from a range filter — but it is only used to
show the current year on the configuration screen, never to select rows, so it is correct as used. Noted here
rather than changed, because changing it would be a fix to nothing.

17 tests across the two files, including every tax part adding back up to the total for ten awkward amounts in
three states — a split that loses a paisa makes an invoice that does not add up, which is the one thing a tax
invoice may not do.

## 36. Half a kilo billed as half a tonne

This is the worst thing the audit has turned up, and unlike the last two it is **live**, on the billing line.

### What happened

`parseScale` reads a line from the shop's weighing scale, and `Pos.tsx:157` puts that reading straight into the
quantity on the bill. Indian retail scales send several formats; one of the documented ones is a fixed-width
field of **grams**, padded with zeros — `+001250` means 1.250 kg.

The code told grams from kilograms **by size**: a whole number with no unit and an absolute value of 1000 or
more was divided by a thousand. Anything below a thousand was left alone.

So on such a scale:

| Scale sends | Means | Was billed as |
|---|---|---|
| `+001250` | 1.250 kg | 1.25 kg ✓ |
| `+000999` | 999 g | **999 kg** |
| `+000500` | 500 g | **500 kg** |
| `+000100` | 100 g | **100 kg** |

Every weight **under a kilo** was billed as that many kilograms — a thousand times over. At a grocery counter,
under a kilo is most of what gets weighed: a customer buying 250 g of cardamom would be charged for 250 kg.

### The fix

The tell is the **padding**, not the size. A scale sending a fixed-width field pads it with zeros; a number that
has not been padded is a number as the scale meant it. So a zero-padded whole number is now read as grams
whatever its size, and an unpadded one is left exactly as it was read — because a platform scale sending `500`
really does mean 500 kg, and second-guessing that would trade one wrong reading for another.

### How far it reached

The code path is live and on the billing line. The fault needs a scale that streams **unitless zero-padded
grams** — one of several formats the file supports — and whether any shop currently has such a scale connected
is not something that can be checked from here. What can be said is that the parser was wrong for a format it
claims to support, in a function whose output is a quantity someone pays for.

### Also checked

- **`shared/barcode.ts`**: the EAN-13 check digit is right — verified against barcodes published as examples of
  the standard, not against the function's own output. UPC-A matches its EAN-13 form, `findByCode` prefers the
  barcode an item carries now over one it merely used to, a shop's own codes stay in the `2` range reserved for
  in-store use, a series grows wider rather than wrong when it runs past its padding, and GS1 numbers are
  refused outright until the shop enters its own company prefix. Nothing wrong; 10 tests to keep it that way.
- **`parseScaleLabel`** (embedded-weight labels, `shared/units.ts`) already validates the label's check digit
  before trusting the weight in it, and already had tests. Left alone.

20 tests across the two files.

## 37. The spreadsheet export, read back the way a spreadsheet reads it

`shared/xlsx.ts` writes the .xlsx a shop downloads. A spreadsheet export is either opened by the accountant or
it is not — there is no half-working — and it had no tests.

### It was right, and this says how that was established

Rather than trust that what was written is what was meant, the bytes were read back: the ZIP walked entry by
entry, every part's checksum recomputed and compared, the end-of-directory record checked to point at where the
directory really starts. Then the same files were opened with **openpyxl**, an independent spreadsheet reader,
and the values came back exactly as they went in — numbers still numbers, `Sugar & spice <1kg>` intact.

Worth recording from that: **a cell beginning `=SUM(...)` is written as text, not as a formula.** The same text
in a CSV is run by Excel as a formula, which is the open question from §31 about escaping CSV exports — the
.xlsx path does not have that problem, so a shop that exports to Excel rather than CSV is already safe.

### One latent trap closed

Excel allows a sheet name of 31 characters and no two sheets alike. Two long report names that agree in their
first 31 — *"Monthly sales by item and branch report"* and *"...branch summary"* — both truncated to the same
name, making a workbook Excel refuses to open. The ZIP would be perfectly valid; the fault is in what it says.

Repeats are now numbered, the same thing already done for repeated spreadsheet headings in `shared/csv.ts`, and
a name made only of characters Excel forbids no longer comes out blank.

**Latent, not live:** `buildWorkbook` — the multi-sheet entry point — has no callers. Everything that exports
today goes through `buildXlsx`, which writes a single sheet and cannot collide with itself.

### Tested

11 tests, including the checksum walk on every part, numbers staying numbers, control characters being dropped
(one inside a cell makes a file that will not open, and a pasted customer name can carry them), columns named
past Z as `AA` rather than `[`, a report that found nothing, the styles part being linked under an id of its
own after the sheets, and no two sheets sharing a name.

## 38. The books, voucher by voucher — and a correction to where the audit was looking

### First, a correction

Three files were on the list as "untested" because no file named `<name>.test.ts` sat beside them. That was the
wrong way to look. `shared/templates.ts` is covered by **ten** tests in `server/test/templates.test.ts`,
including the invariant its header promises — *"applying the same type again adds nothing and changes nothing"*
— and `printSettings.ts` and `integrations.ts` are covered from `invoicePrint.test.ts`, `print.test.ts` and
`outboundLogs.test.ts`. Nothing needed adding to any of them.

A consistency probe over the eleven business templates did raise one flag — the General template's default unit,
`pcs`, is not among its own units — but the existing test already allows exactly that (`t.units.length === 0 ||
...`), because that template deliberately offers no trade-specific unit list. **A false positive, not a fault**,
and recorded as one.

### Where the real gap was

`server/src/services/ledger.ts` is the double-entry engine: 321 lines turning every invoice, payment, credit
note, purchase, expense, stock movement and journal into postings. It had one test touching it, asserting that
the **trial balance ties in total**.

A total is a weak instrument. It says the books are wrong without saying which voucher is wrong, and it says
nothing at all about a kind of transaction the demo data happens not to contain.

Six tests now check the book the way a reviewer would:

- **Every voucher's debits equal its credits**, to the half-paisa, and the failure message names the voucher
  and how far out it is.
- **Every voucher has at least two lines, each one-sided.** A line carrying both a debit and a credit is a
  posting built wrong, and it hides inside a voucher that still ties — no total would ever show it.
- **Every posted account exists in the chart of accounts.** This is the check a total cannot make: a posting to
  a key the chart does not have is dropped from the trial balance, so the money simply disappears from the
  reports rather than showing up as an imbalance.
- The book draws on at least five kinds of transaction, so the checks above cannot quietly stop testing
  anything if the demo data thins out.
- A manual journal — the one voucher a human types by hand, so the one most able to be wrong — is posted and
  the whole book re-checked, with the accounts read from the shop's own chart rather than named in the test.
- An unbalanced journal is **refused** rather than posted, and the trial balance is confirmed untouched after
  the attempt.

### The result

**The engine is correct.** Every voucher across every source type in the demo book balances, every line is
one-sided, and nothing is posted to an account that is not in the chart. No fix was needed and none was made.

That is worth stating plainly: this section adds no change to the product. What it adds is that the next change
to the ledger cannot quietly unbalance a shop's books without a test naming the voucher it broke.

## 39. A link on the public page that led to the sign-in form

`src/components/site/BiometricKit.tsx` invited a visitor reading about the fingerprint kit to "Talk to us",
and pointed at `/contact`. There is no `/contact` route. The address fell through to `<Route path="*">`,
whose `RootRedirect` sends anyone not signed in to `/login` — so a prospective customer who asked to talk to
us was shown a password box instead. The contact page exists and the footer already links to it, so the link
now points at `/policies/contact-us`.

Nothing in the build or the type checker had a word to say about this, and nothing would have: a `<Link>` to
a path with no route is valid TypeScript and valid React. So `src/links.test.ts` now reads the route table
out of `App.tsx` — following how the routes nest — and checks that every `<Link>`, `<NavLink>`, `<Navigate>`,
anchor and `navigate()` call in `src/` resolves to one of them. It does the same for the `to:` paths the help
chat and the licence reminders hand back from the server, where a typo is invisible until a shopkeeper clicks
it and lands on the sign-in page. All 31 of those were already correct.

Two things about the check are worth writing down, because both made it pass when it should have failed.
The root catch-all is written as a nested `<Route path="*">`, so it reads as `/*`, and as a pattern that
matches every address it made the check vacuous — it is now excluded by shape rather than by its exact text.
A nested `/app/hr/*` is kept, but translated as `(/.*)?`, because React Router matches the bare `/app/hr`
against it too and treating that as dead would have been a false alarm. Each of the three checks was run
against a deliberately broken link and seen to fail before being relied upon.

## 40. A public page that quoted a quarter of the real price

The biometric section told visitors: "Shifts, leave and field visits are optional add-ons from ₹49 a month."
Every part of that was wrong. Attendance is a core feature, so shifts, leave and holidays come with every
plan — the attendance screens contain no feature gate at all, and `hasFeature` returns true for `attendance`
whatever a shop has bought. The one add-on the line did name, field visits, costs ₹199. The ₹49 it quoted is
the price of recurring invoices, which has nothing to do with staff. A shopkeeper reading it could have
decided to buy expecting a quarter of what we charge.

The two lines now say that shifts, leave and holidays are included at no extra charge, and that only field
visits is paid, from ₹199 a month.

The pricing table itself was never at risk: `/public/pricing` builds it from the same catalogue the billing
code charges from, so it cannot disagree with itself. The danger is only in prose written by hand, and
`src/siteCopy.test.ts` now covers it: every "₹N a month" figure on the public pages must be a price something
really costs, the "add-ons from ₹49" line on the landing page must equal the cheapest add-on we actually sell,
the field-visits figure must equal the field price, and no core feature may be described as a paid add-on.
Each was checked against a deliberately wrong figure, including the case that matters most — a price changed
in the catalogue while the copy is left alone — and seen to fail.

One limit, stated plainly: the checks compare the copy against `defaultMonthly` in the catalogue. A price
overridden for a shop in the super admin console is not covered, because the copy is the same page for
everyone while that price is not.

### Not a code fault, but worth a decision

`src/pages/policyDocs.ts` publishes a partner commission policy: referral codes, a partner portal where
leads are registered, monthly payouts above ₹500, and clawbacks on refunds. There is no referral, partner or
payout code anywhere in the server, and no partner route in the app. If the programme is run by hand that is
fine, but the policy describes a partner portal to visitors, and no such portal exists. Left as it stands,
for the people who approved the copy to decide.

## 41. Who the server actually stops — an audit that found nothing, and two checks so it stays that way

The checklist asks a tester to sign in as Sales Staff, type the address of Settings, Billing and Team, and
confirm each is refused rather than merely missing from the menu. That is answerable from the code, so it was
answered there first.

**Permissions.** Of 250 write endpoints under `/api/shop`, 109 carry no `perm()` middleware. Nearly all are
self-service — punching in, starting a field day, applying for leave, asking the assistant, opening a support
chat — and the rest check inside the handler, which they must: a rule like "your own visit, or anyone's if
you may see the team" cannot be expressed as middleware. Reading `canManage`, `isHr`, `mustHr` and
`allowed(c, …)` into the sweep brought the unexplained ones down to twenty-three, every one of which turned
out to be either self-service or a read the permission model deliberately leaves open. There is no
`sales.read` or `items.read` key: invoices, customers and items are readable by any member of the shop by
design, and only purchases, banking, accounting, reports, lending, licences and the audit log are gated. The
e-way bill export, which has no guard, is consistent with that rather than a way round it.

All 23 permissions an owner can grant are enforced somewhere — four of them (`field.view`,
`attendance.manage`, `lending.collect`, `hr.manage`) only inside handlers, which is why a search for `perm(`
alone makes them look dead. `server/test/permissionsEnforced.test.ts` now fails if a key is ever added to the
catalogue with nothing on the server reading it: the owner would be ticking a box that does nothing while the
screen disappears from the menu and the request behind it still succeeds.

**Tenant isolation.** This is done at the database, not in application code: `withTenant` sets `app.shop_id`
for the transaction and a policy on each table confines every statement to that shop. It is FORCE ROW LEVEL
SECURITY, not merely ENABLE, which is the part that is easy to get wrong — a table's owner is exempt from its
own policies otherwise, and the application connects as the role that owns them.

Of 112 tables carrying a `shop_id`, 96 are fenced off that way. The sixteen that are not are all reached on
paths where no shop is known yet: signing in, the payment gateway calling back, a public share link, a kiosk
identifying itself by device token, and the platform console, which is meant to see every shop. Each query
against them was read: they key on a user id, an order id or a device id, or are global on purpose, such as
the checks that an email and a phone number are unique across every shop. One is loose rather than unsafe —
sharing a report sweeps expired `shared_files` rows for every shop, not just the caller's — and it is left
alone, because scoping it would leave those rows behind forever.

`server/test/tenantIsolation.test.ts` asks the live schema the same question, and names those sixteen with a
reason apiece. A table added later with a `shop_id` and no policy fails the test, and an entry on the list
that is no longer true fails it too.

Both files were run against a deliberately broken state — a permission nothing reads, a table taken off the
list, a stale exception — and seen to fail before being relied on. Neither audit found a fault to fix.

Worth saying plainly: the sweep that produced these numbers reads SQL out of string literals, and truncates
each one at its first quoted value, so its raw output named sixty-eight queries as missing a `shop_id` when
most of them have one just past the cut. Every name above was read in the source before being believed.

## 42. Leave booked in December for January, which nobody could see

The date rolled over to 30 December while this work was going on, and `server/test/hr.test.ts` started
failing. It was worth following rather than patching, and it turned out to be two separate things.

The test asked for leave two days out, then checked the balance for the current year. Leave is charged to the
year it starts in, which is right, so for most of the year the two agreed and at the turn of each year they do
not: days two days from now are next year's. The test was accidentally right rather than correct, and it now
reads the balance for the year the leave starts in.

Following it found something real. Booking leave in December for January put the request on no screen at all.
A person's own list was filtered to the year in view, which defaults to this one, so their booking disappeared
the moment they made it. The manager's team list kept it only while it was pending — once approved, it went
too. A shop would have had somebody absent in January with nothing on either screen to say why, and late
December is exactly when those days are booked.

`GET /attendance/leave` now shows leave still to come alongside whatever year is in view, for the person and
for the team. The balance is untouched: those days belong to next year's allowance and appear in next year's
figures, which is what the allowance means. The regression test fails without the fix, with the message that
a booking vanished from the screen.

### Numbering under load

Two tills must never be handed the same bill number. `nextSeq` is one
`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`, so a second till blocks on the row until the first commits —
correct by construction, and every numbered document also carries a UNIQUE (shop_id, number) index behind
that. Both paths that read a number without taking one (`peekSeq`) are previews, not saves.

`server/test/numbering.test.ts` raises twelve bills at once and asks for twelve different consecutive numbers,
and checks that a quote does not eat an invoice number — a shared counter would read as a gap in the invoice
book, which is the thing an assessing officer asks about. Replacing `nextSeq` with a read-then-write made the
twelve collide and the unique index refuse them, which is both halves of the defence shown working.

### Paying twice

Pressing Pay twice cannot charge twice. `/api/billing/cashfree/order` writes its own row before it ever calls
the gateway, and `gateway_order_id` is unique, so two clicks inside the same millisecond end with one order
and a refusal, not two. Clicks further apart make two orders, of which one is paid and the other stays an
abandoned attempt — which is what it was. Verification is deliberately repeatable and the licence is extended
only on Cashfree's word, never the browser's.

Worth knowing for later: the Idempotency-Key the client sends covers only the eleven saves that work offline,
and `/api/billing` is not behind that middleware at all. Payments are safe for the reasons above rather than
because of it.

### A year to look at, on the screen that charges by year

Fixing the leave screen left it half done. Leave is charged to the year it starts in, but `LeaveTracker`
asked for no year at all, so it only ever showed this one. Somebody booking January leave in December could
see the booking after the change above, while the allowance beside it was this year's — not the one the
booking came out of — and last year's leave could not be looked at. The holidays tab already had the control
for exactly this, so the leave tab now has the same one: last year, this year, next year.

Checked in a browser rather than assumed: the list defaults to 2026, switching to 2027 refetches `year=2027`,
the heading follows, and the balances show next year's untouched allowances. The first attempt showed no
selector at all, which was right — the demo shop has no leave types, so that whole part of the screen is
replaced by an invitation to set them up.

Two more things were checked for the same fault and are correct as they stand. The team dashboard's next
holidays and upcoming leave both use rolling windows from today rather than a year, so they already read past
31 December. The holidays screen has had its year picker all along. The year boxing was only ever on the
leave screen, and the asymmetry is why it went unnoticed.

### What a thumb can actually hit

Checked every main screen at phone width (390px, iPhone 12) for anything off the edge or out of reach:
28 screens, and not one of them overflows sideways. The first sweep said fifteen did, which was the check
being wrong rather than the screens -- tab strips and category chips that scroll sideways are the right
pattern on a phone, and the check was only ignoring the scrolling strip itself, not the things inside it.
Corrected, and then proved it can still fail by planting a 900px element and watching it get caught.

What the sweep did find is that every list's tick box is 18px square. A mouse hits that easily; a thumb does
not, and choosing three invoices to send becomes a game of aim. On a touch screen they are now 24px, the
smallest target the accessibility guidelines accept. Pointer devices keep the approved 18px exactly as it is.
A pseudo-element would have been neater -- same look, bigger reach -- but those do not render on an input, so
the control itself has to carry the size. Measured both ways afterwards: 24px on a phone with none left
under, 18px on the desktop, and the box still ticks its row on both.

Two things the sweep flagged were left alone deliberately. Invoice-number links in a table row are 21px tall,
and the logo in the header 22px, but both are inline text links, which that guideline explicitly excepts, and
padding them out would push the table rows apart for no real gain.

### A share link that cannot be pointed at somebody else's invoice

Read end to end rather than assumed. The token is 144 bits of randomness, renewing one revokes the old link
at once, the public page is rate limited and marked noindex, and the invoice is read inside the shop's own
tenant scope. The part worth praising is the short code: SMS links carry 24 characters because the DLT rules
cap a variable at 30, so that path matches on a prefix -- and it asks for two rows, then refuses to serve
anything unless exactly one came back. An ambiguous short code returns "not found" instead of quietly
handing over whichever invoice sorted first. Nothing to fix.

### Signing out, and what the rest of the sign-in path already does

Went looking for a hole in sign-in and did not find one. Passwords are bcrypt at cost 11; an unknown email is
checked against a dummy hash so it costs the same time as a real one and cannot be told apart; there are 20
attempts a minute per address and, separately, a five-strike lock on the account itself, which is what stops
somebody spreading their guesses across a lot of addresses; the session cookie is httpOnly, secure and
SameSite=Lax; and the session token is kept only as a SHA-256 hash, so a copy of the database is not a
drawerful of live sessions. Every way in honours the lock, including the code-by-SMS and Google paths, and a
person who proves they hold the email or the phone can reset and get straight back in -- so a lock-out is not
a way to strand a shop owner at their counter.

The one thing none of that was proving was signing out. The code deletes the session row and clears the
cookie, which is right, but nothing checked it, and clearing a cookie only asks the browser to forget: what
matters is that the token itself stops working, because a copy of it would otherwise still be a way in long
after the person thought they had left. There is now a test that keeps the cookie, signs out, and replays it
by hand. Checked the way these checks have to be: with the deletion removed the replay comes back 200, so it
is a real test and not a reassuring one.

A sweep of all 541 routes found 49 that no test names. The largest group is the 23 barcode and label
endpoints -- but that reads worse than it is, because the work those routes do lives in labelEngine, labelFit,
labelLayout, labelPage and barcode, every one of which has its own tests, and the routes are mostly validation
around them. Worth knowing, not worth alarm.

Two type errors in my own earlier test files came to light while checking this one, and are fixed here: an
unused import in the ledger test, and `import.meta` in the permissions test, which the server's TypeScript
settings compile as CommonJS and will not accept. Both are in tests, so neither could reach a shop, but I had
reported the server typecheck as clean when it was not. The cause was my own command printing "ok" whatever
the compiler returned. The permissions test now finds its way to the source with `__dirname`, which is what
every other test here uses. Worth noting that nothing in CI runs the TypeScript check -- the image build does
not call it -- so it holds only as long as it is run by hand before a commit.

### Export, correct a number, re-import -- and have one of each customer

The customer list offers "CSV for re-import" right beside the Import button, so the obvious thing to do is
export the list, fix a few phone numbers in a spreadsheet and send the same file back. Doing that added every
customer a second time. A shop with four hundred customers came back with eight hundred, each one split from
its own history -- the receivables, the statement, the contact notes all staying with the original while new
bills went to the copy. Measured before the fix: seven customers in, seven created, fourteen out.

The export already writes each customer's own ID in the first column and the import threw it away. It now
looks that ID up within the shop and updates the customer instead of adding another. A row carrying an ID we
never issued, or a file with that column deleted, still creates as before, so an ordinary import from another
system is unaffected. The reply already had an `updated` count that was hardcoded to zero, and the import
screen was already written to display it, so both now say what really happened with no change to either.

The items import has worked this way all along -- it matches on SKU, then barcode, then name. Customers was
simply the one place the pattern was not applied. Vendors have no CSV import at all, so there was nothing to
put right there.

Worth recording separately: the CSV handling itself is correct. A customer called `Sharma, R. "Raja" & Sons`
with a line break inside their address survives the round trip byte for byte, quotes doubled and fields
quoted the way the format requires, and the file carries a byte-order mark so Excel opens it without a fuss.
Four tests now cover this, and three of them fail if the matching is taken out again.

### The same doubling, in the items list

Having found it for customers I looked for it next door, and it was there too, in a narrower form. Items are
matched on SKU, then barcode, then name -- but that last step only applied to rows carrying serial numbers,
which is where it came from (one row per phone, the rows after the first adding their IMEI to the same item).
Anything with no SKU and no barcode therefore fell through and was added afresh. That is exactly the shape of
a service: no barcode, usually no SKU. A shop that exported its items, changed a price in a spreadsheet and
sent the file back got a second "Screen repair" at a different price, with nothing to say which one the till
would reach for. Measured: ten items in, eleven out, the service duplicated while the nine with SKUs updated
cleanly.

The name step is now the general fallback rather than something only serial rows get. Items that carry a SKU
or a barcode are still matched on those first, so nothing about the normal path changes, and a row whose name
matches nothing is still added. The IMEI, loose-goods, onboarding and invoice-import suites all pass
untouched, which is what I wanted to know before widening a match.

Two other untested routes were read closely and need nothing. Bulk archive and bulk tax changes are both
scoped with `WHERE shop_id`, so a borrowed ID from another shop changes nothing. The attendance selfie checks
the shop, then that it is your own face or that you manage people, and serves it no-sniff and privately
cached. The one quibble is that bulk returns the number of IDs it was handed rather than the number of rows
it changed, so it would say "500 updated" for 500 IDs of which three were yours -- the screen only ever sends
the shop's own IDs, so it cannot mislead anyone today, and it is noted rather than changed.

### Four more things checked, and one to decide after launch

The invoice importer turned out to be the careful member of its family: it keeps the shop's own bill number,
and a number already here is refused rather than quietly renumbered, which is tested. Re-importing a sales
register therefore cannot double a shop's revenue or its GST return. A row with no number at all is still
added every time, which the code says plainly is unavoidable -- with nothing to tell two bills apart, there
is no safe way to match them.

Stock survives an edit, which is where this kind of software usually goes wrong. Selling two of a cable took
199 to 197; changing that line to five took it to 194, moving by the difference rather than by five again;
cancelling the bill put all five back. Bank transactions, bulk item actions and the attendance selfie are all
properly scoped to the shop and need nothing.

One thing to decide, and not now. The sales list fetches every invoice the shop has ever issued in a single
response, with no limit, and the screen does the searching and the year filtering in the browser. At about
1.7 KB an invoice that is fine today and roughly 8 MB for a shop that has written five thousand bills, which
a counter billing twenty a day reaches inside the first year -- on a phone, on mobile data, every time the
page is opened. Each invoice also carries its lines, which that screen never reads.

I have not changed it. Making the list smaller means either paging it or dropping the lines, and both reach
further than they look: the year dropdown is built from the invoices already loaded, the search runs over the
same array, and the list is one of the responses cached for working offline, where something may well want
those lines. That is a change to make deliberately, with the screen in front of you, not quietly in the week
of a launch. Worth putting on the list for the first quiet month after.

### Two promises the label module makes, now held to

The barcode and label module was the biggest block of routes with no test of their own -- though as noted
earlier, the drawing, fitting, layout and barcode maths underneath them are all tested separately. What was
untested was the HTTP layer, and two promises a shop leans on rather than reads about.

The first is that a label design it has approved does not change underneath it. Publishing takes a copy of
the draft as a numbered version, and the shop carries on editing afterwards; the test publishes a design,
changes the draft, publishes again, and reads both stored versions back out of the database to check the
first still says what it said. Broken on purpose -- by having an edit write over the published copies -- it
fails, so it is testing something.

The second is that pressing print twice does not print twice. A job carries a key, and a repeat returns the
job already made rather than a second one. Taking that check out turned up something good: the repeat then
comes back 409 rather than printing, because the database has a unique index on the shop and that key. The
guard is in two places, which is the right number for a thing that costs a roll of labels when it fails.

Nothing needed fixing here. Both tests were written to fail first and then watched to pass.

### The nightly backup could leave an empty file with the right name on it

The backup turned out to be real and properly arranged: a cron entry at half past two, installed by setup.sh
and reinstalled on every deploy, keeping fourteen days in /opt/corpus360/backups. The container's own backup
job is deliberately off because the host does it, and the comment in the compose file saying so is accurate.

But the script wrote the dump straight to its final name, and a redirection creates the file before the
command it is feeding has run. So a night when the database container was down left behind
`ledgerly-<that date>.dump` at zero bytes -- a file with the right name, sitting in the backup folder,
looking exactly like a backup until the day somebody needs it. And because the name is just the date, a
re-run on a day that already had a good copy replaced it with the empty one. Demonstrated before changing
anything: a failing run destroyed the existing copy and left nothing but a 0-byte file.

It now writes to a temporary file, checks it is a real archive -- not empty, starting with PGDMP, over a
kilobyte -- and only then moves it into place, with the partial file cleared away on any exit. Tried against
a database that is down, a command that exits cleanly having written nothing, and one that writes an error
message instead of a dump: all three now fail loudly and leave the previous copy untouched, where all three
used to destroy it. A real dump still lands as before.

Two things follow from this that are the shop's to do, not mine. The backups folder on the live server may
already hold empty files from nights this went wrong; `ls -lh /opt/corpus360/backups` shows it in one line,
and anything at 0 bytes is a night with no copy. And the README had no instructions for restoring one of
these -- it covered taking a backup and the one-time import from Render, but not the way back, which is the
thing you want written down before you need it rather than after. That is now in there, with the warning
that it loses whatever was billed since.

Worth saying plainly: these copies live on the same Droplet as the database. They protect against a bad
migration, a wrong delete, a corrupted table. They do not protect against losing the Droplet. Somewhere off
the machine is a separate decision, and it needs a key I should not be handling.

### A failed deploy that told nobody, for as long as nobody looked

The update script runs every five minutes as root and is, to its credit, full of hard-won checks: it refuses
to carry on when it cannot reach GitHub, it makes room before pulling rather than after, it recreates the
container itself instead of trusting compose to notice a new image, and at the end it compares the image the
app is really running against the one the run prepared, because twice a deploy served the previous build
while reporting success.

That last check was being skipped in the one case it was written for. The checkout is reset to the new commit
near the start, long before the image is pulled or built. So a run that reset and then failed -- GitHub's
image not published yet and the fallback build running out of memory on a one-CPU server -- left the checkout
on the new commit with the old image still serving. Five minutes later the next run compared the checkout
against the remote, found them equal, saw a healthy app, and exited without printing anything at all. The
site would sit on old code indefinitely, every run reporting nothing wrong, until somebody thought to pass
--force.

Reproduced before changing anything, with a real repository and stubbed docker: run one failed loudly, run
two printed nothing and exited 0.

The fix is to stop treating the checkout as proof. The commit is written to /opt/corpus360/deployed only at
the end, in the branch where the running image has actually been confirmed, and the early exit now requires
that file to match the remote as well. A deploy that did not finish is tried again on the next tick instead
of being mistaken for one that did. Checked all four ways afterwards: the broken deploy now retries where it
used to go silent, a working deploy records itself, and the run after a good deploy is still quiet, which
matters just as much -- a fix that rebuilt every five minutes would be worse than the fault.

One harmless note for the first deploy after this: there is no stamp file yet, so that run will go through
the motions once before settling down.

### The end-to-end smoke test had stopped working, and nothing said so

There is a browser smoke test in the repository that signs in as each role and walks the main journeys --
issue an invoice and take a payment, a POS sale, the GST returns, the balance sheet, what a sales assistant
is refused, the super admin console. It is the only check that drives the real screens rather than the code
beneath them. Run for the first time in a long while, three of its eleven steps passed.

None of the eight failures was a fault in the product. Every one was the test having fallen behind:

A dialogue now greets a shop whose licence has just been set up, covering the page until it is dismissed.
Seven steps were clicking on it instead of the page and timing out. It is now clicked away the way a person
clicks it away -- not deleted from the page, which would walk a screen no user ever sees.

The super admin console is no longer reachable with the demo password: because that password is printed on
the login page, the product quite rightly demands a new one first. The step had been waiting for a console
the product was refusing to show. It now checks the refusal holds, goes through it as the admin would, and
puts the password back so the test can be run twice.

One step clicked the moment a link appeared. Every card rises into place over half a second and restarts
that movement as each query lands, so the click was chasing a tile that was still moving -- it failed about
one run in two. It now waits for the data to arrive first.

The PDF step needs a Chromium the server itself can drive. The production image installs one and points
CHROMIUM_PATH at it, so live PDFs are fine; a development container keeps its browser elsewhere, and
without that variable the step fails with a 503 that reads exactly like a broken feature. That, and the
fresh-database requirement, are now written at the top of the file.

Eleven of eleven pass, and the run was repeated to be sure the intermittent one had really gone. Worth
saying plainly: a smoke test that nobody runs rots, and this one had. It is worth running before each
release rather than once a year.

### A white screen on the Configuration page, and the sweep that found it

With the smoke test working again, it was worth asking a cheaper question of every screen rather than a deep
question of a few: does it load at all? A new check (`npm run test:sweep`) signs in as the owner and then as
the super admin, visits all 58 screens, and fails on anything that throws, logs an error, returns a 5xx or
comes up blank. It reads the list of screens out of the router as it runs, so one added later is swept
without anyone remembering to add it.

Fifty-seven screens were clean. The fifty-eighth, Super admin → Configuration, logged a React warning about
an input losing its value. Followed up, it was not a warning:

The save for the WhatsApp sign-in code accepts five things -- the widget ID, whether it is on, the retry
channel, whether the code goes by MSG91's widget or by an approved template, and which template. All five
are stored. The read-back returned two of them. So the retry channel always looked empty, a sign-in code
configured to travel by template quietly read as the widget, and -- because the template object itself was
absent -- choosing "an approved WhatsApp template" from the dropdown took the entire page down to a white
screen. Measured: the page went from eleven thousand characters of content to nothing. The save answers with
the same truncated shape, so this bit immediately, not only on reload.

That page is where the real GSTIN, the registered address and the MSG91 template IDs have to be entered
before launch, which is to say it is a page somebody is about to spend an hour in.

Fixed in two places. The read now returns everything the save accepts. Separately, the form now fills in over
its own defaults instead of trusting the payload wholesale, so a field missing from any future response can
leave a box empty but can no longer white-screen the page. A test saves all five values and insists they come
back, both in the save's own answer and on the next read; it was run against the unfixed code first and
failed on the retry channel, as it should have.

The sweep was also checked the other way round, by planting an error in a screen and confirming it was
caught and attributed to the right one -- a clean sweep is only worth having if it can go dirty.

### Registering a fingerprint was impossible for some fingers

Reported from the shop floor: press after press refused at 54 and 57 out of 100, with the same instruction to
wipe the finger and try again. The screen was not being difficult for the sake of it, but it was behaving
exactly as if it were.

The bar for keeping a press was 60, and behind it was a loop with no way out: keep collecting until three
presses clear 60. For a finger that never reads 60 -- dry skin, ridges worn thin by work, older hands, all
ordinary in a shop -- that loop never ends. The person is asked for the same finger again for as long as they
are willing to keep pressing, and there is no button anywhere that says "take what you have". Those two
screenshots were somebody discovering that.

Worth saying what the 60 was protecting: a weak template really does match badly, for years, and a shop whose
staff are recognised half the time blames the scanner. That concern was right. Refusing to register anybody
at all was not the way to act on it.

So the bar stays where it is, and now has something behind it. After three presses are turned down, the
person is offered a button to keep a fainter one, with the trade-off stated plainly rather than the bar being
quietly lowered: a fainter print works, punches may need a second press. Accepting drops the bar to 45, not to
nothing. Below 45 a print genuinely will not match, so those presses are still refused -- and because a button
that refuses is worse than no button, the offer only appears when one of the turned-down presses was actually
within reach. When nothing close has come off the finger, the advice changes to the one that helps: this
finger is not reading, try another, and the clearest reading so far is quoted so the person can see for
themselves. The registration itself ends by saying the print was fainter than we would like and is worth
redoing on a day the finger is less dry.

Checked at three strengths by standing in for the reader and driving the real screen. At 70 nothing changes
and it saves as before; at 54 the offer appears and, once accepted, three presses are kept and saved with the
warning shown; at 30 no offer appears, the try-another-finger advice does, and the presses are still refused.
Two of the product's own guards were met along the way and behaved correctly: registration stopped for a
staff member who had not yet agreed to having a fingerprint stored, and stopped again until a BIOMETRIC_KEY
was present to seal it with.

NOT VERIFIED ON HARDWARE. The reader was stood in for to exercise the screen, because no MFS100 is attached
here. What a real finger reads on a real device, and whether a print kept at 45 to 59 is recognised reliably
at the scanner day to day, still needs the device.

### Lowering the bar to 50, and the three floors that would have undone it

Asked to lower the reading we require at registration from 60 to 50. Done -- and both of the presses in the
report from the floor, 54 and 57, now register first time with nothing to click.

The part worth recording is what lowering it on its own would have achieved: nothing good. Three other places
tell the reader the lowest reading it may hand back, and all three sat above the faintest print we are
willing to keep. The scanner desk asked for 60, the signed capture and the setup test for 55. A person
registered at 48 -- which the previous change had just made possible -- would have been enrolled perfectly
well and then stood at the scanner every morning with nothing happening at all. Not a refusal, not a message:
the reader simply never reports a finger that faint, so the screen has nothing to react to. The hardest kind
of fault to report, because there is nothing to report.

All three now come from one constant, set to the faintest print registration will accept. This is not the
matching threshold and does not touch it -- the server still decides whose print it is. It only decides
whether a marginal press reaches the server at all, and now one does, to be recognised or honestly refused.
The cost is that a stray brush against the glass can produce a press that matches nobody, where before the
reader swallowed it; being told "not recognised" is the better failure.

Checked at four strengths against the real screen with the reader stood in for: 57 and 54 save first time
with no offer shown, 47 brings up the offer to keep a fainter press, 30 brings up the advice to try another
finger and stays refused.

NOT VERIFIED ON HARDWARE, and this is the change most in need of it. Whether a print registered in the
forties and fifties is recognised reliably at a real scanner, morning after morning, is exactly the question
a stood-in reader cannot answer. If punches start being missed, the number to raise is ENROL_MIN_QUALITY in
src/lib/thumbScanner.ts, and the reader floor beneath it.

### Nothing else was blocking a faint finger, and the sweep now works the controls

Two pieces of follow-up, one that found nothing and one that makes the finding easier next time.

First, the question the last change raised: having lowered what the reader will hand back, is there anything
further along that still turns a faint print away? Traced the whole path. The punch that a signed-in person
makes sends the reading as proof of presence, not as a question of who they are, and does not judge it. The
server records the reading in the audit trail and gates nothing on it. The kiosk asks the scanner's own
software whether the print matches anyone enrolled, and that software answers yes or no on its own terms --
there is no threshold of ours anywhere in between. So the chain holds together: ask for 50, keep down to 45
if the person chooses, let the reader hand back 45, and let the matcher decide. Nothing to change.

Second, the sweep. It loads every screen, which is what found the Configuration page -- but only because that
page complained in the console as it loaded. The fault itself, a page going blank, needed a dropdown to be
changed before it appeared. Loading a screen proves less than it looks.

So DEEP=1 now works the controls too: every tab is clicked, and every dropdown is moved through its options
and put back. Buttons are deliberately left alone. Among them are Delete, Send and Pay, and a sweep that
presses those is a sweep nobody will dare run -- which makes it worthless, however much it might find.

Checked that it bites by planting a crash behind the very dropdown that caused the original fault: six
reports, on the right screen, and the file confirmed back to no change afterwards. The real run is clean
across all 58 screens.

One practical note for whoever runs it: the console refuses to open while the super admin is still on the
demo password, so the sweep says it skipped those seven screens rather than reporting them as broken. If the
console needs sweeping, give that account its own password first.

### Importing a spreadsheet somebody else's software wrote

Asked whether Excel import is finished, and for columns to be matched to ours automatically so that a shop
has nothing to sort out by hand. Most of it was already there, one well-used door was not, and that door was
the one a shop would actually try.

What already worked: Excel itself. The import dialog takes an .xlsx as it is -- it is read in the browser, so
IMEIs and long codes keep every digit -- and an old .xls is turned away with the two clicks that convert it
rather than a complaint. And the Data Transfer screen has long worked out, on its own, whether a file is a
list of contacts, suppliers, items or sales, and which column is which, for all four.

What did not: the Import button on the Customers page and the Items page. Those went by our own column names
-- name, sku, hsn, sp1 -- so a sheet headed "Customer Name", "Item Name", "GST No", "Mobile Number", "HSN
Code" or "Selling Price" matched nothing. Measured before changing anything: every row of a perfectly good
Tally-style file was refused with "Required", which tells the shop nothing about what to do. That is the
button most people will press, because it sits on the page they are already looking at.

Both doors now read columns through the one list of synonyms that the Data Transfer screen was already using.
Worth recording that the first attempt at this wrote a second list of synonyms beside the existing one; that
was backed out before it went anywhere, because two lists of this kind drift apart and the next person has no
way of telling which is in force.

Matching is added to a row rather than substituted into it, so a file our own export wrote is read exactly as
it was before -- there is a test for that specifically, alongside the two that would have failed yesterday.

The other half is being told what was understood. Choosing a file now shows, before anything is imported,
what we made of each column, in the shop's own words:

    Customer Name → Name     Mobile Number → Phone
    GST No → GSTIN           Billing Address → Address
    Not used: Credit Days

and, where a column we must have is missing, says which one and what to do about it. The guesswork is the
same guesswork the server will do, so what is shown is what will happen.

Checked by driving the real screens: a Tally-style CSV of contacts imported with every column matched, and a
genuine .xlsx of items, headed the way another product heads them, imported with all eight columns matched
and nothing left over.

### The tests now actually run on every push

Two jobs that should have existed all along.

Nothing in the build ran `tsc`. The nightly job runs the unit tests and writes the Excel report, and that is
all it has ever done -- a type error reached the repository and sat there until somebody happened to run a
build by hand.

Nothing ran the browser journeys either, and that is not a theoretical worry: they had rotted to three of
eleven steps passing before anyone looked. A test nobody runs is a test that is quietly wrong. Both the
eleven role journeys and the sweep of all 58 screens, with their tabs and dropdowns, now run on each push
against a freshly seeded database, with the app's own log printed when something fails so a red build says
why.

The sweep covers the super admin console only when that account is past its first-password prompt; where it
is not, the sweep says so and covers the shop screens alone, rather than appearing to pass on screens it
never opened.

### A name that a spreadsheet would run as a formula

A spreadsheet treats a cell beginning =, + or @ as a formula. Nothing we export is ever meant as one, but a
customer recorded as =HYPERLINK("http://example.invalid","Click") became a live link in the spreadsheet of
whoever opened the export, and the shop had typed no formula. Checked before changing anything: a customer
saved under exactly that name went into the CSV as a working formula.

This had been left open because the obvious guard -- an apostrophe in front -- would break the "CSV for
re-import" the Customers page offers, which is a fair objection to making exports safe and imports broken.
Both halves are now handled: the value goes out behind an apostrophe, which spreadsheets read as "this is
text" and do not display, and the importers take that apostrophe off again. Exported a guarded file from the
running app and fed it straight back: 7 rows updated, none duplicated, no errors, and the name returned
exactly as it was stored.

One deliberate exception. Every money column in a report is already a string by the time it is written, so
guarding "-1234.56" would make Excel treat the column as text -- no sorting, no totals, which is precisely
what an accountant opens the file to do. "-1+1" is a formula and is guarded; "-1234.56" is an amount and is
left alone. Phone numbers written "+91 98400 ..." are now guarded too, which is a small bonus: Excel used to
show those as #NAME?.

### Measured, and deliberately not changed: the invoice list

Standing note said to stop the sales list sending every invoice's line items. Measured on real data first,
and the note was wrong on both counts.

The lines are used: "Repeat last bill", on the POS screen and the invoice form, finds a particular customer's
most recent bill in that list and reads its items. Removing them would have broken a working feature quietly,
which is what a plausible-sounding optimisation does when nobody measures it.

And the saving would not have been the point. An invoice carries 50 fields and about 1,828 bytes, of which
lines are 419 (24%) and the customer snapshot 247 (14%); the rest is a long tail of small fields. The real
cost is that the list has no LIMIT at all -- five screens, the dashboard among them, fetch every invoice a
shop has ever issued. At 5,000 invoices that is roughly 9 MB per screen, and trimming a quarter off it does
not fix that.

A cap cannot simply be added either: the Reports screen builds its financial-year selector from the full
list, so capping would silently hide earlier years. Doing this properly means a paginated or summary endpoint
and changes to all five callers, including the live billing path. That is a real piece of work with real
regression risk on the screen a shop earns its money through, so it is written down rather than slipped in.

### Suppliers can be imported too

The Customers page and the Items page each had an Import button. The Vendors page had an export and nothing
to put anything back in with, so a shop arriving from other software could bring its customer list and its
stock and then had to retype its suppliers by hand. The shared list of column synonyms already described
vendors, and the Data Transfer screen already imported them -- only the door on the page itself was missing.

It reads columns the way the other two do: a sheet headed "Supplier Name", "GST No" or "Contact No" is
understood with nothing renamed, and the preview says so before anything is imported.

A row matching a supplier already here -- by GSTIN, or failing that by name -- updates it instead of adding a
second copy, so correcting a few phone numbers in a spreadsheet and sending the file back does what the shop
means by it. The Data Transfer screen deliberately still skips such rows rather than updating: that one is a
one-time migration, where leaving existing records alone is the safer reading, and this is the maintenance
door. Checked by importing the same file twice through the real screen: the second pass reported two updated,
none created, and the table stayed at five rows.

A supplier is kept even when a phone number, email or GSTIN in the file is unusable: the row is saved without
that one field and named in the warnings, rather than being refused entire.

### Checked across the turn of the year

The whole suite was run again on 1 January, since anything keyed to a calendar year would fail then and not
in December: 1,184 tests, all passing. Leave allowances reset by calendar year, which is how they are meant
to work, and a year with no holidays entered yet shows "No holidays yet" with a prompt to add them rather
than quietly treating the days as ordinary working days. Nothing financial was at risk -- that all keys off
the April year.

### A customer written "TN" was billed as an interstate sale

The worst thing found in a while, and it was found by pulling on the loose thread left over from the import
work: whether the forms should refuse a state they do not recognise.

A state arrives three ways -- picked from a dropdown, read off the front of a GSTIN, or typed into a
spreadsheet column. The normaliser handled the first two and, for the third, matched the full name and
nothing else. "TN", "TAMILNADU", "Jammu & Kashmir" all came through as typed. That comparison is the one that
decides between CGST + SGST and IGST.

Demonstrated before touching anything, with two customers imported into the same shop, in the same state,
billed the same ₹1,000:

    state stored as "TN"           interState = true    IGST ₹50
    state stored as "Tamil Nadu"   interState = false   CGST ₹25 + SGST ₹25

The totals match, which is exactly why this would go unnoticed, but the tax heads do not. The shop's GSTR-1
reports a supply that never crossed a state line, and the buyer's input credit does not match what was filed
against them. "TN" is not an unusual thing to find in a supplier's spreadsheet.

The normaliser now reads the two-letter codes people actually type, ignores spacing, case, punctuation and
"&" for "and", and accepts the names these places used to go by -- Orissa, Pondicherry, Uttaranchal. What it
still cannot place is returned as it came, which was a deliberate decision already recorded there and is
still the right one: a genuinely foreign place of supply on an export invoice must keep reading as different
from the shop's own state, not be quietly rounded to it.

That only fixes what is written from now on, so migration 086 puts existing records into the same form --
customers, vendors, and the shop's own state. Invoices are deliberately left exactly as issued: a bill that
has gone to a customer and into a return is a record of what was charged, and rewriting a filed quarter's
place of supply underneath it would be worse than the wrong letters it corrects. Verified both halves on a
real database: the stale "TN" customer became Tamil Nadu, the issued invoice kept "TN" as its place of
supply, and a freshly imported "TN" customer now bills CGST + SGST.

The mapping in the migration is generated from the same tables the code uses rather than retyped, so the two
cannot disagree about what "MH" means.

## Audit: the inputs GST correctness rests on

Asked to go through the GST inputs the way the state normaliser was gone through. Each was read, then probed
against the running app rather than taken on trust. Two real faults, one question for an accountant, and a
number of controls that turned out to be sound.

**Fixed: a return that contains an older invoice filed with no place of supply.** This one follows directly
from the decision not to rewrite issued invoices. The place of supply goes to the portal as a numeric code
looked up from the state's name, and that lookup is an exact match -- so an invoice that stored "TN" produced
`"pos":""` in the GSTR-1 JSON, which the portal rejects. Demonstrated with a test that writes exactly such a
record and then builds the return. The reading end now forgives it; the invoice is still never rewritten.

**Fixed: the same fault in the e-invoice and e-way bill payloads.** Six places read a state raw. The e-way
bill ones are worse than the return: they wrap the lookup in `Number()`, so an unrecognised state became NaN,
which is `null` by the time it reaches the government. All six read through the normaliser now. Not covered
by a test, since exercising it means calling the portal; what is tested is the normalisation they all share.

**For an accountant to settle: reverse charge does not change what is collected.** The flag is recorded,
reported in GSTR-1 as `rchrg: Y`, sent to the e-invoice API as `RegRev: Y`, and printed on the invoice -- but
the tax is still added to the total, so a ₹1,000 reverse-charge sale still asks the customer for ₹1,050. On
most reverse-charge supplies the recipient pays the tax directly and the supplier does not collect it. This
changes what a real customer is billed, so it is written down rather than changed.

**For a decision: the place of supply ignores where the goods actually go.** It is taken from the customer's
billing state; a delivery address in another state is recorded on the invoice and then not used. Billing a
Tamil Nadu customer while delivering to Karnataka, from a Tamil Nadu shop, charges CGST + SGST. Which is
right depends on who is receiving: goods going to the buyer's own premises elsewhere put the place of supply
in that state (IGST), while goods delivered to a third party on the buyer's instruction are deemed received
by the buyer and keep it where they are (CGST + SGST). The software cannot tell those apart from what it is
given, so the honest fix is to ask on the invoice when the two states differ. Not done: it changes the tax on
real bills.

**Checked and sound.** The GSTIN check digit is computed properly (the GSTN's mod-36 rule) and a typo warns
rather than blocks, consistently at every layer, with the paid register lookup deliberately skipped for a
number that cannot exist -- a reasonable choice, since a shop may need to record a customer while it confirms
a number printed on a bill. A GSTIN whose state code contradicts the state is refused outright, on customers
and on the shop's own details. Composition shops are held to a bill of supply and cannot charge GST; a shop
without a GSTIN is refused before it can; an invoice whose lines are all zero-rated becomes a bill of supply
rather than a tax invoice. Tax is grouped per rate and rounded once per rate, not per line; the CGST and SGST
halves are split so they always re-sum to the tax total; round-off is recorded in its own field. TCS is
capped at 5%. Inclusive-of-tax pricing divides out at four decimal places before the tax maths. Lines with no
HSN appear as "NA" rows in the HSN summary rather than vanishing.

One incidental find worth passing on: the demo data's own GSTIN, 33AABCA1234F1Z5, fails its check digit --
the last character should be G. Harmless in a demo, and it is why a hard block on check digits would be
disruptive, but it would not survive a real filing.

## Importing a stock list into a warehouse

The Warehouses screen could only be filled in by hand, one item at a time. It now has an **Import stock**
button beside New warehouse, leading to a five-step flow: choose the file, choose which warehouse the stock
goes into, check what we made of the column headings, see what the import will do, import.

Most of the machinery for this already existed and was reused rather than rebuilt -- the item importer
already created and updated items, moved opening stock through the normal inventory path so balances and
history stay right, read a warehouse column, handled IMEI and serial numbers, and wrote an audit record.
What it lacked was a way in from this screen, somewhere to say which warehouse, and any chance to look
before committing. Those are what was added.

**The check step is the real import.** It runs the whole thing inside a savepoint and rolls it back, so the
counts shown -- rows read, new items, items already here, rows we cannot use -- are produced by the same code
against the same constraints as the import itself, not by a second and simpler reading of the file that
could quietly disagree with it. A test asserts that the check writes nothing at all.

**Column headings.** Every heading named in the request was checked one at a time, and five did not map:
"Item Number" and "Item Code / SKU" went to the item name, "Product Category" also went to the item name,
"Minimum Stock Level" went to opening stock, and "Tax / GST" matched nothing. Three shared one cause -- a
loose substring match let "Product Category" be claimed by the "product" synonym for the name before
anything else could look at it. Exact names, punctuation ignored, are now settled for every field before any
looser guess is allowed to run. Thirty-seven headings are held in place by tests. Looser guessing is kept on
purpose, because it is what finds "Godown Name" and its many variants, and every guess is now shown for
correction before a single row is written.

**A duplicate path, found by testing rather than by reading.** A shop imports the list it has, which carries
no code column, and later a fuller one that does. Matching on the code alone finds nothing for those rows,
so every item arrives a second time -- six rows in the database where there should have been three, seen
happening before it was fixed. An item that carries no code of its own is now matched on its name and given
the code from the file; an item that already carries a different code is never touched that way, so two real
products that happen to share a name stay two products. Both halves of that are tested.

Verified by driving the screen in a browser with a spreadsheet written in another product's column names:
three good rows and one with no item name. The check step reported 4 rows read, 3 new, 1 unusable with
"Row 5: Item name is required"; importing put exactly those three in Velachery Branch, not the main one,
with the right quantities, HSN codes and categories, and the unusable row was not invented. Re-running the
same file reported 0 created and 2 updated and left the stock where it was rather than doubling it.

Not done, and worth saying: the template downloads as CSV, which Excel opens natively, rather than as an
.xlsx workbook with a separate instructions sheet -- the guidance is on the screen instead. There is no
upload progress bar, since the file is read in the browser and arrives in one piece. Mappings are not
remembered between imports.

## The invoice now asks where a delivery in another state puts the place of supply

Raised in the GST audit and left for a decision, now settled by asking rather than by choosing for the shop.

The place of supply was taken from the customer's billing state, and a delivery address in another state was
recorded on the invoice and then ignored for tax. A Tamil Nadu shop billing a Tamil Nadu customer but
delivering to Karnataka charged CGST + SGST.

Which is right depends on who receives the goods, and no software can read that off an address. Goods moved
to the buyer's own premises elsewhere end their journey there, so the place of supply is that state and the
tax is IGST (IGST Act s.10(1)(a)). Goods handed to a third person on the buyer's instruction are deemed
received by the buyer, so the place of supply stays with the buyer and the tax is CGST + SGST (s.10(1)(b)).

So the invoice asks, in those words rather than those section numbers, and only when the delivery state
actually differs from the billing state:

> These goods are going to Karnataka, but the bill is to a customer in Tamil Nadu.
> Who takes delivery there? This decides which tax goes on the invoice.
> · My customer's own branch, godown or site in Karnataka. -- the sale ends there, so IGST.
> · Somebody else, because my customer asked me to send it there. -- CGST + SGST.
> Not sure? Leave the second one. It is how this bill would have been raised before, and it is the common case.

The answer is stored on the invoice, so reopening or reprinting shows the same tax. Every invoice already
issued, and every invoice where nothing is chosen, keeps exactly the treatment it had: the stored default is
the old behaviour, which is what the migration gives the existing rows and what an invoice raised by any
other route still gets. An answer with no delivery address behind it is ignored, since there is nowhere else
for the supply to end.

One thing worth recording, found while wiring the screen rather than by reading it: the form's own totals
panel worked out inter-state from the customer's state alone. Left as it was, choosing "my customer's own
branch" would have shown CGST + SGST on screen while the saved and printed invoice carried IGST. The panel
now decides it the same way the server does; confirmed in a browser, where the banner flips from
"Intra-state supply → CGST + SGST" to "Inter-state supply → IGST" as the answer is chosen.

Reverse charge, the audit's other finding, is unchanged and still needs a decision: the flag is recorded and
reported everywhere, but the tax is still added to the amount due.

## Reverse charge no longer bills tax the shop does not collect

The last of the GST audit's findings. The flag was recorded, reported in GSTR-1 as `rchrg: Y`, sent to the
e-invoice API as `RegRev: Y` and printed on the invoice -- but the GST was still added to the amount due, so
a ₹1,000 reverse-charge sale asked the customer for ₹1,180. On these supplies the recipient pays the tax to
the government directly; the supplier does not collect it.

The tax is still worked out, still shown on the invoice and still reported. What changed is the amount the
customer is asked for, and three things that follow from it:

- **TCS** is taken on what is actually collected, so the GST is out of its base too.
- **Credit notes** against such an invoice follow the same rule. They are checked against the invoice total,
  and a credit note that included the tax could not be compared with an invoice that excluded it.
- **The two portals and the return** are told what the document is worth, tax included. The IRP and the
  e-way bill portal both re-add the tax heads they are sent and reject a total that does not match, and
  GSTR-1's invoice value is the value of the document, not the amount outstanding. So the tax goes back on
  in those three payloads, and only there. Tests assert the sums agree.

On screen and on paper the figures would otherwise look like a mistake -- GST of ₹215.82 listed above a
total that does not include it. The totals panel now says "Reverse charge: your customer pays this ₹215.82
of GST to the government themselves, so it is not added to what they owe you", the printed invoice labels
each tax head "(payable by recipient)" and carries a line showing the tax being taken back out, and the
closing amount in the line table is the invoice value rather than value-plus-tax.

Verified in a browser: the same bill reads ₹1,415.00 with the flag off and ₹1,199.00 with it on, the GST
rows unchanged in both. Nothing else moves -- an invoice without the flag is billed exactly as before, which
is asserted as its own test.

This closes every item raised in the GST input audit.

## Deleting items, and the confirmation that stops an accident

The trash button on the Items page archived; there was no way to actually remove anything. Asked for
one-by-one deletion, deleting everything, and a typed confirmation so it cannot happen by accident.

**What can and cannot go.** An item named on a document cannot be removed — the document has to go on
meaning what it said, and an invoice that has been filed in a return has to go on saying it for years. The
database would not have stopped this: the ten document tables keep their lines as JSON with no foreign key,
so deleting an item would have left invoices pointing at nothing while still printing fine, and the damage
would have surfaced months later in a report. So every document is checked first — invoices, credit notes,
bills, purchase orders, sales orders, delivery challans, transfers, adjustments, repeating invoices,
journals — along with stock transfers, serial numbers on record, warehouse licences, and items belonging to
a group. Anything found is archived instead, and the reply names each one and where it is used. Nothing
disappears without the shop being told.

What is genuinely unused goes, and its own records go with it: stock rows, movements, barcodes, batches and
branch pricing, so nothing is orphaned. Tested by asserting those tables are empty afterwards.

**Three ways in.** Each row now has an archive button and a delete button, with distinct icons — the trash
icon used to mean archive, which was its own small lie. The selection bar gained Delete beside Archive.
The header gained Delete all, which is the owner's alone: a warehouse hand has `items.write` so they can
correct stock, not empty the shop. Both are tested, including that the warehouse hand can still delete an
item they added by mistake a moment ago.

**The confirmation.** Every permanent delete needs the word DELETE typed out; the button stays dead until
it is. Case and surrounding spaces are forgiven, anything else is not, and the server checks it again
rather than trusting the screen — a test fires four near-misses ("", "delet", "yes", and the item's own
name) at the API and asserts the catalogue is untouched. The box clears each time it opens, so a word typed
for one question cannot confirm a different one. The typed guard lives on the shared confirm dialog, so
anything else dangerous can ask for it in one line.

Verified in the browser both ways: deleting an item that had been invoiced reported "0 deleted · 1 kept and
archived" and listed it as used on an invoice; a throwaway item with no history reported "1 item deleted"
and was gone from the list and from the database.

## Deleting customers and suppliers

The Items page gained a real delete; Customers and Vendors now have the same.

**Customers.** A customer nobody has billed could already be deleted, but the check behind it asked about
invoices and sales orders only. A customer with a delivery challan, a repeating invoice, a warehouse licence
or a field visit got past it and then hit the foreign key, which reaches the shop as a server error rather
than an explanation. All six are asked now, and the answer names which one. The delete also asks for DELETE
to be typed, and an owner can empty the whole list.

**Suppliers.** These had no delete at all. There is one per row now, and a Delete all for the owner. Anyone
named on a purchase bill, order, expense, payment, or the serial number of something they supplied is kept
back and named in the reply. The vendors table has no archived column, so unlike customers a kept supplier is
simply left where it is rather than archived — adding an archive there would mean teaching every list and
picker about it, which is a change for its own day.

Emptying a list is the owner's alone in both places: a salesperson holds `customers.write` to keep the list
tidy, not to clear it, and a buyer holds `purchases.write` on the same terms.

Verified: eight tests in `server/test/partyDelete.test.ts`, including four near-miss confirmations that must
all be refused, and another shop's supplier, which is not reachable. The blocking check was then removed and
three of those tests were watched to fail, and to pass again once it was back. In the browser, a throwaway
customer was deleted (button dead until DELETE was typed; zero rows left in the table and in the database),
and both Delete all dialogs were opened and cancelled.

## Bulk import on every screen that takes money

Import existed for customers, vendors and items. Invoices could be imported too, but only from the Data
Transfer screen, which is framed as a Tally migration — so on the Invoices page there was no import at all,
and a shop looking for it did not find it. Payments had none anywhere.

Added, each on its own screen with the same five-step dialog and automatic column mapping:

| Screen | Endpoint | What a row is |
|---|---|---|
| Invoices | `POST /api/shop/invoices/import` | one line of a past bill; rows sharing a number become one invoice |
| Payments received | `POST /api/shop/payments/import` | money received, against the invoice it settles |
| Payments made | `POST /api/shop/bill-payments/import` | money paid, against the purchase bill it settles |
| Expenses | `POST /api/shop/expenses/import` | day-to-day spending that is not a supplier bill |

Every row is written through the path the buttons already use — `recordPayment`, `payBill`, the expense
insert — so balances, statuses and the bank book move exactly as they would by hand. Nothing invents a
document: a payment quoting an invoice number the shop does not have is reported, not created, because a
receipt with no sale behind it is an error rather than a new invoice.

**Importing the same statement twice does not pay anything twice.** A receipt matching one already recorded
against that invoice — same day, same amount, same reference — is skipped and counted. Expenses are judged on
day, amount, category and reference. This is how the feature will actually be used, and it was the first
thing tested.

Each row runs inside its own savepoint, so one bad row cannot take the rest of the file with it: a file whose
first row overpays its invoice still imports the second.

Two faults found while building it:

1. **A payment could leave an invoice balance that was not a number.** `cleanNumber` answers `NaN`, not
   `null`, for a cell with no number in it, so `?? 0` never caught an absent TDS column. Postgres `numeric`
   accepts `NaN` and every comparison against it is false, so such a payment also slipped past the
   "more than the balance due" check and left `amount_paid` permanently `NaN` — an invoice that can never be
   settled or reported on again. Fixed at the reader, and `recordPayment` now refuses a non-finite amount
   outright, so no caller inside the server can do it again.
2. **A plain "GST" column on an expense sheet was read as a registration number.** "GST %" is tidied to
   "gst" before the server sees it, and the GSTIN field claimed it first, so the tax was silently dropped.

Verified: 14 tests in `server/test/importMoney.test.ts` and 22 heading tests appended to
`shared/columnMap.test.ts`. Each of the three duplicate guards was then removed and watched to fail, and the
NaN fix likewise. In the browser, a receipts sheet headed the way a shop would head it — "Bill No.", "Amt
Received", "Paid By", "UTR No", "Remarks" — mapped all six columns, and importing it moved a ₹2,500 invoice
to ₹1,500 paid with "GPay" read as UPI. Probe data removed afterwards.

Purchase bills followed, on the Bills screen: `POST /api/shop/bills/import`. Rows sharing the supplier's bill
number become one bill, missing suppliers and items are created, and a row with no item is taken as a
lump-sum bill -- a phone bill, a freight charge -- which is how a good half of a shop's payables arrive.
**Stock is deliberately left alone.** These are goods received months ago, already counted in whatever
opening stock was entered; adding it again would say the shop holds twice what it does. The bills are
recorded exactly as the Bills screen records one with "add to stock" turned off, and the reply says so.
An imported bill can then be settled by the payments-made importer, matching on the supplier's own number.

Still without an import, and not claimed to have one: credit notes, sales orders, purchase orders and journal
entries. Credit notes and journals each need more than a column map -- a credit note has to be tied to the
invoice it reverses and cannot exceed it, and a journal has to balance -- so they are worth doing properly
rather than quickly.

## The last four: credit notes, orders and journals

Every list screen that holds records now takes a file. The four added here each needed more than a column map.

**Credit notes** (`POST /api/shop/credit-notes/import`). A credit note is never free-standing: it names the
invoice it reverses. A sheet cannot know our line ids, so a row's item is matched against that invoice's own
lines by name, and an item that is not on the invoice is refused — crediting a line the customer never bought
would put money back against the wrong sale. A row with no item at all is read as the whole invoice coming
back. The existing `createCreditNote` does the writing, so it still will not let a note exceed what is left
on the invoice, and returned goods still go back into stock. Reason text is read into the five heads the GST
rules recognise: "damaged in transit" becomes a sales return, "year-end rebate" a post-sale discount.

**Sales orders** (`POST /api/shop/sales-orders/import`) and **purchase orders**
(`POST /api/shop/purchase-orders/import`). Rows sharing an order number become one order. Neither touches
stock: an order is a promise, not a movement. Sales orders come in as Accepted, since an order worth keeping
in a spreadsheet is one the customer has agreed to. A customer the shop does not have is reported rather than
created — an order is evidence of a relationship that should already exist — whereas a new supplier on a
purchase order is added, which is how a shop meets one.

**Journal entries** (`POST /api/shop/accounting/journals/import`). Rows sharing a voucher number become one
entry, and **it must balance**: a voucher whose debits and credits differ is reported with both totals rather
than posted, because a half-posted journal is worse than none. Accounts are matched against the chart by name
or code and are never created from a sheet — a typo inventing "Sundry Dabtors" would quietly fork the books.
A line carrying both a debit and a credit is refused.

One gap found while testing: the import dialog showed what was created and what failed, but never the
**skipped** count — so importing the same statement twice read "0 created" with no reason, which looks broken
when it is the duplicate guard working exactly as intended. The dialog now says so in words, and the error
heading changed from "rows skipped" to "rows could not be imported", since skipped had come to mean two
different things in one box.

Verified: 17 tests in `server/test/importDocs.test.ts`. The balance rule, the unknown-account rule, the
wrong-item rule and the duplicate guards were each removed and watched to fail, then restored. In the browser
a journal sheet with one balanced and one unbalanced voucher was imported twice: the first pass posted one
and refused the other with *"This voucher does not balance: debits ₹900.00 against credits ₹700.00"*; the
second reported *"1 row was already on your books, so it was left alone — nothing has been entered twice."*
Probe data removed.

## The invoice list stops downloading every invoice ever issued

Five screens called one endpoint that returned every invoice the shop had, in full -- lines, customer
snapshot, terms, e-invoice payload and all. Measured against the live shop's 56 invoices that is 95.6 KB,
about **1.7 KB an invoice**, so a shop a few years in would have been pulling several megabytes to look at
a page of twelve rows. The list screen was already showing twelve at a time; it simply fetched the lot to
find them.

Filtering, counting and paging now happen in SQL, behind `GET /api/shop/invoices/page`. Two smaller
endpoints take the other two jobs the full list was being used for: `/invoices/years` for the financial-year
selector, and `/invoices/last?customerId=` for "repeat last bill", which used to scan the whole list for one
row. The old `/invoices` remains for the screens that genuinely need the lines, and now accepts a `limit`.

Where each screen's data comes from now:

| Screen | Before | Now |
| --- | --- | --- |
| Invoices | every invoice | one page of twelve, plus per-status tallies |
| Home | every invoice | five recent sales; the revenue chart's daily figures summed in SQL |
| Reports | every invoice, for the year dropdown | `/invoices/years` |
| Billing screen, counter | every invoice, to find the last bill | `/invoices/last?customerId=` |
| Ctrl+K search | every invoice | five matches, the term held back 180 ms |
| Offline copy for the till | every invoice | the 200 most recent |

Two things were deliberately **not** allowed to change. The tab badges and the three figures above the list
still count every invoice the shop has rather than the filtered subset, because that is what they always
showed -- the server sends those tallies alongside the page. And **Export still covers every invoice the
filters match, not the twelve on screen**: the rows are fetched when the user actually exports. That needed
`ExportMenu` to be able to await its table, which it now can, to every screen's benefit.

The risk in this change is that the payment status -- Paid, Overdue, Partially Paid, Sent, Draft, Void -- is
derived, not stored, so filtering in SQL means writing that rule twice. The test walks every branch of both
the SQL and `invoiceStatus()` in shared/status.ts and compares them row by row, and asserts that all six
statuses were actually produced, so a change to one without the other fails the suite rather than showing a
shop an invoice filed two different ways.

Verified: 17 tests in `server/test/invoiceList.test.ts`; the full suite at 1352 across 152 files. Dropping
the Overdue rule from the SQL, ignoring the page limit, and making the tallies follow the filters were each
tried and watched to fail. In the browser, every figure was computed both ways and compared -- the four
money figures, all six tab counts and the payment status of every row agreed exactly. Paging read
"Showing 13–19 of 19", the Overdue tab returned the four its badge promised, a search for a customer
returned their six invoices while the badges still read 19, and a CSV export of an unfiltered list contained
all nineteen. Measured against the live shop's 56 invoices, **the screens now transfer 8.4 KB where they transferred
95.6 KB**, on every visit.

One caveat, stated plainly: a counter login still fetches up to 200 full invoices in the background, four
seconds after the app settles, so that billing works when the line is down. On this shop, which has 56,
that is all of them -- 87 KB, once a session, off the critical path. On a shop with five thousand it is 200
of them, a little over 300 KB, where it used to be the lot. That is a bounded background cost in exchange
for the till working offline, not a number the change was able to remove.

### Also: an item name with an inch mark

Fixing the above surfaced a flaw in the credit-note and order import tests written the day before: they
pasted CSV rows together without quoting, and the fixtures contain `Dell 24" FHD Monitor`. An unquoted
quote swallows the following comma, so every column after the item name shifted by one -- which surfaced
only because an unordered query happened to return that item first this time. The tests now quote their
fields the way a spreadsheet does, and one of them checks that case deliberately, since inches in a product
name are an everyday thing in this trade. The importer itself was right; the test was wrong.

## Item photographs leave the items list

Having paged the invoice list, the same measurement was taken of every other list the app fetches. One
stood out by an order of magnitude: **items, at 4.8 KB a row** against about 300 bytes for everything else.
The reason was not the number of items. Three photographs, on sixteen items, were **86% of that list** --
item pictures are kept in the items table as base64 data URLs and were being sent inside the JSON.

That list is fetched by the counter, the billing screen, the item screen, every item picker and the import
screens, and it is cached on the till for offline use. A shop that photographs its catalogue -- which is
what a retailer does -- would have been carrying tens of megabytes on every one of those. Base64 is also a
third larger than the bytes it encodes, and none of it could be cached separately, because changing one
item's price re-sent every photograph with it.

The list now carries a link, `/api/shop/items/<id>/image?v=<hash>`, and the picture is served once from its
own endpoint: correct content type, `ETag`, and a year's cache, which is safe because the address contains
a hash of the picture, so replacing a photograph changes the address. Thumbnails are `loading="lazy"`, so a
long catalogue fetches only the pictures actually on screen. The service worker already keeps
`GET /api/shop/*` for offline use, so a picture seen once stays available with no change needed there.

Three things this had to get right, each of which is a test:

- **Posting an item back must not destroy its photograph.** The item form reads an item from the list,
  changes a field and sends the whole thing back -- which now means sending the link where the picture used
  to be. The server reads a link of its own issuing as "leave the photograph alone". Without that, every
  edit to an item would quietly replace its picture with a string.
- **The phone and Windows apps could not show these at all.** They are served from their own origin and
  sign in with a bearer token, which an `<img>` tag cannot send, so a link that works on the website would
  have shown nothing on the devices that most need a catalogue. `Thumb` now resolves such an address
  through the API and hands the tag a blob, fetching each picture once and sharing it between every
  thumbnail on screen. The blobs are released at sign-out, like the cached data. A signed address that any
  holder could open was considered and rejected: it would turn a picture behind a login into a public link.
- **A photograph must stay inside its shop.** An earlier version of that test looked for another shop's
  item, found none in the fixtures, and passed while the shop filter was removed -- proving nothing. It now
  plants a photograph in a second shop and checks it is refused. With the filter removed the photograph is
  served, so the check is load-bearing rather than belt-and-braces.

Verified: 14 tests in `server/test/itemImage.test.ts`; the full suite at 1366 across 153 files. Saving the
link over the photograph, dropping the cache headers, making the address ignore which picture it is, and
removing the shop filter were each tried and watched to fail. In the browser the items list went from
76 KB to 9.5 KB, and a photographed item rendered its actual pixels from a 200 carrying `image/png` and 73
bytes, marked lazy. Not verified on real Android or Windows builds, which have not been rebuilt.

## The shop's logo leaves the organization record

Measuring what the till warms up for offline billing turned up a third case of the same disease, and the worst
placed of the three. The organization record -- the shop's name, GSTIN, address and invoice footer -- was
**73.7 KB on the live shop, of which the logo was 72.9 KB: 99% of it**. Nearly every screen fetches that
record, because nearly every screen needs the shop's name.

The record now carries the logo's address, served from its own endpoint with an ETag and a year's cache, the
address holding a hash of the picture so changing the logo changes the address. The record went from
**73.7 KB to 0.8 KB**.

What deliberately still carries the picture itself is the print snapshot -- the copy of a bill taken when it
was issued. Three reasons, each of which is a test: a reprint has to match the original, so an old bill keeps
the logo the shop had then rather than today's; the customer opens their own copy of the bill with no login;
and the PDF renderer is a headless browser with no session either. Neither of those two can be asked to fetch
a picture from behind the login, so the snapshot keeps its own copy and the customer-facing bill is untouched
by this change.

Two things this had to get right beyond the obvious:

- **Saving the profile must not destroy the logo.** The profile screen reads the record, changes a field and
  sends the whole thing back, which now means sending the address where the picture used to be. The server
  reads an address of its own issuing as "the logo is unchanged". Without it, editing a phone number would
  replace the shop's logo with a string -- and, worse, the next bill issued would snapshot that string, so
  the damage would reach printed bills. The break test showed exactly that chain: removing the guard failed
  three tests, one of them the customer's copy of the bill.
- **The Android Bluetooth printer would have broken.** A receipt going to a Bluetooth printer is drawn to a
  canvas and read back with `getImageData`, and a picture from another origin taints the canvas so that read
  throws. The apps are a separate origin, so in them the logo resolves to a data URL, which belongs to no
  origin and prints from any path; on the website the address is same-origin and needs nothing. The invoice's
  own "ready to print" signal now waits for the logo to load or to fail, so a bill is never printed early and
  never held back for a logo that is not coming.

The till fetches the logo once during its offline warm-up, so a bill printed with the line down still comes
out with the shop's logo on it.

Verified: 12 tests in `server/test/orgLogo.test.ts`; the full suite at 1378 across 154 files. Four breaks were
tried and each watched to fail -- saving the address over the logo, dropping the cache headers, making the
address ignore which picture it is, and letting the print snapshot store an address. In the browser the
record came down to 0.8 KB with the logo rendering at its true size in the header, both settings screens, the
tax invoice and the thermal receipt, and a canvas read of the receipt logo -- the Bluetooth printer's own
operation -- succeeded untainted. Not verified on real Android or Windows builds, or on a real Bluetooth
printer, neither of which has been rebuilt or is available here.

## “45517.0 is not a date we can read”

A shop uploaded a year of past invoices and got **0 created, 978 rows skipped**, every row refused for the same
reason: the invoice date read `45517.0`.

45517 is not nonsense. It is how Excel stores 13 August 2024. A spreadsheet does not hold a date at all — it
holds a number counting days from the start of 1900, and keeps the fact that the number *is* a date in the
cell's **format**, in `xl/styles.xml`. Our reader never opened that file, so every date-formatted cell came
through as its raw number, and the importer quite correctly said it could not read it.

Two fixes, because there are two ways the number reaches us:

- **The reader now reads the styles.** A number in a date-formatted cell is written out as a proper date, so
  the importer, and the preview the shop sees before importing, both show real dates. This covers the built-in
  formats and a shop's own custom ones such as `dd/mm/yyyy`, and deliberately does not touch a time-only column
  or an ordinary number. Excel's belief that 1900 was a leap year is allowed for, as is the 1904 epoch that old
  Mac workbooks use.
- **The importer now understands a bare day number.** The `.0` on the end is the giveaway that the shop's file
  was not written by Excel but exported by another tool, and such a tool often does not mark the column as a
  date at all — so the styles fix alone would not have saved this particular file. A number in the range a real
  invoice date falls in (1954–2064) is read as one. A lone `2024` is still refused, because that is a mistake
  worth reporting, not a date in 1905.

Two silent faults in the same function were closed while there, both of which corrupted data rather than
refusing it. `2024-13-45` — month thirteen, day forty-five — was passed straight through and stored. And a bare
`12` in a date column became December 2001, `7` became July 2001, `0` became January 2000: a date in the wrong
year is a GST return filed wrong, and the shop would have had no way of knowing. Every date is now checked to
be a real day on the calendar, and anything that cannot be read is reported rather than guessed at. The packed
`20260401` form some accounting exports write is now accepted too.

All the importers — invoices, payments, credit notes, orders, journals, bills, expenses — share this one date
reader, so all of them gain both fixes.

Verified: 13 tests in `shared/xlsxDates.test.ts` and 4 more in `server/test/importInvoices.test.ts`; the full
suite at 1395 across 155 files. The serial arithmetic is checked against nine dates anyone can confirm by
typing them into Excel. Three breaks were tried and each watched to fail: ignoring the cell styles again,
dropping the 1900 leap-year allowance, and treating a time column as a date. End to end, a workbook built to
match the shop's own file — bare day numbers, no date formatting — imported **3 of 3** through the real upload
dialog, dated 2024-08-13, 2025-03-12 and 2025-04-03, with GST correct on each.

## The amounts in the same spreadsheets

Fixing the Excel dates raised an obvious question: the same files put amounts through the same reader. Testing
it against the shapes a real accounting export writes found **four more faults, all silent, all in money
columns**. A date that cannot be read is refused and the shop sees the row. An amount read wrongly is entered,
balanced and filed.

| The cell | Was read as | Means | Where it comes from |
|---|---|---|---|
| `1 250.00` | **1** | 1250 | a space for the thousands separator |
| `(500)` | **+500** | −500 | how Tally and most packages write a negative |
| `500-` | **+500** | −500 | a trailing minus, as some ERPs write one |
| `1.2E3` | **1.2** | 1200 | scientific notation, which Excel falls back on |

The first is the frightening one: a rate of ₹1,250 entered as ₹1, the bill short by 99.9%, nothing said. The
second and third flip a sign, so a return or a credit becomes a charge.

All four now read correctly. The care went into not creating a new fault while fixing these: `1250/-` must
stay positive, because the dash there is part of the rupee mark and not a minus; `2 x 500` must stay 2 rather
than becoming 2500, so a space only closes up when it sits between a digit and exactly three more; and a cell
with no number in it must still answer NaN rather than 0, because that is how the importers tell an empty cell
from a genuine zero. Each of those is its own test.

Reading `(500)` correctly changes what the importers then do with it, which is the point. A negative rate and
a non-positive payment were already refused and reported, so those rows are now shown to the shop instead of
being billed as positives. A negative quantity was quietly becoming 1, and is now reported too — a return
belongs on a credit note, not on a sales invoice.

Verified: 11 tests in `shared/cleanNumber.test.ts` and 2 end-to-end through the importer itself, which check
the amount where it actually lands — on the invoice — rather than only at the reader. The full suite at 1408
across 156 files. Five breaks were tried and each watched to fail, including making the thousands rule greedy
so that `2 x 500` joins up into 2500. A bill written `1 250.00`, `1'250`, `1.25E3` and `1,250/-` four ways now
totals ₹1,250 every time; `(500)`, `(2)` and `500-` create nothing and are reported.

## The outside bug report, 1 January 2027

Twenty issues from an external review of the public site. Seventeen are fixed here. Of the other three, one
cannot be fixed from the code at all and two are flagged below as decisions rather than defects.

The honest summary first: **the two criticals were both real, and the more serious of them was the cookie
consent, not the driver.** The site promised in writing — in its own published Cookie Policy — that analytics
cookies are set only after the visitor agrees, that a banner offers the choice on the first visit, and that a
"Cookie settings" link in the footer can change it later. None of the three existed. Google Analytics and Tag
Manager loaded on the first paint of every visit. A company that publishes a privacy promise and then breaks it
is in a worse position than one that never promised.

### C2 — analytics loaded before anyone was asked

`src/lib/consent.ts` now holds the answer, `analytics.ts` will not load a tag without it, and
`src/components/CookieBanner.tsx` asks, offering exactly the three choices the policy names: accept all, reject
everything non-essential, or choose by category. The banner is drawn for every page rather than only the three
with a marketing footer, because analytics ran on every page. It is deliberately **not** a modal — a visitor who
wants to read the page first should be able to, and trapping someone in a dialog to extract a yes is the pattern
this is supposed to avoid. Rejecting is one click, the same as accepting. The footer's "Cookie settings" link
reopens it, which is the other thing the policy promised.

Refusing also **deletes the `_ga` cookies already on the device**. Visitors who came before this existed are
carrying cookies they were never asked about, and leaving them in place while recording a "no" would be the same
fault in a new coat. The sign-in cookie is never touched.

Verified in a clean browser profile: the banner appears, no analytics request is made before an answer, Reject
stops it and survives a reload, and the footer link reopens it with the categories. On localhost analytics is
off by configuration, so the Accept path is verified by its unit test and again live after deploy.

### C1 — the driver download served our own installer

Confirmed exactly as reported: `/downloads/mfs100-driver` and `/downloads/Corpus360-Fingerprint-Setup.exe` were
2,109,666 bytes with an identical ETag. Somebody uploaded our fingerprint service into the driver slot. Every
check we had passed, because our installer *is* a valid Windows executable — which is all the upload was testing
for.

**I cannot fix the cause:** the real driver is Mantra's file and is not mine to obtain. What I can do is make
the mistake impossible to repeat and stop the wrong file being served meanwhile, and both are done. The upload
now compares the file's SHA-256 against the bridge installer's and refuses a match, whatever it is named — a
rename cannot disguise a hash. And `appsInfo` and `driverFile` make the same comparison **on the way out**, so
the wrong file already sitting in that slot is no longer handed to shops: they are sent to Mantra's download page
instead, which at least works. Four tests, each watched to fail with the guard removed.

**Still needs you:** upload the genuine Mantra driver in Super admin → Configuration → App downloads, then
confirm the checksum differs and run both files on a test PC. Until then thumb attendance cannot be set up by a
shop on its own.

### H1–H6, the high-severity set

- **H1, three different payment gateways.** `/privacy` said Razorpay, the privacy and billing policies said PayU,
  and the content security policy allowed only Cashfree — which is the one actually integrated. All published
  copy now says Cashfree Payments. The two remaining mentions of the old names are in the super admin's own
  screens, labelling historic payment records, and are correct there.
- **H2, two privacy policies and two sets of terms**, dated nine days apart and disagreeing. The set under
  `/policies` is kept: it is the fuller, DPDP-shaped set the payment gateway requires. The short pages' own
  material — what the phone app asks for, location, fingerprints — was moved into it **first**, then `/privacy`
  and `/terms` were made redirects, so old bookmarks and emails still work. The footer and the sign-up line now
  point at the canonical addresses. *This is a judgement call you can reverse in one line if you would rather
  keep the short pages; the reviewed prose is still in `Legal.tsx`, unrouted.*
- **H3, retention: 72 months against 120 days.** Both are now true of different things, which is what the law
  requires. The 60/120-day erasure schedule stands for data we are free to delete; the retention policy now names
  the exception explicitly — GST records kept 72 months from the due date of the annual return, held apart from
  the live service with restricted access and deleted when the period ends. *This aligns the documents with the
  statute they already cite; it is not a substitute for your adviser signing it off.*
- **H4, accounting sold twice.** The pricing page listed "P&L and balance sheet" among what every plan includes,
  while Full accounting — chart of accounts, journals, ledger, trial balance, balance sheet, cash flow — is a
  ₹199 a month add-on. The pricing page was the one that was wrong, and now reads "GSTR-1, GSTR-3B and your
  sales, stock and dues reports".
- **H5, "Billing is annual" while the page sells ₹1,199 a month.** The billing policy now states both cycles and
  says a yearly plan costs less per month. Its add-on examples were invented — extra users and SMS credits are
  not sold — and are replaced with the add-ons that exist. The refund table covered only annual plans, so a
  monthly customer had no stated refund terms at all; there is now a 48-hour first-payment row, and the "no
  refund" line names both cycles.
- **H6, location and fingerprints.** The privacy page said "the app does not read your ... location". The Android
  manifest holds `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION`, and the attendance screen calls
  `getPosition` on every check-in. It was simply false, and there was no mention of fingerprints anywhere
  although templates are stored. Both privacy documents now say what is actually collected: where a check-in was
  taken and how far that is from the shop, the field-sales tracking, and for fingerprints that a template is
  stored rather than an image, encrypted under a key held outside the database, never shared, deleted on request,
  and never taken without recorded consent. This one mattered beyond the website: an app store review reads that
  page against the manifest.

### The mediums and lows

- **M1** A mistyped address returned **200 and the sign-in page**, so a shopkeeper following a stale link thought
  they had been signed out. There is now a real 404 page, the server answers 404, and the page asks not to be
  indexed.
- **M2** Every page declared the home page as its canonical — an instruction to search engines to drop /pricing
  and every policy page. Each page now names itself, in the HTML as served, which is what a crawler reads.
- **M3** Titles and descriptions are now per page, in the same place.
- **M4** Shifts, holidays and leave were marked ADD-ON on the home page while the attendance cost box said they
  were free. The cost box was right: `CORE_FEATURES` contains `attendance`, so they come with every plan, and
  there is no add-on that sells them. The module list was corrected.
- **M5** "A photograph of the device goes here." — a note to ourselves, live on the home page.
- **M6** The demo dialog did not take the keyboard. Focus now moves in, is trapped while it is open, `aria-modal`
  is set, and focus returns to the button that opened it.
- **L1** The Product menu pointed at `/#platform`; no element has that id. It points at `#features`, which exists.
- **L2** The Monthly/Yearly buttons showed which was chosen only by colour. They carry `aria-pressed`.
- **L3** Fifteen links were under 24px tall on a 375px screen, some as small as 16px. Now **none** are: standalone
  controls get 44px, and links inside a sentence get the 24px of WCAG 2.5.8 without breaking the line they sit in.
- **L4** The front page preloaded `/img/hero-480.webp` on every visit for a hero that no longer shows a photo —
  wasted bandwidth on a phone and a console warning on every load. Removed. The 401 from `/api/auth/me` is the
  browser logging a signed-out visitor's expected answer and is left alone.
- **L5** The list headed "every module" omitted Microfinance and HR & people, both of which are sold. Added, and
  a test now fails if a module is sold that the home page does not mention.
- **L6** Downloads saved as `CorpusLite…`; they now save under the product's name. The build keeps its own name;
  only what the browser saves changed.

### What is now checked rather than trusted

These were all one sentence in one file disagreeing with a fact kept in another, which is how they rotted
unnoticed between releases. Five new checks in `src/siteCopy.test.ts` fail if any of them comes back: a gateway
we do not use named in published copy, a core feature marked as an add-on, an add-on's reports sold inside every
plan, a module sold but missing from the "every module" list, or placeholder copy shipped. Plus
`src/lib/consent.test.ts` (8), `server/test/pageMeta.test.ts` (13) and `server/test/driverNotBridge.test.ts` (4).
Every one of them was run against a deliberately broken version first and watched to fail.

#### Where the banner is allowed to appear

The first version of the banner was fixed to the bottom at a very high z-index, and CI caught what that meant:
it painted **over the welcome dialog's own button**, so a shop signing in for the first time could not dismiss
the dialog, and over the sticky action bars inside the app — "Issue & record payment", the POS total. Eight of
the eleven end-to-end journeys failed. That was not a test problem; it was the banner taking a strip of screen
that belonged to something else.

Three things changed. It sits below every dialog now, so a modal owns the screen while it is up. It reserves
exactly its own height at the foot of the page, measured as it is drawn, so nothing is hidden behind it. And it
is not shown inside the signed-in app at all: every route into the app passes through a public page where the
question is asked, and where it has not been answered the answer counts as no — so nothing is set, and nothing
is lost by not asking again over someone's till.

All eleven journeys pass, and the deep sweep of 51 shop screens and 7 console screens reports no problems.

## The WhatsApp sign-in code that never arrives

You asked me to test whether the OTP actually reaches a handset on WhatsApp. **I cannot**: I have no WhatsApp
number to receive it on, and the super-admin password was changed, so I cannot read the API-call log either. I
will not report a test I did not run. What I could do was read the path end to end and check the live
configuration, and that turned up two real faults — one of which is a very good candidate for what you are
seeing.

**The channel is on and configured.** `/api/auth/otp` on the live site answers `sms: true, whatsapp: true`, and
the server only says that once MSG91 has an auth key and either an approved template with a sender number or a
widget id. So the feature is switched on; this is not a case of it never having been enabled.

**Fault one — we said "Sent on WhatsApp" when we did not know that.** In widget mode, MSG91 decides which
channel goes first. If the widget's first channel is SMS, nothing goes out on WhatsApp until a second call
names that channel — and that second call's failure was caught and thrown away:
`await widgetRetryOtp(reqId, retry).catch(() => {})`. The screen then said "Sent on WhatsApp" regardless. So a
person could press WhatsApp, be sent an SMS or nothing, and be told neither. The failure is now recorded in the
server log and the person is told plainly to check their SMS as well. It is still not treated as an error,
because the code genuinely is out on some channel and the same request id verifies it either way — that part of
the original reasoning was right.

**Fault two — there was no way to change channel.** Once a code had been sent, the only buttons were "Resend
code", which sent it the same way again, and "Use email instead". Someone whose WhatsApp code never arrives
could only keep resending on the channel that is not working. There is now a **"Send it by SMS instead"** button
(and the reverse), which is the first thing to try when a code does not turn up.

**One thing to know that is not a bug.** MSG91 returning success means it *accepted* the message, not that it
was delivered. A template not approved for the recipient's language, a number not on WhatsApp, or a message
sitting undelivered all look identical to us. There is no MSG91 delivery-receipt webhook wired up, so nothing in
the system can currently tell you a code was accepted but never arrived.

**What will actually answer your question, and only you can do it:**

1. Ask for a WhatsApp code on a number that is on a login, then open **Super admin → Logs → API calls**. That
   shows the exact request and MSG91's reply. If MSG91 refused it, the reason is there in its own words.
2. Check in the MSG91 console whether the sign-in template is **approved** for the language being sent, and
   whether the sender number is live. An unapproved template is accepted by the API and then silently dropped.
3. If the widget's first channel is SMS, set the retry channel to WhatsApp in **Super admin → WhatsApp**, or
   switch the OTP mode to `template`, which sends our own code on the approved template and does not depend on
   the widget's channel order at all.

If you tell me what the API-call log says, I can take it from there.

## Delivery receipts: knowing whether a text arrived

The gap the bug-report work ended on was this: MSG91 answering `success` means it *accepted* a message, not that
anyone received it. A template not approved for the recipient's language, a number that is not on WhatsApp and a
handset switched off for a fortnight all looked identical from our side, so "the code never came" could not be
answered with anything but a shrug. Super admin → Logs already promised to answer "did the customer get the
code?" in its own description. It could not.

**Every text is now recorded when it goes out**, on both channels and for every purpose — sign-in codes on SMS
and on WhatsApp, bill messages, attendance alerts, payment confirmations. Each row starts at *accepted*. A
delivery report from MSG91 moves it to *delivered*, *read* or *failed*. The rows that never move are the whole
point: **Super admin → Logs → Texts sent**, filter "Never confirmed".

### What MSG91 does not tell anybody

MSG91 publishes its send APIs and its pull-style log APIs. It publishes **nothing** about the delivery-report
callback — not the payload, not the field names, not a signature scheme. Its documentation page for delivery
reports answers 404. So two decisions were made deliberately rather than guessed at:

- **The reader does not trust a field name.** It looks for the reference under `requestId`, `request_id`,
  `reqId`, `messageId`, `msgId` and `id`, the number under seven more, the status under six, and it searches
  nested objects, because some providers wrap the report in `data` or `report`. JSON, form posts, a form field
  that itself contains JSON, and a batch of reports in one request are all read.
- **Anything it cannot read is kept, counted and shown.** An unrecognised status becomes *unknown*, never
  *delivered*; an unreadable report is stored whole and appears in the log as "a report matching nothing we
  sent". Guessing a field name and silently dropping every report would have been worse than building nothing,
  because it would have looked like it worked.

**Authentication is a secret in the URL**, which is what is left when a provider signs nothing. Meta's webhook
verifies an HMAC and Cashfree's verifies its own signature; MSG91 offers neither. Set `MSG91_WEBHOOK_TOKEN` to a
long random string and the callback lives at `/api/webhooks/msg91/<that string>`. The token is compared in
constant time and never logged. Until it is set the route answers 404, sends are still recorded, and the screen
says plainly that nothing can be confirmed — so a column of "accepted, not confirmed" reads as the configuration
gap it is, rather than as a delivery disaster.

A repeated "accepted" from the provider is explicitly **not** confirmation, and a late one cannot undo a delivery
already recorded. Both are tested, because either would put the original fault back in a new coat.

### What still needs doing, and by whom

Setting `MSG91_WEBHOOK_TOKEN` on the droplet and pasting the URL into the MSG91 console is yours — I have no
access to either. **I have not seen a real MSG91 delivery report**, because none can arrive until that is done.
The reader is built to survive a payload I have not seen and to keep what it does not understand; the first real
report will show in the log, and if its shape defeats the reader it will show up as "reported, not understood"
with the raw payload stored, which is the evidence for a one-line fix. That is the honest state of it: the
plumbing is tested, the provider's end is not, and no test here was run against MSG91 itself.

### Getting the callback address into MSG91 without leaking it

The first token was set up the obvious way — generated over SSH, printed to the terminal to be read, pasted into
the provider's console. It was leaked in a screenshot of that terminal within the hour, and had to be rotated.
That is not carelessness so much as a badly shaped task: the only way to obtain the address was to display it.

So the address now lives on **Super admin → Logs → Texts sent**, masked, with **Copy** and **Show**. Copy puts it
on the clipboard without ever rendering it, so the screen stays safe to photograph. It is fetched only when one
of those buttons is pressed, never as part of the page's ordinary data, so it cannot be picked out of a cached
response, a saved HAR file or a screenshot of the browser's network tab — there is a test that fails if it ever
rides along in the page again.

It remains a credential: MSG91 signs nothing, so that URL is the only thing distinguishing a real delivery report
from a fabricated one, and anyone holding it can make this log claim a message was delivered when it was not. The
card says exactly that, next to the buttons, where it is read at the moment it matters.

## The invoice number that did not come through

A tester imported a sales register, then a payments file, and got **0 created, 967 rows could not be imported** —
every row reading `No invoice numbered "INV-000013"`. The invoices had imported cleanly. Only their numbers had
not.

**Cause.** `#` is how half the world writes "number" in a column heading, and the matcher threw it away with the
rest of the punctuation: `Invoice #` normalised to `invoice`, which matches none of the invoice-number synonyms.
So the column was never mapped, every bill was given an invented `IMPORT/…` number, and a payments file naming
the real numbers could not match one of them. **Our own invoice export heads that column `Invoice #`**, so
exporting from Corpus360 and importing again lost every number — the round trip was broken against itself.
`Inv #`, `Bill #` and `Document Number` failed the same way.

**But the synonym gap was only the trigger.** The real fault was that losing the numbers was *silent*: the import
reported success, and the warning it printed — "They keep their own numbers" — was untrue in exactly the case
where it mattered. The number is the thread tying a bill to its payments, its customer's records and the GST
return, so replacing it is the most consequential thing this importer can do, and it was doing it without
saying so. Three changes:

- **`#` is read as the word it stands for**, which fixes the whole class at once rather than one synonym at a
  time. `Document Number` was added to the list as well.
- **The mapping step warns before anything is written**, naming what will break next: "a payments or credit-note
  file that names the real numbers will not find any of them." It does not block the import — plenty of shops
  genuinely keep no numbering — but it costs one click to fix there, against a re-import afterwards.
- **The two honest warnings afterwards.** An import that had to invent every number says so first, instead of
  claiming the numbers were kept. And a payments import that matched nothing now looks for bills carrying
  `IMPORT/…` numbers and, finding them, explains in one line what happened and what to do — rather than leaving
  someone to compare two spreadsheets by eye, 967 identical errors apart.

Each guard was broken deliberately and watched to fail before it was trusted, including the original bug.

**For the shop already in this state:** those bills are on the books with `IMPORT/…` numbers. Delete them, import
the invoice file again with the number column picked, then import the payments. The payments import now says
this itself when it sees the situation.

### Taking a bad import back out

Writing the recovery instructions for the tester turned up a worse problem: they could not be followed. An
**issued invoice cannot be deleted** — `server/src/routes/shop/sales.ts` refuses anything but a draft, because an
issued bill is part of the GST record. Imports are created as issued. So "delete those bills and import them
again", which is the only way out of a renumbered import, was advice the product could not honour, and a shop
with 967 of them was simply stuck. The invoice list has multi-select but no delete in its bulk bar, so even one
at a time was not possible.

**Accounting → Tally & Import** now carries a card — visible only while such bills exist — offering to remove
them. Its scope is drawn as narrowly as it goes: only bills this importer created (`source = 'import'`) **and**
carrying a number this importer invented (`IMPORT/…`). A bill the shop typed, one from the till, and one
imported with its own real number are all outside that scope and cannot be touched, whatever is typed in the
box. Removal needs the word *delete* typed, and anything with a payment, credit note, licence or loyalty entry
against it is kept and counted — those are records in their own right, and a wrong invoice number is not worth
unpicking them for. The card says how many were kept and why.

Verified end to end in a browser: the card is absent on a clean shop, appears after a number-less import, stays
disabled until *delete* is typed exactly, removes the bills, and disappears again. Scope, confirmation and the
payment hold-back were each broken deliberately and watched to fail.

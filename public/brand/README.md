# Corpus360 Lite brand files

Everything here is drawn from one master: `brand/corpus360-logo-master.png` at the repository root — the
Corpus360 logo at 1024px with a transparent page behind it, and the logo's own white kept inside the C so it
reads correctly on white pages and on the navy rail alike.

To rebuild every icon and brand file after the artwork changes, replace that master and run:

    node scripts/build-brand.mjs

That writes the favicons and `favicon.ico`, the web-app and phone icons, the Apple touch icon, the Android
launcher icons, the desktop app icon, the copies the app itself loads (`corpus360-logo.webp` and `.png`), the
SVG wrappers and the lockup. Nothing redraws the mark by hand: every size is the same picture.

| File | Where it is used |
| --- | --- |
| `corpus360-logo.webp` | the mark in the app — sidebar, sign-in, landing page, the 3D hero |
| `corpus360-logo.png` | the same picture as PNG, for anything that cannot take WebP |
| `corpus360-c.svg`, `corpus360-mark.svg` | the mark where an SVG is asked for |
| `corpus360-wordmark.svg` | the word "corpus360" as outlines — a committed outline, not generated |
| `corpus360-lockup.svg` | mark and wordmark side by side |

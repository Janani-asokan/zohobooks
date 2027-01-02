// Applies the saved theme before first paint (avoids a light flash in dark mode).
try {
  // Light by default; dark (or following the device) only when the viewer chooses it.
  var t = localStorage.getItem('ledgerly.theme') || 'light';
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  var l = localStorage.getItem('ledgerly.lang');
  if (l) document.documentElement.lang = l;
} catch (e) {}

// The front page used to preload a hero photograph here. The hero was redesigned and no longer shows one, so
// the preload was fetching /img/hero-480.webp on every visit for nothing — wasted bandwidth on a phone, and a
// console warning on every load. Removed. If a hero image comes back, preload it here again.

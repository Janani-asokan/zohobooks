/**
 * The screens that appear inside the 3D scene, painted into 2D canvases and used as textures.
 *
 * The brief asked that the floating dashboard "look like an actual software product, not random decorative
 * rectangles". Drawing the real thing into a canvas is how that is done without shipping a screenshot: it is
 * a tenth of the bytes of a PNG, it stays crisp at any size because it is painted at the size the scene needs,
 * it recolours itself from the brand tokens instead of baking yesterday's palette into an image, and it costs
 * one paint at start-up rather than a download.
 *
 * Every figure here is the sample data already shown on the marketing page, so the 3D scene and the flat
 * dashboard preview further down the page tell the same story.
 */

const NAVY = '#162b4d';
const NAVY_DEEP = '#101f3a';
const INK = '#1e293b';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const EMERALD = '#15966a';
const EMERALD_LIT = '#34c48f';
const ORANGE = '#f97316';
const LIME = '#7ed957';
const AMBER = '#b45309';
const RED = '#b91c1c';

type Ctx = CanvasRenderingContext2D;

const px = (n: number, s: number) => n * s;

function rounded(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function fillRound(c: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string) {
  rounded(c, x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
}

function text(c: Ctx, s: string, x: number, y: number, size: number, colour: string, weight = 400) {
  c.font = `${weight} ${size}px Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  c.fillStyle = colour;
  c.textBaseline = 'middle';
  c.fillText(s, x, y);
}

/** The window chrome every panel sits in: title bar, three dots, a hairline under it. */
function chrome(c: Ctx, w: number, title: string, s: number, dark: boolean) {
  const barH = px(34, s);
  c.fillStyle = dark ? NAVY_DEEP : '#f8fafc';
  c.fillRect(0, 0, w, barH);
  const dots = [dark ? '#2d4668' : '#cbd5e1', dark ? '#2d4668' : '#cbd5e1', dark ? '#2d4668' : '#cbd5e1'];
  dots.forEach((d, i) => {
    c.beginPath();
    c.arc(px(16 + i * 13, s), barH / 2, px(4, s), 0, Math.PI * 2);
    c.fillStyle = d;
    c.fill();
  });
  text(c, title, px(62, s), barH / 2, px(11, s), dark ? '#94a3b8' : MUTED, 500);
  c.fillStyle = dark ? 'rgba(255,255,255,.08)' : LINE;
  c.fillRect(0, barH - px(1, s), w, px(1, s));
}

function canvas(w: number, h: number): { el: HTMLCanvasElement; c: Ctx } {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  const c = el.getContext('2d')!;
  return { el, c };
}

/* ========================================================================
   The main dashboard: KPI strip, a sales curve, a transactions list.
   ======================================================================== */
export function paintDashboard(scale = 1): HTMLCanvasElement {
  const W = 1024 * scale;
  const H = 640 * scale;
  const s = scale * (W / 1024 / scale);
  const { el, c } = canvas(W, H);

  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, W, H);
  chrome(c, W, 'Dashboard · Sunrise Traders', s * 1.9, false);

  const pad = px(26, s * 1.9);
  let y = px(56, s * 1.9);

  // KPI strip
  const kpis: Array<[string, string, string, string]> = [
    ['Total sales (month)', '₹12,84,560', '▲ 18%', EMERALD],
    ['Revenue collected', '₹10,92,300', '▲ 11%', EMERALD],
    ['Invoices', '1,482', '▲ 9%', EMERALD],
    ['Stock value', '₹6,42,300', '23 low', AMBER],
  ];
  const kw = (W - pad * 2 - px(12, s * 1.9) * 3) / 4;
  kpis.forEach(([label, value, delta, dc], i) => {
    const x = pad + i * (kw + px(12, s * 1.9));
    fillRound(c, x, y, kw, px(74, s * 1.9), px(10, s * 1.9), '#f8fafc');
    c.strokeStyle = LINE;
    c.lineWidth = px(1, s * 1.9);
    rounded(c, x, y, kw, px(74, s * 1.9), px(10, s * 1.9));
    c.stroke();
    text(c, label, x + px(14, s * 1.9), y + px(20, s * 1.9), px(11, s * 1.9), MUTED, 500);
    text(c, value, x + px(14, s * 1.9), y + px(42, s * 1.9), px(19, s * 1.9), INK, 700);
    text(c, delta, x + px(14, s * 1.9), y + px(60, s * 1.9), px(10.5, s * 1.9), dc, 600);
  });

  y += px(90, s * 1.9);

  // Sales curve
  const chartW = (W - pad * 2) * 0.58;
  const chartH = H - y - pad;
  fillRound(c, pad, y, chartW, chartH, px(12, s * 1.9), '#ffffff');
  c.strokeStyle = LINE;
  c.lineWidth = px(1, s * 1.9);
  rounded(c, pad, y, chartW, chartH, px(12, s * 1.9));
  c.stroke();
  text(c, 'Sales analytics', pad + px(16, s * 1.9), y + px(22, s * 1.9), px(13, s * 1.9), INK, 700);
  text(c, 'Last 12 months', pad + px(126, s * 1.9), y + px(22, s * 1.9), px(10.5, s * 1.9), MUTED, 500);

  const gx = pad + px(16, s * 1.9);
  const gy = y + px(44, s * 1.9);
  const gw = chartW - px(32, s * 1.9);
  const gh = chartH - px(64, s * 1.9);
  c.strokeStyle = '#eef2f7';
  for (let i = 0; i <= 4; i++) {
    const ly = gy + (gh / 4) * i;
    c.beginPath();
    c.moveTo(gx, ly);
    c.lineTo(gx + gw, ly);
    c.stroke();
  }

  const sales = [0.2, 0.26, 0.31, 0.28, 0.43, 0.4, 0.52, 0.5, 0.64, 0.61, 0.76, 0.82];
  const buys = [0.12, 0.15, 0.17, 0.16, 0.24, 0.22, 0.3, 0.29, 0.37, 0.35, 0.42, 0.46];
  const at = (v: number, i: number) => [gx + (gw / (sales.length - 1)) * i, gy + gh - gh * v] as const;

  // Filled area under the sales line
  const grad = c.createLinearGradient(0, gy, 0, gy + gh);
  grad.addColorStop(0, 'rgba(21,150,106,.22)');
  grad.addColorStop(1, 'rgba(21,150,106,0)');
  c.beginPath();
  c.moveTo(gx, gy + gh);
  sales.forEach((v, i) => c.lineTo(...at(v, i)));
  c.lineTo(gx + gw, gy + gh);
  c.closePath();
  c.fillStyle = grad;
  c.fill();

  const line = (vals: number[], colour: string, width: number) => {
    c.beginPath();
    vals.forEach((v, i) => (i ? c.lineTo(...at(v, i)) : c.moveTo(...at(v, i))));
    c.strokeStyle = colour;
    c.lineWidth = px(width, s * 1.9);
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.stroke();
  };
  line(buys, '#cbd5e1', 2);
  line(sales, EMERALD, 2.6);
  sales.forEach((v, i) => {
    if (i !== sales.length - 1) return;
    const [cx, cy] = at(v, i);
    c.beginPath();
    c.arc(cx, cy, px(5, s * 1.9), 0, Math.PI * 2);
    c.fillStyle = EMERALD;
    c.fill();
    c.beginPath();
    c.arc(cx, cy, px(9, s * 1.9), 0, Math.PI * 2);
    c.strokeStyle = 'rgba(21,150,106,.3)';
    c.lineWidth = px(2, s * 1.9);
    c.stroke();
  });

  // Transactions
  const tx = pad + chartW + px(16, s * 1.9);
  const tw = W - tx - pad;
  fillRound(c, tx, y, tw, chartH, px(12, s * 1.9), '#ffffff');
  c.strokeStyle = LINE;
  rounded(c, tx, y, tw, chartH, px(12, s * 1.9));
  c.stroke();
  text(c, 'Recent transactions', tx + px(16, s * 1.9), y + px(22, s * 1.9), px(13, s * 1.9), INK, 700);
  const rows: Array<[string, string, string, string]> = [
    ['INV-0214', 'Nila Textiles', '₹9,019.50', EMERALD],
    ['INV-0213', 'Walk-in', '₹1,360', EMERALD],
    ['PUR-0088', 'Sharma Traders', '₹68,880', AMBER],
    ['INV-0212', 'BrightPath', '₹6,489', RED],
    ['INV-0211', 'Table 3', '₹840', EMERALD],
  ];
  rows.forEach(([n, who, amt, dot], i) => {
    const ry = y + px(50, s * 1.9) + i * px(38, s * 1.9);
    if (i) {
      c.strokeStyle = '#f1f5f9';
      c.beginPath();
      c.moveTo(tx + px(14, s * 1.9), ry - px(10, s * 1.9));
      c.lineTo(tx + tw - px(14, s * 1.9), ry - px(10, s * 1.9));
      c.stroke();
    }
    c.beginPath();
    c.arc(tx + px(22, s * 1.9), ry + px(8, s * 1.9), px(3.5, s * 1.9), 0, Math.PI * 2);
    c.fillStyle = dot;
    c.fill();
    text(c, n, tx + px(34, s * 1.9), ry + px(3, s * 1.9), px(11.5, s * 1.9), INK, 600);
    text(c, who, tx + px(34, s * 1.9), ry + px(18, s * 1.9), px(10, s * 1.9), MUTED, 400);
    c.textAlign = 'right';
    text(c, amt, tx + tw - px(14, s * 1.9), ry + px(10, s * 1.9), px(11.5, s * 1.9), INK, 700);
    c.textAlign = 'left';
  });

  return el;
}

/* ========================================================================
   The small panels that orbit the dashboard. Each is a different module, so
   the scene says what the product does rather than repeating one shape.
   ======================================================================== */

/** A GST invoice, mid-issue. */
export function paintInvoice(): HTMLCanvasElement {
  const W = 420;
  const H = 520;
  const s = 1.25;
  const { el, c } = canvas(W, H);
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, W, H);
  chrome(c, W, 'Tax invoice', s, false);

  text(c, 'INV-2026-0214', px(18, s), px(62, s), px(15, s), INK, 700);
  text(c, 'Nila Textiles · 33AABCA1234F1Z5', px(18, s), px(82, s), px(10, s), MUTED);
  fillRound(c, W - px(86, s), px(52, s), px(68, s), px(22, s), px(11, s), '#e6f4ea');
  c.textAlign = 'center';
  text(c, 'PAID', W - px(52, s), px(63, s), px(10, s), '#1e7b4f', 700);
  c.textAlign = 'left';

  const items: Array<[string, string, string]> = [
    ['Cotton shirting', '12 m', '₹3,480'],
    ['Linen blend', '8 m', '₹2,960'],
    ['Silk lining', '5 m', '₹2,150'],
  ];
  let y = px(108, s);
  c.fillStyle = '#f8fafc';
  c.fillRect(px(14, s), y, W - px(28, s), px(24, s));
  text(c, 'Item', px(22, s), y + px(12, s), px(9.5, s), MUTED, 600);
  c.textAlign = 'right';
  text(c, 'Amount', W - px(22, s), y + px(12, s), px(9.5, s), MUTED, 600);
  c.textAlign = 'left';
  y += px(24, s);
  items.forEach(([n, q, a]) => {
    text(c, n, px(22, s), y + px(16, s), px(11, s), INK, 500);
    text(c, q, px(22, s), y + px(30, s), px(9.5, s), MUTED);
    c.textAlign = 'right';
    text(c, a, W - px(22, s), y + px(22, s), px(11.5, s), INK, 600);
    c.textAlign = 'left';
    y += px(42, s);
    c.strokeStyle = '#f1f5f9';
    c.beginPath();
    c.moveTo(px(18, s), y);
    c.lineTo(W - px(18, s), y);
    c.stroke();
  });

  y += px(14, s);
  const totals: Array<[string, string, boolean]> = [
    ['Taxable value', '₹8,590.00', false],
    ['CGST 2.5%', '₹214.75', false],
    ['SGST 2.5%', '₹214.75', false],
    ['Total', '₹9,019.50', true],
  ];
  totals.forEach(([l, v, big]) => {
    text(c, l, px(22, s), y + px(10, s), px(big ? 12 : 10.5, s), big ? INK : MUTED, big ? 700 : 400);
    c.textAlign = 'right';
    text(c, v, W - px(22, s), y + px(10, s), px(big ? 14 : 10.5, s), big ? EMERALD : INK, big ? 700 : 500);
    c.textAlign = 'left';
    y += px(big ? 30 : 22, s);
  });

  fillRound(c, px(18, s), H - px(52, s), W - px(36, s), px(34, s), px(8, s), EMERALD);
  c.textAlign = 'center';
  text(c, 'Share on WhatsApp  ·  UPI QR', W / 2, H - px(35, s), px(11.5, s), '#ffffff', 600);
  c.textAlign = 'left';
  return el;
}

/** Stock on hand, with one line running low. */
export function paintStock(): HTMLCanvasElement {
  const W = 420;
  const H = 400;
  const s = 1.25;
  const { el, c } = canvas(W, H);
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, W, H);
  chrome(c, W, 'Stock · Main godown', s, false);

  const rows: Array<[string, number, string]> = [
    ['Rice & grains', 82, '412 kg'],
    ['Oil & ghee', 34, '88 L'],
    ['Pulses', 61, '240 kg'],
    ['Beverages', 18, '36 cases'],
    ['Spices', 73, '154 kg'],
  ];
  let y = px(58, s);
  rows.forEach(([n, v, qty]) => {
    text(c, n, px(20, s), y + px(8, s), px(11.5, s), INK, 500);
    c.textAlign = 'right';
    text(c, qty, W - px(20, s), y + px(8, s), px(10, s), MUTED);
    c.textAlign = 'left';
    const bx = px(20, s);
    const bw = W - px(40, s);
    fillRound(c, bx, y + px(20, s), bw, px(7, s), px(4, s), '#eef2f7');
    fillRound(c, bx, y + px(20, s), (bw * v) / 100, px(7, s), px(4, s), v < 25 ? AMBER : EMERALD_LIT);
    y += px(48, s);
  });

  fillRound(c, px(16, s), H - px(56, s), W - px(32, s), px(40, s), px(9, s), '#fff7ed');
  c.beginPath();
  c.arc(px(36, s), H - px(36, s), px(5, s), 0, Math.PI * 2);
  c.fillStyle = ORANGE;
  c.fill();
  text(c, '1 line below reorder level', px(50, s), H - px(40, s), px(11, s), '#9a3412', 600);
  text(c, 'Beverages · order 40 cases', px(50, s), H - px(26, s), px(9.5, s), '#b45309');
  return el;
}

/** The attendance register for today, the module the biometric work feeds. */
export function paintAttendance(): HTMLCanvasElement {
  const W = 420;
  const H = 400;
  const s = 1.25;
  const { el, c } = canvas(W, H);
  c.fillStyle = NAVY;
  c.fillRect(0, 0, W, H);
  chrome(c, W, 'Attendance · Today', s, true);

  const tiles: Array<[string, string, string]> = [['18', 'Present', EMERALD_LIT], ['2', 'Late', '#fbbf24'], ['1', 'Absent', '#f87171']];
  const tw = (W - px(40, s) - px(10, s) * 2) / 3;
  tiles.forEach(([v, l, colour], i) => {
    const x = px(20, s) + i * (tw + px(10, s));
    fillRound(c, x, px(52, s), tw, px(58, s), px(9, s), 'rgba(255,255,255,.06)');
    c.textAlign = 'center';
    text(c, v, x + tw / 2, px(74, s), px(20, s), colour, 700);
    text(c, l, x + tw / 2, px(95, s), px(10, s), '#94a3b8', 500);
    c.textAlign = 'left';
  });

  const people: Array<[string, string, string]> = [
    ['Priya S', 'In 09:02', EMERALD_LIT],
    ['Rahul K', 'In 09:11', EMERALD_LIT],
    ['Vignesh R', 'Late 09:28', '#fbbf24'],
    ['Anitha M', 'Absent', '#f87171'],
  ];
  let y = px(128, s);
  people.forEach(([n, st, colour]) => {
    c.beginPath();
    c.arc(px(30, s), y + px(12, s), px(9, s), 0, Math.PI * 2);
    c.fillStyle = 'rgba(255,255,255,.1)';
    c.fill();
    text(c, n, px(48, s), y + px(12, s), px(11.5, s), '#e2e8f0', 500);
    c.textAlign = 'right';
    text(c, st, W - px(22, s), y + px(12, s), px(10.5, s), colour, 600);
    c.textAlign = 'left';
    y += px(34, s);
  });

  // The thumb that opens it all: a few ridges, enough to read as a fingerprint
  const fx = W / 2;
  const fy = H - px(58, s);
  c.strokeStyle = 'rgba(126,217,87,.55)';
  c.lineWidth = px(2, s);
  for (let i = 1; i <= 4; i++) {
    c.beginPath();
    c.arc(fx, fy, px(i * 7, s), Math.PI * 1.15, Math.PI * 1.85);
    c.stroke();
  }
  c.textAlign = 'center';
  text(c, 'Thumb to punch in', fx, H - px(18, s), px(10, s), LIME, 600);
  c.textAlign = 'left';
  return el;
}

/** GSTR-1 and 3B, ready to file: the compliance panel. */
export function paintReturns(): HTMLCanvasElement {
  const W = 420;
  const H = 300;
  const s = 1.25;
  const { el, c } = canvas(W, H);
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, W, H);
  chrome(c, W, 'GST returns', s, false);

  const bars = [0.55, 0.72, 0.48, 0.86, 0.64, 0.93];
  const bx = px(24, s);
  const bw = W - px(48, s);
  const bh = px(96, s);
  const by = px(60, s);
  const gap = px(10, s);
  const each = (bw - gap * (bars.length - 1)) / bars.length;
  bars.forEach((v, i) => {
    const x = bx + i * (each + gap);
    fillRound(c, x, by, each, bh, px(5, s), '#eef2f7');
    fillRound(c, x, by + bh - bh * v, each, bh * v, px(5, s), i === bars.length - 1 ? EMERALD : '#a7d9c4');
  });
  text(c, 'Output tax by month', bx, px(48, s), px(11, s), MUTED, 600);

  const chips: Array<[string, string, string]> = [['GSTR-1', 'Ready', '#e6f4ea'], ['GSTR-3B', 'Ready', '#e6f4ea'], ['B2B', '184', '#f1f5f9']];
  let x = bx;
  chips.forEach(([l, v, bg]) => {
    const w = px(l.length * 7 + v.length * 7 + 34, s);
    fillRound(c, x, H - px(48, s), w, px(30, s), px(15, s), bg);
    text(c, l, x + px(14, s), H - px(33, s), px(10.5, s), INK, 600);
    c.textAlign = 'right';
    text(c, v, x + w - px(14, s), H - px(33, s), px(10.5, s), bg === '#e6f4ea' ? '#1e7b4f' : MUTED, 700);
    c.textAlign = 'left';
    x += w + px(8, s);
  });
  return el;
}

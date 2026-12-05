import { useState } from 'react';
import { CheckCircle2, ClipboardCopy, Fingerprint, Loader2, XCircle } from 'lucide-react';
import '@/styles/kiosk.css';

/**
 * Scanner check: run on the Windows PC with the Mantra scanner plugged in. It asks the Mantra software installed on
 * that PC (the non-Aadhaar client service, and the Aadhaar RD Service) what it can do: device info, a capture, the
 * quality, and whether two captures of the same finger match. Nothing is sent to our server, and the report never
 * contains fingerprint data (only sizes, codes and yes/no).
 */
type Line = { ok: boolean | null; text: string };
const CLIENT_BASES = ['http://localhost:8004/mfs100/', 'https://localhost:8003/mfs100/', 'http://127.0.0.1:8004/mfs100/', 'http://localhost:8005/mfs100/'];
const RD_PORTS = [11100, 11101, 11102, 11103, 11104, 11105];

async function j(url: string, init: RequestInit = {}, ms = 8000) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  const t = await r.text();
  try { return { status: r.status, body: JSON.parse(t) as Record<string, any> }; } catch { return { status: r.status, body: null as Record<string, any> | null, text: t }; }
}
const post = (url: string, body: object, ms?: number) => j(url, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) }, ms);
const pick = (o: Record<string, any> | null, ...k: string[]) => { for (const x of k) if (o && o[x] !== undefined) return o[x]; return undefined; };

export default function ScannerCheck() {
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState('');
  const add = (l: Line) => setLines((x) => [...x, l]);

  const run = async () => {
    setBusy(true); setLines([]);
    add({ ok: null, text: `Browser: ${navigator.userAgent.replace(/\s+/g, ' ')}` });
    // 1. Mantra client service (general fingerprint SDK, not Aadhaar).
    let base = '';
    for (const b of CLIENT_BASES) {
      try {
        let r = await j(b + 'info', {}, 4000);
        if (!r.body) r = await post(b + 'info', {}, 4000);
        const info = pick(r.body, 'DeviceInfo', 'deviceInfo') ?? r.body;
        add({ ok: true, text: `Client service found at ${b} · ErrorCode ${pick(r.body, 'ErrorCode') ?? '?'} · ${pick(r.body, 'ErrorDescription') ?? ''} · Make ${pick(info, 'Make', 'make') ?? '?'} · Model ${pick(info, 'Model', 'model') ?? '?'} · Serial ${pick(info, 'SerialNo', 'SerialNumber') ? 'present' : 'none'}` });
        base = b; break;
      } catch { add({ ok: false, text: `No client service at ${b}` }); }
    }
    // 2. Capture twice (same finger) and once (another finger), then try matching.
    if (base) {
      const cap = async (label: string) => {
        setPrompt(label);
        try {
          const r = await post(base + 'capture', { Quality: 60, TimeOut: 15 }, 25000);
          const b = r.body ?? {};
          const iso = pick(b, 'IsoTemplate', 'isoTemplate') as string | undefined;
          add({ ok: String(pick(b, 'ErrorCode')) === '0' && !!iso, text: `Capture (${label}): ErrorCode ${pick(b, 'ErrorCode')} ${pick(b, 'ErrorDescription') ?? ''} · Quality ${pick(b, 'Quality') ?? '?'} · NFIQ ${pick(b, 'Nfiq', 'NFIQ') ?? '?'} · ISO template ${iso ? `${iso.length} chars` : 'none'} · ANSI ${pick(b, 'AnsiTemplate') ? 'yes' : 'no'} · image ${pick(b, 'BitmapData') ? 'yes' : 'no'}` });
          return iso;
        } catch (e) { add({ ok: false, text: `Capture (${label}) failed: ${(e as Error).message}` }); return undefined; }
      };
      const a = await cap('place your RIGHT THUMB on the scanner');
      const a2 = await cap('lift it, then place the SAME RIGHT THUMB again');
      const c = await cap('now place a DIFFERENT finger (left thumb)');
      setPrompt('');
      const tryMatch = async (p: string, g: string, label: string) => {
        for (const bio of ['FMR', 'ISO']) {
          const ep = 'verify';
          try {
            const r = await post(base + ep, { ProbTemplate: p, GalleryTemplate: g, BioType: bio }, 8000);
            add({ ok: r.body ? String(pick(r.body, 'ErrorCode')) === '0' : false, text: `Match ${label} via /${ep} (${bio}): ErrorCode ${pick(r.body, 'ErrorCode')} ${pick(r.body, 'ErrorDescription') ?? ''} · Status ${pick(r.body, 'Status') ?? '?'} · Score ${pick(r.body, 'Score', 'MatchScore') ?? '?'}` });
          } catch (e) { add({ ok: false, text: `Match ${label} via /${ep}: ${(e as Error).message}` }); }
        }
      };
      if (a && a2) await tryMatch(a2, a, 'same thumb (should be TRUE)');
      if (a && c) await tryMatch(c, a, 'different finger (should be FALSE)');
    }
    // 3. Aadhaar RD Service (encrypted, for UIDAI only): just whether it is installed and ready.
    let rd = false;
    for (const p of RD_PORTS) {
      try {
        const r = await fetch(`http://127.0.0.1:${p}/`, { method: 'RDSERVICE', signal: AbortSignal.timeout(2500) });
        const t = await r.text();
        const status = /status="([^"]+)"/.exec(t)?.[1]; const info = /info="([^"]+)"/.exec(t)?.[1];
        add({ ok: null, text: `RD Service on port ${p}: status ${status ?? '?'} · ${info ?? t.slice(0, 80)}` }); rd = true; break;
      } catch { /* next port */ }
    }
    if (!rd) add({ ok: null, text: 'No Aadhaar RD Service answered on ports 11100–11105 (that is fine for attendance).' });
    setBusy(false);
  };

  const report = lines.map((l) => `${l.ok === true ? '✔' : l.ok === false ? '✘' : '•'} ${l.text}`).join('\n');
  return (
    <div className="kiosk" style={{ overflow: 'auto' }}>
      <header className="kiosk-top"><div><strong>Fingerprint scanner check</strong><div className="kiosk-sub">Run this on the PC where the Mantra scanner is plugged in</div></div></header>
      <main className="kiosk-main" style={{ justifyContent: 'flex-start', alignItems: 'stretch', maxWidth: 900, margin: '0 auto', width: '100%' }}>
        <div style={{ textAlign: 'center' }}>
          {busy ? <Loader2 size={64} className="spin" /> : <Fingerprint size={64} />}
          <p style={{ fontSize: 18 }}>{prompt ? <strong>👉 {prompt}</strong> : 'Plug in the scanner, then press Start. You’ll be asked to place a thumb three times.'}</p>
          <button className="kiosk-enrol" style={{ display: 'inline-block', width: 'auto' }} disabled={busy} onClick={() => void run()}>
            <span style={{ display: 'inline-block', background: '#fff', color: '#142d4e', borderRadius: 12, padding: '12px 26px', fontWeight: 700 }}>{busy ? 'Checking…' : 'Start check'}</span>
          </button>
        </div>
        <div style={{ textAlign: 'left', marginTop: 18, fontSize: 15, lineHeight: 1.6 }}>
          {lines.map((l, i) => <div key={i} style={{ display: 'flex', gap: 8 }}>{l.ok === true ? <CheckCircle2 size={18} color="#8ef0b5" /> : l.ok === false ? <XCircle size={18} color="#ffb3b3" /> : <span style={{ width: 18 }}>•</span>}<span style={{ wordBreak: 'break-word' }}>{l.text}</span></div>)}
        </div>
        {lines.length > 0 && !busy && (
          <p style={{ textAlign: 'center' }}><button className="kiosk-link" onClick={() => void navigator.clipboard?.writeText(report)}><ClipboardCopy size={16} /> Copy report</button> — paste it to us. It contains no fingerprint data.</p>
        )}
      </main>
    </div>
  );
}

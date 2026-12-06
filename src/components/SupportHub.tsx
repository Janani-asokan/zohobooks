import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, ChevronRight, Circle, Download, Headset, MessageSquareText, Search, Send, Square, Video, X } from 'lucide-react';
import { api, ApiError } from '@/api/client';
import { useToast } from '@/context/ToastContext';
import { useClickOutside } from '@/components/useClickOutside';
import { IS_APP } from '@/lib/platform';
import { HOWTO, type HowTo } from '../../shared/supportBot';
import { Modal } from './ui';
import { FEATURE_GUIDES, openFeatureGuide } from './FeatureGuide';

const MAX_SECONDS = 120;
/** Screen recording works in desktop browsers and the Windows app (not inside the phone app). */
const canRecord = () => !IS_APP && typeof navigator !== 'undefined' && !!navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function' && typeof MediaRecorder !== 'undefined';

/**
 * Support Hub (top bar): one button, three ways to get help — read the knowledge base, chat with us (help bot, then
 * our team), or record the screen to show the problem and send it to the support team.
 */
export function SupportHub() {
  const [open, setOpen] = useState(false);
  const [kb, setKb] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickOutside<HTMLDivElement>(close, open);
  const navigate = useNavigate();
  const rec = useScreenRecorder();
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="topbar-help support-hub-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} title="Support Hub: knowledge base, chat with us, record your screen">
        <Headset size={17} /><span>Support Hub</span>
      </button>
      {open && (
        <div className="dropdown support-hub-menu" role="menu">
          <button className="dropdown-item" role="menuitem" onClick={() => { close(); setKb(true); }}>
            <BookOpen size={17} className="sh-ic sh-kb" /><span><strong>Knowledge Base</strong><small>How-to answers and feature guides</small></span>
          </button>
          <button className="dropdown-item" role="menuitem" onClick={() => { close(); navigate('/app/support#help-chat'); }}>
            <MessageSquareText size={17} className="sh-ic sh-chat" /><span><strong>Chat with us</strong><small>Help bot first, then our team</small></span>
          </button>
          {canRecord() && (
            <button className="dropdown-item" role="menuitem" onClick={() => { close(); void rec.start(); }} disabled={rec.state !== 'idle'}>
              <Video size={17} className="sh-ic sh-rec" /><span><strong>Record Screen</strong><small>Show us the problem (up to 2 minutes)</small></span>
            </button>
          )}
        </div>
      )}
      <KnowledgeBase open={kb} onClose={() => setKb(false)} />
      {rec.ui}
    </div>
  );
}

/* ---------- Knowledge base ---------- */
export function KnowledgeBase({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const navigate = useNavigate();
  useEffect(() => { if (open) { setQ(''); setOpenId(null); } }, [open]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const articles = useMemo(() => HOWTO.filter((h) => !words.length || hit(`${h.title} ${h.keywords.join(' ')} ${h.answer}`)), [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const guides = useMemo(() => FEATURE_GUIDES.filter((g) => !words.length || hit(`${g.title} ${g.intro} ${g.steps.map((s) => `${s.title} ${s.text}`).join(' ')}`)), [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (to: string) => { onClose(); navigate(to); };
  return (
    <Modal open={open} onClose={onClose} title="Knowledge Base" subtitle="Search how to do anything, or open a step-by-step feature guide." size="lg">
      <div className="kb-search"><Search size={16} /><input className="input" autoFocus placeholder="Search: invoice, GST, printer, stock, attendance…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the knowledge base" /></div>
      {guides.length > 0 && (
        <section className="kb-sec">
          <h4>Feature guides</h4>
          <div className="kb-guides">
            {guides.map((g) => (
              <button key={g.id} type="button" className="kb-guide" onClick={() => { onClose(); openFeatureGuide(g.id); }}>
                <g.icon size={18} /><span><strong>{g.title}</strong><small>{g.steps.length} steps</small></span><ChevronRight size={16} />
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="kb-sec">
        <h4>How-to answers</h4>
        {articles.length === 0 && guides.length === 0 ? <p className="muted">Nothing found for “{q}”. Try another word, or choose <strong>Chat with us</strong> in Support Hub.</p> : (
          <ul className="kb-list">
            {articles.map((a: HowTo) => (
              <li key={a.id} className={openId === a.id ? 'open' : ''}>
                <button type="button" className="kb-q" aria-expanded={openId === a.id} onClick={() => setOpenId(openId === a.id ? null : a.id)}>{a.title}<ChevronRight size={16} /></button>
                {openId === a.id && (
                  <div className="kb-a">
                    <p>{a.answer}</p>
                    {a.link && <button type="button" className="btn btn-primary btn-sm" onClick={() => go(a.link!.to)}>{a.link.label} <ChevronRight size={14} /></button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </Modal>
  );
}

/* ---------- Screen recording ---------- */
type RecState = 'idle' | 'recording' | 'review' | 'sending';

function pickMime() {
  for (const m of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']) if (MediaRecorder.isTypeSupported?.(m)) return m;
  return '';
}
const toDataUrl = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(b); });

function useScreenRecorder() {
  const toast = useToast();
  const [state, setState] = useState<RecState>('idle');
  const [secs, setSecs] = useState(0);
  const [clip, setClip] = useState<{ blob: Blob; url: string; secs: number } | null>(null);
  const [note, setNote] = useState('');
  const [page, setPage] = useState('');
  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timer = useRef<number | null>(null);
  const startedAt = useRef(0);

  const stopTracks = () => { streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null; if (timer.current) window.clearInterval(timer.current); timer.current = null; };
  const stop = useCallback(() => { if (recRef.current?.state === 'recording') recRef.current.stop(); }, []);

  const start = async () => {
    if (state !== 'idle') return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 12 }, audio: false });
    } catch {
      toast('info', 'Recording not started', 'Choose a screen, window or tab to share to record it.');
      return;
    }
    const mime = pickMime();
    let r: MediaRecorder;
    try { r = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 600_000 }); } catch {
      stream.getTracks().forEach((t) => t.stop());
      toast('error', 'This browser can’t record the screen', 'Use Chrome or Edge on a computer.');
      return;
    }
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    r.onstop = () => {
      stopTracks();
      const blob = new Blob(chunks, { type: (r.mimeType || mime || 'video/webm').split(';')[0] });
      const took = Math.round((Date.now() - startedAt.current) / 1000);
      if (!blob.size) { setState('idle'); return; }
      setClip({ blob, url: URL.createObjectURL(blob), secs: took });
      setState('review');
    };
    // Sharing stopped from the browser's own bar ends the recording too.
    stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (r.state === 'recording') r.stop(); });
    streamRef.current = stream;
    recRef.current = r;
    startedAt.current = Date.now();
    setPage(window.location.pathname);
    setSecs(0);
    setNote('');
    r.start(1000);
    setState('recording');
    timer.current = window.setInterval(() => {
      const s = Math.round((Date.now() - startedAt.current) / 1000);
      setSecs(s);
      if (s >= MAX_SECONDS && r.state === 'recording') r.stop();
    }, 500);
  };

  useEffect(() => () => { stopTracks(); }, []);

  const discard = () => { if (clip) URL.revokeObjectURL(clip.url); setClip(null); setState('idle'); };
  const download = () => {
    if (!clip) return;
    const a = document.createElement('a');
    a.href = clip.url; a.download = `screen-recording-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${clip.blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
    document.body.appendChild(a); a.click(); a.remove();
  };
  const send = async () => {
    if (!clip) return;
    setState('sending');
    try {
      const video = await toDataUrl(clip.blob);
      await api.post('/shop/support/recordings', { video, note, page, durationS: Math.min(clip.secs, 600) });
      toast('success', 'Recording sent to our support team', 'We’ll look at it and get back to you.');
      discard();
    } catch (e) {
      toast('error', 'Couldn’t send the recording', e instanceof ApiError ? e.message : 'Check the internet and try again, or download it and send it on WhatsApp.');
      setState('review');
    }
  };
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  const ui = (
    <>
      {state === 'recording' && (
        <div className="rec-bar" role="status">
          <Circle size={12} className="rec-dot" fill="currentColor" /> Recording {mmss(secs)} <span className="muted">/ {mmss(MAX_SECONDS)}</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={stop}><Square size={13} /> Stop</button>
        </div>
      )}
      <Modal open={state === 'review' || state === 'sending'} onClose={() => state !== 'sending' && discard()} title="Your screen recording" subtitle="Check it, add a note, then send it to our support team." size="lg"
        footer={<>
          <button className="btn btn-ghost" onClick={discard} disabled={state === 'sending'}><X size={15} /> Discard</button>
          <button className="btn btn-secondary" onClick={download} disabled={state === 'sending'}><Download size={15} /> Download</button>
          <button className="btn btn-primary" onClick={() => void send()} disabled={state === 'sending'}><Send size={15} /> {state === 'sending' ? 'Sending…' : 'Send to support'}</button>
        </>}>
        {clip && <video src={clip.url} controls style={{ width: '100%', maxHeight: '52vh', background: '#000', borderRadius: 8 }} />}
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="rec-note">What went wrong? (optional)</label>
          <textarea id="rec-note" className="textarea" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. The invoice won’t print on my thermal printer" />
        </div>
      </Modal>
    </>
  );
  return { state, start, ui };
}

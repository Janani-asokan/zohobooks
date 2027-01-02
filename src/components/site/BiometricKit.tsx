import { useQuery } from '@tanstack/react-query';
import { Check, Cpu, Fingerprint, Monitor, Usb, Wifi } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';

/**
 * "What you need to buy", on the public site.
 *
 * A shopkeeper reading about biometric attendance has two questions a feature list never answers: what is the
 * thing, and what do I have to buy. Everything here is what we have actually run — the scanner we tested
 * against, on the Windows the bridge is built for — rather than a wish list. Nothing is claimed about the
 * sensor that we have not verified ourselves, because a specification on a sales page is a promise.
 *
 * The photographs are uploaded in Super admin, not committed. Until one is, the illustration stands in: a
 * drawing that is obviously a drawing is honest, and a stock photograph of somebody else's hardware is not.
 */
interface Apps { scannerPhotos?: Array<{ slot: number; url: string; caption: string }> }

const NEED: Array<{ icon: typeof Usb; title: string; text: string }> = [
  { icon: Fingerprint, title: 'The scanner', text: 'A Mantra MFS100 USB fingerprint reader. We test against the MFS100 V54. One reader is enough for the whole shop — staff queue at it.' },
  { icon: Monitor, title: 'A Windows PC', text: 'Windows 10 or 11, the computer you already bill on. The reader plugs into it; no separate machine and no tablet needed.' },
  { icon: Usb, title: 'One free USB port', text: 'USB 2.0 or 3.0, either will do. The reader draws its power from the port — no adapter, no battery, nothing to switch on.' },
  { icon: Cpu, title: 'Two downloads, once', text: 'Mantra’s Windows driver and our fingerprint service. Both are linked from inside the app, and the setup screen walks through them with pictures.' },
  { icon: Wifi, title: 'Internet', text: 'To record the punch. A punch made while the line is down is held on the device and sent when it returns, counted at the time it was made.' },
];

const COSTS = [
  'The reader is a one-time purchase, from any Mantra dealer or online.',
  'No monthly charge per employee, and no charge per punch.',
  'Attendance is part of every plan, not a paid add-on.',
  'Shifts, leave and holidays are included with it, at no extra charge.',
  'Only field visits is a paid add-on, from ₹199 a month.',
];

/*
 * How it is plugged in, drawn rather than photographed.
 *
 * These are our own drawings of the three things a shopkeeper does. They are deliberately not photographs
 * lifted from the maker's website: those pictures are Mantra's property, and republishing them on a page that
 * sells our software is not ours to do. A real photograph of the device belongs in the slots above, taken by
 * us, of our own unit.
 */
const STEPS: Array<{ n: number; title: string; text: string; art: () => JSX.Element }> = [
  {
    n: 1,
    title: 'Plug it into the PC',
    text: 'The reader has a USB cable fixed to it. Put it into any free USB port on the billing computer \u2014 front or back, 2.0 or 3.0. There is no power adapter and nothing to switch on.',
    art: () => (
      <svg viewBox="0 0 260 150" role="img" aria-label="The reader\u2019s USB cable going into a port on a computer">
        {/* the computer edge and its port */}
        <rect x="188" y="26" width="58" height="98" rx="8" fill="#e8edf1" stroke="#c6d0d8" />
        <rect x="183" y="62" width="16" height="9" rx="2" fill="#2b3642" />
        <rect x="185" y="64.5" width="9" height="4" rx="1" fill="#8e9aa6" />
        {/* the cable */}
        <path d="M96 72 C 130 72, 146 67, 176 67" fill="none" stroke="#3b4652" strokeWidth="5" strokeLinecap="round" />
        <rect x="168" y="61" width="17" height="12" rx="2" fill="#5b6774" />
        {/* the reader */}
        <rect x="24" y="48" width="74" height="48" rx="11" fill="#222c38" />
        <rect x="34" y="57" width="54" height="30" rx="7" fill="#0e141a" />
        <circle cx="61" cy="72" r="12" fill="none" stroke="#35b88a" strokeWidth="1.6" opacity=".85" />
        <circle cx="61" cy="72" r="7" fill="none" stroke="#35b88a" strokeWidth="1.6" opacity=".85" />
        <circle cx="61" cy="72" r="2.4" fill="#35b88a" />
      </svg>
    ),
  },
  {
    n: 2,
    title: 'Two downloads, once',
    text: 'The first time only: the maker\u2019s Windows driver and our small fingerprint service. Both are offered inside the app, on Attendance \u2192 Thumb scanner, with a green tick beside each as it is done.',
    art: () => (
      <svg viewBox="0 0 260 150" role="img" aria-label="A checklist with two items ticked and a progress tick">
        <rect x="42" y="22" width="176" height="106" rx="12" fill="#fff" stroke="#d7dee4" />
        <rect x="42" y="22" width="176" height="24" rx="12" fill="#f1f5f8" />
        <rect x="42" y="38" width="176" height="8" fill="#f1f5f8" />
        {[62, 92].map((y, i) => (
          <g key={y}>
            <circle cx="66" cy={y} r="10" fill="#e8f6f0" stroke="#35b88a" strokeWidth="1.6" />
            <path d={`M61 ${y} l4 4 l7 -8`} fill="none" stroke="#1f8f67" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <rect x="86" y={y - 10} width={i ? 92 : 108} height="7" rx="3.5" fill="#cfd8e0" />
            <rect x="86" y={y + 2} width={i ? 60 : 74} height="6" rx="3" fill="#e4e9ee" />
          </g>
        ))}
        <rect x="56" y="112" width="148" height="7" rx="3.5" fill="#eef2f5" />
        <rect x="56" y="112" width="148" height="7" rx="3.5" fill="#35b88a" />
      </svg>
    ),
  },
  {
    n: 3,
    title: 'Thumb on the window',
    text: 'Staff rest a thumb flat on the glass for a moment. The name comes up on screen, and the next person steps in. The same reader works for everyone \u2014 one at a time, as fast as they can queue.',
    art: () => (
      <svg viewBox="0 0 260 150" role="img" aria-label="A thumb resting on the reader\u2019s sensor window">
        <rect x="58" y="60" width="108" height="62" rx="13" fill="#222c38" />
        <rect x="72" y="71" width="80" height="40" rx="9" fill="#0e141a" />
        {/* the finger */}
        <path d="M112 18 c 17 0 29 13 29 29 v 26 c 0 10 -9 17 -20 17 h -18 c -11 0 -20 -7 -20 -17 V 47 c 0 -16 12 -29 29 -29 z" fill="#f2d3bd" stroke="#d9b49a" strokeWidth="1.4" />
        {[0, 1, 2].map((i) => (
          <path key={i} d={`M${99 + i * 4} 40 c 6 -7 20 -7 26 0`} fill="none" stroke="#c89b7d" strokeWidth="1.3" strokeLinecap="round" opacity=".8" />
        ))}
        {/* what the reader is seeing */}
        <g opacity=".9">
          {[9, 16, 23].map((r) => <circle key={r} cx="112" cy="91" r={r} fill="none" stroke="#35b88a" strokeWidth="1.5" />)}
        </g>
        <path d="M176 84 h 28" stroke="#35b88a" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M196 76 l 8 8 l -8 8" fill="none" stroke="#35b88a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
];

export default function BiometricKit() {
  const { data } = useQuery({
    queryKey: ['public-apps'],
    queryFn: () => api.get<Apps>('/public/apps'),
    staleTime: 5 * 60_000,
  });
  const photos = (data?.scannerPhotos ?? []).slice(0, 3);

  return (
    <section className="st-sec st-grey" id="biometric-kit">
      <div className="st-wrap">
        <div className="st-head reveal">
          <span className="st-eyebrow">Biometric attendance</span>
          <h2>What you need, <span className="st-hl">and what it costs</span>.</h2>
          <p>Integrate a biometric attendance system at an affordable cost. One reader, the PC you already have, and about ten minutes.</p>
        </div>


        {/* Setting it up, in the three things a person actually does. */}
        <div className="bk-steps">
          {STEPS.map((st) => (
            <div key={st.n} className="bk-step reveal">
              <div className="bk-step-art">{st.art()}</div>
              <h4><span className="bk-step-n">{st.n}</span> {st.title}</h4>
              <p>{st.text}</p>
            </div>
          ))}
        </div>

        <div className="bk-grid">
          <div className="bk-shots reveal">
            {photos.length > 0 ? (
              <>
                <figure className="bk-shot bk-shot-main">
                  <img src={photos[0]!.url} alt={photos[0]!.caption || 'The Mantra MFS100 fingerprint scanner'} loading="lazy" />
                  {photos[0]!.caption && <figcaption>{photos[0]!.caption}</figcaption>}
                </figure>
                {photos.length > 1 && (
                  <div className="bk-shot-row">
                    {photos.slice(1).map((p) => (
                      <figure key={p.slot} className="bk-shot">
                        <img src={p.url} alt={p.caption || 'The fingerprint scanner in use'} loading="lazy" />
                        {p.caption && <figcaption>{p.caption}</figcaption>}
                      </figure>
                    ))}
                  </div>
                )}
              </>
            ) : (
              /* No photograph uploaded yet. Rather than a stock image of hardware that is not ours, the shape
                 of the device, drawn — and it says so. */
              <div className="bk-shot bk-shot-main bk-placeholder">
                <svg viewBox="0 0 320 220" role="img" aria-label="Drawing of a USB fingerprint scanner">
                  <rect x="70" y="46" width="180" height="120" rx="16" fill="#1b2430" />
                  <rect x="86" y="62" width="148" height="78" rx="10" fill="#0d1319" />
                  <circle cx="160" cy="101" r="30" fill="none" stroke="#2fa37a" strokeWidth="2" opacity=".65" />
                  {[8, 15, 22].map((r) => <circle key={r} cx="160" cy="101" r={r} fill="none" stroke="#2fa37a" strokeWidth="1.6" opacity=".8" />)}
                  <rect x="150" y="166" width="20" height="26" rx="4" fill="#28313d" />
                  <path d="M160 192 q0 20 34 24" fill="none" stroke="#28313d" strokeWidth="7" strokeLinecap="round" />
                </svg>
                <figcaption>An illustration of the MFS100 scanner. Ask us for photographs of the exact model we supply.</figcaption>
              </div>
            )}
          </div>

          <div className="bk-list reveal">
            <h3>What to buy</h3>
            <ul>
              {NEED.map((n) => (
                <li key={n.title}>
                  <span className="bk-ic"><n.icon size={17} /></span>
                  <div><strong>{n.title}</strong><p>{n.text}</p></div>
                </li>
              ))}
            </ul>
            <h3 style={{ marginTop: 22 }}>What it costs</h3>
            <ul className="bk-costs">
              {COSTS.map((c) => <li key={c}><Check size={15} /> <span>{c}</span></li>)}
            </ul>
            <p className="bk-note">
              Prices for the reader change and we do not sell it, so ask us and we will point you at a current
              dealer. <Link to="/policies/contact-us">Talk to us</Link> or <Link to="/signup">start free</Link> and set it up later —
              attendance works by hand until the reader arrives.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

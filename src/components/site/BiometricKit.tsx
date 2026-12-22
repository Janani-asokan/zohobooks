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
  'Shifts, leave and field visits are optional add-ons from ₹49 a month.',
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
                <figcaption>A photograph of the device goes here.</figcaption>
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
              dealer. <Link to="/contact">Talk to us</Link> or <Link to="/signup">start free</Link> and set it up later —
              attendance works by hand until the reader arrives.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

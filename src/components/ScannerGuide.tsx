import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Usb, X } from 'lucide-react';

/**
 * "Show me, step by step" — the whole scanner setup, one picture at a time, for a shop owner who has never
 * installed anything before.
 *
 * The pictures are drawings, not photographs of someone's screen: a drawing can say *here, this button* in the
 * shop's own colours, and it does not go stale the next time Windows or Mantra changes a dialog. Each step names
 * the words that really appear on screen, so they can be matched by eye.
 */

const SW = 420;
const SH = 230;

/** The frame every drawing sits in: a laptop lid with a screen, so each step looks like the same computer. */
function Screen({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <svg viewBox={`0 0 ${SW} ${SH}`} role="img" aria-label={label} className="sg-art">
      <rect x="10" y="8" width={SW - 20} height={SH - 44} rx="10" fill="var(--surface-2, #eef2f4)" stroke="var(--border, #cfd8dc)" strokeWidth="2" />
      <rect x="10" y="8" width={SW - 20} height="22" rx="10" fill="var(--border, #cfd8dc)" />
      <circle cx="26" cy="19" r="4" fill="#fff" opacity=".8" /><circle cx="40" cy="19" r="4" fill="#fff" opacity=".8" /><circle cx="54" cy="19" r="4" fill="#fff" opacity=".8" />
      {children}
      <rect x="40" y={SH - 32} width={SW - 80} height="10" rx="5" fill="var(--border, #cfd8dc)" />
    </svg>
  );
}

const Btn = ({ x, y, w, label, primary }: { x: number; y: number; w: number; label: string; primary?: boolean }) => (
  <>
    <rect x={x} y={y} width={w} height="26" rx="6" fill={primary ? 'var(--brand-600, #11705f)' : '#fff'} stroke={primary ? 'none' : 'var(--border, #cfd8dc)'} strokeWidth="1.5" />
    <text x={x + w / 2} y={y + 17} textAnchor="middle" fontSize="12" fontWeight="700" fill={primary ? '#fff' : 'var(--text, #16343a)'}>{label}</text>
  </>
);

const Line = ({ x, y, w, dark }: { x: number; y: number; w: number; dark?: boolean }) => (
  <rect x={x} y={y} width={w} height="7" rx="3.5" fill={dark ? 'var(--text, #16343a)' : 'var(--muted, #90a4ae)'} opacity={dark ? '.8' : '.35'} />
);

/** A ring drawn around the thing to click, so nobody has to read the paragraph to find it. */
const Ring = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => (
  <rect x={x} y={y} width={w} height={h} rx="8" fill="none" stroke="var(--amber-600, #c77700)" strokeWidth="2.5" strokeDasharray="6 4" />
);

interface Step { title: string; body: React.ReactNode; art: React.ReactNode }

const STEPS: Step[] = [
  {
    title: 'If Chrome says it is blocking the scanner',
    body: <>Chrome asks before a website may reach anything on your own computer. Click the icon at the <strong>left of the address bar</strong> — a slider or a shield, just before the address — turn on <strong>Local network devices</strong>, and reload the page. Older Chrome calls it <em>Site settings</em>. You only answer this once on this computer.</>,
    art: (
      <Screen label="The Chrome address bar, with the site settings icon and the local network switch">
        <rect x="26" y="44" width={SW - 52} height="26" rx="13" fill="#fff" stroke="var(--border, #cfd8dc)" strokeWidth="1.5" />
        <circle cx="46" cy="57" r="8" fill="var(--muted, #90a4ae)" opacity=".35" />
        <path d="M42 57h8M44 53h4M44 61h4" stroke="var(--text, #16343a)" strokeWidth="1.5" strokeLinecap="round" />
        <text x="64" y="61" fontSize="11" fill="var(--muted, #607d8b)">corpus360lite.com/app/attendance</text>
        <Ring x={34} y={46} w={24} h={22} />
        <rect x="40" y="84" width="230" height="96" rx="8" fill="#fff" stroke="var(--border, #cfd8dc)" strokeWidth="2" />
        <text x="56" y="106" fontSize="11" fontWeight="700" fill="var(--text, #16343a)">Local network devices</text>
        <rect x="216" y="96" width="34" height="18" rx="9" fill="var(--brand-600, #11705f)" />
        <circle cx="241" cy="105" r="7" fill="#fff" />
        <Ring x={210} y={90} w={46} h={30} />
        <Line x={56} y={128} w={160} /><Line x={56} y={142} w={120} />
        <text x="56" y="168" fontSize="11" fontWeight="700" fill="var(--brand-600, #11705f)">Then reload this page</text>
      </Screen>
    ),
  },
  {
    title: 'Plug the scanner into the computer',
    body: <>Push the Mantra MFS100 into any USB socket on the computer. A light comes on in the scanner’s window. Nothing to switch on, and no battery.</>,
    art: (
      <Screen label="A fingerprint scanner plugged into a laptop">
        <rect x="150" y="60" width="120" height="70" rx="10" fill="#fff" stroke="var(--border, #cfd8dc)" strokeWidth="2" />
        <rect x="178" y="78" width="64" height="36" rx="6" fill="var(--brand-600, #11705f)" opacity=".15" />
        <path d="M196 86c6-7 22-7 28 0M192 95c9-10 29-10 38 0M196 104c6-6 22-6 28 0" fill="none" stroke="var(--brand-600, #11705f)" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M270 95h52" stroke="var(--muted, #90a4ae)" strokeWidth="3" />
        <rect x="322" y="86" width="24" height="18" rx="3" fill="var(--muted, #90a4ae)" />
        <Ring x={316} y={80} w={36} h={30} />
        <text x="210" y="152" textAnchor="middle" fontSize="12" fill="var(--muted, #607d8b)">Any USB socket will do</text>
      </Screen>
    ),
  },
  {
    title: 'Download the Corpus360 Lite setup',
    body: <>On this same page, click <strong>Download the setup</strong>. It is a small file and takes a few seconds. This is what lets the website talk to the scanner — a website cannot reach a USB device on its own.</>,
    art: (
      <Screen label="The download button on the Corpus360 Lite page">
        <Line x={34} y={48} w={150} dark />
        <Line x={34} y={66} w={300} /><Line x={34} y={80} w={240} />
        <Btn x={34} y={102} w={190} label="Download the setup (2 MB)" primary />
        <Ring x={28} y={96} w={202} h={38} />
        <Line x={34} y={150} w={320} /><Line x={34} y={164} w={210} />
      </Screen>
    ),
  },
  {
    title: 'Windows may show a blue warning — this is normal',
    body: <>Because the file is new, Windows can say <em>“Windows protected your PC”</em>. Click the small <strong>More info</strong> link, then the <strong>Run anyway</strong> button that appears. Nothing is wrong; Windows simply has not seen this file many times yet.</>,
    art: (
      <Screen label="The Windows protected your PC message, with More info and Run anyway">
        <rect x="90" y="42" width="240" height="140" rx="8" fill="#0b4f9e" />
        <text x="110" y="70" fontSize="13" fontWeight="700" fill="#fff">Windows protected your PC</text>
        <rect x="110" y="82" width="180" height="6" rx="3" fill="#fff" opacity=".45" />
        <rect x="110" y="94" width="140" height="6" rx="3" fill="#fff" opacity=".45" />
        <text x="110" y="124" fontSize="12" fontWeight="700" fill="#cfe4ff" textDecoration="underline">More info</text>
        <Ring x={104} y={110} w={74} h={20} />
        <rect x="192" y="146" width="80" height="24" rx="4" fill="#e3e7ea" />
        <text x="232" y="162" textAnchor="middle" fontSize="11" fontWeight="700" fill="#16343a">Run anyway</text>
        <Ring x={186} y={140} w={92} h={36} />
      </Screen>
    ),
  },
  {
    title: 'Say Yes to Windows',
    body: <>Windows asks <em>“Do you want to allow this app to make changes to your device?”</em>. Click <strong>Yes</strong>. Then the setup runs on its own — there is nothing to choose, and nothing to start afterwards. It comes on with the computer from now on.</>,
    art: (
      <Screen label="The Windows permission box, with Yes highlighted">
        <rect x="100" y="52" width="220" height="118" rx="8" fill="#fff" stroke="var(--border, #cfd8dc)" strokeWidth="2" />
        <rect x="100" y="52" width="220" height="26" rx="8" fill="#0b4f9e" />
        <text x="114" y="70" fontSize="11" fontWeight="700" fill="#fff">User Account Control</text>
        <Line x={118} y={96} w={180} dark /><Line x={118} y={112} w={140} />
        <Btn x={166} y={134} w={62} label="Yes" primary />
        <Btn x={236} y={134} w={62} label="No" />
        <Ring x={160} y={128} w={74} h={38} />
      </Screen>
    ),
  },
  {
    title: 'If the page asks for the Mantra driver, install that too',
    body: <>Some computers also need Mantra’s own driver — Mantra make the scanner, and only they are allowed to give that part out. If the page asks, click <strong>Get the Mantra driver</strong>, run the file, and keep clicking <strong>Next</strong> and then <strong>Install</strong>. Nothing on those screens needs changing.</>,
    art: (
      <Screen label="The Mantra driver installer, with Next and Install">
        <rect x="100" y="48" width="220" height="126" rx="8" fill="#fff" stroke="var(--border, #cfd8dc)" strokeWidth="2" />
        <rect x="100" y="48" width="220" height="24" rx="8" fill="var(--surface-2, #eef2f4)" />
        <text x="114" y="65" fontSize="11" fontWeight="700" fill="var(--text, #16343a)">MFS100 Driver Setup</text>
        <Line x={118} y={90} w={170} dark /><Line x={118} y={106} w={130} />
        <Btn x={168} y={136} w={58} label="Next" />
        <Btn x={234} y={136} w={64} label="Install" primary />
        <Ring x={162} y={130} w={142} h={38} />
      </Screen>
    ),
  },
  {
    title: 'Come back here — the page knows',
    body: <>Nothing else to press. This page keeps looking for the scanner while you install, so when it is done the panel turns green and says <strong>Scanner ready</strong>, with the scanner’s own serial number. If it does not, click <strong>Check again</strong>.</>,
    art: (
      <Screen label="The Corpus360 Lite panel showing Scanner ready">
        <rect x="34" y="56" width="352" height="88" rx="10" fill="#fff" stroke="var(--brand-600, #11705f)" strokeWidth="2" />
        <circle cx="64" cy="86" r="12" fill="var(--brand-600, #11705f)" />
        <path d="M58 86l5 5 9-10" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <text x="86" y="84" fontSize="13" fontWeight="700" fill="var(--text, #16343a)">Scanner ready</text>
        <text x="86" y="102" fontSize="11" fill="var(--muted, #607d8b)">MANTRA MFS100 · serial 11317173</text>
        <Btn x={86} y={112} w={110} label="Test the scanner" />
        <text x="210" y="172" textAnchor="middle" fontSize="12" fill="var(--muted, #607d8b)">Now register your staff’s fingerprints</text>
      </Screen>
    ),
  },
  {
    title: 'Register a person’s finger — three presses',
    body: <>Click <strong>Register</strong> next to a person’s name, then have them press the <em>same</em> finger three times, lifting it in between. Three presses catch the whole pattern, so the scanner knows them whichever way they put the finger down later. A press that is too faint is simply asked for again — nothing is lost.</>,
    art: (
      <Screen label="Registering a fingerprint: three presses">
        <text x="210" y="56" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--text, #16343a)">Press 2 of 3</text>
        <rect x="160" y="68" width="100" height="78" rx="12" fill="var(--brand-600, #11705f)" opacity=".1" />
        <path d="M182 92c10-12 36-12 46 0M177 106c15-17 51-17 66 0M182 120c10-10 36-10 46 0" fill="none" stroke="var(--brand-600, #11705f)" strokeWidth="3" strokeLinecap="round" />
        <circle cx="186" cy="166" r="7" fill="var(--brand-600, #11705f)" />
        <circle cx="210" cy="166" r="7" fill="var(--brand-600, #11705f)" />
        <circle cx="234" cy="166" r="7" fill="none" stroke="var(--border, #cfd8dc)" strokeWidth="2" />
      </Screen>
    ),
  },
];

export default function ScannerGuide({ open, onClose, start = 0 }: { open: boolean; onClose: () => void; start?: number }) {
  const [i, setI] = useState(start);
  // Opened from a particular problem (Chrome blocking it, most often) — start on that step rather than make
  // somebody page through the ones they have already done.
  useEffect(() => { if (open) setI(Math.min(Math.max(0, start), STEPS.length - 1)); }, [open, start]);
  if (!open) return null;
  const step = STEPS[i]!;
  return (
    <div className="sg-backdrop" role="dialog" aria-modal="true" aria-label="Setting up the fingerprint scanner" onClick={onClose}>
      <div className="sg-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sg-head">
          <span className="sg-count">Step {i + 1} of {STEPS.length}</span>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        {step.art}
        <h3 className="sg-title">{step.title}</h3>
        <p className="sg-body">{step.body}</p>
        <div className="sg-dots" aria-hidden>
          {STEPS.map((s, n) => <button key={s.title} className={n === i ? 'on' : ''} onClick={() => setI(n)} tabIndex={-1} />)}
        </div>
        <div className="sg-foot">
          <button className="btn btn-secondary" disabled={i === 0} onClick={() => setI(i - 1)}><ChevronLeft size={15} /> Back</button>
          {i < STEPS.length - 1
            ? <button className="btn btn-primary" onClick={() => setI(i + 1)}>Next <ChevronRight size={15} /></button>
            : <button className="btn btn-primary" onClick={onClose}>Done</button>}
        </div>
        <p className="sg-help">
          <Usb size={13} /> Stuck on any step? The panel behind this window always says what is missing right now —
          and support can see the same thing.
        </p>
      </div>
    </div>
  );
}

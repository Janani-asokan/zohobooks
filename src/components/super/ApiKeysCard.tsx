import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { api } from '@/api/client';
import { Badge, Field } from '@/components/ui';
import { useToast } from '@/context/ToastContext';

type One = { set: boolean; source: 'settings' | 'env' | null; tail: string };
interface Keys { anthropic: One; brevo: One }

const WHAT = {
  anthropic: { label: 'Anthropic (the AI assistant)', what: 'Reads uploaded bills and powers the assistant. Without it those features say they are unavailable; nothing else is affected.', where: 'console.anthropic.com → API keys' },
  brevo: { label: 'Brevo (outgoing email)', what: 'Sends password resets, tax invoices and alerts. Without it no email leaves the platform.', where: 'app.brevo.com → SMTP & API → API keys' },
} as const;

/**
 * Super admin → Configuration → the platform's own API keys.
 *
 * Why a screen for this. A key that can only be replaced over SSH is a key that does not get replaced: one of
 * ours was exposed in a screenshot and stayed live for weeks for exactly that reason. Rotating a key here is
 * typing the new one in, and it is in use on the next request — nothing restarts.
 *
 * The value never comes back from the server. What is shown is whether a key is set, where it came from, and
 * its last four characters, which is enough to tell a new key from the one being replaced.
 */
export function ApiKeysCard() {
  const q = useQuery({ queryKey: ['platform', 'secrets'], queryFn: () => api.get<Keys>('/platform/secrets') });
  const qc = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<Record<string, string>>({ anthropic: '', brevo: '' });
  const [busy, setBusy] = useState('');

  const save = async (which: 'anthropic' | 'brevo', value: string | null) => {
    setBusy(which);
    try {
      await api.put('/platform/secrets', { which, value });
      setDraft((d) => ({ ...d, [which]: '' }));
      await qc.invalidateQueries({ queryKey: ['platform', 'secrets'] });
      toast('success', value ? `${WHAT[which].label} key replaced` : 'Key cleared',
        value ? 'In use from the next request. Delete the old key at the provider now.' : 'The server’s own setting is back in charge.');
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(''); }
  };

  return (
    <section className="card">
      <div className="card-header">
        <div className="row" style={{ gap: 14 }}>
          <span className="stat-icon tone-blue"><KeyRound size={19} /></span>
          <div>
            <h3>API keys</h3>
            <p>The keys the platform itself uses. Replace one here and it takes effect at once — nothing restarts.</p>
          </div>
        </div>
      </div>
      <div className="card-body stack" style={{ gap: 18 }}>
        <p className="small muted" style={{ margin: 0 }}>
          Paste a new key to replace the one in use. The old key keeps working until you delete it at the
          provider, so replace it here first, check the feature still works, then delete it there.
        </p>
        {(['anthropic', 'brevo'] as const).map((k) => {
          const s = q.data?.[k];
          return (
            <div key={k} style={{ borderTop: '1px solid var(--ink-100, #e6e6e6)', paddingTop: 14 }}>
              <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <strong>{WHAT[k].label}</strong>
                  <p className="small muted" style={{ margin: '2px 0 0' }}>{WHAT[k].what} New key from {WHAT[k].where}.</p>
                </div>
                {s && (s.set
                  ? <Badge tone="green"><CheckCircle2 size={14} /> Set {s.tail}{s.source === 'env' ? ' · from the server' : ''}</Badge>
                  : <Badge tone="red"><AlertTriangle size={14} /> Not set</Badge>)}
              </div>
              <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <Field label="New key" hint="Pasted once and never shown again.">
                  <input className="input mono" type="password" autoComplete="off" style={{ minWidth: 280 }}
                    value={draft[k] ?? ''} onChange={(e) => setDraft({ ...draft, [k]: e.target.value.trim() })} placeholder="Paste the new key" />
                </Field>
                <button className="btn btn-primary" disabled={busy === k || (draft[k] ?? '').length < 8} onClick={() => void save(k, draft[k]!)}>
                  {busy === k ? <Loader2 size={15} className="spin" /> : <KeyRound size={15} />} Replace
                </button>
                {s?.source === 'settings' && (
                  <button className="btn btn-ghost" disabled={busy === k} title="Go back to the server's own setting" onClick={() => void save(k, null)}>
                    <Trash2 size={15} /> Clear
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

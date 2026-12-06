import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '@/api/client';
import { useMut, useOrg } from '@/api/hooks';
import type { Organization } from '@/api/types';
import { useShopUser } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Modal } from './ui';
import { GstinField } from './GstinField';

/**
 * "Calculate with GST" needs the shop's own GSTIN. Instead of a greyed-out button, the owner can add it right here
 * (it is saved to the Organization profile) and carry on with the bill; other staff are told who can add it.
 */
export function AddGstinDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const me = useShopUser();
  const org = useOrg().data;
  const toast = useToast();
  const [gstin, setGstin] = useState('');
  const [err, setErr] = useState('');
  const save = useMut((b: Organization) => { const { tradeDetails: _t, ...rest } = b as Organization & { tradeDetails?: unknown }; return api.put<Organization>('/shop/organization', rest); }, [['org'], ['invoice']], { silentError: true });
  const submit = () => {
    const g = gstin.trim().toUpperCase();
    if (g.length !== 15) { setErr('Enter your 15-character GSTIN'); return; }
    if (!org) return;
    setErr('');
    save.mutate({ ...org, gstin: g }, {
      onSuccess: () => { toast('success', 'GSTIN added', 'GST is now calculated on this bill.'); onAdded(); onClose(); },
      onError: (e) => setErr(e instanceof ApiError ? ((e.details as Record<string, string> | undefined)?.gstin ?? e.message) : (e as Error).message),
    });
  };
  const admin = me.can('admin');
  return (
    <Modal open={open} onClose={onClose} title="Add your GSTIN to charge GST" subtitle="GST can only be added to bills once your business’s GST number is saved."
      footer={admin ? <><button className="btn btn-secondary" onClick={onClose}>Not now</button><button className="btn btn-primary" onClick={submit} disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save and use GST'}</button></> : <button className="btn btn-primary" onClick={onClose}>OK</button>}>
      {admin ? (
        <>
          <GstinField value={gstin} onChange={(v) => { setGstin(v); setErr(''); }} label="Your business GSTIN" required error={err} hint={`Must start with your state code (${org?.state ?? 'your state'}). It is saved to your Organization profile.`} />
          <p className="small muted" style={{ marginTop: 10 }}>Not registered for GST? Keep billing with <strong>Calculate Net Price (No Tax)</strong>. You can also add it later in <Link to="/app/organization" onClick={onClose}>Organization profile</Link>.</p>
        </>
      ) : <p>Only the owner can add the business’s GSTIN. Ask them to add it in <strong>Settings → Business profile</strong>; until then, bill with <strong>Calculate Net Price (No Tax)</strong>.</p>}
    </Modal>
  );
}

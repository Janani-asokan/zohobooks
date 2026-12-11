import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api, fieldErrors } from '@/api/client';
import { useMut } from '@/api/hooks';
import { ConfirmModal, Field, Modal } from '@/components/ui';
import { LETTER_PLACEHOLDERS } from '../../../../shared/people';
import { Empty, H, HR_KEY, Section, useOverview } from './common';

interface Template { id: string; name: string; body: string }

/** HR settings: letter templates, plus where the rest of HR is set up. */
export function HrSettings() {
  const ov = useOverview();
  const templates = useQuery({ queryKey: ['hr', 'letter-templates'], queryFn: () => api.get<Template[]>(`${H}/letter-templates`), enabled: !!ov.data?.isHr });
  const [edit, setEdit] = useState<Template | 'new' | null>(null);
  const [drop, setDrop] = useState<Template | null>(null);
  const remove = useMut((id: string) => api.del(`${H}/letter-templates/${id}`), [HR_KEY], { success: 'Template removed' });
  if (ov.data && !ov.data.isHr) return <Empty>Only HR can change HR settings.</Empty>;
  return (
    <div className="hrp-grid">
      <div className="hrp-col">
        <Section title="Letter templates" pad={false} actions={<button className="btn btn-primary btn-sm" onClick={() => setEdit('new')}><Plus size={14} /> Add template</button>}>
          {templates.data?.length ? (
            <ul className="hrp-tasks">
              {templates.data.map((t) => (
                <li key={t.id}>
                  <div style={{ flex: 1, minWidth: 0 }}><div className="strong">{t.name}</div><div className="small muted hrp-clip">{t.body}</div></div>
                  <button className="icon-btn" aria-label={`Edit ${t.name}`} onClick={() => setEdit(t)}><Pencil size={16} /></button>
                  <button className="icon-btn" aria-label={`Remove ${t.name}`} onClick={() => setDrop(t)}><Trash2 size={16} /></button>
                </li>
              ))}
            </ul>
          ) : <div className="card-body"><Empty>No templates.</Empty></div>}
        </Section>
      </div>
      <div className="hrp-col">
        <Section title="Set up elsewhere">
          <ul className="hrp-list">
            <li><span>Staff logins and roles</span><Link to="/app/team">Users &amp; roles</Link></li>
            <li><span>Who counts as HR (permission “HR”)</span><Link to="/app/team">Users &amp; roles</Link></li>
            <li><span>Departments</span><Link to="/app/hr/departments">Departments</Link></li>
            <li><span>Shifts, leave types and holidays</span><Link to="/app/attendance?tab=shifts">Attendance</Link></li>
          </ul>
        </Section>
      </div>
      {edit && <TemplateModal t={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      <ConfirmModal open={!!drop} title={`Remove “${drop?.name}”?`} text="Letters already issued from it are kept." confirmLabel="Remove" onClose={() => setDrop(null)} onConfirm={() => { remove.mutate(drop!.id); setDrop(null); }} />
    </div>
  );
}

function TemplateModal({ t, onClose }: { t: Template | null; onClose: () => void }) {
  const [f, setF] = useState({ name: t?.name ?? '', body: t?.body ?? '' });
  const save = useMut(() => (t ? api.put(`${H}/letter-templates/${t.id}`, f) : api.post(`${H}/letter-templates`, f)), [HR_KEY], { success: 'Template saved' });
  const err = fieldErrors(save.error);
  return (
    <Modal open onClose={onClose} title={t ? 'Edit template' : 'Add template'} size="lg"
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Save</button></>}>
      <div className="form-grid">
        <Field label="Name" required error={err.name} className="span-all"><input className="input" value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Address proof letter" /></Field>
        <Field label="Letter" required error={err.body} className="span-all" hint={<>Filled in when issued: {LETTER_PLACEHOLDERS.map((p) => `{{${p}}}`).join(' ')}</>}>
          <textarea className="input" rows={12} value={f.body} maxLength={10000} onChange={(e) => setF({ ...f, body: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

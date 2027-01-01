import { cloneElement, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { pageIcon } from './pageIcons';
import { ChevronLeft, ChevronRight, X, AlertCircle, type LucideIcon } from 'lucide-react';

const modalStack: object[] = [];

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'lg' | 'xl';
}) {
  useEffect(() => {
    if (!open) return;
    // Dialogs can open over dialogs (a new vendor from inside a bill): Escape closes only the top one, and the page
    // stays locked until the last one closes.
    const token = {};
    modalStack.push(token);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && modalStack[modalStack.length - 1] === token && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      const i = modalStack.indexOf(token);
      if (i >= 0) modalStack.splice(i, 1);
      if (!modalStack.length) document.body.style.overflow = '';
    };
  }, [open, onClose]);
  if (!open) return null;
  // Rendered at the end of <body> so page animations and stacking never clip the dialog.
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${size ?? ''}`} role="dialog" aria-modal="true">
        <div className="modal-header">
          <div>
            <h3>{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Field({
  label,
  required,
  error,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  required?: boolean;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  // Link the label to a single native control so screen readers announce it and clicking the label focuses it.
  const autoId = useId();
  let control = children;
  let htmlFor: string | undefined;
  // Native controls, and input components that forward an id to their own <input> (marked acceptsId).
  if (isValidElement(children) && ((typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type)) || (typeof children.type === 'function' && (children.type as { acceptsId?: boolean }).acceptsId))) {
    const el = children as ReactElement<{ id?: string }>;
    htmlFor = el.props.id ?? autoId;
    if (!el.props.id) control = cloneElement(el, { id: htmlFor });
  }
  // Inputs wrapped in an add-on box (₹ prefix, a generate button…) are linked after render.
  const box = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (htmlFor) return;
    const el = box.current?.querySelector<HTMLElement>('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea');
    if (!el) return;
    if (!el.id) el.id = autoId;
    if (el.id !== found) setFound(el.id);
  });
  return (
    <div className={`field ${error ? 'has-error' : ''} ${className ?? ''}`} ref={box}>
      <label htmlFor={htmlFor ?? found}>
        {label}
        {required && <span className="req">*</span>}
      </label>
      {control}
      {error ? (
        <span className="field-error">
          <AlertCircle size={13} /> {error}
        </span>
      ) : (
        hint && <span className="field-hint">{hint}</span>
      )}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  size,
  tone,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: ReactNode;
  size?: 'sm';
  tone?: 'success';
  disabled?: boolean;
}) {
  return (
    <label className={`switch ${size ?? ''} ${tone ?? ''}`} style={disabled ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      {label && <span className="switch-label">{label}</span>}
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: ReactNode; icon?: LucideIcon }>;
}) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} className={value === o.value ? 'active' : ''} onClick={() => onChange(o.value)}>
          {o.icon && <o.icon size={15} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

const STATUS_TONE: Record<string, string> = {
  Active: 'green',
  Paid: 'green',
  Accepted: 'green',
  Sent: 'blue',
  Open: 'amber',
  Draft: 'gray',
  Overdue: 'red',
  Expired: 'red',
  Inactive: 'gray',
  Expiring: 'amber',
  Trial: 'violet',
  'Partially Paid': 'blue',
  Issued: 'blue',
  Cancelled: 'gray',
  Unpaid: 'amber',
};

export function Badge({ children, tone, plain }: { children: ReactNode; tone?: string; plain?: boolean }) {
  const t = tone ?? STATUS_TONE[String(children)] ?? 'gray';
  return <span className={`badge badge-${t} ${plain ? 'plain' : ''}`}>{children}</span>;
}

export function StatCard({
  label,
  value,
  icon: Icon,
  tone = 'blue',
  foot,
  trend,
}: {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  tone?: string;
  foot?: ReactNode;
  /** Change vs. the previous period, in %. Positive is shown green unless `inverse`. */
  trend?: { pct: number | null; label?: string; inverse?: boolean };
}) {
  const t = trend?.pct;
  const good = t !== null && t !== undefined && (trend!.inverse ? t <= 0 : t >= 0);
  return (
    <div className="card stat-card">
      <div className="stat-top">
        <span className={`stat-icon tone-${tone}`}>
          <Icon size={19} />
        </span>
        <span className="stat-label">{label}</span>
      </div>
      <div className="stat-value">{value}</div>
      {trend && t !== null && t !== undefined ? (
        <div className="stat-foot">
          <span className={`trend ${good ? 'up' : 'down'}`}>{t >= 0 ? '↑' : '↓'} {Math.abs(t)}%</span>
          <span>{trend.label ?? 'from last month'}</span>
        </div>
      ) : (
        foot && <div className="stat-foot">{foot}</div>
      )}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, crumbs, icon }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; crumbs?: ReactNode; icon?: LucideIcon | false }) {
  const { pathname } = useLocation();
  const auto = icon === undefined ? pageIcon(pathname) : null;
  const Icon = icon || auto?.icon;
  return (
    <div className="page-header">
      <div className="page-title-row">
        {Icon && pathname !== '/app' && <span className={`page-icon tone-${auto?.tone ?? 'rose'}`} aria-hidden="true"><Icon size={22} /></span>}
        <div style={{ minWidth: 0 }}>
          {crumbs && <div className="breadcrumb">{crumbs}</div>}
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon size={26} />
      </div>
      <h4>{title}</h4>
      <p>{text}</p>
      {action}
    </div>
  );
}

export function usePagination<T>(rows: T[], pageSize = 8) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  useEffect(() => {
    if (page > pages) setPage(pages);
  }, [page, pages]);
  const slice = useMemo(() => rows.slice((page - 1) * pageSize, page * pageSize), [rows, page, pageSize]);
  return { page, setPage, pages, slice, total: rows.length, pageSize };
}

/**
 * The pager for a list the server pages: same shape as usePagination, but the rows arrive already cut and
 * the count comes from the server, so there is nothing here to slice.
 */
export function useServerPagination(total: number, pageSize = 12) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  useEffect(() => {
    if (page > pages) setPage(pages);
  }, [page, pages]);
  return { page, setPage, pages, total, pageSize, offset: (page - 1) * pageSize };
}

export function Pagination({ page, pages, setPage, total, pageSize }: { page: number; pages: number; setPage: (p: number) => void; total: number; pageSize: number }) {
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const nums = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 1);
  return (
    <div className="pagination">
      <span>
        Showing <strong>{from}</strong>–<strong>{to}</strong> of <strong>{total}</strong>
      </span>
      <div className="pages">
        <button disabled={page === 1} onClick={() => setPage(page - 1)} aria-label="Previous page">
          <ChevronLeft size={15} />
        </button>
        {nums.map((n, i) => (
          <span key={n} style={{ display: 'contents' }}>
            {i > 0 && n - nums[i - 1]! > 1 && <button disabled>…</button>}
            <button className={n === page ? 'active' : ''} onClick={() => setPage(n)}>
              {n}
            </button>
          </span>
        ))}
        <button disabled={page === pages} onClick={() => setPage(page + 1)} aria-label="Next page">
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="search">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? 'Search'} />
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  text,
  confirmLabel = 'Delete',
  onConfirm,
  onClose,
  tone = 'danger',
  typeToConfirm,
  busy,
}: {
  open: boolean;
  title: string;
  text: ReactNode;
  confirmLabel?: string;
  onConfirm: () => void;
  onClose: () => void;
  /** 'primary': a go-ahead (not a deletion); its button takes focus so Enter confirms. Danger buttons never do. */
  tone?: 'danger' | 'primary';
  /**
   * A word the person must type out before the button will work, for something that cannot be undone. Stops
   * the muscle-memory click that empties a catalogue, and makes them read what they are about to do.
   */
  typeToConfirm?: string;
  busy?: boolean;
}) {
  const [typed, setTyped] = useState('');
  // Fresh every time it opens, so a word typed once cannot confirm a later, different question.
  useEffect(() => { if (open) setTyped(''); }, [open]);
  const ready = !typeToConfirm || typed.trim().toUpperCase() === typeToConfirm.toUpperCase();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className={tone === 'primary' ? 'btn btn-primary' : 'btn btn-danger'}
            autoFocus={tone === 'primary'}
            disabled={!ready || busy}
            onClick={() => {
              onConfirm();
              // A typed confirmation usually starts work worth watching, so the caller closes it.
              if (!typeToConfirm) onClose();
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="muted">{text}</p>
      {typeToConfirm && (
        <label className="stack" style={{ gap: 6, marginTop: 12 }}>
          <span className="small" style={{ fontWeight: 600 }}>Type <code>{typeToConfirm}</code> to confirm</span>
          <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off"
            spellCheck={false} aria-label={`Type ${typeToConfirm} to confirm`} placeholder={typeToConfirm} />
        </label>
      )}
    </Modal>
  );
}

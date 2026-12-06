import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

type Kind = 'success' | 'error' | 'info';
interface Toast { id: number; kind: Kind; title: string; message?: string }

/** Boxes marked as missing or wrong, in page order. */
const ERROR_SELECTOR = '.field.has-error, .input.invalid, .select.invalid, .textarea.invalid, .combo-field.invalid, [aria-invalid="true"]';

/**
 * After an error, take the person straight to the first box they need to fill: scroll it into view, put the cursor
 * in it and flash it, so a missed field is easy to find on long forms (every form, without wiring each one).
 */
export function revealFirstError() {
  const run = () => {
    const el = Array.from(document.querySelectorAll<HTMLElement>(ERROR_SELECTOR)).find((e) => e.offsetParent !== null);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const input = el.matches('input, select, textarea') ? el : el.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea');
    input?.focus({ preventScroll: true });
    const box = el.closest<HTMLElement>('.field') ?? el;
    box.classList.remove('error-flash'); void box.offsetWidth; box.classList.add('error-flash');
    setTimeout(() => box.classList.remove('error-flash'), 1600);
  };
  // Wait for the form to draw its error messages first.
  requestAnimationFrame(() => requestAnimationFrame(run));
}

const ToastContext = createContext<(kind: Kind, title: string, message?: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));
  const push = useCallback((kind: Kind, title: string, message?: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, title, message }]);
    setTimeout(() => dismiss(id), kind === 'error' ? 6000 : 3800);
    if (kind === 'error') revealFirstError();
  }, []);
  const Icon = { success: CheckCircle2, error: AlertTriangle, info: Info };
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => {
          const I = Icon[t.kind];
          return (
            <div key={t.id} className={`toast toast-${t.kind}`}>
              <I size={18} className="toast-icon" />
              <div className="toast-body">
                <strong>{t.title}</strong>
                {t.message && <span>{t.message}</span>}
              </div>
              <button className="icon-btn sm" onClick={() => dismiss(t.id)} aria-label="Dismiss">
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

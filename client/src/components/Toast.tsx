import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
  action?: { label: string; onClick: () => void };
}

interface ToastContextValue {
  toasts: Toast[];
  addToast: (toast: Omit<Toast, 'id'>) => string;
  removeToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TOAST_STYLES: Record<ToastType, { frame: string; icon: ReactNode }> = {
  success: {
    frame: 'border-positive/30 bg-positive/10 text-positive',
    icon: <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
  },
  error: {
    frame: 'border-danger/30 bg-danger/10 text-danger',
    icon: <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
  },
  warning: {
    frame: 'border-caution/30 bg-caution/10 text-caution',
    icon: <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
  },
  info: {
    frame: 'border-info/30 bg-info/10 text-info',
    icon: <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
  }
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const addToast = useCallback(
    (toast: Omit<Toast, 'id'>) => {
      const id = crypto.randomUUID();
      setToasts((prev) => [...prev, { ...toast, id }]);
      if (toast.duration !== 0) {
        setTimeout(() => removeToast(id), toast.duration ?? 5000);
      }
      return id;
    },
    [removeToast]
  );

  return (
    <ToastContext.Provider value={{ toasts, addToast, removeToast }}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-end gap-2 sm:inset-x-auto sm:right-4"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((toast) => {
          const style = TOAST_STYLES[toast.type];
          return (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto flex w-full min-w-0 items-start gap-3 rounded-xl border px-4 py-3 shadow-[var(--shadow-pop)] animate-slide-in sm:w-auto sm:min-w-[300px] sm:max-w-md ${style.frame}`}
            >
              <span className="mt-0.5">{style.icon}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{toast.title}</p>
                {toast.message ? <p className="mt-0.5 break-words text-xs text-ink-muted">{toast.message}</p> : null}
                {toast.action ? (
                  <button
                    type="button"
                    onClick={toast.action.onClick}
                    className="mt-1.5 text-xs font-semibold text-brand-200 underline hover:text-brand-100"
                  >
                    {toast.action.label}
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => removeToast(toast.id)}
                className="rounded-md p-1 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
                aria-label={`Dismiss: ${toast.title}`}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within a ToastProvider');
  return context;
}

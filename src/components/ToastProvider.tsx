import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastOptions {
  message: string;
  variant?: ToastVariant;
  action?: ToastAction;
  durationMs?: number;
}

interface ToastItem extends ToastOptions {
  id: string;
  variant: ToastVariant;
  durationMs: number;
}

interface ToastContextValue {
  showToast: (options: ToastOptions) => string;
  dismissToast: (id: string) => void;
}

const NOOP_TOAST: ToastContextValue = {
  showToast: () => '',
  dismissToast: () => {},
};

const ToastContext = createContext<ToastContextValue>(NOOP_TOAST);

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const counterRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    const existingTimer = timersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (options: ToastOptions) => {
      counterRef.current += 1;
      const id = `odee-toast-${Date.now()}-${counterRef.current}`;
      const variant: ToastVariant = options.variant ?? 'success';
      const durationMs = options.durationMs ?? (options.action ? 6000 : 3400);

      const nextItem: ToastItem = {
        id,
        message: options.message,
        variant,
        action: options.action,
        durationMs,
      };

      setToasts((prev) => [...prev.slice(-2), nextItem]);

      if (durationMs > 0) {
        const timer = setTimeout(() => {
          dismissToast(id);
        }, durationMs);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const contextValue = useMemo(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        role="status"
        className="pointer-events-none fixed bottom-20 left-1/2 z-50 flex w-[min(92vw,420px)] -translate-x-1/2 flex-col gap-2 sm:bottom-6"
      >
        {toasts.map((toast) => {
          const isError = toast.variant === 'error';
          const isInfo = toast.variant === 'info';
          const shellClass = isError
            ? 'bg-[var(--cr-surface)] text-[var(--cr-ink)] border border-red-500/40 shadow-[var(--cr-shadow-dock)]'
            : 'bg-[var(--cr-ink)] text-[var(--cr-bg)] border border-transparent shadow-[var(--cr-shadow-dock)]';

          return (
            <div
              key={toast.id}
              data-toast-variant={toast.variant}
              className={`odee-toast pointer-events-auto flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-medium ${shellClass}`}
            >
              {isError ? (
                <AlertCircle className="h-4 w-4 shrink-0 text-red-500" aria-hidden="true" />
              ) : isInfo ? (
                <Info className="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#F2C94C]" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1 leading-snug">{toast.message}</span>
              {toast.action && (
                <button
                  type="button"
                  onClick={() => {
                    const actionFn = toast.action?.onClick;
                    dismissToast(toast.id);
                    if (actionFn) {
                      void actionFn();
                    }
                  }}
                  className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-opacity hover:opacity-85 cursor-pointer ${
                    isError
                      ? 'bg-red-600 text-white'
                      : 'bg-[#F2C94C] text-[#141413]'
                  }`}
                >
                  {toast.action.label}
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
                className="shrink-0 p-1 opacity-65 transition-opacity hover:opacity-100 cursor-pointer"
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

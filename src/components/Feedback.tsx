// Toasts + confirm dialogs. Replaces window.alert/confirm (they freeze Electron).
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { Modal } from './Modal';
import { cx } from './ui';
import { errMsg } from '../lib/api';

type Kind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  kind: Kind;
  message: string;
}
interface ConfirmOpts {
  title: string;
  message: ReactNode;
  confirmText?: string;
  danger?: boolean;
}
interface FeedbackApi {
  success(m: string): void;
  error(e: unknown): void;
  info(m: string): void;
  confirm(o: ConfirmOpts): Promise<boolean>;
}

const Ctx = createContext<FeedbackApi | null>(null);
let seq = 0;

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<ConfirmOpts | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);

  const push = useCallback((kind: Kind, message: string) => {
    const id = ++seq;
    setToasts((t) => [...t.slice(-4), { id, kind, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3000);
  }, []);

  const close = (v: boolean) => {
    resolver.current?.(v);
    resolver.current = null;
    setDialog(null);
  };

  const api = useMemo<FeedbackApi>(
    () => ({
      success: (m) => push('success', m),
      error: (e) => push('error', errMsg(e)),
      info: (m) => push('info', m),
      confirm: (o) =>
        new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setDialog(o);
        }),
    }),
    [push],
  );

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed bottom-4 left-4 z-[100] flex w-96 max-w-[90vw] flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            style={{ animation: 'toast-in .18s ease-out' }}
            className={cx(
              'pointer-events-auto flex items-start gap-2 rounded-lg border px-4 py-3 text-sm shadow-lg',
              t.kind === 'success' && 'border-emerald-200 bg-emerald-50 text-emerald-800',
              t.kind === 'error' && 'border-red-200 bg-red-50 text-red-800',
              t.kind === 'info' && 'border-sky-200 bg-sky-50 text-sky-800',
            )}
            onClick={() => setToasts((x) => x.filter((i) => i.id !== t.id))}
          >
            {t.kind === 'success' ? <CheckCircle2 size={18} className="shrink-0" /> : t.kind === 'error' ? <XCircle size={18} className="shrink-0" /> : <Info size={18} className="shrink-0" />}
            <span className="flex-1">{t.message}</span>
          </div>
        ))}
      </div>
      <Modal
        open={!!dialog}
        title={
          <span className="flex items-center gap-2">
            {dialog?.danger && <AlertTriangle size={18} className="text-red-600" />}
            {dialog?.title}
          </span>
        }
        onClose={() => close(false)}
        width="max-w-md"
        footer={
          <>
            <button className="btn btn-outline" onClick={() => close(false)}>
              إلغاء
            </button>
            <button autoFocus className={cx('btn', dialog?.danger ? 'btn-danger' : 'btn-primary')} onClick={() => close(true)}>
              {dialog?.confirmText ?? 'تأكيد'}
            </button>
          </>
        }
      >
        <div className="text-sm text-slate-700">{dialog?.message}</div>
      </Modal>
    </Ctx.Provider>
  );
}

export function useFeedback(): FeedbackApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('FeedbackProvider missing');
  return c;
}

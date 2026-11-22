import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cx } from './ui';

/** Esc closes. Clicking the backdrop does NOT (protects half-filled forms). */
export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  width = 'max-w-lg',
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#3b3127]/30 p-4">
      <div
        role="dialog"
        aria-modal="true"
        style={{ animation: 'pop-in .16s ease-out' }}
        className={cx('flex max-h-[92vh] w-full flex-col rounded-[32px] bg-clay-surface shadow-clay-lg', width)}
      >
        <header className="flex items-center justify-between gap-3 px-6 pb-3 pt-5">
          <h2 className="text-base font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="clay-bubble h-8 w-8 rounded-xl bg-clay-surface text-slate-500 hover:text-slate-800" title="إغلاق (Esc)">
            <X size={16} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5 pt-1">{children}</div>
        {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200/70 px-6 py-4">{footer}</footer>}
      </div>
    </div>
  );
}

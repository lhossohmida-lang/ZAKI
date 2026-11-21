import { forwardRef, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { Eye, EyeOff, Inbox, Loader2, Search, X } from 'lucide-react';
import { isoDate } from '../../shared/text';

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

export function Field({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className="label">{label}</label>
      {children}
      {error ? <p className="mt-1 text-xs text-red-600">{error}</p> : hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} {...p} className={cx('input', className)} />;
});

/** Numeric input that keeps a string while typing (allows "", "1.", ","). */
export const NumberInput = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string; onChange: (v: string) => void }
>(function NumberInput({ value, onChange, className, ...p }, ref) {
  return (
    <input
      ref={ref}
      inputMode="decimal"
      {...p}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(',', '.').replace(/[^\d.-]/g, ''))}
      onFocus={(e) => e.target.select()}
      className={cx('input num text-left', className)}
    />
  );
});

export const toNum = (s: string | number | null | undefined): number => {
  const n = typeof s === 'number' ? s : parseFloat(String(s ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
export const numStr = (n: number | null | undefined): string => (n == null || !Number.isFinite(n) ? '' : String(Math.round(n * 1000) / 1000));

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...p }, ref) {
  return (
    <select ref={ref} {...p} className={cx('input pl-8', className)}>
      {children}
    </select>
  );
});

export function PasswordInput(p: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...p} type={show ? 'text' : 'password'} className={cx('input pl-10', p.className)} />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setShow((s) => !s)}
        className="absolute inset-y-0 left-0 grid w-10 place-items-center text-slate-400 hover:text-slate-600"
        title={show ? 'إخفاء' : 'إظهار'}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

export function SearchBox({
  value,
  onChange,
  placeholder = 'بحث…',
  className,
  autoFocus,
  inputRef,
  onKeyDown,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
}) {
  return (
    <div className={cx('relative', className)}>
      <Search size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
      <input
        ref={inputRef}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="input pl-8 pr-9"
      />
      {value && (
        <button type="button" onClick={() => onChange('')} className="absolute left-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100">
          <X size={14} />
        </button>
      )}
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean }) {
  return (
    <label className={cx('flex cursor-pointer items-center gap-2 text-sm', disabled && 'cursor-not-allowed opacity-60')}>
      <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Spinner({ size = 18, className }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={cx('animate-spin', className)} />;
}

export function Splash({ text = 'جاري التحميل…', error, onRetry }: { text?: string; error?: string; onRetry?: () => void }) {
  return (
    <div className="grid h-full place-items-center">
      <div className="text-center">
        {error ? (
          <>
            <p className="mb-3 text-red-600">{error}</p>
            {onRetry && (
              <button className="btn btn-primary" onClick={onRetry}>
                إعادة المحاولة
              </button>
            )}
          </>
        ) : (
          <div className="flex items-center gap-3 text-slate-500">
            <Spinner /> {text}
          </div>
        )}
      </div>
    </div>
  );
}

export function Empty({ text = 'لا توجد بيانات', icon }: { text?: string; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-slate-400">
      {icon ?? <Inbox size={32} />}
      <span className="text-sm">{text}</span>
    </div>
  );
}

export function PageHeader({ title, sub, actions, icon }: { title: string; sub?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        {icon && <div className="grid h-10 w-10 place-items-center rounded-lg bg-brand-50 text-brand-600">{icon}</div>}
        <div>
          <h1 className="text-xl font-bold">{title}</h1>
          {sub && <p className="text-sm text-slate-500">{sub}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function StatCard({ label, value, sub, tone = 'slate', icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'brand' | 'blue'; icon?: ReactNode }) {
  const tones: Record<string, string> = {
    slate: 'bg-slate-100 text-slate-600',
    green: 'bg-emerald-50 text-emerald-600',
    red: 'bg-red-50 text-red-600',
    amber: 'bg-amber-50 text-amber-600',
    brand: 'bg-brand-50 text-brand-600',
    blue: 'bg-sky-50 text-sky-600',
  };
  return (
    <div className="card flex items-center gap-3 p-4">
      {icon && <div className={cx('grid h-11 w-11 shrink-0 place-items-center rounded-lg', tones[tone])}>{icon}</div>}
      <div className="min-w-0">
        <div className="text-xs font-semibold text-slate-500">{label}</div>
        <div className="truncate text-lg font-bold">{value}</div>
        {sub && <div className="text-xs text-slate-500">{sub}</div>}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number }[] }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg bg-slate-200/60 p-1">
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          onClick={() => onChange(it.value)}
          className={cx(
            'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold transition',
            value === it.value ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600 hover:text-slate-800',
          )}
        >
          {it.label}
          {it.count != null && <span className={cx('badge', value === it.value ? 'bg-brand-50 text-brand-700' : 'bg-slate-300/60')}>{it.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ───────────── date range presets ─────────────
export type RangePreset = 'today' | 'yesterday' | 'week' | 'month' | 'lastMonth' | 'year' | 'all' | 'custom';
export function presetRange(p: RangePreset): { from: string; to: string } {
  const d = new Date();
  const today = isoDate(d);
  switch (p) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      d.setDate(d.getDate() - 1);
      const y = isoDate(d);
      return { from: y, to: y };
    }
    case 'week': {
      const s = new Date();
      s.setDate(s.getDate() - 6);
      return { from: isoDate(s), to: today };
    }
    case 'month':
      return { from: isoDate(new Date(d.getFullYear(), d.getMonth(), 1)), to: today };
    case 'lastMonth':
      return { from: isoDate(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: isoDate(new Date(d.getFullYear(), d.getMonth(), 0)) };
    case 'year':
      return { from: `${d.getFullYear()}-01-01`, to: today };
    default:
      return { from: '', to: '' };
  }
}

export function DateRangeBar({ value, onChange }: { value: { preset: RangePreset; from: string; to: string }; onChange: (v: { preset: RangePreset; from: string; to: string }) => void }) {
  const presets: [RangePreset, string][] = [
    ['today', 'اليوم'],
    ['yesterday', 'أمس'],
    ['week', '7 أيام'],
    ['month', 'هذا الشهر'],
    ['lastMonth', 'الشهر الماضي'],
    ['year', 'هذه السنة'],
    ['all', 'الكل'],
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={value.preset}
        onChange={(e) => {
          const p = e.target.value as RangePreset;
          onChange(p === 'custom' ? { ...value, preset: p } : { preset: p, ...presetRange(p) });
        }}
        className="w-36"
      >
        {presets.map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
        <option value="custom">مخصص…</option>
      </Select>
      <input type="date" className="input w-40" value={value.from} onChange={(e) => onChange({ ...value, preset: 'custom', from: e.target.value })} />
      <span className="text-slate-400">←</span>
      <input type="date" className="input w-40" value={value.to} onChange={(e) => onChange({ ...value, preset: 'custom', to: e.target.value })} />
    </div>
  );
}

export function initialRange(p: RangePreset = 'today') {
  return { preset: p, ...presetRange(p) };
}

export function ErrorBox({ text }: { text: string }) {
  if (!text) return null;
  return <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{text}</div>;
}

import type { ReactNode } from 'react';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Spinner({ size = 18 }: { size?: number }) {
  return <span className="inline-block animate-spin rounded-full border-2 border-brand-500 border-t-transparent" style={{ width: size, height: size }} />;
}

export function Header({ title, sub, right }: { title: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <header className="safe-top clay-teal sticky top-0 z-10 rounded-b-[28px] px-5 pb-4 pt-3 text-white">
      <div className="flex items-center justify-between gap-3 pt-2">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold">{title}</h1>
          {sub && <div className="truncate text-xs text-brand-100">{sub}</div>}
        </div>
        {right}
      </div>
    </header>
  );
}

export function Stat({ label, value, sub, tone = 'bg-clay-surface' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  return (
    <div className={cx('rounded-3xl p-4 shadow-clay-sm', tone)}>
      <div className="text-xs font-semibold text-slate-600">{label}</div>
      <div className="num mt-1 text-xl font-bold">{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-slate-500">{sub}</div>}
    </div>
  );
}

export function ErrorBox({ text }: { text: string }) {
  return text ? <div className="rounded-2xl bg-clay-coral px-4 py-2.5 text-sm font-semibold text-red-900">{text}</div> : null;
}

export function Empty({ text }: { text: string }) {
  return <div className="rounded-3xl bg-clay-surface p-6 text-center text-sm text-slate-500 shadow-clay-sm">{text}</div>;
}

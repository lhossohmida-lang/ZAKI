import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LogIn, Store, UserPlus, WifiOff } from 'lucide-react';
import { useAuth } from './AuthContext';
import { useShop } from '../context/ShopContext';
import { api, errMsg } from '../lib/api';
import { Field, Input, PasswordInput, Spinner } from '../components/ui';

const LAST_USER_KEY = 'shoppos.lastUser';
const readLast = () => {
  try {
    return localStorage.getItem(LAST_USER_KEY) ?? '';
  } catch {
    return '';
  }
};

function Shell({ children }: { children: React.ReactNode }) {
  const { shop } = useShop();
  return (
    <div className="relative flex h-full items-center justify-center overflow-hidden p-6">
      {/* floating clay decorations */}
      <div className="clay-bubble pointer-events-none absolute right-[8%] top-[10%] h-24 w-24 rounded-full bg-clay-butter" />
      <div className="clay-bubble pointer-events-none absolute bottom-[12%] left-[7%] h-32 w-32 rounded-full bg-clay-lavender" />
      <div className="clay-bubble pointer-events-none absolute left-[18%] top-[14%] h-14 w-14 rounded-full bg-clay-peach" />
      <div className="clay-bubble pointer-events-none absolute bottom-[8%] right-[20%] h-16 w-16 rounded-[22px] bg-clay-mint" />
      <div className="relative flex w-full max-w-4xl gap-3 rounded-[36px] bg-clay-surface p-3 shadow-clay-lg">
        <div className="clay-teal hidden w-5/12 flex-col justify-between rounded-[28px] p-8 text-white md:flex">
          <div>
            <div className="clay-bubble mb-6 h-16 w-16 rounded-3xl bg-clay-mint text-brand-800">
              <Store size={32} />
            </div>
            <h1 className="text-3xl font-bold leading-tight">{shop.name}</h1>
            <p className="mt-2 text-brand-100">نقطة البيع وإدارة المخزون</p>
          </div>
          <div className="flex items-center gap-2 text-sm text-brand-100">
            <WifiOff size={16} /> يعمل بدون إنترنت — بياناتك على هذا الجهاز فقط
          </div>
        </div>
        <div className="flex-1 p-7 md:p-9">{children}</div>
      </div>
    </div>
  );
}

export function LoginScreen() {
  const { login } = useAuth();
  const [username, setUsername] = useState(readLast);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [known, setKnown] = useState<{ username: string; fullName: string }[]>([]);
  const pwRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    api('auth:knownUsers').then(setKnown).catch(() => undefined);
  }, []);
  const pick = (u: string) => {
    setUsername(u);
    setError('');
    setTimeout(() => pwRef.current?.querySelector('input')?.focus(), 0);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(username.trim(), password);
      try {
        localStorage.setItem(LAST_USER_KEY, username.trim());
      } catch {
        /* ignore */
      }
    } catch (err) {
      setError(errMsg(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <h2 className="mb-1 text-2xl font-bold">تسجيل الدخول</h2>
      <p className="mb-6 text-sm text-slate-500">أدخل اسم المستخدم وكلمة المرور</p>
      <form onSubmit={submit} className="space-y-4">
        {known.length > 0 && (
          <div data-test="known-users">
            <div className="label">الحسابات التي دخلت من قبل</div>
            <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto p-1">
              {known.map((u) => (
                <button
                  key={u.username}
                  type="button"
                  onClick={() => pick(u.username)}
                  className={`flex items-center gap-2 rounded-2xl px-3 py-1.5 text-sm transition ${
                    username === u.username ? 'bg-brand-600 text-white shadow-clay-sm' : 'bg-clay-surface shadow-clay-sm hover:bg-clay-mint'
                  }`}
                >
                  <span className={`grid h-7 w-7 place-items-center rounded-full text-xs font-bold ${username === u.username ? 'bg-white/25' : 'bg-clay-peach text-brand-900'}`}>
                    {u.fullName.trim().charAt(0)}
                  </span>
                  <span className="text-right leading-tight">
                    <span className="block font-semibold">{u.fullName}</span>
                    <span className="block text-[11px] opacity-70" dir="ltr">{u.username}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        <Field label="اسم المستخدم">
          <Input name="username" list="known-usernames" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus={!username} autoComplete="username" />
          <datalist id="known-usernames">
            {known.map((u) => (
              <option key={u.username} value={u.username}>
                {u.fullName}
              </option>
            ))}
          </datalist>
        </Field>
        <div ref={pwRef}>
        <Field label="كلمة المرور">
          <PasswordInput name="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus={!!username} autoComplete="current-password" />
        </Field>
        </div>
        {error && <div className="rounded-2xl bg-clay-coral px-4 py-2.5 text-sm font-semibold text-red-900 shadow-clay-sm" data-test="login-error">{error}</div>}
        <button type="submit" className="btn btn-primary w-full py-3 text-base" disabled={busy || !username || !password}>
          {busy ? <Spinner /> : <LogIn size={18} />} دخول
        </button>
      </form>
    </Shell>
  );
}

export function SetupScreen() {
  const { setup } = useAuth();
  const [f, setF] = useState({ fullName: '', username: 'admin', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.password !== f.confirm) return setError('كلمتا المرور غير متطابقتين');
    setBusy(true);
    setError('');
    try {
      await setup({ fullName: f.fullName, username: f.username, password: f.password });
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <h2 className="mb-1 text-2xl font-bold">مرحباً! إنشاء حساب المدير</h2>
      <p className="mb-6 text-sm text-slate-500">أول تشغيل: هذا الحساب يملك كل الصلاحيات ويُنشئ حسابات العمال.</p>
      <form onSubmit={submit} className="space-y-4">
        <Field label="الاسم الكامل">
          <Input name="fullName" value={f.fullName} onChange={set('fullName')} autoFocus />
        </Field>
        <Field label="اسم المستخدم" hint="حروف وأرقام بدون مسافات">
          <Input name="username" value={f.username} onChange={set('username')} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="كلمة المرور">
            <PasswordInput name="password" value={f.password} onChange={set('password')} />
          </Field>
          <Field label="تأكيد كلمة المرور">
            <PasswordInput name="confirm" value={f.confirm} onChange={set('confirm')} />
          </Field>
        </div>
        {error && <div className="rounded-2xl bg-clay-coral px-4 py-2.5 text-sm font-semibold text-red-900 shadow-clay-sm">{error}</div>}
        <button type="submit" className="btn btn-primary w-full py-3 text-base" disabled={busy || !f.fullName || !f.username || !f.password}>
          {busy ? <Spinner /> : <UserPlus size={18} />} إنشاء الحساب والدخول
        </button>
      </form>
    </Shell>
  );
}

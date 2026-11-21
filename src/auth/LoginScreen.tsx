import { useState, type FormEvent } from 'react';
import { LogIn, Store, UserPlus, WifiOff } from 'lucide-react';
import { useAuth } from './AuthContext';
import { useShop } from '../context/ShopContext';
import { errMsg } from '../lib/api';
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
    <div className="flex h-full items-center justify-center bg-gradient-to-br from-brand-800 via-brand-900 to-slate-900 p-6">
      <div className="flex w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="hidden w-5/12 flex-col justify-between bg-brand-700 p-8 text-white md:flex">
          <div>
            <div className="mb-6 grid h-14 w-14 place-items-center rounded-xl bg-white/15">
              <Store size={30} />
            </div>
            <h1 className="text-3xl font-bold leading-tight">{shop.name}</h1>
            <p className="mt-2 text-brand-100">نقطة البيع وإدارة المخزون</p>
          </div>
          <div className="flex items-center gap-2 text-sm text-brand-100">
            <WifiOff size={16} /> يعمل بدون إنترنت — بياناتك على هذا الجهاز فقط
          </div>
        </div>
        <div className="flex-1 p-8 md:p-10">{children}</div>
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
        <Field label="اسم المستخدم">
          <Input name="username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus={!username} autoComplete="username" />
        </Field>
        <Field label="كلمة المرور">
          <PasswordInput name="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus={!!username} autoComplete="current-password" />
        </Field>
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-test="login-error">{error}</div>}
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
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
        <button type="submit" className="btn btn-primary w-full py-3 text-base" disabled={busy || !f.fullName || !f.username || !f.password}>
          {busy ? <Spinner /> : <UserPlus size={18} />} إنشاء الحساب والدخول
        </button>
      </form>
    </Shell>
  );
}

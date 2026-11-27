import { useEffect, useState, type FormEvent } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth';
import { ChartColumn, Bot, Home as HomeIcon, Package, Users, LogIn, Store } from 'lucide-react';
import { auth, errText } from './firebase';
import { DataProvider } from './data';
import { cx, ErrorBox, Spinner } from './ui';
import Home from './screens/Home';
import Reports from './screens/Reports';
import Workers from './screens/Workers';
import Stock from './screens/Stock';
import Assistant from './screens/Assistant';

type Tab = 'home' | 'reports' | 'workers' | 'stock' | 'ai';
const TABS: { id: Tab; label: string; icon: typeof HomeIcon }[] = [
  { id: 'home', label: 'الرئيسية', icon: HomeIcon },
  { id: 'reports', label: 'التقارير', icon: ChartColumn },
  { id: 'stock', label: 'المخزون', icon: Package },
  { id: 'workers', label: 'العمال', icon: Users },
  { id: 'ai', label: 'المساعد', icon: Bot },
];

function Login() {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await signInWithEmailAndPassword(auth, email.trim(), pw);
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-full flex-col justify-center gap-6 p-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="clay-bubble h-20 w-20 rounded-[28px] bg-clay-mint text-brand-800">
          <Store size={40} />
        </div>
        <h1 className="text-2xl font-bold">shop</h1>
        <p className="text-sm text-slate-500">ادخل بنفس الحساب المربوط في برنامج الحاسوب (الإعدادات ← السحابة)</p>
      </div>
      <form onSubmit={submit} className="card space-y-4 p-5">
        <div>
          <label className="label">البريد الإلكتروني</label>
          <input className="input" dir="ltr" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
        </div>
        <div>
          <label className="label">كلمة المرور</label>
          <input className="input" dir="ltr" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
        </div>
        <ErrorBox text={err} />
        <button className="btn btn-primary w-full py-3 text-base" disabled={busy || !email || !pw}>
          {busy ? <Spinner /> : <LogIn size={18} />} دخول
        </button>
      </form>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('home');
  useEffect(() => onAuthStateChanged(auth, setUser), []);

  if (user === undefined)
    return (
      <div className="grid h-full place-items-center">
        <Spinner size={32} />
      </div>
    );
  if (!user) return <Login />;

  return (
    <DataProvider uid={user.uid} email={user.email ?? ''}>
      <div className="flex h-full flex-col">
        <main className={cx('min-h-0 flex-1 pb-4', tab === 'ai' ? 'overflow-hidden' : 'overflow-y-auto')}>
          {tab === 'home' && <Home onLogout={() => void signOut(auth)} go={setTab} />}
          {tab === 'reports' && <Reports />}
          {tab === 'stock' && <Stock />}
          {tab === 'workers' && <Workers />}
          {tab === 'ai' && <Assistant />}
        </main>
        <nav className="safe-bottom mx-3 mb-3 grid grid-cols-5 rounded-[26px] bg-clay-surface p-1.5 shadow-clay">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} className={cx('flex flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[11px] font-semibold transition', tab === t.id ? 'nav-active' : 'text-slate-500')}>
              <t.icon size={20} />
              {t.label}
            </button>
          ))}
        </nav>
      </div>
    </DataProvider>
  );
}

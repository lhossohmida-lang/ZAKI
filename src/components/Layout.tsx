import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { KeyRound, LogOut, Store, WifiOff } from 'lucide-react';
import { NAV, canAccess } from '../nav';
import { useAuth } from '../auth/AuthContext';
import { useShop } from '../context/ShopContext';
import { ChangePasswordModal } from './ChangePasswordModal';
import { useFeedback } from './Feedback';

const softBtn =
  'btn btn-sm bg-white/15 text-white shadow-[inset_2px_2px_4px_rgba(255,255,255,.22),inset_-2px_-2px_4px_rgba(0,0,0,.18),3px_4px_8px_rgba(0,0,0,.15)] hover:bg-white/25';

export function Layout() {
  const { user, logout } = useAuth();
  const { shop } = useShop();
  const fb = useFeedback();
  const [pwOpen, setPwOpen] = useState(false);
  const items = NAV.filter((n) => canAccess(user, n));

  return (
    <div className="flex h-full">
      {/* RTL: first flex child sits on the right — a floating teal clay panel */}
      <aside className="clay-teal my-3 ms-3 flex w-60 shrink-0 flex-col rounded-[30px] text-brand-50">
        <div className="flex items-center gap-3 px-4 pb-3 pt-4">
          <div className="clay-bubble h-11 w-11 bg-clay-mint text-brand-800">
            <Store size={22} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-[15px] font-bold text-white">{shop.name}</div>
            <div className="flex items-center gap-1 text-[11px] text-brand-100">
              <WifiOff size={11} /> أوفلاين
            </div>
          </div>
        </div>

        <nav className="nav-scroll min-h-0 flex-1 overflow-y-auto px-3 py-1">
          {items.map(({ path, label, icon: Icon, group }, i) => (
            <div key={path}>
              {i > 0 && items[i - 1].group !== group && <div className="mx-3 my-1.5 h-px rounded-full bg-white/15" />}
              <NavLink
                to={path}
                title={label}
                className={({ isActive }) =>
                  [
                    'mb-0.5 flex items-center gap-3 rounded-2xl px-3 py-[7px] text-[13px] transition',
                    isActive ? 'nav-active' : 'text-brand-50/90 hover:bg-white/10',
                  ].join(' ')
                }
              >
                <Icon size={17} className="shrink-0" />
                <span className="flex-1 truncate">{label}</span>
              </NavLink>
            </div>
          ))}
        </nav>

        <div className="m-3 mt-2 rounded-3xl bg-white/10 p-2.5 shadow-[inset_2px_2px_5px_rgba(255,255,255,.15),inset_-2px_-3px_6px_rgba(0,0,0,.18)]">
          <div className="mb-2 flex items-center gap-2">
            <div className="clay-bubble h-9 w-9 rounded-full bg-clay-peach text-sm font-bold text-brand-900">{user?.fullName.slice(0, 1)}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-white" data-test="current-user">
                {user?.fullName}
              </div>
              <div className="text-[11px] text-brand-100">{user?.role === 'admin' ? 'مدير' : 'عامل'}</div>
            </div>
          </div>
          <div className="flex gap-1.5">
            <button className={`${softBtn} flex-1`} onClick={() => setPwOpen(true)} title="تغيير كلمة المرور">
              <KeyRound size={14} />
            </button>
            <button
              className={`${softBtn} flex-[3]`}
              onClick={async () => {
                if (await fb.confirm({ title: 'تسجيل الخروج', message: 'هل تريد تسجيل الخروج؟', confirmText: 'خروج' })) await logout();
              }}
            >
              <LogOut size={14} /> خروج
            </button>
          </div>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Outlet />
      </main>
      <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
    </div>
  );
}

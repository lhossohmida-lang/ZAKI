import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { KeyRound, LogOut, Store, WifiOff } from 'lucide-react';
import { NAV, canAccess } from '../nav';
import { useAuth } from '../auth/AuthContext';
import { useShop } from '../context/ShopContext';
import { ChangePasswordModal } from './ChangePasswordModal';
import { useFeedback } from './Feedback';

export function Layout() {
  const { user, logout } = useAuth();
  const { shop } = useShop();
  const fb = useFeedback();
  const [pwOpen, setPwOpen] = useState(false);
  const items = NAV.filter((n) => canAccess(user, n));

  return (
    <div className="flex h-full">
      {/* RTL: first flex child sits on the right */}
      <aside className="flex w-56 shrink-0 flex-col bg-brand-900 text-brand-50">
        <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-500/30">
            <Store size={20} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">{shop.name}</div>
            <div className="flex items-center gap-1 text-[11px] text-brand-200">
              <WifiOff size={11} /> أوفلاين
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-2">
          {items.map(({ path, label, icon: Icon, group }, i) => (
            <div key={path}>
              {i > 0 && items[i - 1].group !== group && <div className="mx-3 my-1.5 border-t border-white/10" />}
              <NavLink
                to={path}
                title={label}
                className={({ isActive }) =>
                  [
                    'mb-0.5 flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] transition-colors',
                    isActive ? 'bg-white/15 font-semibold text-white' : 'text-brand-100 hover:bg-white/10',
                  ].join(' ')
                }
              >
                <Icon size={17} className="shrink-0" />
                <span className="flex-1 truncate">{label}</span>
              </NavLink>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 p-3">
          <div className="mb-2 flex items-center gap-2 px-1">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/15 text-sm font-bold">{user?.fullName.slice(0, 1)}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold" data-test="current-user">
                {user?.fullName}
              </div>
              <div className="text-[11px] text-brand-200">{user?.role === 'admin' ? 'مدير' : 'عامل'}</div>
            </div>
          </div>
          <div className="flex gap-1">
            <button className="btn btn-sm flex-1 bg-white/10 text-brand-50 hover:bg-white/20" onClick={() => setPwOpen(true)} title="تغيير كلمة المرور">
              <KeyRound size={14} />
            </button>
            <button
              className="btn btn-sm flex-[3] bg-white/10 text-brand-50 hover:bg-white/20"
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

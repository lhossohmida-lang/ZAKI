import { lazy, Suspense, type ComponentType } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ShieldOff } from 'lucide-react';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { CloseAsk } from './auth/CloseAsk';
import { WorkerCardListener } from './auth/WorkerCardListener';
import { LoginScreen, SetupScreen } from './auth/LoginScreen';
import { FeedbackProvider } from './components/Feedback';
import { Layout } from './components/Layout';
import { Splash } from './components/ui';
import { ShopProvider } from './context/ShopContext';
import { NAV, canAccess, landingPath, type NavItem } from './nav';
import { Dashboard } from './pages/Dashboard';
import { POS } from './pages/pos/POS';

// Rarely-used pages load on demand → faster first paint on old PCs.
const PAGES: Record<string, ComponentType> = {
  '/dashboard': Dashboard,
  '/pos': POS,
  '/sales': lazy(() => import('./pages/Sales')),
  '/assistant': lazy(() => import('./pages/Assistant')),
  '/products': lazy(() => import('./pages/products/Products')),
  '/inventory': lazy(() => import('./pages/Inventory')),
  '/purchases': lazy(() => import('./pages/Purchases')),
  '/credit': lazy(() => import('./pages/Credit')),
  '/expenses': lazy(() => import('./pages/Expenses')),
  '/cash': lazy(() => import('./pages/Cash')),
  '/employees': lazy(() => import('./pages/Employees')),
  '/reports': lazy(() => import('./pages/Reports')),
  '/users': lazy(() => import('./pages/Users')),
  '/audit': lazy(() => import('./pages/AuditLog')),
  '/settings': lazy(() => import('./pages/settings/Settings')),
  '/backup': lazy(() => import('./pages/Backup')),
  '/system': lazy(() => import('./pages/SystemStatus')),
};

/** Route guard: the page is not even mounted without permission (main enforces again on every IPC call). */
function RequireAccess({ item, children }: { item: NavItem; children: React.ReactNode }) {
  const { user } = useAuth();
  if (!canAccess(user, item)) {
    return (
      <div className="grid h-full place-items-center p-8">
        <div className="card max-w-sm p-8 text-center" data-test="forbidden">
          <ShieldOff size={36} className="mx-auto mb-3 text-red-500" />
          <h1 className="mb-1 text-lg font-bold">لا تملك صلاحية</h1>
          <p className="text-sm text-slate-500">ليست لديك صلاحية الوصول إلى «{item.label}». راجع المدير.</p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

function Gate() {
  const { phase, user, error, refresh } = useAuth();
  if (phase === 'loading') return <Splash />;
  if (phase === 'error') return <Splash error={error} onRetry={refresh} />;
  if (phase === 'setup') return <SetupScreen />;
  if (phase === 'login' || !user) return <LoginScreen />;
  const home = landingPath(user);
  return (
    <HashRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Navigate to={home} replace />} />
          {NAV.map((n) => {
            const Page = PAGES[n.path];
            return (
              <Route
                key={n.path}
                path={n.path}
                element={
                  <RequireAccess item={n}>
                    <Suspense fallback={<Splash />}>
                      <Page />
                    </Suspense>
                  </RequireAccess>
                }
              />
            );
          })}
          <Route path="*" element={<Navigate to={home} replace />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}

export default function App() {
  return (
    <FeedbackProvider>
      <ShopProvider>
        <AuthProvider>
          <Gate />
          <CloseAsk />
          <WorkerCardListener />
        </AuthProvider>
      </ShopProvider>
    </FeedbackProvider>
  );
}

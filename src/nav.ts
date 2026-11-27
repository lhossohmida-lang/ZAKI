import {
  Activity,
  Banknote,
  Boxes,
  ChartColumn,
  DatabaseBackup,
  HandCoins,
  History,
  LayoutDashboard,
  type LucideIcon,
  Package,
  Receipt,
  ReceiptText,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Truck,
  Users,
} from 'lucide-react';
import { hasPermission, type Permission, type SessionUser } from '../shared/permissions';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  /** any of these permissions grants access; undefined = every logged-in user */
  perms?: Permission[];
  adminOnly?: boolean;
  group: string;
}

export const NAV: NavItem[] = [
  { path: '/dashboard', label: 'لوحة التحكم', icon: LayoutDashboard, group: 'main' },
  { path: '/assistant', label: 'المساعد الذكي', icon: Sparkles, group: 'main' },
  { path: '/pos', label: 'نقطة البيع', icon: ShoppingCart, perms: ['sell'], group: 'main' },
  { path: '/sales', label: 'المبيعات والمرتجعات', icon: ReceiptText, perms: ['sell', 'reports.view', 'sales.return'], group: 'main' },
  { path: '/products', label: 'المنتجات', icon: Package, group: 'stock' },
  { path: '/inventory', label: 'المخزون والتنبيهات', icon: Boxes, group: 'stock' },
  { path: '/purchases', label: 'المشتريات', icon: Truck, perms: ['purchases'], group: 'stock' },
  { path: '/credit', label: 'الكريديات', icon: HandCoins, perms: ['credit.manage'], group: 'money' },
  { path: '/expenses', label: 'المصاريف', icon: Receipt, perms: ['expenses'], group: 'money' },
  { path: '/cash', label: 'صندوق النقود', icon: Banknote, perms: ['cash'], group: 'money' },
  { path: '/reports', label: 'التقارير', icon: ChartColumn, perms: ['reports.view'], group: 'money' },
  { path: '/employees', label: 'العمال', icon: Users, perms: ['employees'], group: 'admin' },
  { path: '/users', label: 'المستخدمون والصلاحيات', icon: ShieldCheck, adminOnly: true, group: 'admin' },
  { path: '/audit', label: 'سجل النشاط', icon: History, adminOnly: true, group: 'admin' },
  { path: '/settings', label: 'الإعدادات والطباعة', icon: Settings, perms: ['settings'], group: 'admin' },
  { path: '/backup', label: 'النسخ الاحتياطي', icon: DatabaseBackup, adminOnly: true, group: 'admin' },
  { path: '/system', label: 'حالة النظام', icon: Activity, adminOnly: true, group: 'admin' },
];

export function canAccess(user: SessionUser | null, item: NavItem): boolean {
  if (!user) return false;
  if (item.adminOnly) return user.role === 'admin';
  if (!item.perms) return true;
  return item.perms.some((p) => hasPermission(user, p));
}

export function landingPath(user: SessionUser): string {
  if (user.role === 'admin') return '/dashboard';
  if (hasPermission(user, 'sell')) return '/pos';
  return '/dashboard';
}

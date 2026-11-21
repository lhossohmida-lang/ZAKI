// Single source of truth for worker permissions.
// Used by main (enforcement on every IPC call) and renderer (hide buttons/routes).

export const PERMISSIONS = [
  { key: 'sell', label: 'البيع', group: 'البيع' },
  { key: 'sell.discount', label: 'منح خصم عند البيع', group: 'البيع' },
  { key: 'sell.credit', label: 'البيع بالكريدي (آجل)', group: 'البيع' },
  { key: 'sales.return', label: 'إرجاع المبيعات', group: 'البيع' },
  { key: 'products.add', label: 'إضافة منتجات', group: 'المنتجات' },
  { key: 'products.edit', label: 'تعديل المنتجات والأسعار', group: 'المنتجات' },
  { key: 'products.delete', label: 'حذف المنتجات', group: 'المنتجات' },
  { key: 'purchases', label: 'المشتريات واستلام البضاعة', group: 'المنتجات' },
  { key: 'reports.view', label: 'رؤية التقارير', group: 'المال' },
  { key: 'profits.view', label: 'رؤية الأرباح وأسعار الشراء', group: 'المال' },
  { key: 'credit.manage', label: 'إدارة الكريديات والدفعات', group: 'المال' },
  { key: 'expenses', label: 'المصاريف', group: 'المال' },
  { key: 'cash', label: 'صندوق النقود', group: 'المال' },
  { key: 'employees', label: 'إدارة العمال (ساعات وأجور)', group: 'الإدارة' },
  { key: 'settings', label: 'تعديل الإعدادات والطباعة', group: 'الإدارة' },
] as const;

export type Permission = (typeof PERMISSIONS)[number]['key'];

export const ALL_PERMISSIONS: Permission[] = PERMISSIONS.map((p) => p.key);

/** What a newly created worker gets unless the admin ticks more. */
export const DEFAULT_WORKER_PERMISSIONS: Permission[] = ['sell'];

export type Role = 'admin' | 'worker';

export interface SessionUser {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  permissions: Permission[];
}

export function hasPermission(user: SessionUser | null | undefined, perm: Permission): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return user.permissions.includes(perm);
}

/** Purchase prices / costs are visible to whoever manages stock or sees profits. */
export function canSeeCost(user: SessionUser | null | undefined): boolean {
  return (
    hasPermission(user, 'profits.view') ||
    hasPermission(user, 'products.add') ||
    hasPermission(user, 'products.edit') ||
    hasPermission(user, 'purchases')
  );
}

export function sanitizePermissions(input: unknown): Permission[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set<string>(ALL_PERMISSIONS);
  return [...new Set(input.filter((p): p is Permission => typeof p === 'string' && valid.has(p)))];
}

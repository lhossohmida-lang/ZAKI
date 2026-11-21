import { useMemo, useState } from 'react';
import { History } from 'lucide-react';
import type { AuditRow } from '../../shared/types';
import { PERMISSIONS } from '../../shared/permissions';
import { api } from '../lib/api';
import { useAsync, usePaged } from '../lib/hooks';
import { useShop } from '../context/ShopContext';
import { DateRangeBar, PageHeader, Select, cx, initialRange } from '../components/ui';
import { VirtualTable, type Column } from '../components/VirtualTable';

const ACTIONS: Record<string, [string, string]> = {
  'auth.login': ['تسجيل دخول', 'bg-slate-100 text-slate-600'],
  'auth.logout': ['تسجيل خروج', 'bg-slate-100 text-slate-600'],
  'auth.login_failed': ['محاولة دخول فاشلة', 'bg-red-100 text-red-700'],
  'auth.login_blocked': ['دخول حساب موقوف', 'bg-red-100 text-red-700'],
  'auth.setup': ['إنشاء حساب المدير', 'bg-brand-100 text-brand-800'],
  'auth.password_change': ['تغيير كلمة المرور', 'bg-slate-100 text-slate-600'],
  'user.create': ['إنشاء مستخدم', 'bg-brand-100 text-brand-800'],
  'user.update': ['تعديل مستخدم', 'bg-brand-100 text-brand-800'],
  'user.password_reset': ['إعادة تعيين كلمة مرور', 'bg-amber-100 text-amber-800'],
  'sale.create': ['بيع', 'bg-emerald-100 text-emerald-800'],
  'sale.return': ['إرجاع', 'bg-orange-100 text-orange-800'],
  'product.create': ['إضافة منتج', 'bg-sky-100 text-sky-800'],
  'product.update': ['تعديل منتج', 'bg-sky-100 text-sky-800'],
  'product.price_change': ['تعديل سعر', 'bg-amber-100 text-amber-800'],
  'product.delete': ['حذف منتج', 'bg-red-100 text-red-700'],
  'product.stock_adjust': ['تعديل مخزون', 'bg-amber-100 text-amber-800'],
  'purchase.create': ['شراء', 'bg-sky-100 text-sky-800'],
  'customer.create': ['زبون جديد', 'bg-slate-100 text-slate-600'],
  'customer.update': ['تعديل زبون', 'bg-slate-100 text-slate-600'],
  'customer.delete': ['حذف زبون', 'bg-red-100 text-red-700'],
  'credit.payment': ['دفعة كريدي', 'bg-emerald-100 text-emerald-800'],
  'credit.adjust': ['تسوية دين', 'bg-amber-100 text-amber-800'],
  'expense.create': ['مصروف', 'bg-slate-100 text-slate-600'],
  'expense.delete': ['حذف مصروف', 'bg-red-100 text-red-700'],
  'cash.open': ['فتح الصندوق', 'bg-slate-100 text-slate-600'],
  'cash.close': ['إغلاق الصندوق', 'bg-slate-100 text-slate-600'],
  'cash.deposit': ['إيداع', 'bg-slate-100 text-slate-600'],
  'cash.withdraw': ['سحب من الصندوق', 'bg-amber-100 text-amber-800'],
  'employee.create': ['عامل جديد', 'bg-slate-100 text-slate-600'],
  'employee.update': ['تعديل عامل', 'bg-slate-100 text-slate-600'],
  'employee.clock_in': ['حضور', 'bg-slate-100 text-slate-600'],
  'employee.clock_out': ['انصراف', 'bg-slate-100 text-slate-600'],
  'employee.pay': ['دفع أجرة', 'bg-slate-100 text-slate-600'],
  'settings.update': ['تعديل الإعدادات', 'bg-slate-100 text-slate-600'],
  'backup.export': ['نسخة احتياطية', 'bg-slate-100 text-slate-600'],
  'backup.restore': ['استعادة نسخة', 'bg-red-100 text-red-700'],
};

const permLabel = (k: string) => PERMISSIONS.find((p) => p.key === k)?.label ?? k;

function describe(r: AuditRow, money: (n: number) => string): string {
  const d = r.details as Record<string, unknown>;
  switch (r.action) {
    case 'auth.login_failed':
      return `باسم «${d.username}»`;
    case 'user.create':
      return `${d.username} (${d.role === 'admin' ? 'مدير' : 'عامل'})`;
    case 'user.update': {
      const ch = (d.changes ?? {}) as Record<string, unknown>;
      const parts: string[] = [];
      if (ch.active) parts.push((ch.active as boolean[])[1] ? 'تفعيل' : 'إيقاف');
      if (ch.role) parts.push(`الدور ← ${(ch.role as string[])[1] === 'admin' ? 'مدير' : 'عامل'}`);
      const perms = ch.permissions as { added: string[]; removed: string[] } | undefined;
      if (perms?.added.length) parts.push('+ ' + perms.added.map(permLabel).join('، '));
      if (perms?.removed.length) parts.push('- ' + perms.removed.map(permLabel).join('، '));
      if (ch.fullName || ch.username) parts.push('الاسم');
      return `${d.username}: ${parts.join(' · ')}`;
    }
    case 'user.password_reset':
      return String(d.username ?? '');
    case 'sale.create':
      return `وصل ${d.receiptNo} — ${money(Number(d.total))}${Number(d.discount) > 0 ? ` (خصم ${money(Number(d.discount))})` : ''}${d.customer ? ` — ${d.customer}` : ''}`;
    case 'sale.return':
      return `وصل ${d.receiptNo} — ${money(Number(d.amount))}`;
    case 'product.price_change':
    case 'product.update': {
      const ch = (d.changes ?? {}) as Record<string, [unknown, unknown]>;
      const parts = Object.entries(ch).map(([k, [a, b]]) => `${{ sellingPrice: 'سعر البيع', purchasePrice: 'سعر الشراء', name: 'الاسم', category: 'الفئة', type: 'النوع' }[k] ?? k}: ${a} ← ${b}`);
      return `${d.name}: ${parts.join(' · ')}`;
    }
    case 'product.create':
    case 'product.delete':
      return String(d.name ?? '');
    case 'product.stock_adjust':
      return `${d.name}: ${d.from} ← ${d.to}${d.note ? ` (${d.note})` : ''}`;
    case 'purchase.create':
      return `${d.supplier || 'بدون مورّد'} — ${money(Number(d.total))}`;
    case 'credit.payment':
    case 'credit.adjust':
      return `${d.name}: ${money(Number(d.amount))}`;
    case 'expense.create':
    case 'expense.delete':
      return `${d.title}: ${money(Number(d.amount))}`;
    case 'cash.close':
      return `متوقع ${money(Number(d.expected))} — معدود ${money(Number(d.counted))} — فرق ${money(Number(d.diff))}`;
    case 'cash.open':
      return money(Number(d.openingAmount));
    case 'cash.deposit':
    case 'cash.withdraw':
    case 'employee.pay':
      return `${d.name ?? ''} ${money(Number(d.amount))} ${d.note ?? ''}`;
    case 'settings.update':
      return String(d.key ?? '');
    default:
      return Object.keys(d).length ? JSON.stringify(d) : '';
  }
}

export default function AuditLog() {
  const { money } = useShop();
  const [range, setRange] = useState(initialRange('week'));
  const [userId, setUserId] = useState<number | null>(null);
  const [action, setAction] = useState('');
  const users = useAsync(() => api('users:list'), []);
  const paged = usePaged((cursor) => api('audit:list', { from: range.from, to: range.to, userId, action, cursor, limit: 80 }), [range.from, range.to, userId, action]);

  const cols = useMemo<Column<AuditRow>[]>(
    () => [
      { key: 'd', title: 'الوقت', width: '150px', render: (r) => <span className="num text-xs">{r.createdAt}</span> },
      { key: 'u', title: 'المستخدم', width: '140px', render: (r) => r.userName ?? <span className="text-slate-400">—</span> },
      { key: 'a', title: 'العملية', width: '160px', render: (r) => <span className={cx('badge', ACTIONS[r.action]?.[1] ?? 'bg-slate-100')}>{ACTIONS[r.action]?.[0] ?? r.action}</span> },
      { key: 'x', title: 'التفاصيل', width: '1fr', render: (r) => <span className="text-xs text-slate-600" title={describe(r, money)}>{describe(r, money)}</span> },
    ],
    [money],
  );

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader title="سجل النشاط" icon={<History size={20} />} sub="من فعل ماذا ومتى — لمراقبة البيع، الحذف وتعديل الأسعار" />
      <div className="mb-3 flex flex-wrap gap-2">
        <DateRangeBar value={range} onChange={setRange} />
        <Select value={userId ?? ''} onChange={(e) => setUserId(e.target.value ? Number(e.target.value) : null)} className="w-44">
          <option value="">كل المستخدمين</option>
          {(users.data ?? []).map((u) => (
            <option key={u.id} value={u.id}>
              {u.fullName}
            </option>
          ))}
        </Select>
        <Select value={action} onChange={(e) => setAction(e.target.value)} className="w-48">
          <option value="">كل العمليات</option>
          <option value="auth.">الدخول والخروج</option>
          <option value="auth.login_failed">محاولات فاشلة</option>
          <option value="sale.">المبيعات والمرتجعات</option>
          <option value="product.">المنتجات</option>
          <option value="product.price_change">تعديل الأسعار</option>
          <option value="product.delete">حذف المنتجات</option>
          <option value="user.">المستخدمون</option>
          <option value="cash.">الصندوق</option>
          <option value="credit.">الكريدي</option>
          <option value="expense.">المصاريف</option>
          <option value="settings.">الإعدادات</option>
        </Select>
      </div>
      <VirtualTable columns={cols} rows={paged.rows} rowKey={(r) => r.id} hasMore={paged.hasMore} loading={paged.loading} loadMore={paged.loadMore} error={paged.error} rowHeight={40} emptyText="لا نشاط في هذه الفترة" />
    </div>
  );
}

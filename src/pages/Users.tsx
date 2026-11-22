import { useEffect, useState } from 'react';
import { KeyRound, Pencil, ShieldCheck, UserPlus } from 'lucide-react';
import { ALL_PERMISSIONS, PERMISSIONS, type Permission, type Role } from '../../shared/permissions';
import type { UserRow } from '../../shared/types';
import { api } from '../lib/api';
import { useAsync } from '../lib/hooks';
import { useAuth } from '../auth/AuthContext';
import { useFeedback } from '../components/Feedback';
import { Modal } from '../components/Modal';
import { Field, Input, PageHeader, PasswordInput, Spinner, Splash, Toggle, cx } from '../components/ui';

export function PermissionPicker({ value, onChange, disabled }: { value: Permission[]; onChange: (p: Permission[]) => void; disabled?: boolean }) {
  const groups = [...new Set(PERMISSIONS.map((p) => p.group))];
  const toggle = (k: Permission, on: boolean) => onChange(on ? [...value, k] : value.filter((x) => x !== k));
  return (
    <div className="space-y-3">
      {!disabled && (
        <div className="flex gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onChange([...ALL_PERMISSIONS])}>
            تحديد الكل
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onChange([])}>
            إلغاء الكل
          </button>
        </div>
      )}
      {groups.map((g) => (
        <fieldset key={g} className="clay-inset rounded-3xl px-4 pb-3 pt-1">
          <legend className="badge mb-2 bg-clay-surface text-slate-600">{g}</legend>
          <div className="grid grid-cols-2 gap-2">
            {PERMISSIONS.filter((p) => p.group === g).map((p) => (
              <label key={p.key} className={cx('flex items-center gap-2 text-sm', disabled ? 'opacity-60' : 'cursor-pointer')}>
                <input type="checkbox" className="h-4 w-4 accent-brand-600" data-perm={p.key} checked={disabled || value.includes(p.key)} disabled={disabled} onChange={(e) => toggle(p.key, e.target.checked)} />
                {p.label}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function UserForm({ open, user, onClose, onSaved }: { open: boolean; user: UserRow | null; onClose: () => void; onSaved: () => void }) {
  const fb = useFeedback();
  const [f, setF] = useState({ fullName: '', username: '', password: '', confirm: '', role: 'worker' as Role, permissions: [] as Permission[], active: true });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (user) setF({ fullName: user.fullName, username: user.username, password: '', confirm: '', role: user.role, permissions: user.role === 'admin' ? [] : user.permissions, active: user.active });
    else {
      setF({ fullName: '', username: '', password: '', confirm: '', role: 'worker', permissions: ['sell'], active: true });
      api('settings:get', { key: 'worker_default_permissions' })
        .then((p) => setF((x) => ({ ...x, permissions: p as Permission[] })))
        .catch(() => undefined);
    }
  }, [open, user]);

  const save = async () => {
    if (!user && f.password !== f.confirm) return fb.error('كلمتا المرور غير متطابقتين');
    setBusy(true);
    try {
      if (user) await api('users:update', { id: user.id, fullName: f.fullName, username: f.username, role: f.role, permissions: f.permissions, active: f.active });
      else await api('users:create', { fullName: f.fullName, username: f.username, password: f.password, role: f.role, permissions: f.permissions });
      fb.success(user ? 'تم حفظ التعديلات' : 'تم إنشاء الحساب');
      onSaved();
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={user ? `تعديل: ${user.fullName}` : 'مستخدم جديد'}
      width="max-w-2xl"
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy} data-test="save-user">
            {busy && <Spinner size={14} />} حفظ
          </button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="الاسم الكامل">
            <Input name="fullName" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} autoFocus />
          </Field>
          <Field label="اسم المستخدم">
            <Input name="username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
          </Field>
          {!user && (
            <>
              <Field label="كلمة المرور">
                <PasswordInput name="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
              </Field>
              <Field label="تأكيد كلمة المرور">
                <PasswordInput name="confirm" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} />
              </Field>
            </>
          )}
        </div>
        <div>
          <label className="label">الدور</label>
          <div className="flex gap-2">
            {(
              [
                ['worker', 'عامل', 'يرى فقط ما تسمح به الصلاحيات'],
                ['admin', 'مدير', 'كل الصلاحيات + إدارة المستخدمين'],
              ] as const
            ).map(([r, t, d]) => (
              <button type="button" key={r} onClick={() => setF({ ...f, role: r })} className={cx('flex-1 rounded-2xl p-3 text-right shadow-clay-sm transition', f.role === r ? 'bg-clay-mint ring-2 ring-brand-400/60' : 'bg-clay-surface')}>
                <div className="font-bold">{t}</div>
                <div className="text-xs text-slate-500">{d}</div>
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="label">الصلاحيات</label>
          <PermissionPicker value={f.permissions} onChange={(p) => setF({ ...f, permissions: p })} disabled={f.role === 'admin'} />
        </div>
        {user && <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label="الحساب نشط (إلغاء التفعيل يمنع الدخول)" />}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function Users() {
  const fb = useFeedback();
  const { user: me } = useAuth();
  const list = useAsync(() => api('users:list'), []);
  const [form, setForm] = useState<{ open: boolean; user: UserRow | null }>({ open: false, user: null });
  const [pw, setPw] = useState<UserRow | null>(null);
  const [newPw, setNewPw] = useState('');

  if (!list.data) return <Splash error={list.error} onRetry={list.reload} />;

  return (
    <div className="flex h-full flex-col overflow-y-auto p-5">
      <PageHeader
        title="المستخدمون والصلاحيات"
        icon={<ShieldCheck size={20} />}
        sub="المدير يُنشئ حسابات العمال ويحدد لكل عامل ما يستطيع فعله"
        actions={
          <button className="btn btn-primary" onClick={() => setForm({ open: true, user: null })} data-test="add-user">
            <UserPlus size={16} /> مستخدم جديد
          </button>
        }
      />
      <div className="card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="p-3 text-right">الاسم</th>
              <th className="p-3 text-right">اسم المستخدم</th>
              <th className="p-3">الدور</th>
              <th className="p-3">الصلاحيات</th>
              <th className="p-3">الحالة</th>
              <th className="p-3">آخر دخول</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data.map((u) => (
              <tr key={u.id} className={cx('border-b border-slate-100', !u.active && 'opacity-50')} data-test-user={u.username}>
                <td className="p-3 font-semibold">
                  {u.fullName} {u.id === me?.id && <span className="badge bg-brand-50 text-brand-700">أنت</span>}
                </td>
                <td className="num p-3 text-right">{u.username}</td>
                <td className="p-3 text-center">
                  <span className={cx('badge', u.role === 'admin' ? 'bg-brand-100 text-brand-800' : 'bg-slate-100 text-slate-700')}>{u.role === 'admin' ? 'مدير' : 'عامل'}</span>
                </td>
                <td className="p-3 text-center text-xs" title={u.role === 'admin' ? '' : PERMISSIONS.filter((p) => u.permissions.includes(p.key)).map((p) => p.label).join('، ')}>
                  {u.role === 'admin' ? 'كل الصلاحيات' : `${u.permissions.length} من ${ALL_PERMISSIONS.length}`}
                </td>
                <td className="p-3 text-center">{u.active ? <span className="badge bg-emerald-50 text-emerald-700">نشط</span> : <span className="badge bg-red-50 text-red-700">موقوف</span>}</td>
                <td className="num p-3 text-center text-xs">{u.lastLoginAt ?? '—'}</td>
                <td className="p-3">
                  <div className="flex justify-end gap-1">
                    <button className="btn btn-ghost btn-sm" onClick={() => setForm({ open: true, user: u })}>
                      <Pencil size={14} /> تعديل
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => (setPw(u), setNewPw(''))}>
                      <KeyRound size={14} /> كلمة المرور
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <UserForm
        open={form.open}
        user={form.user}
        onClose={() => setForm({ open: false, user: null })}
        onSaved={() => {
          setForm({ open: false, user: null });
          void list.reload();
        }}
      />
      <Modal
        open={!!pw}
        onClose={() => setPw(null)}
        title={`كلمة مرور جديدة: ${pw?.fullName ?? ''}`}
        width="max-w-sm"
        footer={
          <button
            className="btn btn-primary"
            disabled={newPw.length < 4}
            onClick={() =>
              pw &&
              api('users:resetPassword', { id: pw.id, password: newPw })
                .then(() => (fb.success('تم تعيين كلمة المرور'), setPw(null)))
                .catch(fb.error)
            }
          >
            حفظ
          </button>
        }
      >
        <Field label="كلمة المرور الجديدة" hint="4 أحرف على الأقل">
          <PasswordInput value={newPw} onChange={(e) => setNewPw(e.target.value)} autoFocus />
        </Field>
      </Modal>
    </div>
  );
}

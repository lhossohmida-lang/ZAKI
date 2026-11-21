import { useEffect, useMemo, useState } from 'react';
import { Clock, LogIn, LogOut, Pencil, Plus, Users, Wallet } from 'lucide-react';
import type { Employee, EmployeeInput, PayType, Shift, WageRow } from '../../shared/types';
import { api } from '../lib/api';
import { useAsync, usePaged } from '../lib/hooks';
import { useShop } from '../context/ShopContext';
import { useFeedback } from '../components/Feedback';
import { Modal } from '../components/Modal';
import { DateRangeBar, Empty, Field, Input, NumberInput, PageHeader, Select, Spinner, Tabs, Toggle, cx, initialRange, numStr, toNum } from '../components/ui';
import { VirtualTable, type Column } from '../components/VirtualTable';

const PAY: Record<PayType, string> = { hourly: 'بالساعة', daily: 'يومي', monthly: 'شهري' };

function EmployeeForm({ emp, open, onClose, onSaved }: { emp: Employee | null; open: boolean; onClose: () => void; onSaved: () => void }) {
  const fb = useFeedback();
  const init = (): Record<string, string | boolean> =>
    emp
      ? { name: emp.name, phone: emp.phone, payType: emp.payType, hourlyRate: numStr(emp.hourlyRate), fixedDaily: numStr(emp.fixedDaily), monthlySalary: numStr(emp.monthlySalary), active: emp.active }
      : { name: '', phone: '', payType: 'daily', hourlyRate: '', fixedDaily: '', monthlySalary: '', active: true };
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setF(init());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, emp]);
  const s = (k: string) => (v: string | boolean) => setF({ ...f, [k]: v });
  const save = async () => {
    setBusy(true);
    try {
      const input: EmployeeInput = {
        id: emp?.id,
        name: String(f.name),
        phone: String(f.phone),
        payType: f.payType as PayType,
        hourlyRate: toNum(String(f.hourlyRate)),
        fixedDaily: toNum(String(f.fixedDaily)),
        monthlySalary: toNum(String(f.monthlySalary)),
        active: !!f.active,
      };
      await api('employees:save', input);
      fb.success('تم الحفظ');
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
      title={emp ? 'تعديل عامل' : 'عامل جديد'}
      width="max-w-md"
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy && <Spinner size={14} />} حفظ
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="الاسم">
          <Input value={String(f.name)} onChange={(e) => s('name')(e.target.value)} autoFocus />
        </Field>
        <Field label="الهاتف">
          <Input value={String(f.phone)} onChange={(e) => s('phone')(e.target.value)} />
        </Field>
        <Field label="نوع الأجر">
          <Select value={String(f.payType)} onChange={(e) => s('payType')(e.target.value)}>
            <option value="hourly">بالساعة</option>
            <option value="daily">أجر يومي ثابت</option>
            <option value="monthly">راتب شهري</option>
          </Select>
        </Field>
        {f.payType === 'hourly' && (
          <Field label="أجر الساعة">
            <NumberInput value={String(f.hourlyRate)} onChange={s('hourlyRate')} />
          </Field>
        )}
        {f.payType === 'daily' && (
          <Field label="الأجر اليومي">
            <NumberInput value={String(f.fixedDaily)} onChange={s('fixedDaily')} />
          </Field>
        )}
        {f.payType === 'monthly' && (
          <Field label="الراتب الشهري">
            <NumberInput value={String(f.monthlySalary)} onChange={s('monthlySalary')} />
          </Field>
        )}
        {emp && <Toggle checked={!!f.active} onChange={s('active')} label="نشط" />}
      </div>
    </Modal>
  );
}

export default function Employees() {
  const { money } = useShop();
  const fb = useFeedback();
  const [tab, setTab] = useState<'staff' | 'shifts' | 'wages'>('staff');
  const list = useAsync(() => api('employees:list', { includeInactive: true }), []);
  const [form, setForm] = useState<{ open: boolean; emp: Employee | null }>({ open: false, emp: null });
  const [range, setRange] = useState(initialRange('month'));
  const shifts = usePaged((cursor) => api('employees:shifts', { from: range.from, to: range.to, cursor, limit: 60 }), [range.from, range.to, tab]);
  const wages = useAsync(() => (tab === 'wages' ? api('employees:wages', { from: range.from, to: range.to }) : Promise.resolve([] as WageRow[])), [tab, range.from, range.to]);
  const [pay, setPay] = useState<WageRow | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payCash, setPayCash] = useState(true);

  const clock = async (e: Employee) => {
    try {
      const u = await api('employees:clock', { id: e.id });
      fb.success(u.openShiftId ? `${e.name}: تسجيل دخول` : `${e.name}: تسجيل خروج`);
      void list.reload();
    } catch (err) {
      fb.error(err);
    }
  };

  const shiftCols = useMemo<Column<Shift>[]>(
    () => [
      { key: 'n', title: 'العامل', width: '1.5fr', render: (s) => s.employeeName },
      { key: 'i', title: 'الدخول', width: '150px', render: (s) => <span className="num text-xs">{s.clockIn}</span> },
      { key: 'o', title: 'الخروج', width: '150px', render: (s) => (s.clockOut ? <span className="num text-xs">{s.clockOut}</span> : <span className="badge bg-emerald-50 text-emerald-700">يعمل الآن</span>) },
      { key: 'h', title: 'الساعات', width: '90px', render: (s) => <span className="num">{s.hours == null ? '—' : numStr(s.hours)}</span> },
    ],
    [],
  );

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="العمال"
        icon={<Users size={20} />}
        sub="الحضور، الساعات، والأجور"
        actions={
          <button className="btn btn-primary" onClick={() => setForm({ open: true, emp: null })}>
            <Plus size={16} /> عامل جديد
          </button>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { value: 'staff', label: 'العمال والحضور' },
            { value: 'shifts', label: 'الورديات' },
            { value: 'wages', label: 'الأجور' },
          ]}
        />
        {tab !== 'staff' && <DateRangeBar value={range} onChange={setRange} />}
      </div>

      {tab === 'staff' && (
        <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-1 gap-3 overflow-y-auto md:grid-cols-2 xl:grid-cols-3">
          {(list.data ?? []).length === 0 && !list.loading && <Empty text="لا عمال بعد" />}
          {(list.data ?? []).map((e) => (
            <div key={e.id} className={cx('card p-4', !e.active && 'opacity-50')}>
              <div className="mb-2 flex items-start justify-between">
                <div>
                  <div className="font-bold">{e.name}</div>
                  <div className="text-xs text-slate-500">
                    {PAY[e.payType]} — <span className="num">{money(e.payType === 'hourly' ? e.hourlyRate : e.payType === 'daily' ? e.fixedDaily : e.monthlySalary)}</span>
                  </div>
                </div>
                <button className="rounded p-1 text-slate-400 hover:bg-slate-100" onClick={() => setForm({ open: true, emp: e })}>
                  <Pencil size={15} />
                </button>
              </div>
              {e.openShiftId ? (
                <div className="mb-2 flex items-center gap-1 text-xs text-emerald-700">
                  <Clock size={13} /> يعمل منذ <span className="num">{e.openShiftStart?.slice(11, 16)}</span>
                </div>
              ) : (
                <div className="mb-2 text-xs text-slate-400">غير حاضر</div>
              )}
              {e.active && (
                <button className={cx('btn w-full', e.openShiftId ? 'btn-outline text-red-600' : 'btn-primary')} onClick={() => clock(e)}>
                  {e.openShiftId ? <LogOut size={15} /> : <LogIn size={15} />} {e.openShiftId ? 'تسجيل خروج' : 'تسجيل دخول'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'shifts' && <VirtualTable columns={shiftCols} rows={shifts.rows} rowKey={(s) => s.id} hasMore={shifts.hasMore} loading={shifts.loading} loadMore={shifts.loadMore} emptyText="لا ورديات في هذه الفترة" />}

      {tab === 'wages' && (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="p-3 text-right">العامل</th>
                <th className="p-3">النوع</th>
                <th className="p-3">الساعات</th>
                <th className="p-3">الأيام</th>
                <th className="p-3">المستحق</th>
                <th className="p-3">المدفوع</th>
                <th className="p-3">الباقي</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {wages.loading && (
                <tr>
                  <td colSpan={8} className="p-6 text-center">
                    <Spinner />
                  </td>
                </tr>
              )}
              {(wages.data ?? []).map((w) => (
                <tr key={w.employeeId} className="border-b border-slate-100">
                  <td className="p-3 font-semibold">{w.name}</td>
                  <td className="p-3 text-center">{PAY[w.payType]}</td>
                  <td className="num p-3 text-center">{numStr(w.hours)}</td>
                  <td className="num p-3 text-center">{w.days}</td>
                  <td className="num p-3 text-center">{money(w.due)}</td>
                  <td className="num p-3 text-center text-emerald-700">{money(w.paid)}</td>
                  <td className={cx('num p-3 text-center font-bold', w.balance > 0 ? 'text-red-600' : 'text-slate-500')}>{money(w.balance)}</td>
                  <td className="p-3">
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        setPay(w);
                        setPayAmount(w.balance > 0 ? String(w.balance) : '');
                      }}
                    >
                      <Wallet size={13} /> دفع
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="p-3 text-xs text-slate-500">الراتب الشهري يُحسب نسبياً حسب عدد أيام الفترة (÷ 30). الأجر اليومي = عدد الأيام التي سُجّل فيها حضور.</p>
        </div>
      )}

      <EmployeeForm
        open={form.open}
        emp={form.emp}
        onClose={() => setForm({ open: false, emp: null })}
        onSaved={() => {
          setForm({ open: false, emp: null });
          void list.reload();
        }}
      />
      <Modal
        open={!!pay}
        onClose={() => setPay(null)}
        title={`دفع أجرة: ${pay?.name ?? ''}`}
        width="max-w-sm"
        footer={
          <button
            className="btn btn-primary"
            disabled={!payAmount}
            onClick={() =>
              pay &&
              api('employees:pay', { id: pay.employeeId, amount: toNum(payAmount), note: '', payFromCash: payCash, from: range.from, to: range.to })
                .then(() => {
                  fb.success('تم تسجيل الدفع');
                  setPay(null);
                  void wages.reload();
                })
                .catch(fb.error)
            }
          >
            تأكيد
          </button>
        }
      >
        <div className="space-y-3">
          <Field label="المبلغ">
            <NumberInput value={payAmount} onChange={setPayAmount} autoFocus />
          </Field>
          <Toggle checked={payCash} onChange={setPayCash} label="الدفع من صندوق النقود" />
        </div>
      </Modal>
    </div>
  );
}

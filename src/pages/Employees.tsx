import { useEffect, useMemo, useState } from 'react';
import { Barcode, CalendarDays, CheckCircle2, CircleDashed, Pencil, Plus, Printer, RefreshCw, Users, Wallet } from 'lucide-react';
import type { Employee, EmployeeInput, PayType, WageRow } from '../../shared/types';
import { api } from '../lib/api';
import { useAsync } from '../lib/hooks';
import { useShop } from '../context/ShopContext';
import { useFeedback } from '../components/Feedback';
import { Modal } from '../components/Modal';
import { DateRangeBar, Empty, Field, Input, NumberInput, PageHeader, Select, Spinner, Tabs, Toggle, cx, initialRange, numStr, toNum } from '../components/ui';
import { AttendanceCalendar, CardsPreview, workerCardsHtml } from './employees/WorkerCards';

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
            {f.payType === 'hourly' && <option value="hourly">بالساعة (قديم)</option>}
            <option value="daily">أجر يومي (يُحسب كل يوم مسح فيه بطاقته)</option>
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
  const { money, shop } = useShop();
  const fb = useFeedback();
  const [tab, setTab] = useState<'staff' | 'wages'>('staff');
  const list = useAsync(() => api('employees:list', { includeInactive: true }), []);
  const [form, setForm] = useState<{ open: boolean; emp: Employee | null }>({ open: false, emp: null });
  const [range, setRange] = useState(initialRange('month'));
  const wages = useAsync(() => (tab === 'wages' ? api('employees:wages', { from: range.from, to: range.to }) : Promise.resolve([] as WageRow[])), [tab, range.from, range.to]);
  const [pay, setPay] = useState<WageRow | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payCash, setPayCash] = useState(true);
  const [cal, setCal] = useState<Employee | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());

  // a worker scanned his card somewhere in the app → refresh "present today"
  useEffect(() => {
    const h = () => void list.reload();
    window.addEventListener('shoppos:attendance-changed', h);
    return () => window.removeEventListener('shoppos:attendance-changed', h);
  }, [list]);

  const staff = useMemo(() => list.data ?? [], [list.data]);
  const active = staff.filter((e) => e.active);
  const presentCount = active.filter((e) => e.presentToday).length;
  const togglePick = (id: number) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allPicked = active.length > 0 && active.every((e) => picked.has(e.id));

  const [previewCards, setPreviewCards] = useState<Employee[] | null>(null);
  // first a preview of the cards, then print from there
  const printCards = () => {
    const emps = staff.filter((e) => picked.has(e.id));
    if (emps.length) setPreviewCards(emps);
  };
  const doPrint = async (target: 'a4' | 'receipt') => {
    if (!previewCards) return;
    try {
      if (target === 'receipt') {
        const r = await api('print:workerCards', { ids: previewCards.map((e) => e.id) });
        fb.success(`أُرسلت ${r.cards} بطاقة لطابعة الوصل`);
      } else await api('print:html', { html: workerCardsHtml(previewCards, shop) });
      setPreviewCards(null);
    } catch (e) {
      fb.error(e);
    }
  };
  const newCard = async (e: Employee) => {
    const ok = await fb.confirm({
      title: 'بطاقة جديدة',
      message: `توليد باركود جديد لـ«${e.name}»؟ البطاقة القديمة لن تعمل بعد الآن (استعمله عند ضياع البطاقة).`,
      danger: true,
    });
    if (!ok) return;
    try {
      await api('employees:newCard', { id: e.id });
      fb.success('تم توليد بطاقة جديدة — اطبعها');
      void list.reload();
    } catch (err) {
      fb.error(err);
    }
  };

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="العمال"
        icon={<Users size={20} />}
        sub="بطاقات الحضور بالباركود، تقويم الحضور، والأجور"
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
            { value: 'wages', label: 'الأجور' },
          ]}
        />
        {tab === 'wages' && <DateRangeBar value={range} onChange={setRange} />}
        {tab === 'staff' && (
          <>
            <span className="badge bg-emerald-50 text-emerald-700" data-test="present-count">
              حاضر اليوم: <span className="num">{presentCount}</span> / <span className="num">{active.length}</span>
            </span>
            <span className="mx-auto" />
            <button className="btn btn-ghost btn-sm" onClick={() => setPicked(allPicked ? new Set() : new Set(active.map((e) => e.id)))}>
              {allPicked ? 'إلغاء التحديد' : 'تحديد الكل'}
            </button>
            <button className="btn btn-outline" onClick={printCards} disabled={picked.size === 0} data-test="print-cards">
              <Printer size={16} /> طباعة البطاقات {picked.size > 0 && <span className="num">({picked.size})</span>}
            </button>
          </>
        )}
      </div>

      {tab === 'staff' && (
        <>
          <p className="mb-3 rounded-2xl bg-clay-butter/60 px-4 py-2 text-xs text-slate-700">
            <Barcode size={13} className="me-1 inline" /> العامل يمسح بطاقته بماسح الباركود في أي شاشة (حتى شاشة الدخول) فيُسجَّل حاضراً اليوم مرة واحدة ويُحسب له أجر اليوم.
          </p>
          <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-1 gap-3 overflow-y-auto md:grid-cols-2 xl:grid-cols-3">
            {staff.length === 0 && !list.loading && <Empty text="لا عمال بعد" />}
            {staff.map((e) => (
              <div
                key={e.id}
                data-test="worker-card"
                data-name={e.name}
                onClick={() => setCal(e)}
                className={cx('card cursor-pointer p-4 transition hover:-translate-y-0.5', !e.active && 'opacity-50', picked.has(e.id) && 'ring-2 ring-brand-500')}
              >
                <div className="mb-2 flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-brand-600"
                    checked={picked.has(e.id)}
                    onClick={(ev) => ev.stopPropagation()}
                    onChange={() => togglePick(e.id)}
                    title="تحديد لطباعة البطاقة"
                    data-test="pick-worker"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold">{e.name}</div>
                    <div className="text-xs text-slate-500">
                      {PAY[e.payType]} — <span className="num">{money(e.payType === 'hourly' ? e.hourlyRate : e.payType === 'daily' ? e.fixedDaily : e.monthlySalary)}</span>
                    </div>
                  </div>
                  <button className="rounded p-1 text-slate-400 hover:bg-slate-100" onClick={(ev) => (ev.stopPropagation(), setForm({ open: true, emp: e }))} title="تعديل">
                    <Pencil size={15} />
                  </button>
                </div>
                {e.presentToday ? (
                  <div className="mb-2 flex items-center gap-1 text-sm font-semibold text-emerald-700">
                    <CheckCircle2 size={15} /> حاضر اليوم
                  </div>
                ) : (
                  <div className="mb-2 flex items-center gap-1 text-sm text-slate-400">
                    <CircleDashed size={15} /> لم يحضر بعد اليوم
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="flex items-center gap-1">
                    <Barcode size={13} /> <span className="num" dir="ltr">{e.cardCode}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <button className="flex items-center gap-1 hover:text-slate-800" onClick={(ev) => (ev.stopPropagation(), newCard(e))} title="بطاقة جديدة (عند الضياع)">
                      <RefreshCw size={12} />
                    </button>
                    <span className="flex items-center gap-1 text-brand-700">
                      <CalendarDays size={13} /> السجل
                    </span>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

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

      <CardsPreview emps={previewCards} onClose={() => setPreviewCards(null)} onPrint={doPrint} />
      <AttendanceCalendar emp={cal} onClose={() => setCal(null)} onChanged={() => void list.reload()} />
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

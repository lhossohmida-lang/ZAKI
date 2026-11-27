// Workers: who is present today + the month calendar (green present, red absent) and wage estimate.
import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, CircleDashed } from 'lucide-react';
import { getDoc, onSnapshot } from 'firebase/firestore';
import type { CloudWorker } from '../../../shared/cloudConfig';
import { errText, shopCol, shopDoc } from '../firebase';
import { todayIso, useData } from '../data';
import { cx, Empty, ErrorBox, Header } from '../ui';

const WEEK = ['سبت', 'أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'];
const MONTHS = ['جانفي', 'فيفري', 'مارس', 'أفريل', 'ماي', 'جوان', 'جويلية', 'أوت', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

function Calendar({ w, month, days }: { w: CloudWorker; month: string; days: string[] }) {
  const { money } = useData();
  const [y, m] = month.split('-').map(Number);
  const count = new Date(y, m, 0).getDate();
  const lead = (new Date(y, m - 1, 1).getDay() + 1) % 7;
  const set = new Set(days);
  const today = todayIso();
  const cells = Array.from({ length: count }, (_, i) => {
    const day = `${month}-${String(i + 1).padStart(2, '0')}`;
    const state = set.has(day) ? 'present' : day > today || day < w.since ? 'none' : day === today ? 'today' : 'absent';
    return { n: i + 1, state };
  });
  const present = cells.filter((c) => c.state === 'present').length;
  const absent = cells.filter((c) => c.state === 'absent').length;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-500">
        {WEEK.map((d) => (
          <div key={d}>{d}</div>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <div key={'e' + i} />
        ))}
        {cells.map((c) => (
          <div
            key={c.n}
            className={cx(
              'num grid h-10 place-items-center rounded-xl text-sm font-bold',
              c.state === 'present' && 'bg-emerald-500 text-white',
              c.state === 'absent' && 'bg-red-500 text-white',
              c.state === 'today' && 'bg-white ring-2 ring-amber-400',
              c.state === 'none' && 'bg-slate-100 text-slate-300',
            )}
          >
            {c.n}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2 text-center text-xs">
        <div className="rounded-2xl bg-emerald-50 p-2 text-emerald-700">
          حضور <b className="num block text-lg">{present}</b>
        </div>
        <div className="rounded-2xl bg-red-50 p-2 text-red-700">
          غياب <b className="num block text-lg">{absent}</b>
        </div>
        <div className="rounded-2xl bg-slate-50 p-2">
          الأجر <b className="num block text-sm">{w.payType === 'daily' ? money(present * w.dailyWage) : w.payType === 'monthly' ? money(w.monthlySalary) : '—'}</b>
        </div>
      </div>
    </div>
  );
}

export default function Workers() {
  const { uid } = useData();
  const [workers, setWorkers] = useState<CloudWorker[] | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [att, setAtt] = useState<Record<string, string[]>>({});

  useEffect(
    () =>
      onSnapshot(
        shopCol(uid, 'workers'),
        (s) => setWorkers(s.docs.map((d) => d.data() as CloudWorker).sort((a, b) => Number(b.presentToday) - Number(a.presentToday) || a.name.localeCompare(b.name, 'ar'))),
        (e) => setErr(errText(e)),
      ),
    [uid],
  );
  useEffect(() => {
    getDoc(shopDoc(uid, 'attendance', month))
      .then((s) => setAtt(((s.data() as { workers?: Record<string, string[]> } | undefined)?.workers) ?? {}))
      .catch((e) => setErr(errText(e)));
  }, [uid, month]);

  const shiftMonth = (d: number) => {
    const [y, m] = month.split('-').map(Number);
    const t = new Date(y, m - 1 + d, 1);
    setMonth(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`);
  };
  const present = useMemo(() => (workers ?? []).filter((w) => w.presentToday).length, [workers]);
  const [y, m] = month.split('-').map(Number);

  return (
    <>
      <Header title="العمال" sub={workers ? `حاضر اليوم: ${present} من ${workers.length}` : undefined} />
      <div className="space-y-3 p-4">
        <ErrorBox text={err} />
        <div className="card flex items-center justify-between p-2">
          <button className="btn btn-ghost" onClick={() => shiftMonth(-1)}>
            <ChevronRight size={20} />
          </button>
          <b>
            {MONTHS[m - 1]} <span className="num">{y}</span>
          </b>
          <button className="btn btn-ghost" onClick={() => shiftMonth(1)} disabled={month >= todayIso().slice(0, 7)}>
            <ChevronLeft size={20} />
          </button>
        </div>
        <p className="text-center text-[11px] text-slate-500">الحاسوب يرفع الشهر الحالي والسابق</p>
        {workers?.length === 0 && <Empty text="لا عمال" />}
        {(workers ?? []).map((w) => (
          <div key={w.id} className="card p-4">
            <button className="flex w-full items-center justify-between" onClick={() => setOpen(open === w.id ? null : w.id)}>
              <div className="text-right">
                <div className="font-bold">{w.name}</div>
                <div className="text-xs text-slate-500">
                  أيام هذا الشهر: <span className="num">{att[`w${w.id}`]?.length ?? 0}</span>
                </div>
              </div>
              {w.presentToday ? (
                <span className="badge bg-emerald-50 text-emerald-700">
                  <CheckCircle2 size={13} /> حاضر اليوم
                </span>
              ) : (
                <span className="badge bg-slate-100 text-slate-500">
                  <CircleDashed size={13} /> لم يحضر
                </span>
              )}
            </button>
            {open === w.id && (
              <div className="mt-3">
                <Calendar w={w} month={month} days={att[`w${w.id}`] ?? []} />
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

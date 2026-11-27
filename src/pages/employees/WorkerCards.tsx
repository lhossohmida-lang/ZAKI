// Worker attendance: month calendar (green = present, red = absent) + printable barcode cards.
import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Printer } from 'lucide-react';
import type { AttendanceMonth, Employee, PrinterSettings, ShopSettings } from '../../../shared/types';
import { workerCardsReceiptHtml } from '../../../shared/workerCard';
import { code128Svg } from '../../../shared/code128';
import { mmToPx } from '../../../shared/receipt';
import { escapeHtml } from '../../../shared/text';
import { api } from '../../lib/api';
import { useShop } from '../../context/ShopContext';
import { useFeedback } from '../../components/Feedback';
import { Modal } from '../../components/Modal';
import { Spinner, cx } from '../../components/ui';

const WEEK = ['السبت', 'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
const MONTHS = ['جانفي', 'فيفري', 'مارس', 'أفريل', 'ماي', 'جوان', 'جويلية', 'أوت', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const pad = (n: number) => String(n).padStart(2, '0');

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export type DayState = 'present' | 'absent' | 'today' | 'future' | 'before';

/** Status of every day of the month (pure: unit-testable). */
export function monthDays(m: AttendanceMonth): { day: string; n: number; state: DayState }[] {
  const [y, mo] = m.month.split('-').map(Number);
  const count = new Date(y, mo, 0).getDate();
  const present = new Set(m.days);
  return Array.from({ length: count }, (_, i) => {
    const day = `${m.month}-${pad(i + 1)}`;
    let state: DayState;
    if (present.has(day)) state = 'present';
    else if (day > m.today) state = 'future';
    else if (day < m.since) state = 'before';
    else if (day === m.today) state = 'today';
    else state = 'absent';
    return { day, n: i + 1, state };
  });
}

const STYLE: Record<DayState, string> = {
  present: 'bg-emerald-500 text-white shadow-clay-sm',
  absent: 'bg-red-500 text-white shadow-clay-sm',
  today: 'bg-white text-slate-700 ring-2 ring-amber-400',
  future: 'bg-slate-100 text-slate-400',
  before: 'bg-slate-100 text-slate-300',
};

export function AttendanceCalendar({ emp, onClose, onChanged }: { emp: Employee | null; onClose: () => void; onChanged: () => void }) {
  const fb = useFeedback();
  const { money } = useShop();
  const [month, setMonth] = useState('');
  const [data, setData] = useState<AttendanceMonth | null>(null);

  const load = useCallback(
    (m: string) => {
      if (!emp) return;
      api('attendance:month', { employeeId: emp.id, month: m })
        .then((d) => {
          setData(d);
          setMonth(d.month);
        })
        .catch(fb.error);
    },
    [emp, fb],
  );
  useEffect(() => {
    setData(null);
    if (emp) load('');
  }, [emp, load]);
  // a card scanned while the calendar is open refreshes it
  useEffect(() => {
    const h = () => month && load(month);
    window.addEventListener('shoppos:attendance-changed', h);
    return () => window.removeEventListener('shoppos:attendance-changed', h);
  }, [month, load]);

  const toggle = async (day: string, state: DayState) => {
    if (!emp || state === 'future' || state === 'before') return;
    const present = state !== 'present';
    const ok = await fb.confirm({
      title: present ? 'تسجيل حضور يدوي' : 'إلغاء الحضور',
      message: `${emp.name} — ${day}: ${present ? 'تسجيله حاضراً' : 'تسجيله غائباً'}؟`,
      danger: !present,
    });
    if (!ok) return;
    try {
      await api('attendance:set', { employeeId: emp.id, day, present });
      load(month);
      onChanged();
    } catch (e) {
      fb.error(e);
    }
  };

  const days = data ? monthDays(data) : [];
  const [y, mo] = (month || '2000-01').split('-').map(Number);
  // JS: 0 = Sunday … 6 = Saturday → weeks start on Saturday
  const lead = (new Date(y, mo - 1, 1).getDay() + 1) % 7;
  const present = days.filter((d) => d.state === 'present').length;
  const absent = days.filter((d) => d.state === 'absent').length;
  const wage = !emp ? 0 : emp.payType === 'daily' ? present * emp.fixedDaily : emp.payType === 'monthly' ? emp.monthlySalary : 0;

  return (
    <Modal
      open={!!emp}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <CalendarDays size={18} /> سجل حضور: {emp?.name}
        </span>
      }
      width="max-w-xl"
    >
      {!data ? (
        <div className="flex justify-center p-10">
          <Spinner />
        </div>
      ) : (
        <div className="space-y-3" data-test="attendance-calendar">
          <div className="flex items-center justify-between">
            <button className="btn btn-ghost btn-sm" onClick={() => load(shiftMonth(month, -1))} title="الشهر السابق">
              <ChevronRight size={18} />
            </button>
            <div className="text-lg font-bold">
              {MONTHS[mo - 1]} <span className="num">{y}</span>
            </div>
            <button className="btn btn-ghost btn-sm" onClick={() => load(shiftMonth(month, 1))} disabled={month >= data.today.slice(0, 7)} title="الشهر التالي">
              <ChevronLeft size={18} />
            </button>
          </div>
          {/* calendar sheet */}
          <div className="rounded-3xl bg-white p-3 shadow-clay-sm ring-1 ring-slate-200">
            <div className="mb-2 grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-slate-500">
              {WEEK.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {Array.from({ length: lead }, (_, i) => (
                <div key={'e' + i} />
              ))}
              {days.map((d) => (
                <button
                  key={d.day}
                  data-day={d.day}
                  data-state={d.state}
                  onClick={() => toggle(d.day, d.state)}
                  disabled={d.state === 'future' || d.state === 'before'}
                  title={d.day}
                  className={cx('flex h-12 flex-col items-center justify-center rounded-xl text-sm font-bold transition hover:brightness-95', STYLE[d.state])}
                >
                  <span className="num text-base leading-none">{d.n}</span>
                  <span className="mt-0.5 text-[9px] font-semibold opacity-90">{d.state === 'present' ? 'حاضر' : d.state === 'absent' ? 'غائب' : d.state === 'today' ? 'اليوم' : ''}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center text-sm">
            <div className="rounded-2xl bg-emerald-50 p-2">
              <div className="text-xs text-emerald-700">أيام الحضور</div>
              <div className="num text-xl font-bold text-emerald-700" data-test="att-present">{present}</div>
            </div>
            <div className="rounded-2xl bg-red-50 p-2">
              <div className="text-xs text-red-700">أيام الغياب</div>
              <div className="num text-xl font-bold text-red-700">{absent}</div>
            </div>
            <div className="rounded-2xl bg-slate-50 p-2">
              <div className="text-xs text-slate-600">{emp?.payType === 'monthly' ? 'الراتب الشهري' : 'أجر الشهر'}</div>
              <div className="num text-lg font-bold">{emp?.payType === 'hourly' ? '—' : money(wage)}</div>
            </div>
          </div>
          <p className="text-xs text-slate-500">اضغط على يوم لتصحيحه يدوياً (نسي البطاقة…). الحضور يُسجّل مرة واحدة في اليوم بمسح بطاقة العامل، بدون تسجيل خروج.</p>
        </div>
      )}
    </Modal>
  );
}

// ───────────── printable cards (CR80 85.6 × 54 mm, 10 per A4 sheet) ─────────────
const CARD_W = 85.6;
const CARD_H = 54;

function cardHtml(e: Employee, shop: ShopSettings): string {
  const bcW = mmToPx(72);
  const svg = code128Svg(e.cardCode, bcW, mmToPx(17), '#000');
  return `<div class="card">
  <div class="band"><span>${escapeHtml(shop.name)}</span><span class="tag">بطاقة عامل</span></div>
  <div class="name">${escapeHtml(e.name)}</div>
  <div class="bc">${svg}</div>
  <div class="code" dir="ltr">${escapeHtml(e.cardCode)}</div>
  <div class="hint">امسح البطاقة عند وصولك كل يوم</div>
</div>`;
}

export function workerCardsHtml(emps: Employee[], shop: ShopSettings): string {
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>cards</title><style>
@page{size:A4;margin:10mm}
html,body{margin:0;padding:0;background:#fff;font-family:Tahoma,Arial,sans-serif;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{display:grid;grid-template-columns:repeat(2,${CARD_W}mm);gap:4mm 6mm;justify-content:center}
.card{width:${CARD_W}mm;height:${CARD_H}mm;box-sizing:border-box;border:0.3mm dashed #888;border-radius:3mm;overflow:hidden;break-inside:avoid;display:flex;flex-direction:column;align-items:center}
.band{width:100%;box-sizing:border-box;background:#1f7a6b;color:#fff;font-weight:bold;font-size:11pt;padding:1.6mm 3mm;display:flex;justify-content:space-between;align-items:center}
.tag{font-size:7.5pt;font-weight:normal;opacity:.9}
.name{font-size:15pt;font-weight:bold;margin-top:2mm;max-width:80mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bc{margin-top:2mm;line-height:0}
.code{font-size:9pt;letter-spacing:1.5px;margin-top:1mm}
.hint{margin-top:auto;margin-bottom:1.8mm;font-size:7pt;color:#555}
</style></head><body><div class="sheet">${emps.map((e) => cardHtml(e, shop)).join('')}</div></body></html>`;
}

/** What will be printed (same HTML as the printout): an A4 sheet, or the receipt roll. */
export type CardsTarget = 'a4' | 'receipt';
export function CardsPreview({ emps, onClose, onPrint }: { emps: Employee[] | null; onClose: () => void; onPrint: (t: CardsTarget) => Promise<void> }) {
  const { shop } = useShop();
  const ref = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(400);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<CardsTarget>('a4');
  const [paper, setPaper] = useState(80);
  useEffect(() => {
    if (!emps) return;
    api('settings:get', { key: 'printer' })
      .then((p) => {
        const w = (p as PrinterSettings).paperWidthMm;
        setPaper(w >= 200 ? 80 : w);
      })
      .catch(() => undefined);
  }, [emps]);
  const PAGE_W = target === 'a4' ? mmToPx(210) : mmToPx(paper);
  const scale = target === 'a4' ? 0.78 : 1.25;
  const html = !emps
    ? ''
    : target === 'a4'
      ? workerCardsHtml(emps, shop).replace('</style>', 'body{padding:' + mmToPx(10) + 'px;box-sizing:border-box;width:' + PAGE_W + 'px}</style>')
      : workerCardsReceiptHtml(emps, shop.name, paper, 4);
  return (
    <Modal
      open={!!emps}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <Printer size={18} /> معاينة البطاقات قبل الطباعة <span className="num text-sm text-slate-500">({emps?.length ?? 0})</span>
        </span>
      }
      width="max-w-3xl"
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose}>
            إلغاء
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            data-test="cards-print"
            onClick={async () => {
              setBusy(true);
              await onPrint(target);
              setBusy(false);
            }}
          >
            {busy ? <Spinner size={14} /> : <Printer size={16} />} {target === 'a4' ? 'طباعة' : 'طباعة على طابعة الوصل'}
          </button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-2 gap-2">
        <button className={cx('btn', target === 'a4' ? 'btn-primary' : 'btn-outline')} onClick={() => (setTarget('a4'), setH(400))} data-test="cards-a4">
          ورقة A4 (طابعة عادية)
        </button>
        <button className={cx('btn', target === 'receipt' ? 'btn-primary' : 'btn-outline')} onClick={() => (setTarget('receipt'), setH(400))} data-test="cards-receipt">
          ورق الوصل <span className="num">{paper}mm</span> (طابعة الوصل)
        </button>
      </div>
      <div className="flex justify-center overflow-auto rounded-2xl bg-slate-200 p-4" style={{ maxHeight: '60vh' }}>
        <div dir="ltr" style={{ width: PAGE_W * scale, height: h * scale }} className="shrink-0">
          <iframe
            key={target}
            ref={ref}
            title="cards-preview"
            data-test="cards-preview"
            srcDoc={html}
            sandbox="allow-same-origin"
            className="origin-top-left bg-white shadow-lg"
            style={{ width: PAGE_W, height: h, transform: `scale(${scale})`, border: 0 }}
            onLoad={() => {
              const d = ref.current?.contentDocument;
              if (d) setH(Math.max(target === 'a4' ? 400 : 100, d.documentElement.scrollHeight));
            }}
          />
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {target === 'a4'
          ? 'ورقة A4 — حتى 10 بطاقات بمقاس البطاقة البنكية (85.6×54mm). قصّها على الخط المنقط، ويمكن تغليفها بالبلاستيك.'
          : 'تُطبع مباشرة على طابعة الوصل، بطاقة تحت الأخرى مع خط قص بينها. الباركود أسود فيُقرأ جيداً من الورق الحراري.'}
      </p>
    </Modal>
  );
}

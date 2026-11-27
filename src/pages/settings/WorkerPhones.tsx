// Settings → Cloud: pair each worker's phone (worker app) with a QR code.
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, Link2Off, QrCode, Smartphone } from 'lucide-react';
import { api } from '../../lib/api';
import { useFeedback } from '../../components/Feedback';
import { Modal } from '../../components/Modal';
import { Empty, Spinner, cx } from '../../components/ui';

type Phone = { userId: number; username: string; fullName: string; active: boolean; paired: boolean; pairedAt: string | null };

export function WorkerPhones({ linked }: { linked: boolean }) {
  const fb = useFeedback();
  const [list, setList] = useState<Phone[] | null>(null);
  const [busy, setBusy] = useState(0);
  const [pair, setPair] = useState<{ code: string; fullName: string; qr: string } | null>(null);

  const load = () => api('cloud:workerPhones').then(setList).catch(fb.error);
  useEffect(() => void load(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const doPair = async (p: Phone) => {
    if (p.paired && !(await fb.confirm({ title: 'ربط هاتف جديد', message: `الهاتف القديم لـ«${p.fullName}» سيتوقف عن العمل. متابعة؟`, danger: true }))) return;
    setBusy(p.userId);
    try {
      const r = await api('cloud:pairWorker', { userId: p.userId });
      const qr = await QRCode.toDataURL(r.code, { margin: 1, width: 320, errorCorrectionLevel: 'M' });
      setPair({ ...r, qr });
      void load();
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(0);
    }
  };
  const unpair = async (p: Phone) => {
    if (!(await fb.confirm({ title: 'فك ربط الهاتف', message: `إيقاف هاتف «${p.fullName}» فوراً؟`, danger: true }))) return;
    setBusy(p.userId);
    try {
      await api('cloud:unpairWorker', { userId: p.userId });
      fb.success('تم إيقاف الهاتف');
      void load();
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(0);
    }
  };

  return (
    <div className="card space-y-3 p-5 lg:col-span-2" data-test="worker-phones">
      <h3 className="flex items-center gap-2 text-lg font-bold">
        <Smartphone size={20} /> هواتف العمال (تطبيق العامل)
      </h3>
      <p className="text-xs text-slate-500">
        العامل يبيع ويضيف المنتجات من هاتفه. كل عملية تصل الحاسوب باسمه وبصلاحياته (البيع، إضافة المنتجات، المشتريات). لا يرى التقارير ولا الأرباح ولا باقي العمال. يعمل حتى بدون إنترنت: العمليات تُرسل عند عودة الاتصال.
      </p>
      {!linked && <div className="rounded-2xl bg-clay-butter px-4 py-2.5 text-sm">اربط حساب السحابة أولاً (أعلاه).</div>}
      {!list ? (
        <Spinner />
      ) : list.length === 0 ? (
        <Empty text="لا يوجد عمال — أنشئ حساب عامل في «المستخدمون والصلاحيات» أولاً" />
      ) : (
        <div className="grid gap-2 md:grid-cols-2">
          {list.map((p) => (
            <div key={p.userId} className={cx('flex items-center justify-between gap-2 rounded-2xl bg-clay-sunken px-4 py-3 shadow-clay-inset', !p.active && 'opacity-50')}>
              <div className="min-w-0">
                <div className="truncate font-bold">{p.fullName}</div>
                <div className="text-xs text-slate-500">
                  {p.paired ? (
                    <>
                      هاتف مربوط منذ <span className="num">{p.pairedAt?.slice(0, 16)}</span>
                    </>
                  ) : (
                    'بدون هاتف'
                  )}
                </div>
              </div>
              <div className="flex gap-1">
                <button className="btn btn-primary btn-sm" disabled={!linked || !p.active || busy === p.userId} onClick={() => doPair(p)} data-test="pair-worker">
                  {busy === p.userId ? <Spinner size={12} /> : <QrCode size={14} />} {p.paired ? 'هاتف جديد' : 'ربط هاتف'}
                </button>
                {p.paired && (
                  <button className="btn btn-ghost btn-sm text-red-600" disabled={busy === p.userId} onClick={() => unpair(p)} title="فك الربط">
                    <Link2Off size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={!!pair} onClose={() => setPair(null)} title={`ربط هاتف: ${pair?.fullName ?? ''}`} width="max-w-md">
        {pair && (
          <div className="space-y-3 text-center" data-test="pair-modal">
            <p className="text-sm">في هاتف العامل افتح تطبيق «shop عامل» ثم «مسح رمز الربط» ووجّه الكاميرا إلى هذا الرمز:</p>
            <img src={pair.qr} alt="QR" className="mx-auto rounded-2xl bg-white p-2 shadow-clay-sm" width={260} height={260} />
            <details className="text-start text-xs">
              <summary className="cursor-pointer text-slate-600">أو أرسل رمز الربط نصاً (إذا تعذّرت الكاميرا)</summary>
              <textarea readOnly dir="ltr" className="input mt-2 h-20 text-[10px]" value={pair.code} data-test="pair-code" />
              <button className="btn btn-outline btn-sm mt-1" onClick={() => navigator.clipboard.writeText(pair.code).then(() => fb.success('نُسخ'))}>
                <Copy size={13} /> نسخ
              </button>
            </details>
            <p className="rounded-2xl bg-clay-butter px-3 py-2 text-xs">هذا الرمز مثل المفتاح: لا تشاركه إلا مع هذا العامل. عند ضياع الهاتف اضغط «فك الربط».</p>
          </div>
        )}
      </Modal>
    </div>
  );
}

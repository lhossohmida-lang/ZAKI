import { useEffect, useState } from 'react';
import { addDoc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { AlertTriangle, Eraser } from 'lucide-react';
import { FACTORY_RESET_CONFIRMATION, type FactoryResetRequest } from '../../../shared/cloudConfig';
import { errText, shopCol } from '../firebase';
import { ErrorBox, Spinner } from '../ui';

type ResetRow = FactoryResetRequest & { id: string };

export default function FactoryReset({ uid }: { uid: string }) {
  const [phrase, setPhrase] = useState('');
  const [latest, setLatest] = useState<ResetRow | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  useEffect(
    () =>
      onSnapshot(
        query(shopCol(uid, 'factoryResetRequests'), orderBy('createdAt', 'desc'), limit(1)),
        (snapshot) => setLatest(snapshot.empty ? null : ({ id: snapshot.docs[0].id, ...(snapshot.docs[0].data() as FactoryResetRequest) })),
        (e) => setError(errText(e)),
      ),
    [uid],
  );

  const submit = async () => {
    if (phrase.trim() !== FACTORY_RESET_CONFIRMATION || !online || busy || latest?.status === 'pending') return;
    setBusy(true);
    setError('');
    try {
      await addDoc(shopCol(uid, 'factoryResetRequests'), {
        status: 'pending',
        confirmation: FACTORY_RESET_CONFIRMATION,
        requestedBy: uid,
        createdAt: new Date().toISOString(),
      });
      setPhrase('');
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card space-y-3 border border-rose-200 bg-rose-50/70 p-4" aria-labelledby="factory-reset-title">
      <div className="flex items-center gap-2 text-rose-900">
        <AlertTriangle size={19} />
        <h2 id="factory-reset-title" className="font-bold">إعادة ضبط بيانات المحل</h2>
      </div>
      <p className="text-xs leading-6 text-rose-950">
        يمسح هذا الطلب المنتجات والمبيعات والمشتريات والديون والمصاريف والحضور والعمال والطلبات المرسلة من الهواتف، ويحذف بيانات المحل من Firebase والنسخ الاحتياطية داخل مجلد ShopPOS على الحاسوب. تبقى الحسابات الإدارية وإعدادات المحل والطابعة وربط السحابة. النسخ التي صدّرتها يدوياً إلى أماكن أخرى لن يحذفها البرنامج.
      </p>
      <p className="text-xs leading-6 text-slate-600">
        ينجز الحاسوب المسح عند اتصاله بالإنترنت وفتح ShopPOS. الأجهزة الأخرى تفقد بيانات المتجر وصلاحيتها عند اتصالها مجدداً. لا يمكن التراجع عن المسح بعد اكتماله.
      </p>
      {latest?.status === 'pending' && (
        <div className="rounded-2xl bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-900">
          طلب المسح ينتظر الحاسوب. أبقِ برنامج ShopPOS مفتوحاً ومتصلاً بالإنترنت.
          {latest.error && <div className="mt-1 font-normal">{latest.error}</div>}
        </div>
      )}
      {latest?.status === 'done' && latest.result && <div className="rounded-2xl bg-emerald-100 px-3 py-2 text-xs font-semibold text-emerald-900">{latest.result}</div>}
      {latest?.status === 'error' && latest.error && <div className="rounded-2xl bg-rose-100 px-3 py-2 text-xs font-semibold text-rose-900">{latest.error}</div>}
      <label className="block text-xs font-semibold text-slate-700">
        للتأكيد، اكتب: <b className="text-rose-900">{FACTORY_RESET_CONFIRMATION}</b>
        <input className="input mt-1" value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="off" />
      </label>
      {!online && <p className="text-xs font-semibold text-rose-800">اتصل بالإنترنت قبل إرسال طلب المسح.</p>}
      <ErrorBox text={error} />
      <button className="btn w-full bg-rose-700 py-3 text-white hover:bg-rose-800" onClick={() => void submit()} disabled={busy || !online || phrase.trim() !== FACTORY_RESET_CONFIRMATION || latest?.status === 'pending'}>
        {busy ? <Spinner /> : <Eraser size={17} />} مسح بيانات المحل من كل الأجهزة
      </button>
    </section>
  );
}

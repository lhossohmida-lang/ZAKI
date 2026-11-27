// Settings → Cloud & AI: link the Firebase account (phone sync) and the Gemini key (assistant).
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { ClipboardPaste, Cloud, CloudOff, Copy, KeyRound, Printer, RefreshCw, Smartphone, Sparkles, Unlink } from 'lucide-react';
import type { CloudStatus } from '../../../shared/ipc';
import type { AiSettings } from '../../../shared/types';
import { api } from '../../lib/api';
import { useAuth } from '../../auth/AuthContext';
import { useFeedback } from '../../components/Feedback';
import { Field, Input, PasswordInput, Spinner, Toggle, cx } from '../../components/ui';
import { WorkerPhones } from './WorkerPhones';

// single source of truth: the same file the tests load into the Firebase emulator
import RULES from '../../../firestore.rules?raw';
export const FIRESTORE_RULES = RULES;

export function CloudTab() {
  const { isAdmin } = useAuth();
  const fb = useFeedback();
  const [st, setSt] = useState<CloudStatus | null>(null);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [create, setCreate] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [catalogQr, setCatalogQr] = useState('');

  const load = () => {
    api('cloud:status').then(setSt).catch(fb.error);
    api('ai:settings').then(setAi).catch(fb.error);
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  // refresh while syncing or uploading the first customer catalogue
  useEffect(() => {
    if (!st || (!st.syncing && !(st.customerCatalogEnabled && !st.customerCatalogReady))) return;
    const t = setTimeout(load, 2000);
    return () => clearTimeout(t);
  }, [st?.syncing, st?.customerCatalogEnabled, st?.customerCatalogReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let cancelled = false;
    if (!st?.customerCatalogEnabled || !st.customerCatalogReady || !st.customerCatalogUrl) {
      setCatalogQr('');
      return;
    }
    QRCode.toDataURL(st.customerCatalogUrl, { margin: 2, width: 360, errorCorrectionLevel: 'M' })
      .then((qr) => !cancelled && setCatalogQr(qr))
      .catch(fb.error);
    return () => {
      cancelled = true;
    };
  }, [st?.customerCatalogEnabled, st?.customerCatalogReady, st?.customerCatalogUrl]);

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
      {/* sync */}
      <div className="card space-y-4 p-5">
        <h3 className="flex items-center gap-2 text-lg font-bold">
          <Smartphone size={20} /> مزامنة تطبيق الهاتف (Firebase مجاني)
        </h3>
        {!st ? (
          <Spinner />
        ) : st.linked ? (
          <>
            <div className="flex items-center gap-2 rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <Cloud size={18} /> مربوط بالحساب <b dir="ltr">{st.email}</b>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-slate-500">آخر مزامنة</dt>
              <dd className="num">{st.lastSync ?? '—'}</dd>
              <dt className="text-slate-500">رفع المنتجات الأول</dt>
              <dd>{st.initialUploadDone ? 'مكتمل' : 'جارٍ على دفعات'}</dd>
            </dl>
            {st.lastError && <div className="rounded-2xl bg-clay-coral px-4 py-2.5 text-sm text-red-900">{st.lastError}</div>}
            <div className="flex gap-2">
              <button className="btn btn-primary" disabled={!!busy || st.syncing} onClick={() => run('sync', async () => setSt(await api('cloud:syncNow')))}>
                {busy === 'sync' || st.syncing ? <Spinner size={14} /> : <RefreshCw size={16} />} مزامنة الآن
              </button>
              {isAdmin && (
                <button
                  className="btn btn-ghost text-red-600"
                  onClick={async () => {
                    if (await fb.confirm({ title: 'فك الربط', message: 'إيقاف المزامنة مع الهاتف؟ البيانات على الحاسوب لا تتأثر.', danger: true })) setSt(await api('cloud:unlink'));
                  }}
                >
                  <Unlink size={16} /> فك الربط
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500">
              المزامنة تلقائية كل 5 دقائق عند وجود إنترنت: التقارير، المنتجات والمخزون، العمال والحضور. المخزون الذي يُدخل من الهاتف يصل هنا كعملية «مشتريات». البيع يعمل دائماً حتى بدون إنترنت.
            </p>
            <p className="text-xs text-slate-500">
              في الهاتف سجّل الدخول بنفس البريد <b dir="ltr">{st.email}</b> ونفس كلمة المرور.
            </p>
            {isAdmin && (
              <section className="space-y-3 rounded-3xl border border-slate-200/70 bg-white/50 p-4">
                <h4 className="font-bold">صفحة أسعار الزبائن</h4>
                <Toggle
                  checked={st.customerCatalogEnabled}
                  disabled={!!busy}
                  onChange={(enabled) =>
                    void run('catalog', async () => {
                      setSt(await api('cloud:setCustomerCatalog', { enabled }));
                      fb.success(enabled ? 'بدأ تجهيز صفحة الأسعار العامة' : 'أُوقف نشر الأسعار');
                    })
                  }
                  label="إتاحة كتالوج أسعار المنتجات للزبائن"
                />
                <p className="text-xs leading-6 text-slate-600">
                  ينشر اسم المنتج وفئته وباركوداته وسعر البيع فقط. لا ينشر سعر الشراء أو الكمية أو بيانات العمال.
                </p>
                {st.customerCatalogEnabled && (
                  <>
                    {!st.customerCatalogReady ? (
                      <div className="flex items-center gap-2 rounded-2xl bg-clay-butter px-3 py-2 text-sm">
                        <Spinner size={15} /> جارٍ تجهيز الأسعار على دفعات؛ سيظهر رمز QR بعد اكتمال الرفع.
                      </div>
                    ) : (
                      <>
                        <div className="customer-catalog-print-poster rounded-3xl bg-white p-5 text-center shadow-clay-sm">
                          <div className="customer-catalog-poster-copy">
                            <h2 className="text-2xl font-bold">تفحصوا أسعار جميع المنتجات من هنا</h2>
                            <p className="mt-2 text-sm text-slate-600">امسحوا الرمز لفتح قائمة الأسعار، ثم امسحوا باركود المنتج لمعرفة سعره.</p>
                          </div>
                          {catalogQr ? (
                            <img src={catalogQr} alt="رمز QR لصفحة أسعار المنتجات" width={280} height={280} className="mx-auto my-4 h-56 w-56 rounded-xl bg-white p-2" />
                          ) : (
                            <div className="grid h-56 place-items-center"><Spinner size={28} /></div>
                          )}
                          <p className="customer-catalog-poster-copy text-sm font-semibold">قائمة أسعار محدثة من المحل</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button className="btn btn-primary" disabled={!catalogQr || !!busy} onClick={() => window.print()}>
                            <Printer size={16} /> طباعة ورقة QR
                          </button>
                          <a className="btn btn-outline min-w-0 max-w-full truncate" href={st.customerCatalogUrl} target="_blank" rel="noreferrer">
                            فتح صفحة الزبائن
                          </a>
                        </div>
                        <p className="break-all text-[11px] text-slate-500" dir="ltr">{st.customerCatalogUrl}</p>
                        <p className="text-xs text-slate-500">يجب نشر قواعد Firestore المحدّثة في Firebase Console حتى تظهر الأسعار للزبائن.</p>
                      </>
                    )}
                  </>
                )}
              </section>
            )}
          </>
        ) : isAdmin ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run('link', async () => {
                setSt(await api('cloud:link', { email, password: pw, create }));
                setPw('');
                fb.success('تم الربط — بدأت المزامنة');
              });
            }}
          >
            <div className="flex items-center gap-2 rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-600">
              <CloudOff size={18} /> غير مربوط — البرنامج يعمل بدون إنترنت تماماً
            </div>
            <div className="flex gap-2">
              <button type="button" className={cx('btn flex-1', !create ? 'btn-primary' : 'btn-outline')} onClick={() => setCreate(false)}>
                لدي حساب
              </button>
              <button type="button" className={cx('btn flex-1', create ? 'btn-primary' : 'btn-outline')} onClick={() => setCreate(true)}>
                حساب جديد
              </button>
            </div>
            <Field label="البريد الإلكتروني">
              <Input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
            </Field>
            <Field label="كلمة المرور" hint={create ? '6 أحرف على الأقل — ستستعملها أيضاً في الهاتف' : undefined}>
              <PasswordInput value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
            </Field>
            <button className="btn btn-primary w-full" disabled={!!busy || !email || pw.length < 6}>
              {busy === 'link' ? <Spinner size={14} /> : <Cloud size={16} />} {create ? 'إنشاء الحساب والربط' : 'ربط'}
            </button>
          </form>
        ) : (
          <p className="text-sm text-slate-500">غير مربوط. الربط للمدير فقط.</p>
        )}

        <details className="rounded-2xl bg-slate-50 p-3 text-sm">
          <summary className="cursor-pointer font-semibold">قواعد الأمان (تُلصق مرة واحدة في Firebase)</summary>
          <p className="my-2 text-xs text-slate-600">Firebase Console ← Firestore Database ← Rules ← الصق ثم Publish. بدونها يرفض Firebase المزامنة.</p>
          <pre dir="ltr" className="overflow-x-auto rounded-xl bg-white p-3 text-[11px] leading-relaxed">{FIRESTORE_RULES}</pre>
          <button type="button" className="btn btn-outline btn-sm mt-2" onClick={() => navigator.clipboard.writeText(FIRESTORE_RULES).then(() => fb.success('نُسخت القواعد'))}>
            <Copy size={14} /> نسخ
          </button>
        </details>
      </div>

      {/* AI */}
      <div className="card space-y-4 p-5">
        <h3 className="flex items-center gap-2 text-lg font-bold">
          <Sparkles size={20} /> المساعد الذكي (Google Gemini مجاني)
        </h3>
        {!ai ? (
          <Spinner />
        ) : (
          <>
            <div className={cx('flex items-center gap-2 rounded-2xl px-4 py-3 text-sm', ai.hasKey ? 'bg-emerald-50 text-emerald-800' : 'bg-clay-butter text-slate-700')}>
              <KeyRound size={18} /> {ai.hasKey ? <>المفتاح محفوظ ومشفّر على هذا الجهاز ({ai.keyHint})</> : 'لا يوجد مفتاح بعد'}
            </div>
            {isAdmin && (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run('key', async () => {
                    setAi(await api('ai:saveSettings', { apiKey: key }));
                    setKey('');
                    fb.success('تم حفظ المفتاح');
                  });
                }}
              >
                <div className="min-w-0 flex-1">
                  <PasswordInput value={key} onChange={(e) => setKey(e.target.value)} placeholder="الصق مفتاح Gemini هنا (Ctrl+V)" autoComplete="off" data-test="gemini-key" />
                </div>
                <button
                  type="button"
                  className="btn btn-outline"
                  title="لصق من الحافظة"
                  data-test="paste-key"
                  onClick={() =>
                    api('app:clipboardText')
                      .then((t) => (t.trim() ? setKey(t.trim()) : fb.info('الحافظة فارغة: انسخ المفتاح أولاً')))
                      .catch(fb.error)
                  }
                >
                  <ClipboardPaste size={16} /> لصق
                </button>
                <button className="btn btn-primary" disabled={!key.trim() || !!busy}>
                  حفظ
                </button>
              </form>
            )}
            {isAdmin && ai.hasKey && (
              <>
                <Toggle checked={ai.shareWithPhone} onChange={(v) => void run('share', async () => setAi(await api('ai:saveSettings', { shareWithPhone: v })))} label="استعمال نفس المفتاح في تطبيق الهاتف (المساعد + قراءة صور الفواتير)" />
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={!!busy}
                    onClick={() => void run('test', async () => fb.success('Gemini يعمل ✔ — ' + (await api('ai:ask', { history: [], question: 'أجب بكلمة واحدة: هل تسمعني؟' })).answer.slice(0, 60)))}
                  >
                    {busy === 'test' ? <Spinner size={14} /> : <Sparkles size={16} />} اختبار
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost text-red-600"
                    onClick={async () => {
                      if (await fb.confirm({ title: 'حذف المفتاح', message: 'حذف مفتاح Gemini من هذا الجهاز؟', danger: true })) setAi(await api('ai:saveSettings', { apiKey: null }));
                    }}
                  >
                    حذف المفتاح
                  </button>
                </div>
              </>
            )}
            <p className="text-xs text-slate-500">
              المفتاح من aistudio.google.com ← Get API key (مجاني). الحصة اليومية المجانية تكفي لاستعمال يومي بسيط. عند كل سؤال تُرسل بيانات المحل اللازمة للإجابة إلى Google. المساعد يقرأ فقط ويحترم صلاحيات كل مستخدم.
            </p>
          </>
        )}
      </div>
      {isAdmin && <WorkerPhones linked={!!st?.linked} />}
    </div>
  );
}

import { DatabaseBackup, Download, FolderOpen, RotateCcw, Upload } from 'lucide-react';
import { api } from '../lib/api';
import { useAsync } from '../lib/hooks';
import { formatBytes } from '../lib/format';
import { useFeedback } from '../components/Feedback';
import { Empty, PageHeader } from '../components/ui';

export default function Backup() {
  const fb = useFeedback();
  const list = useAsync(() => api('backup:list'), []);

  const restoreWarn = (
    <>
      ستُستبدل <b>كل البيانات الحالية</b> بمحتوى النسخة، ثم يُعاد تشغيل البرنامج.
      <br />
      تُحفظ نسخة أمان من البيانات الحالية تلقائياً قبل الاستعادة.
    </>
  );

  return (
    <div className="h-full overflow-y-auto p-5">
      <PageHeader title="النسخ الاحتياطي" icon={<DatabaseBackup size={20} />} sub="كل بيانات المحل في ملف واحد — انسخه على فلاشة بانتظام" />
      <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="card p-5">
          <h2 className="mb-2 flex items-center gap-2 font-bold">
            <Download size={18} className="text-brand-600" /> تصدير نسخة احتياطية
          </h2>
          <p className="mb-4 text-sm text-slate-500">يحفظ نسخة كاملة ومتّسقة من قاعدة البيانات (حتى أثناء العمل) في المكان الذي تختاره.</p>
          <button
            className="btn btn-primary"
            onClick={() =>
              api('backup:export')
                .then((r) => r && (fb.success(`تم الحفظ: ${r.path}`), list.reload()))
                .catch(fb.error)
            }
          >
            <Download size={16} /> حفظ نسخة…
          </button>
        </div>
        <div className="card border-red-200 p-5">
          <h2 className="mb-2 flex items-center gap-2 font-bold">
            <Upload size={18} className="text-red-600" /> استيراد / استعادة
          </h2>
          <p className="mb-4 text-sm text-slate-500">اختر ملف نسخة احتياطية (.db) لاستعادته. يتم التحقق من سلامة الملف أولاً.</p>
          <button
            className="btn btn-danger"
            onClick={async () => {
              if (!(await fb.confirm({ title: 'استعادة نسخة احتياطية', message: restoreWarn, danger: true, confirmText: 'اختيار الملف' }))) return;
              api('backup:import').catch(fb.error);
            }}
          >
            <Upload size={16} /> استعادة من ملف…
          </button>
        </div>
      </div>

      <div className="card p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-bold">النسخ التلقائية (يومياً، آخر 10)</h2>
          <button className="btn btn-outline btn-sm" onClick={() => api('backup:openFolder').catch(fb.error)}>
            <FolderOpen size={14} /> فتح المجلد
          </button>
        </div>
        {(list.data ?? []).length === 0 ? (
          <Empty text="لا توجد نسخ بعد — تُنشأ أول نسخة تلقائية بعد تشغيل البرنامج" />
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {list.data!.map((b) => (
                <tr key={b.name} className="border-b border-slate-100">
                  <td className="num p-2 text-xs">{b.name}</td>
                  <td className="num p-2 text-xs text-slate-500">{new Date(b.createdAt).toLocaleString('fr-DZ')}</td>
                  <td className="num p-2 text-xs text-slate-500">{formatBytes(b.size)}</td>
                  <td className="p-2 text-left">
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={async () => {
                        if (!(await fb.confirm({ title: `استعادة ${b.name}`, message: restoreWarn, danger: true, confirmText: 'استعادة' }))) return;
                        api('backup:restoreAuto', { name: b.name }).catch(fb.error);
                      }}
                    >
                      <RotateCcw size={13} /> استعادة
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

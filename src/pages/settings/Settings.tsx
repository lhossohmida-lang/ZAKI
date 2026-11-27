import { useEffect, useState } from 'react';
import { Cloud, Printer, RefreshCw, Save, Settings as SettingsIcon, Store, Tag, Users } from 'lucide-react';
import type { Permission } from '../../../shared/permissions';
import type { PrinterInfo, PrinterSettings, ShopSettings } from '../../../shared/types';
import { api } from '../../lib/api';
import { useAuth } from '../../auth/AuthContext';
import { useShop } from '../../context/ShopContext';
import { useFeedback } from '../../components/Feedback';
import { Field, Input, NumberInput, PageHeader, Select, Spinner, Splash, Tabs, Toggle, cx, numStr, toNum } from '../../components/ui';
import { PermissionPicker } from '../Users';
import { ReceiptEditor } from './ReceiptEditor';
import { LabelEditor } from './LabelEditor';
import { CloudTab } from './CloudTab';

type Tab = 'shop' | 'printer' | 'receipt' | 'label' | 'cloud' | 'perms';

function ShopTab() {
  const { shop, refresh } = useShop();
  const fb = useFeedback();
  const [f, setF] = useState<ShopSettings>(shop);
  const [busy, setBusy] = useState(false);
  useEffect(() => setF(shop), [shop]);
  const save = async () => {
    setBusy(true);
    try {
      await api('settings:set', { key: 'shop', value: f });
      await refresh();
      fb.success('تم حفظ معلومات المحل');
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card max-w-2xl space-y-4 p-5">
      <div className="grid grid-cols-2 gap-3">
        <Field label="اسم المحل" className="col-span-2">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} name="shopName" />
        </Field>
        <Field label="الهاتف">
          <Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label="العملة">
          <Input value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} />
        </Field>
        <Field label="العنوان" className="col-span-2">
          <Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
        </Field>
        <Field label="عدد الأرقام بعد الفاصلة">
          <Select value={f.decimals} onChange={(e) => setF({ ...f, decimals: Number(e.target.value) })}>
            <option value={0}>0 (1 250 DA)</option>
            <option value={2}>2 (1 250,00 DA)</option>
          </Select>
        </Field>
        <Field label="تنبيه الصلاحية قبل (يوم)">
          <NumberInput value={String(f.expiryAlertDays)} onChange={(v) => setF({ ...f, expiryAlertDays: Math.round(toNum(v)) })} />
        </Field>
      </div>
      <Toggle checked={f.allowNegativeStock} onChange={(v) => setF({ ...f, allowNegativeStock: v })} label="السماح بالبيع حتى لو كان المخزون المسجّل صفراً (مع تنبيه)" />
      <button className="btn btn-primary" onClick={save} disabled={busy}>
        {busy ? <Spinner size={14} /> : <Save size={16} />} حفظ
      </button>
    </div>
  );
}

function PrinterTab({ p, setP }: { p: PrinterSettings; setP: (p: PrinterSettings) => void }) {
  const fb = useFeedback();
  const [printers, setPrinters] = useState<PrinterInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => {
    setPrinters(null);
    api('printers:list').then(setPrinters).catch((e) => (fb.error(e), setPrinters([])));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setBusy(true);
    try {
      await api('settings:set', { key: 'printer', value: p });
      fb.success('تم حفظ إعدادات الطابعة');
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };
  const widths: [number, string][] = [
    [58, '58mm'],
    [72, '72mm'],
    [80, '80mm'],
    [210, 'A4'],
  ];
  return (
    <div className="card max-w-2xl space-y-4 p-5">
      <Field label="طابعة الوصولات" hint="اتركها على «الافتراضية» لاستعمال طابعة ويندوز الافتراضية">
        <div className="flex gap-2">
          <Select value={p.deviceName} onChange={(e) => setP({ ...p, deviceName: e.target.value })} className="flex-1">
            <option value="">— الطابعة الافتراضية لويندوز —</option>
            {(printers ?? []).map((x) => (
              <option key={x.name} value={x.name}>
                {x.displayName}
                {x.isDefault ? ' (افتراضية)' : ''}
              </option>
            ))}
          </Select>
          <button className="btn btn-outline" onClick={load} title="تحديث القائمة">
            {printers ? <RefreshCw size={15} /> : <Spinner size={15} />}
          </button>
        </div>
      </Field>
      <div>
        <label className="label">عرض الورق</label>
        <div className="flex gap-2">
          {widths.map(([w, l]) => (
            <button key={w} type="button" onClick={() => setP({ ...p, paperWidthMm: w })} className={cx('btn flex-1', p.paperWidthMm === w ? 'btn-primary' : 'btn-outline')}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="عدد النسخ">
          <NumberInput value={String(p.copies)} onChange={(v) => setP({ ...p, copies: Math.max(1, Math.min(5, Math.round(toNum(v)) || 1)) })} />
        </Field>
        <Field label="تغذية سفلية (mm)" hint="مسافة فارغة قبل القاطع">
          <NumberInput value={numStr(p.bottomFeedMm)} onChange={(v) => setP({ ...p, bottomFeedMm: toNum(v) })} />
        </Field>
      </div>
      <Toggle checked={p.autoPrint} onChange={(v) => setP({ ...p, autoPrint: v })} label="طباعة الوصل تلقائياً بعد كل بيع (بدون نافذة)" />
      <div className="flex gap-2">
        <button className="btn btn-primary" onClick={save} disabled={busy}>
          {busy ? <Spinner size={14} /> : <Save size={16} />} حفظ
        </button>
        <button className="btn btn-outline" onClick={() => api('print:test', {}).then(() => fb.success('أُرسلت طباعة تجريبية')).catch(fb.error)}>
          <Printer size={16} /> طباعة تجريبية
        </button>
      </div>
      <p className="text-xs text-slate-500">
        الطباعة صامتة مباشرة إلى الطابعة. طول الصفحة = طول الوصل الفعلي (يُقاس تلقائياً) فلا ورق فارغ ولا انقسام. احفظ قبل الطباعة التجريبية.
      </p>
    </div>
  );
}

function PermsTab() {
  const fb = useFeedback();
  const [perms, setPerms] = useState<Permission[] | null>(null);
  useEffect(() => {
    api('settings:get', { key: 'worker_default_permissions' })
      .then((p) => setPerms(p as Permission[]))
      .catch(fb.error);
  }, [fb]);
  if (!perms) return <Splash />;
  return (
    <div className="card max-w-2xl space-y-4 p-5">
      <p className="text-sm text-slate-600">الصلاحيات المحددة مسبقاً عند إنشاء عامل جديد (يمكن تعديلها لكل عامل).</p>
      <PermissionPicker value={perms} onChange={setPerms} />
      <button
        className="btn btn-primary"
        onClick={() =>
          api('settings:set', { key: 'worker_default_permissions', value: perms })
            .then(() => fb.success('تم الحفظ'))
            .catch(fb.error)
        }
      >
        <Save size={16} /> حفظ
      </button>
    </div>
  );
}

export default function Settings() {
  const { isAdmin } = useAuth();
  const [tab, setTab] = useState<Tab>('shop');
  const [printer, setPrinter] = useState<PrinterSettings | null>(null);
  useEffect(() => {
    api('settings:get', { key: 'printer' })
      .then((p) => setPrinter(p as PrinterSettings))
      .catch(() => undefined);
  }, [tab]);

  return (
    <div className="flex h-full flex-col overflow-hidden p-5">
      <PageHeader title="الإعدادات والطباعة" icon={<SettingsIcon size={20} />} />
      <div className="mb-4">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { value: 'shop', label: <span className="flex items-center gap-1.5"><Store size={14} /> المحل</span> },
            { value: 'printer', label: <span className="flex items-center gap-1.5"><Printer size={14} /> الطابعة</span> },
            { value: 'receipt', label: 'محرر الوصل' },
            { value: 'label', label: <span className="flex items-center gap-1.5" data-test="tab-label"><Tag size={14} /> الملصقات (التيكت)</span> },
            { value: 'cloud', label: <span className="flex items-center gap-1.5" data-test="tab-cloud"><Cloud size={14} /> السحابة والذكاء الاصطناعي</span> },
            ...(isAdmin ? [{ value: 'perms' as Tab, label: <span className="flex items-center gap-1.5"><Users size={14} /> صلاحيات العامل الافتراضية</span> }] : []),
          ]}
        />
      </div>
      <div className={cx('min-h-0 flex-1', tab === 'receipt' || tab === 'label' ? 'flex flex-col' : 'overflow-y-auto')}>
        {tab === 'shop' && <ShopTab />}
        {tab === 'printer' && (printer ? <PrinterTab p={printer} setP={setPrinter} /> : <Splash />)}
        {tab === 'receipt' && (printer ? <ReceiptEditor paperWidthMm={printer.paperWidthMm} bottomFeedMm={printer.bottomFeedMm} /> : <Splash />)}
        {tab === 'label' && <LabelEditor />}
        {tab === 'cloud' && <CloudTab />}
        {tab === 'perms' && isAdmin && <PermsTab />}
      </div>
    </div>
  );
}

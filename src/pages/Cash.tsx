import { useMemo, useState } from 'react';
import { ArrowDownCircle, ArrowUpCircle, Banknote, Lock, Unlock } from 'lucide-react';
import type { CashMovement, CashMovementType, CashSession } from '../../shared/types';
import { api } from '../lib/api';
import { useAsync, usePaged } from '../lib/hooks';
import { useShop } from '../context/ShopContext';
import { useFeedback } from '../components/Feedback';
import { Modal } from '../components/Modal';
import { Field, Input, NumberInput, PageHeader, Spinner, Splash, Tabs, cx, toNum } from '../components/ui';
import { VirtualTable, type Column } from '../components/VirtualTable';

const TYPE: Record<CashMovementType, string> = {
  sale: 'مبيعات',
  refund: 'إرجاع',
  credit_payment: 'دفعات كريدي',
  expense: 'مصاريف',
  purchase: 'مشتريات',
  deposit: 'إيداع',
  withdraw: 'سحب',
  wage: 'أجور',
};

export default function Cash() {
  const { money } = useShop();
  const fb = useFeedback();
  const status = useAsync(() => api('cash:status'), []);
  const [tab, setTab] = useState<'now' | 'history'>('now');
  const [dlg, setDlg] = useState<null | 'open' | 'close' | 'deposit' | 'withdraw'>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const sid = status.data?.session?.id ?? null;
  const moves = usePaged((cursor) => api('cash:movements', { sessionId: sid, cursor, limit: 60 }), [sid, status.data?.expected]);
  const sessions = usePaged((cursor) => api('cash:sessions', { cursor, limit: 40 }), [tab]);

  const run = async () => {
    setBusy(true);
    try {
      if (dlg === 'open') await api('cash:open', { openingAmount: toNum(amount), note });
      else if (dlg === 'close') {
        const s = await api('cash:close', { countedAmount: toNum(amount), note });
        const diff = (s.countedAmount ?? 0) - (s.expectedAmount ?? 0);
        fb.info(diff === 0 ? 'أُغلق الصندوق — مطابق تماماً' : `أُغلق الصندوق — ${diff > 0 ? 'زيادة' : 'نقص'} ${money(Math.abs(diff))}`);
      } else if (dlg) await api('cash:move', { type: dlg, amount: toNum(amount), note });
      setDlg(null);
      setAmount('');
      setNote('');
      await status.reload();
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };

  const moveCols = useMemo<Column<CashMovement>[]>(
    () => [
      { key: 'd', title: 'الوقت', width: '140px', render: (m) => <span className="num text-xs">{m.createdAt}</span> },
      { key: 't', title: 'النوع', width: '120px', render: (m) => TYPE[m.type] },
      { key: 'a', title: 'المبلغ', width: '130px', render: (m) => <span className={cx('num font-bold', m.amount >= 0 ? 'text-emerald-600' : 'text-red-600')}>{m.amount > 0 ? '+' : ''}{money(m.amount)}</span> },
      { key: 'n', title: 'البيان', width: '2fr', render: (m) => <span className="text-xs">{m.note}</span> },
      { key: 'u', title: 'بواسطة', width: '1fr', render: (m) => m.userName },
    ],
    [money],
  );
  const sesCols = useMemo<Column<CashSession>[]>(
    () => [
      { key: 'o', title: 'الفتح', width: '150px', render: (s) => <span className="num text-xs">{s.openedAt}</span> },
      { key: 'c', title: 'الإغلاق', width: '150px', render: (s) => <span className="num text-xs">{s.closedAt ?? <span className="badge bg-emerald-50 text-emerald-700">مفتوح</span>}</span> },
      { key: 'oa', title: 'الافتتاحي', width: '110px', render: (s) => <span className="num">{money(s.openingAmount)}</span> },
      { key: 'e', title: 'المتوقع', width: '110px', render: (s) => <span className="num">{s.expectedAmount == null ? '—' : money(s.expectedAmount)}</span> },
      { key: 'k', title: 'المعدود', width: '110px', render: (s) => <span className="num">{s.countedAmount == null ? '—' : money(s.countedAmount)}</span> },
      {
        key: 'df',
        title: 'الفرق',
        width: '100px',
        render: (s) => {
          if (s.countedAmount == null || s.expectedAmount == null) return '—';
          const d = s.countedAmount - s.expectedAmount;
          return <span className={cx('num font-bold', d < 0 ? 'text-red-600' : d > 0 ? 'text-amber-600' : 'text-emerald-600')}>{money(d)}</span>;
        },
      },
      { key: 'u', title: 'فتح / أغلق', width: '1fr', render: (s) => `${s.openedBy}${s.closedBy ? ' / ' + s.closedBy : ''}` },
    ],
    [money],
  );

  if (!status.data) return <Splash error={status.error} onRetry={status.reload} />;
  const st = status.data;
  const titles = { open: 'فتح الصندوق', close: 'إغلاق الصندوق (عدّ النقود)', deposit: 'إيداع في الصندوق', withdraw: 'سحب من الصندوق' };

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="صندوق النقود"
        icon={<Banknote size={20} />}
        actions={
          st.session ? (
            <>
              <button className="btn btn-outline" onClick={() => setDlg('deposit')}>
                <ArrowDownCircle size={16} className="text-emerald-600" /> إيداع
              </button>
              <button className="btn btn-outline" onClick={() => setDlg('withdraw')}>
                <ArrowUpCircle size={16} className="text-red-600" /> سحب
              </button>
              <button className="btn btn-danger" onClick={() => setDlg('close')}>
                <Lock size={16} /> إغلاق الصندوق
              </button>
            </>
          ) : (
            <button className="btn btn-primary" onClick={() => setDlg('open')}>
              <Unlock size={16} /> فتح الصندوق
            </button>
          )
        }
      />
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="card col-span-2 bg-slate-900 p-4 text-white">
          <div className="text-xs text-slate-300">{st.session ? `مفتوح منذ ${st.session.openedAt} — ${st.session.openedBy}` : 'الصندوق مغلق'}</div>
          <div className="mt-1 text-xs text-slate-300">المبلغ المتوقع في الدرج</div>
          <div className="num text-3xl font-bold">{money(st.expected)}</div>
          {st.session && <div className="num text-xs text-slate-400">افتتاحي: {money(st.session.openingAmount)}</div>}
        </div>
        {(['sale', 'credit_payment', 'expense', 'refund', 'purchase', 'deposit', 'withdraw', 'wage'] as CashMovementType[])
          .filter((t) => st.totals[t] !== 0 || ['sale', 'expense', 'credit_payment'].includes(t))
          .map((t) => (
            <div key={t} className="card p-3">
              <div className="text-xs text-slate-500">{TYPE[t]}</div>
              <div className={cx('num text-lg font-bold', st.totals[t] < 0 ? 'text-red-600' : 'text-emerald-700')}>{money(st.totals[t])}</div>
            </div>
          ))}
      </div>
      <div className="mb-3">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { value: 'now', label: 'حركات الجلسة الحالية' },
            { value: 'history', label: 'سجل الجلسات' },
          ]}
        />
      </div>
      {tab === 'now' ? (
        <VirtualTable columns={moveCols} rows={moves.rows} rowKey={(m) => m.id} hasMore={moves.hasMore} loading={moves.loading} loadMore={moves.loadMore} emptyText={st.session ? 'لا حركات بعد' : 'افتح الصندوق لبدء جلسة'} />
      ) : (
        <VirtualTable columns={sesCols} rows={sessions.rows} rowKey={(s) => s.id} hasMore={sessions.hasMore} loading={sessions.loading} loadMore={sessions.loadMore} emptyText="لا جلسات" />
      )}
      <Modal
        open={!!dlg}
        onClose={() => setDlg(null)}
        title={dlg ? titles[dlg] : ''}
        width="max-w-sm"
        footer={
          <>
            <button className="btn btn-outline" onClick={() => setDlg(null)}>
              إلغاء
            </button>
            <button className="btn btn-primary" onClick={run} disabled={busy || (dlg !== 'open' && amount === '')}>
              {busy && <Spinner size={14} />} تأكيد
            </button>
          </>
        }
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          {dlg === 'close' && (
            <p className="rounded-lg bg-slate-50 p-2 text-sm">
              المتوقع: <b className="num">{money(st.expected)}</b>
              {amount !== '' && (
                <>
                  {' '}
                  — الفرق: <b className={cx('num', toNum(amount) - st.expected < 0 ? 'text-red-600' : 'text-emerald-600')}>{money(toNum(amount) - st.expected)}</b>
                </>
              )}
            </p>
          )}
          <Field label={dlg === 'open' ? 'المبلغ الافتتاحي' : dlg === 'close' ? 'المبلغ المعدود فعلياً' : 'المبلغ'}>
            <NumberInput value={amount} onChange={setAmount} autoFocus />
          </Field>
          <Field label="ملاحظة">
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <button type="submit" hidden />
        </form>
      </Modal>
    </div>
  );
}

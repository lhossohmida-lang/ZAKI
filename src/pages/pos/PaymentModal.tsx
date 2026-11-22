import { useEffect, useRef, useState } from 'react';
import { Banknote, HandCoins } from 'lucide-react';
import type { Customer } from '../../../shared/types';
import { Modal } from '../../components/Modal';
import { CustomerPicker } from '../../components/CustomerPicker';
import { NumberInput, Spinner, toNum, cx } from '../../components/ui';
import { useShop } from '../../context/ShopContext';

export interface PaymentResult {
  method: 'cash' | 'credit';
  cashReceived: number;
  customer: Customer | null;
}

export function PaymentModal({
  open,
  mode,
  total,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  mode: 'cash' | 'credit';
  total: number;
  busy: boolean;
  onClose: () => void;
  onConfirm: (r: PaymentResult) => void;
}) {
  const { money } = useShop();
  const [received, setReceived] = useState('');
  const [customer, setCustomer] = useState<Customer | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setReceived('');
      setCustomer(null);
      input.current?.focus();
    }
  }, [open, mode]);

  const r = toNum(received);
  const cashOk = mode === 'cash' && (received === '' || r + 0.001 >= total);
  const change = mode === 'cash' && received !== '' ? Math.max(0, r - total) : 0;
  const debt = mode === 'credit' ? Math.max(0, total - r) : 0;
  const overLimit = !!customer && customer.creditLimit > 0 && customer.totalDebt + debt > customer.creditLimit + 0.001;
  const canConfirm = !busy && (mode === 'cash' ? cashOk : !!customer && !overLimit);

  const confirm = () => {
    if (canConfirm) onConfirm({ method: mode, cashReceived: mode === 'cash' && received === '' ? total : r, customer });
  };

  const quick = [...new Set([total, Math.ceil(total / 100) * 100, Math.ceil(total / 500) * 500, Math.ceil(total / 1000) * 1000, Math.ceil(total / 1000) * 1000 + 1000])].filter(
    (x) => x >= total,
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={mode === 'credit' ? 'max-w-2xl' : 'max-w-md'}
      title={
        <span className="flex items-center gap-2">
          {mode === 'cash' ? <Banknote size={18} className="text-emerald-600" /> : <HandCoins size={18} className="text-amber-600" />}
          {mode === 'cash' ? 'دفع نقدي' : 'بيع بالكريدي'}
        </span>
      }
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose}>
            إلغاء <span className="kbd">Esc</span>
          </button>
          <button className="btn btn-primary px-6" onClick={confirm} disabled={!canConfirm} data-test="confirm-payment">
            {busy && <Spinner size={14} />} تأكيد البيع <span className="kbd bg-white/20 text-white">Enter</span>
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          confirm();
        }}
        className="space-y-4"
      >
        <div className="clay-dark p-5 text-center">
          <div className="text-xs text-slate-300">الإجمالي</div>
          <div className="num text-4xl font-bold">{money(total)}</div>
        </div>

        {mode === 'credit' && (
          <div>
            <label className="label">الزبون</label>
            <CustomerPicker value={customer} onChange={setCustomer} />
          </div>
        )}

        <div>
          <label className="label">{mode === 'cash' ? 'المبلغ المستلم (فارغ = المبلغ بالضبط)' : 'المدفوع الآن (اختياري)'}</label>
          <NumberInput ref={input} autoFocus value={received} onChange={setReceived} className="py-3 text-2xl font-bold" placeholder="0" name="received" />
          {mode === 'cash' && (
            <div className="mt-2 flex flex-wrap gap-2">
              {quick.map((q) => (
                <button type="button" key={q} className="btn btn-outline btn-sm num" onClick={() => setReceived(String(q))}>
                  {money(q)}
                </button>
              ))}
            </div>
          )}
        </div>

        {mode === 'cash' ? (
          <div className={cx('flex items-center justify-between rounded-2xl p-4 shadow-clay-sm', cashOk ? 'bg-clay-mint text-emerald-900' : 'bg-clay-coral text-red-900')}>
            <span className="font-semibold">{cashOk ? 'الباقي للزبون' : 'المبلغ غير كافٍ'}</span>
            <span className="num text-2xl font-bold">{money(cashOk ? change : total - r)}</span>
          </div>
        ) : (
          customer && (
            <div className={cx('space-y-1 rounded-2xl p-4 text-sm shadow-clay-sm', overLimit ? 'bg-clay-coral text-red-900' : 'bg-clay-peach text-orange-900')}>
              <div className="flex justify-between">
                <span>يُضاف للدين</span>
                <b className="num">{money(debt)}</b>
              </div>
              <div className="flex justify-between">
                <span>الدين بعد البيع</span>
                <b className="num">{money(customer.totalDebt + debt)}</b>
              </div>
              {customer.creditLimit > 0 && (
                <div className="flex justify-between">
                  <span>حد الكريدي</span>
                  <b className="num">{money(customer.creditLimit)}</b>
                </div>
              )}
              {overLimit && <div className="font-bold">تجاوز حد الكريدي!</div>}
            </div>
          )
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

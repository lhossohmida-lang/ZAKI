import { useState } from 'react';
import { Modal } from './Modal';
import { Field, PasswordInput, Spinner } from './ui';
import { useFeedback } from './Feedback';
import { api } from '../lib/api';

export function ChangePasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const fb = useFeedback();
  const [f, setF] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const close = () => {
    setF({ current: '', next: '', confirm: '' });
    onClose();
  };
  const save = async () => {
    if (f.next !== f.confirm) return fb.error('كلمتا المرور غير متطابقتين');
    setBusy(true);
    try {
      await api('auth:changePassword', { current: f.current, next: f.next });
      fb.success('تم تغيير كلمة المرور');
      close();
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      title="تغيير كلمة المرور"
      onClose={close}
      width="max-w-sm"
      footer={
        <>
          <button className="btn btn-outline" onClick={close}>
            إلغاء
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy || !f.current || !f.next}>
            {busy && <Spinner size={14} />} حفظ
          </button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="كلمة المرور الحالية">
          <PasswordInput value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} autoFocus />
        </Field>
        <Field label="كلمة المرور الجديدة">
          <PasswordInput value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} />
        </Field>
        <Field label="تأكيد كلمة المرور الجديدة">
          <PasswordInput value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

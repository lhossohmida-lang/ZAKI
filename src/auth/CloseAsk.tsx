// Shown when the app window is closed while signed in:
// "stay signed in?" → next launch opens directly on this account until the user logs out himself.
import { useEffect, useState } from 'react';
import { LogOut, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { Modal } from '../components/Modal';
import { useAuth } from './AuthContext';

export function CloseAsk() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);

  useEffect(() => window.api?.onCloseRequest?.(() => setOpen(true)), []);

  const answer = (remember: boolean | null) => {
    setOpen(false);
    void api('app:closeAnswer', { remember }).catch(() => undefined);
  };

  useEffect(() => {
    if (open && !user) answer(false);
  }, [open, user]);

  return (
    <Modal open={open && !!user} onClose={() => answer(null)} title="إغلاق البرنامج" width="max-w-md">
      <div className="space-y-4" data-test="close-ask">
        <div className="flex items-start gap-3">
          <div className="clay-bubble grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-clay-mint text-brand-800">
            <ShieldCheck size={24} />
          </div>
          <p className="text-sm leading-relaxed text-slate-700">
            هل تريد أن يبقى حساب <b>{user?.fullName}</b> مفتوحاً؟
            <br />
            عند التشغيل القادم يفتح البرنامج مباشرة بدون تسجيل دخول، إلى أن تضغط «خروج» بنفسك.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <button className="btn btn-primary w-full py-3" onClick={() => answer(true)} autoFocus data-test="close-remember">
            <ShieldCheck size={18} /> نعم، أبقِني متصلاً وأغلق
          </button>
          <button className="btn btn-outline w-full" onClick={() => answer(false)} data-test="close-forget">
            <LogOut size={16} /> لا، سجّل خروجي وأغلق
          </button>
          <button className="btn btn-ghost w-full" onClick={() => answer(null)}>
            إلغاء — العودة للبرنامج
          </button>
        </div>
        <p className="text-xs text-slate-500">لا تختر «أبقِني متصلاً» إذا كان غيرك يستعمل هذا الحاسوب.</p>
      </div>
    </Modal>
  );
}

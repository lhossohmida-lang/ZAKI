// Worker scans his card anywhere in the app (even on the login screen) → today's attendance.
import { useEffect } from 'react';
import { api } from '../lib/api';
import { WORKER_CARD_EVENT } from '../lib/scanner';
import { useFeedback } from '../components/Feedback';

export function WorkerCardListener() {
  const fb = useFeedback();
  useEffect(() => {
    const h = (e: Event) => {
      const code = (e as CustomEvent<string>).detail;
      api('attendance:scan', { code })
        .then((r) => {
          if (r.already) fb.info(`${r.name}: حضوره مسجّل اليوم من قبل ✔`);
          else fb.success(`مرحباً ${r.name} — تم تسجيل حضورك اليوم ✔`);
          window.dispatchEvent(new CustomEvent('shoppos:attendance-changed'));
        })
        .catch(fb.error);
    };
    window.addEventListener(WORKER_CARD_EVENT, h);
    return () => window.removeEventListener(WORKER_CARD_EVENT, h);
  }, [fb]);
  return null;
}

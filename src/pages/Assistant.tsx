// AI assistant: ask anything about the shop like asking its accountant (Gemini free tier).
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bot, Eraser, SendHorizonal, Sparkles } from 'lucide-react';
import type { AiMessage, AiSettings } from '../../shared/types';
import { miniMarkdown } from '../../shared/markdown';
import { api, errMsg } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { PageHeader, Spinner, cx } from '../components/ui';

const KEY = 'shoppos.ai.chat';
const SUGGESTIONS = ['كم بعت اليوم وكم الربح؟', 'ما هي المنتجات التي نفدت أو قاربت على النفاد؟', 'أكثر 5 منتجات مبيعاً هذا الشهر', 'من حضر من العمال اليوم؟ وكم أجورهم هذا الشهر؟', 'من هم الزبائن الذين عليهم أكبر ديون؟', 'قارن مبيعات هذا الأسبوع بالأسبوع الماضي'];

function load(): AiMessage[] {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as AiMessage[];
  } catch {
    return [];
  }
}

export default function Assistant() {
  const { isAdmin } = useAuth();
  const [msgs, setMsgs] = useState<AiMessage[]>(load);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api('ai:settings').then(setSettings).catch(() => undefined);
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-40)));
    } catch {
      /* ignore */
    }
    if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight;
  }, [msgs, busy]);

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    setError('');
    setQ('');
    const history = msgs;
    setMsgs([...history, { role: 'user', text: question }]);
    setBusy(true);
    try {
      const r = await api('ai:ask', { history, question });
      setMsgs((m) => [...m, { role: 'assistant', text: r.answer }]);
    } catch (e) {
      setError(errMsg(e));
      setMsgs(history);
      setQ(question);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(q);
  };

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="المساعد الذكي"
        icon={<Sparkles size={20} />}
        sub="اسأل عن أي منتج أو بيع أو عامل أو رقم — كأنك تسأل محاسب المحل"
        actions={
          msgs.length > 0 && (
            <button className="btn btn-ghost" onClick={() => setMsgs([])}>
              <Eraser size={16} /> محادثة جديدة
            </button>
          )
        }
      />
      {settings && !settings.hasKey && (
        <div className="mb-3 rounded-2xl bg-clay-butter px-4 py-3 text-sm">
          المساعد يحتاج مفتاح Gemini المجاني. {isAdmin ? 'أدخله من الإعدادات ← السحابة والذكاء الاصطناعي.' : 'اطلب من المدير إدخاله في الإعدادات.'}
        </div>
      )}
      <div className="card flex min-h-0 flex-1 flex-col overflow-hidden">
        <div ref={chatRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5" data-test="ai-chat">
          {msgs.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
              <div className="clay-bubble grid h-16 w-16 place-items-center rounded-3xl bg-clay-lavender text-brand-800">
                <Bot size={32} />
              </div>
              <p className="text-slate-500">جرّب أحد هذه الأسئلة:</p>
              <div className="flex max-w-3xl flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="btn btn-outline btn-sm" onClick={() => void send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={cx('flex', m.role === 'user' ? 'justify-start' : 'justify-end')}>
              {m.role === 'user' ? (
                <div className="max-w-[75%] whitespace-pre-wrap rounded-3xl rounded-tr-md bg-brand-600 px-4 py-2.5 text-white shadow-clay-sm">{m.text}</div>
              ) : (
                <div className="ai-answer max-w-[85%] rounded-3xl rounded-tl-md bg-clay-surface px-4 py-3 shadow-clay-sm" data-test="ai-answer" dangerouslySetInnerHTML={{ __html: miniMarkdown(m.text) }} />
              )}
            </div>
          ))}
          {busy && (
            <div className="flex justify-end">
              <div className="flex items-center gap-2 rounded-3xl bg-clay-surface px-4 py-3 text-sm text-slate-500 shadow-clay-sm">
                <Spinner size={14} /> يبحث في بيانات المحل…
              </div>
            </div>
          )}
          {error && <div className="rounded-2xl bg-clay-coral px-4 py-2.5 text-sm font-semibold text-red-900">{error}</div>}
        </div>
        <form onSubmit={submit} className="flex gap-2 border-t border-slate-200/60 p-3">
          <input className="input flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="اكتب سؤالك… مثال: كم بعت من الحليب هذا الأسبوع؟" disabled={busy} data-test="ai-input" />
          <button type="submit" className="btn btn-primary" disabled={busy || !q.trim()}>
            <SendHorizonal size={16} /> إرسال
          </button>
        </form>
      </div>
      <p className="mt-2 text-xs text-slate-500">يحتاج إنترنت لحظة السؤال. السؤال مع بيانات المحل اللازمة للإجابة يُرسل إلى Google Gemini. المساعد يقرأ فقط ولا يغيّر شيئاً، ويحترم صلاحيات حسابك.</p>
    </div>
  );
}

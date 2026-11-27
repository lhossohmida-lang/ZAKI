import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bot, Eraser, SendHorizonal } from 'lucide-react';
import { miniMarkdown } from '../../../shared/markdown';
import { useData } from '../data';
import { ask } from '../gemini';
import { errText } from '../firebase';
import { ErrorBox, Header, Spinner, cx } from '../ui';

type Msg = { role: 'user' | 'assistant'; text: string };
const SUGGEST = ['كم بعت اليوم وكم الربح؟', 'ما المنتجات التي نفدت؟', 'من حضر من العمال اليوم؟', 'قارن مبيعات اليوم بأمس'];

export default function Assistant() {
  const { uid, products } = useData();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const chat = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Scroll only the conversation. scrollIntoView also moves the parent page,
    // which can push the manager app off-screen in the Android WebView.
    if (chat.current) chat.current.scrollTop = chat.current.scrollHeight;
  }, [msgs, busy]);

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    setErr('');
    setQ('');
    const history = msgs;
    setMsgs([...history, { role: 'user', text: question }]);
    setBusy(true);
    try {
      const answer = await ask(uid, history, question, products);
      setMsgs((m) => [...m, { role: 'assistant', text: answer }]);
    } catch (e) {
      setErr(errText(e));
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
    <div className="flex h-full flex-col">
      <Header
        title="المساعد الذكي"
        sub="اسأل عن المبيعات، المنتجات، العمال…"
        right={
          msgs.length > 0 && (
            <button className="clay-bubble h-10 w-10 rounded-2xl bg-white/15 text-white" onClick={() => setMsgs([])}>
              <Eraser size={18} />
            </button>
          )
        }
      />
      <div ref={chat} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {msgs.length === 0 && (
          <div className="flex flex-col items-center gap-3 pt-6 text-center">
            <div className="clay-bubble h-16 w-16 rounded-3xl bg-clay-lavender text-brand-800">
              <Bot size={30} />
            </div>
            {SUGGEST.map((s) => (
              <button key={s} className="btn btn-outline w-full" onClick={() => void send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={cx('flex', m.role === 'user' ? 'justify-start' : 'justify-end')}>
            {m.role === 'user' ? (
              <div className="max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-tr-md bg-brand-600 px-4 py-2.5 text-white shadow-clay-sm">{m.text}</div>
            ) : (
              <div className="ai-answer max-w-[92%] overflow-x-auto rounded-3xl rounded-tl-md bg-clay-surface px-4 py-3 text-sm shadow-clay-sm" dangerouslySetInnerHTML={{ __html: miniMarkdown(m.text) }} />
            )}
          </div>
        ))}
        {busy && (
          <div className="flex justify-end">
            <div className="flex items-center gap-2 rounded-3xl bg-clay-surface px-4 py-3 text-sm text-slate-500 shadow-clay-sm">
              <Spinner size={14} /> يبحث…
            </div>
          </div>
        )}
        <ErrorBox text={err} />
      </div>
      <form onSubmit={submit} className="flex gap-2 px-4 pb-2">
        <input className="input flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="اكتب سؤالك…" disabled={busy} />
        <button className="btn btn-primary" disabled={busy || !q.trim()}>
          <SendHorizonal size={18} />
        </button>
      </form>
    </div>
  );
}

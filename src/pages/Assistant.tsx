// AI assistant: ask anything about the shop like asking its accountant (Gemini free tier).
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bot, Eraser, Mic, SendHorizonal, Sparkles, Square, Volume2, VolumeX } from 'lucide-react';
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
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [speaking, setSpeaking] = useState(false);
  const chatRef = useRef<HTMLDivElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const voiceTimerRef = useRef<number | null>(null);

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

  const stopSpeaking = () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  const speak = (text: string) => {
    if (!('speechSynthesis' in window)) {
      setError('هذا الجهاز لا يدعم قراءة الردود بالصوت.');
      return;
    }
    const spoken = text
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[`*_>#|]/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (!spoken) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = 'ar-DZ';
    const voices = window.speechSynthesis.getVoices();
    utterance.voice = voices.find((v) => /^ar[-_]?dz$/i.test(v.lang)) ?? voices.find((v) => /^ar([_-]|$)/i.test(v.lang)) ?? null;
    utterance.rate = 0.94;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  };

  useEffect(() => () => {
    if (voiceTimerRef.current != null) window.clearTimeout(voiceTimerRef.current);
    const recorder = recorderRef.current;
    if (recorder) {
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }, []);

  const send = async (text: string, speakReply = false) => {
    const question = text.trim();
    if (!question || busy) return;
    stopSpeaking();
    setError('');
    setQ('');
    const history = msgs;
    setMsgs([...history, { role: 'user', text: question }]);
    setBusy(true);
    try {
      const r = await api('ai:ask', { history, question });
      setMsgs((m) => [...m, { role: 'assistant', text: r.answer }]);
      if (speakReply) speak(r.answer);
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

  const stopRecording = () => {
    if (voiceTimerRef.current != null) window.clearTimeout(voiceTimerRef.current);
    voiceTimerRef.current = null;
    const recorder = recorderRef.current;
    if (recorder?.state === 'recording') {
      setVoiceState('transcribing');
      recorder.stop();
    }
  };

  const startRecording = async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('التسجيل الصوتي غير متاح على هذا الجهاز.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      let recordingFailed = false;
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
      recorder.onerror = () => {
        recordingFailed = true;
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setVoiceState('idle');
        setError('تعذّر تسجيل الصوت. تحقق من الميكروفون ثم حاول مرة أخرى.');
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        if (voiceTimerRef.current != null) window.clearTimeout(voiceTimerRef.current);
        voiceTimerRef.current = null;
        if (recordingFailed) return;
        const blob = new Blob(chunks, { type: recorder.mimeType || preferred || 'audio/webm' });
        if (!blob.size) {
          setVoiceState('idle');
          setError('لم يُسجّل أي صوت. حاول مرة أخرى.');
          return;
        }
        setVoiceState('transcribing');
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('تعذّر قراءة التسجيل'));
            reader.onerror = () => reject(new Error('تعذّر قراءة التسجيل'));
            reader.readAsDataURL(blob);
          });
          const audioBase64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
          const mimeType = blob.type.split(';', 1)[0] || 'audio/webm';
          const transcript = await api('ai:transcribe', { mimeType, audioBase64 });
          setVoiceState('idle');
          void send(transcript.text, true);
        } catch (e) {
          setVoiceState('idle');
          setError(errMsg(e));
        }
      };
      recorder.start();
      setVoiceState('recording');
      voiceTimerRef.current = window.setTimeout(() => {
        setVoiceState('transcribing');
        if (recorder.state === 'recording') recorder.stop();
      }, 30_000);
    } catch (e) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      recorderRef.current = null;
      setVoiceState('idle');
      const name = e instanceof Error ? e.name : '';
      setError(name === 'NotAllowedError'
        ? 'لم يُسمح باستعمال الميكروفون. فعّل إذنه من إعدادات Windows ثم أعد المحاولة.'
        : name === 'NotFoundError'
          ? 'لم نعثر على ميكروفون موصول بهذا الجهاز.'
          : 'تعذّر فتح الميكروفون. تحقق من توصيله ثم حاول مرة أخرى.');
    }
  };

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="المساعد الذكي"
        icon={<Sparkles size={20} />}
        sub="اسأله بالفصحى أو بالدارجة الجزائرية — شحال، قداه، واش كاين، درك، وما بقاش"
        actions={
          <div className="flex items-center gap-2">
            {speaking && <button className="btn btn-ghost" onClick={stopSpeaking}><VolumeX size={16} /> إيقاف الصوت</button>}
            {msgs.length > 0 && <button className="btn btn-ghost" onClick={() => { stopSpeaking(); setMsgs([]); }}><Eraser size={16} /> محادثة جديدة</button>}
          </div>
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
                <div className="max-w-[85%] rounded-3xl rounded-tl-md bg-clay-surface px-4 py-3 shadow-clay-sm">
                  <div className="ai-answer" data-test="ai-answer" dangerouslySetInnerHTML={{ __html: miniMarkdown(m.text) }} />
                  <button type="button" className="mt-2 inline-flex items-center gap-1 rounded-xl px-2 py-1 text-xs text-brand-800 hover:bg-white/70" onClick={() => speaking ? stopSpeaking() : speak(m.text)} aria-label={speaking ? 'إيقاف قراءة الرد' : 'استمع إلى الرد'} title={speaking ? 'إيقاف الصوت' : 'استمع إلى الرد'}>
                    {speaking ? <VolumeX size={14} /> : <Volume2 size={14} />} {speaking ? 'إيقاف الصوت' : 'اسمع الرد'}
                  </button>
                </div>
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
        {voiceState !== 'idle' && (
          <div className={cx('flex items-center justify-between gap-2 border-t border-slate-200/60 px-4 py-2 text-sm', voiceState === 'recording' ? 'bg-rose-50 text-rose-800' : 'bg-clay-lavender text-brand-800')} role="status" aria-live="polite">
            <span>{voiceState === 'recording' ? 'تحدث الآن باللهجة التي تريحك — يتوقف التسجيل بعد 30 ثانية' : <span className="inline-flex items-center gap-2"><Spinner size={14} /> أفهم كلامك الجزائري…</span>}</span>
            {voiceState === 'recording' && <button type="button" className="btn btn-sm bg-rose-600 text-white" onClick={stopRecording}><Square size={14} fill="currentColor" /> إنهاء التسجيل</button>}
          </div>
        )}
        <form onSubmit={submit} className="flex gap-2 border-t border-slate-200/60 p-3">
          <input className="input flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="اكتب سؤالك… مثال: شحال بعت درك؟" disabled={busy || voiceState !== 'idle'} data-test="ai-input" />
          <button type="button" className={cx('btn', voiceState === 'recording' ? 'bg-rose-600 text-white' : 'btn-outline')} onClick={() => voiceState === 'recording' ? stopRecording() : void startRecording()} disabled={busy || voiceState === 'transcribing'} aria-label={voiceState === 'recording' ? 'إنهاء التسجيل' : 'اسأل بالصوت'} title={voiceState === 'recording' ? 'إنهاء التسجيل' : 'اسأل بالصوت'}>
            {voiceState === 'recording' ? <Square size={16} fill="currentColor" /> : <Mic size={18} />}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || voiceState !== 'idle' || !q.trim()}>
            <SendHorizonal size={16} /> إرسال
          </button>
        </form>
      </div>
      <p className="mt-2 text-xs text-slate-500">يحتاج إنترنت. عند التسجيل يُرسل الصوت إلى Google Gemini لاستخراج السؤال باللهجة الجزائرية، ثم يقرأ الرد بصوت عربي متاح في Windows. الصوت لا يُحفظ في التطبيق؛ المساعد يقرأ فقط ولا يغيّر بيانات المحل ويحترم صلاحيات حسابك.</p>
    </div>
  );
}

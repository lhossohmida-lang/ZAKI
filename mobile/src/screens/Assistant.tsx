import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bot, Eraser, Mic, SendHorizonal, Square, Volume2, VolumeX } from 'lucide-react';
import { miniMarkdown } from '../../../shared/markdown';
import { useData } from '../data';
import { ask, transcribeAudio } from '../gemini';
import { errText } from '../firebase';
import { requestDevicePermission } from '../nativePermissions';
import { ErrorBox, Header, Spinner, cx } from '../ui';

type Msg = { role: 'user' | 'assistant'; text: string };
const SUGGEST = ['كم بعت اليوم وكم الربح؟', 'ما المنتجات التي نفدت؟', 'من حضر من العمال اليوم؟', 'قارن مبيعات اليوم بأمس'];

export default function Assistant() {
  const { uid, products } = useData();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [speaking, setSpeaking] = useState(false);
  const chat = useRef<HTMLDivElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  useEffect(() => {
    // Scroll only the conversation. scrollIntoView also moves the parent page,
    // which can push the manager app off-screen in the Android WebView.
    if (chat.current) chat.current.scrollTop = chat.current.scrollHeight;
  }, [msgs, busy]);

  const stopSpeaking = () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  const speak = (text: string) => {
    if (!('speechSynthesis' in window)) {
      setErr('قراءة الرد بالصوت غير متاحة على هذا الهاتف.');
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
    utterance.voice = voices.find((voice) => /^ar[-_]?dz$/i.test(voice.lang)) ?? voices.find((voice) => /^ar([_-]|$)/i.test(voice.lang)) ?? null;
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
    setErr('');
    setQ('');
    const history = msgs;
    setMsgs([...history, { role: 'user', text: question }]);
    setBusy(true);
    try {
      const answer = await ask(uid, history, question, products);
      setMsgs((m) => [...m, { role: 'assistant', text: answer }]);
      if (speakReply) speak(answer);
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
    setErr('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErr('التسجيل الصوتي غير متاح على هذا الهاتف.');
      return;
    }
    try {
      const granted = await requestDevicePermission('microphone');
      if (!granted) {
        setErr('لم يُسمح باستعمال الميكروفون. وافق على رسالة الإذن أو فعّله من إعدادات التطبيق.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type));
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
        setErr('تعذّر تسجيل الصوت. تحقق من الميكروفون ثم حاول مرة أخرى.');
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
          setErr('ما تسجّل حتى صوت. عاود حاول.');
          return;
        }
        setVoiceState('transcribing');
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('تعذّرت قراءة التسجيل'));
            reader.onerror = () => reject(new Error('تعذّرت قراءة التسجيل'));
            reader.readAsDataURL(blob);
          });
          const transcript = await transcribeAudio(uid, blob.type || preferred || 'audio/webm', dataUrl.slice(dataUrl.indexOf(',') + 1));
          setVoiceState('idle');
          void send(transcript, true);
        } catch (e) {
          setVoiceState('idle');
          setErr(errText(e));
        }
      };
      recorder.start();
      setVoiceState('recording');
      voiceTimerRef.current = window.setTimeout(() => {
        if (recorder.state === 'recording') {
          setVoiceState('transcribing');
          recorder.stop();
        }
      }, 30_000);
    } catch (e) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      recorderRef.current = null;
      setVoiceState('idle');
      const name = e instanceof Error ? e.name : '';
      setErr(name === 'NotAllowedError'
        ? 'ما سُمحش باستعمال الميكروفون. فعّل الإذن من إعدادات الهاتف وعاود حاول.'
        : name === 'NotFoundError'
          ? 'ما لقيناش ميكروفون في هذا الهاتف.'
          : 'ما قدرناش نفتح الميكروفون. تحقق من الإذن وحاول مرة أخرى.');
    }
  };

  return (
    <div className="flex h-full flex-col">
      <Header
        title="المساعد الذكي"
        sub="اسأل كتابة أو بالصوت بالفصحى أو الدارجة الجزائرية"
        right={
          <div className="flex items-center gap-2">
            {speaking && <button className="clay-bubble h-10 rounded-2xl bg-white/15 px-3 text-white" onClick={stopSpeaking}><VolumeX size={18} /> إيقاف الصوت</button>}
            {msgs.length > 0 && <button className="clay-bubble h-10 w-10 rounded-2xl bg-white/15 text-white" onClick={() => { stopSpeaking(); setMsgs([]); }} aria-label="محادثة جديدة"><Eraser size={18} /></button>}
          </div>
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
              <div className="max-w-[92%] overflow-x-auto rounded-3xl rounded-tl-md bg-clay-surface px-4 py-3 text-sm shadow-clay-sm">
                <div className="ai-answer" dangerouslySetInnerHTML={{ __html: miniMarkdown(m.text) }} />
                <button type="button" className="mt-2 inline-flex items-center gap-1 rounded-xl px-2 py-1 text-xs text-brand-800" onClick={() => speaking ? stopSpeaking() : speak(m.text)} aria-label={speaking ? 'إيقاف قراءة الرد' : 'استمع إلى الرد'}>
                  {speaking ? <VolumeX size={14} /> : <Volume2 size={14} />} {speaking ? 'إيقاف الصوت' : 'اسمع الرد'}
                </button>
              </div>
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
      {voiceState !== 'idle' && (
        <div className={cx('flex items-center justify-between gap-2 border-t border-slate-200/60 px-4 py-2 text-sm', voiceState === 'recording' ? 'bg-rose-50 text-rose-800' : 'bg-clay-lavender text-brand-800')} role="status" aria-live="polite">
          <span>{voiceState === 'recording' ? 'اهدر درك، يتوقف التسجيل بعد 30 ثانية' : <span className="inline-flex items-center gap-2"><Spinner size={14} /> نفهم كلامك الجزائري…</span>}</span>
          {voiceState === 'recording' && <button type="button" className="btn btn-sm bg-rose-600 text-white" onClick={stopRecording}><Square size={14} fill="currentColor" /> إنهاء التسجيل</button>}
        </div>
      )}
      <form onSubmit={submit} className="flex gap-2 px-4 pb-2">
        <input className="input min-w-0 flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="اكتب سؤالك أو اسأل بالصوت…" disabled={busy || voiceState !== 'idle'} />
        <button type="button" className={cx('btn', voiceState === 'recording' ? 'bg-rose-600 text-white' : 'btn-outline')} onClick={() => voiceState === 'recording' ? stopRecording() : void startRecording()} disabled={busy || voiceState === 'transcribing'} aria-label={voiceState === 'recording' ? 'إنهاء التسجيل' : 'تسجيل سؤال صوتي'}>
          {voiceState === 'recording' ? <Square size={18} fill="currentColor" /> : <Mic size={18} />}
        </button>
        <button className="btn btn-primary" disabled={busy || voiceState !== 'idle' || !q.trim()}>
          <SendHorizonal size={18} />
        </button>
      </form>
    </div>
  );
}

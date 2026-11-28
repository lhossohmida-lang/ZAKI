// Gemini (free tier) from the phone: invoice photo → stock lines, and the assistant.
// The API key comes from the PC (shops/{uid}/private/config) — readable only by the owner account.
import { getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { ALGERIAN_DARIJA_GLOSSARY_TEXT } from '../../shared/algerianDialect';
import { GEMINI_MODELS, type CloudDay, type CloudProduct, type CloudWorker } from '../../shared/cloudConfig';
import { normalizeBarcode, normalizeSearch } from '../../shared/text';
import { shopCol, shopDoc } from './firebase';

type Part = { text?: string; inlineData?: { mimeType: string; data: string }; functionCall?: { id?: string; name: string; args?: Record<string, unknown> }; functionResponse?: { id?: string; name: string; response: unknown } };
interface Content {
  role: 'user' | 'model';
  parts: Part[];
}

let cfg: { apiKey: string; models: string[] } | null = null;
export async function aiConfig(uid: string): Promise<{ apiKey: string; models: string[] }> {
  if (cfg?.apiKey) return cfg;
  const snap = await getDoc(shopDoc(uid, 'private', 'config'));
  const d = snap.data() as { apiKey?: string; models?: string[] } | undefined;
  cfg = { apiKey: d?.apiKey ?? '', models: d?.models?.length ? d.models : GEMINI_MODELS };
  return cfg;
}

export async function generate(uid: string, body: Record<string, unknown>): Promise<Part[]> {
  const { apiKey, models } = await aiConfig(uid);
  if (!apiKey) throw new Error('مفتاح Gemini غير موجود: أدخله في برنامج الحاسوب (الإعدادات ← السحابة والذكاء) وفعّل «استعمال نفس المفتاح في الهاتف» ثم انتظر المزامنة');
  let lastStatus = 0;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response;
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(45_000),
        });
      } catch (e) {
        if ((e as Error)?.name === 'TimeoutError') break; // slow model → next one
        throw new Error('لا يوجد اتصال بالإنترنت');
      }
      if (res.ok) {
        const j = (await res.json()) as { candidates?: { content?: { parts?: Part[] } }[] };
        return j.candidates?.[0]?.content?.parts ?? [];
      }
      lastStatus = res.status;
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        const t = await res.text();
        throw new Error(res.status === 400 ? 'طلب مرفوض من Gemini: ' + t.slice(0, 160) : 'مفتاح Gemini غير صالح');
      }
      if ((res.status === 503 || res.status === 500) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      break;
    }
  }
  throw new Error(lastStatus === 429 ? 'انتهت الحصة المجانية اليومية لـ Gemini — حاول غداً' : 'خدمة Gemini مشغولة — حاول بعد قليل');
}

/** Transcribe a short question recorded in the manager phone app. */
export async function transcribeAudio(uid: string, mimeType: string, audioBase64: string): Promise<string> {
  const type = mimeType.split(';', 1)[0].trim().toLowerCase();
  const allowed = new Set(['audio/webm', 'audio/ogg', 'audio/wav', 'audio/mp4', 'audio/mpeg', 'audio/aac']);
  if (!allowed.has(type)) throw new Error('صيغة الصوت غير مدعومة. أوقف التسجيل وأعد المحاولة.');
  if (!audioBase64 || audioBase64.length > 5_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audioBase64)) {
    throw new Error('التسجيل فارغ أو طويل بزاف. سجّل سؤالك لمدة أقصر.');
  }
  const parts = await generate(uid, {
    contents: [{ role: 'user', parts: [
      { inlineData: { mimeType: type, data: audioBase64 } },
      { text: `حوّل التسجيل إلى تفريغ حرفي للكلام فقط، ولا تجب عن السؤال. اكتب الكلمات التي نطقها المتحدث كما هي من دون تلخيص أو إعادة صياغة أو تصحيح نحوي أو تحويل إلى الفصحى. احتفظ بكلمات الدارجة الجزائرية والفرنسية كما قيلت، وبالتكرار والتردد وأسماء المنتجات والأرقام والباركود. لا تستبدل كلمة بأخرى حتى لو فهمت المقصود. إذا تعذر سماع مقطع فاكتب [غير واضح] ولا تخمّن. استعمل المعجم للتعرّف على اللفظ فقط، لا لتبديل كلام المتحدث:\n${ALGERIAN_DARIJA_GLOSSARY_TEXT}` },
    ] }],
    generationConfig: { temperature: 0 },
  });
  const text = parts.map((part) => part.text ?? '').join('').trim().slice(0, 2000);
  if (!text) throw new Error('ما فهمتش الصوت. جرّب تهدر بوضوح وبجملة أقصر.');
  return text;
}

// ───────────── invoice photo → lines ─────────────
export interface InvoiceLine {
  name: string;
  barcode: string;
  qty: number;
  unitPrice: number;
}
export interface InvoiceRead {
  supplier: string;
  date: string;
  lines: InvoiceLine[];
}

/** Photo → JPEG base64, max 1600px (enough to read, small to send). */
export function imageToBase64(file: File, max = 1600): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
    };
    img.onerror = () => reject(new Error('تعذّر فتح الصورة'));
    img.src = url;
  });
}

export async function readInvoice(uid: string, jpegBase64: string): Promise<InvoiceRead> {
  const parts = await generate(uid, {
    contents: [
      {
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'image/jpeg', data: jpegBase64 } },
          {
            text:
              'هذه صورة فاتورة شراء (من مورد) لمحل تجاري في الجزائر. استخرج كل سطر منتج: الاسم كما هو مكتوب، الباركود إن وُجد، الكمية بالوحدات، وسعر الوحدة. ' +
              'إذا كانت الكمية بالكرتون واضحاً عدد الوحدات في الكرتون فحوّلها إلى وحدات واقسم السعر. لا تخترع أسطراً غير موجودة. الأرقام بدون عملة.',
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          supplier: { type: 'STRING' },
          date: { type: 'STRING' },
          lines: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: { name: { type: 'STRING' }, barcode: { type: 'STRING' }, qty: { type: 'NUMBER' }, unitPrice: { type: 'NUMBER' } },
              required: ['name', 'qty', 'unitPrice'],
            },
          },
        },
        required: ['lines'],
      },
    },
  });
  const text = parts.map((p) => p.text ?? '').join('');
  try {
    const j = JSON.parse(text) as Partial<InvoiceRead>;
    return {
      supplier: String(j.supplier ?? ''),
      date: String(j.date ?? ''),
      lines: (j.lines ?? [])
        .map((l) => ({ name: String(l.name ?? '').trim(), barcode: String(l.barcode ?? '').replace(/\s/g, ''), qty: Number(l.qty) || 0, unitPrice: Number(l.unitPrice) || 0 }))
        .filter((l) => l.name),
    };
  } catch {
    throw new Error('لم أستطع قراءة الفاتورة — صوّرها بوضوح ومن الأعلى');
  }
}

/** Link automatically only when a receipt barcode or full normalized name identifies one product. */
export function matchProduct(line: { name: string; barcode: string }, products: CloudProduct[]): CloudProduct | null {
  const code = normalizeBarcode(line.barcode);
  if (code) {
    const byBarcode = products.find((p) => [p.barcode, ...(p.barcodes ?? [])].some((b) => normalizeBarcode(b) === code));
    if (byBarcode) return byBarcode;
  }
  const name = normalizeSearch(line.name);
  return name ? products.find((p) => normalizeSearch(p.name) === name) ?? null : null;
}

/** Ranked product candidates for a receipt name. The manager must choose before linking a fuzzy match. */
export function suggestProducts(line: { name: string }, products: CloudProduct[], max = 3): { product: CloudProduct; score: number }[] {
  const tokens = (value: string) => new Set(normalizeSearch(value).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1));
  const wanted = tokens(line.name);
  if (!wanted.size) return [];
  return products
    .map((product) => {
      const candidate = tokens(product.name);
      if (!candidate.size) return { product, score: 0 };
      let common = 0;
      wanted.forEach((word) => candidate.has(word) && common++);
      return { product, score: (2 * common) / (wanted.size + candidate.size) };
    })
    .filter((candidate) => candidate.score >= 0.34)
    .sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name, 'ar'))
    .slice(0, max);
}

// ───────────── assistant (reads the synced data) ─────────────
const S = (description: string) => ({ type: 'STRING', description });

export async function ask(uid: string, history: { role: 'user' | 'assistant'; text: string }[], question: string, getProducts: () => Promise<CloudProduct[]>): Promise<string> {
  const tools: Record<string, { description: string; params?: Record<string, unknown>; run: (a: Record<string, unknown>) => Promise<unknown> }> = {
    dashboard: { description: 'ملخص المحل الآن: مبيعات وربح اليوم، أمس، آخر 7 أيام، المخزون المنخفض والنافد، الديون، الصندوق، قيمة المخزون، العمال الحاضرون', run: async () => (await getDoc(shopDoc(uid, 'state', 'dashboard'))).data() ?? null },
    day_report: {
      description: 'تقرير يوم واحد: الملخص المالي، أكثر المنتجات مبيعاً، مبيعات كل بائع، قائمة الوصولات',
      params: { day: S('YYYY-MM-DD') },
      run: async (a) => (await getDoc(shopDoc(uid, 'days', String(a.day)))).data() ?? { error: 'لا يوجد تقرير لهذا اليوم (ربما لا مبيعات أو لم تتم المزامنة)' },
    },
    days_range: {
      description: 'ملخص عدة أيام (من ... إلى) يوماً بيوم، أقصى 31 يوماً',
      params: { from: S('YYYY-MM-DD'), to: S('YYYY-MM-DD') },
      run: async (a) => {
        const snap = await getDocs(query(shopCol(uid, 'days'), where('day', '>=', String(a.from)), where('day', '<=', String(a.to)), orderBy('day'), limit(31)));
        return snap.docs.map((d) => {
          const x = d.data() as CloudDay;
          return { day: x.day, summary: x.summary, topProducts: x.topProducts.slice(0, 5) };
        });
      },
    },
    search_products: {
      description: 'البحث عن منتجات بالاسم أو الباركود أو الفئة (السعر، سعر الشراء، المخزون، الحد الأدنى، الصلاحية). filter=low للمنخفض، out للنافد',
      params: { query: S('نص البحث'), filter: S('all | low | out') },
      run: async (a) => {
        const q = normalizeSearch(String(a.query ?? ''));
        const f = String(a.filter ?? 'all');
        return (await getProducts())
          .filter((p) => (!q || normalizeSearch(`${p.name} ${p.category} ${p.barcode}`).includes(q)) && (f === 'out' ? p.stock <= 0 : f === 'low' ? p.stock > 0 && p.stock <= p.minStock : true))
          .slice(0, 40);
      },
    },
    workers: { description: 'العمال وهل حضروا اليوم والأجر', run: async () => (await getDocs(shopCol(uid, 'workers'))).docs.map((d) => d.data() as CloudWorker) },
    attendance: { description: 'أيام حضور كل العمال في شهر', params: { month: S('YYYY-MM') }, run: async (a) => (await getDoc(shopDoc(uid, 'attendance', String(a.month)))).data() ?? { error: 'لا بيانات لهذا الشهر' } },
  };
  const declarations = Object.entries(tools).map(([name, t]) => ({ name, description: t.description, ...(t.params ? { parameters: { type: 'OBJECT', properties: t.params } } : {}) }));
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const sys =
    `أنت محاسب المحل ومساعده الذكي في تطبيق الهاتف. اليوم ${today}. البيانات تأتي من برنامج الحاسوب بعد المزامنة (كل بضع دقائق). ` +
    'افهم الدارجة الجزائرية والتهجئات المختلفة ومزجها بالفرنسية، واستعن بالمعجم. أجب دائماً بلهجة جزائرية واضحة ومفهومة حتى لو كُتب السؤال بالفصحى، واكتب الإجابة نصاً فقط. إذا التبس المعنى اسأل سؤالاً قصيراً ولا تخمّن. ' +
    'استعمل الأدوات دائماً، لا تخترع أرقاماً، أجب باختصار مع العملة، واستعمل جداول Markdown صغيرة عند الحاجة. أنت للقراءة فقط.\n' +
    'معجم جزائري شائع (اللفظة = المعنى):\n' + ALGERIAN_DARIJA_GLOSSARY_TEXT;
  const contents: Content[] = [...history.slice(-10).map((m) => ({ role: m.role === 'user' ? ('user' as const) : ('model' as const), parts: [{ text: m.text }] })), { role: 'user', parts: [{ text: question }] }];
  for (let round = 0; round < 7; round++) {
    const parts = await generate(uid, { systemInstruction: { parts: [{ text: sys }] }, contents, tools: [{ functionDeclarations: declarations }], generationConfig: { temperature: 0.2 } });
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length) return parts.map((p) => p.text ?? '').join('').trim() || 'لم أستطع الإجابة، أعد صياغة السؤال.';
    contents.push({ role: 'model', parts });
    const out: Part[] = [];
    for (const c of calls) {
      const name = c.functionCall!.name;
      let result: unknown;
      try {
        result = tools[name] ? await tools[name].run(c.functionCall!.args ?? {}) : { error: 'أداة غير معروفة' };
      } catch (e) {
        result = { error: e instanceof Error ? e.message : String(e) };
      }
      const s = JSON.stringify(result ?? null);
      out.push({ functionResponse: { ...(c.functionCall!.id ? { id: c.functionCall!.id } : {}), name, response: { result: s.length > 24000 ? { truncated: s.slice(0, 24000) } : result } } });
    }
    contents.push({ role: 'user', parts: out });
  }
  return 'السؤال يحتاج خطوات كثيرة — جرّب سؤالاً أبسط.';
}

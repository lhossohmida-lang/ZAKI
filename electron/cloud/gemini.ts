// Free AI assistant (Google Gemini, free tier). It answers like the shop's accountant by calling
// read-only "tools" = the app's own handlers, run with the SIGNED-IN user's permissions
// (a worker cannot get profits or other data he is not allowed to see).
import { getDb, getSetting, setSetting, audit } from '../db';
import { invokeAs } from '../ipc/registry';
import { isoDate } from '../../shared/text';
import { GEMINI_MODELS } from '../../shared/cloudConfig';
import type { SessionUser } from '../../shared/permissions';
import type { AiMessage, AiSettings } from '../../shared/types';
import { CloudError, httpJson } from './firebase';
import { readSecret, writeSecret, deleteSecret } from '../lib/secrets';
import { ALGERIAN_DARIJA_GLOSSARY_TEXT } from '../../shared/algerianDialect';

const SECRET = 'gemini';
const PREFS = 'ai_settings';

export function aiSettings(): AiSettings {
  const p = getSetting<Partial<AiSettings>>(PREFS) ?? {};
  const key = readSecret<string>(SECRET);
  return { hasKey: !!key, keyHint: key ? '…' + key.slice(-4) : '', shareWithPhone: p.shareWithPhone !== false };
}

export function saveAiSettings(input: { apiKey?: string | null; shareWithPhone?: boolean }, actor: SessionUser): AiSettings {
  if (typeof input.apiKey === 'string') {
    const k = input.apiKey.trim();
    if (k.length < 20 || k.length > 200 || /\s/.test(k)) throw new CloudError('مفتاح غير صالح');
    writeSecret(SECRET, k);
    audit(actor.id, 'ai.key_set', 'settings', null, {});
  } else if (input.apiKey === null) {
    deleteSecret(SECRET);
    audit(actor.id, 'ai.key_removed', 'settings', null, {});
  }
  if (typeof input.shareWithPhone === 'boolean') setSetting(PREFS, { ...(getSetting(PREFS) ?? {}), shareWithPhone: input.shareWithPhone });
  return aiSettings();
}

/** What the phone gets (in shops/{uid}/private/config, readable only by the owner account). */
export function geminiConfigForPhone(): { apiKey: string; models: string[] } {
  const key = readSecret<string>(SECRET);
  return { apiKey: key && aiSettings().shareWithPhone ? key : '', models: GEMINI_MODELS };
}

// ───────────── Gemini REST ─────────────
type Part = { text?: string; inlineData?: { mimeType: string; data: string }; functionCall?: { id?: string; name: string; args?: Record<string, unknown> }; functionResponse?: { id?: string; name: string; response: unknown }; thoughtSignature?: string };
interface Content {
  role: 'user' | 'model';
  parts: Part[];
}

export async function geminiGenerate(body: Record<string, unknown>, key = readSecret<string>(SECRET) ?? '', retryBadRequest = false): Promise<{ parts: Part[]; model: string }> {
  if (!key) throw new CloudError('أدخل مفتاح Gemini في الإعدادات ← السحابة والذكاء الاصطناعي');
  let last: unknown = null;
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await httpJson<{ candidates?: { content?: { parts?: Part[] } }[] }>(
          'POST',
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          body,
          { 'x-goog-api-key': key },
          45_000,
        );
        const parts = r.candidates?.[0]?.content?.parts ?? [];
        return { parts, model };
      } catch (e) {
        last = e;
        const st = e instanceof CloudError ? e.status : 0;
        if (st === 401 || st === 403 || (st === 400 && !retryBadRequest)) throw new CloudError(st === 400 ? 'طلب مرفوض من Gemini: ' + (e as Error).message : 'مفتاح Gemini غير صالح أو موقوف', st);
        if (st === 503 || st === 500) {
          if (attempt === 0) await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        break; // 404 (model retired) / 429 (quota) / timeout → next model
      }
    }
  }
  const st = last instanceof CloudError ? last.status : 0;
  throw new CloudError(st === 429 ? 'انتهت الحصة المجانية اليومية لـ Gemini — حاول غداً' : st === 400 && retryBadRequest ? 'لم يقبل Gemini صيغة التسجيل. أعد التسجيل لمدة أقصر.' : 'خدمة Gemini مشغولة أو لا يوجد إنترنت — حاول بعد قليل', st);
}

/** Transcribe a short shop-owner voice note without exposing the stored Gemini key to the renderer. */
export async function transcribeAudio(input: { mimeType: string; audioBase64: string }): Promise<{ text: string }> {
  const mimeType = String(input?.mimeType ?? '').split(';', 1)[0].trim().toLowerCase();
  const allowed = new Set(['audio/webm', 'audio/ogg', 'audio/wav', 'audio/mp4', 'audio/mpeg', 'audio/aac']);
  const data = String(input?.audioBase64 ?? '');
  if (!allowed.has(mimeType)) throw new CloudError('صيغة الصوت غير مدعومة — أوقف التسجيل وأعد المحاولة');
  if (!data || data.length > 5_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new CloudError('التسجيل فارغ أو طويل جداً — سجّل سؤالك لمدة أقصر');
  const { parts } = await geminiGenerate({
    contents: [{ role: 'user', parts: [
      { inlineData: { mimeType, data } },
      { text: `حوّل التسجيل إلى تفريغ حرفي للكلام فقط، ولا تجب عن السؤال. اكتب الكلمات التي نطقها المتحدث كما هي من دون تلخيص أو إعادة صياغة أو تصحيح نحوي أو تحويل إلى الفصحى. احتفظ بكلمات الدارجة الجزائرية والفرنسية كما قيلت، وبالتكرار والتردد وأسماء المنتجات والأرقام والباركود. لا تستبدل كلمة بأخرى حتى لو فهمت المقصود. إذا تعذر سماع مقطع فاكتب [غير واضح] ولا تخمّن. استعمل المعجم للتعرّف على اللفظ فقط، لا لتبديل كلام المتحدث:\n${ALGERIAN_DARIJA_GLOSSARY_TEXT}` },
    ] }],
    generationConfig: { temperature: 0.1 },
  }, undefined, true);
  const text = parts.map((p) => p.text ?? '').join('').trim().slice(0, 2000);
  if (!text) throw new CloudError('لم أفهم الصوت — جرّب التحدث بوضوح وبجملة أقصر');
  return { text };
}

// ───────────── tools (read-only) ─────────────
const S = (description: string) => ({ type: 'STRING', description });
const N = (description: string) => ({ type: 'NUMBER', description });
const RANGE = { from: S('تاريخ البداية YYYY-MM-DD'), to: S('تاريخ النهاية YYYY-MM-DD') };

interface Tool {
  description: string;
  params?: Record<string, unknown>;
  required?: string[];
  run: (u: SessionUser, a: Record<string, unknown>) => Promise<unknown>;
}
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const range = (a: Record<string, unknown>) => ({ from: str(a.from) || undefined, to: str(a.to) || undefined });

const TOOLS: Record<string, Tool> = {
  dashboard: { description: 'ملخص اليوم: مبيعات اليوم، ربح اليوم، أمس، آخر 7 أيام، المخزون المنخفض والنافد، الديون، الصندوق، آخر المبيعات', run: (u) => invokeAs(u, 'reports:dashboard') },
  report: { description: 'تقرير مالي لفترة: المبيعات، المرتجعات، الخصومات، التكلفة، الربح الإجمالي والصافي، المصاريف، الأجور، الكريدي، المشتريات', params: RANGE, required: ['from', 'to'], run: (u, a) => invokeAs(u, 'reports:summary', range(a)) },
  sales_by_day: { description: 'المبيعات والربح يوماً بيوم في فترة', params: RANGE, run: (u, a) => invokeAs(u, 'reports:byDay', { ...range(a), limit: 100 }) },
  top_products: { description: 'أكثر المنتجات مبيعاً في فترة (الكمية والمبلغ والربح)', params: { ...RANGE, limit: N('العدد') }, run: (u, a) => invokeAs(u, 'reports:topProducts', { ...range(a), limit: Math.min(50, Number(a.limit) || 15) }) },
  sales_by_cashier: { description: 'مبيعات كل بائع/مستخدم في فترة', params: RANGE, run: (u, a) => invokeAs(u, 'reports:byCashier', range(a)) },
  capital: { description: 'رأس المال: قيمة المخزون بسعر الشراء والبيع، الربح المتوقع، مجموع الديون', run: (u) => invokeAs(u, 'reports:capital') },
  inventory_counts: { description: 'عدد المنتجات: الكل، المنخفض، النافد، القريب من انتهاء الصلاحية، المنتهي', run: (u) => invokeAs(u, 'products:counts') },
  search_products: {
    description: 'البحث عن منتجات بالاسم أو الفئة أو الباركود، أو سرد المنتجات حسب حالة المخزون. يعيد السعر والمخزون وسعر الشراء والصلاحية',
    params: { query: S('نص البحث (اتركه فارغاً لسرد الكل)'), filter: S('all | low | out | expiring | expired') },
    run: (u, a) => invokeAs(u, 'products:list', { search: str(a.query), filter: ['all', 'low', 'out', 'expiring', 'expired'].includes(str(a.filter)) ? a.filter : 'all', limit: 30 }),
  },
  product_movements: { description: 'حركات مخزون منتج (بيع، شراء، إرجاع، جرد) بالتاريخ', params: { productId: N('رقم المنتج') }, required: ['productId'], run: (u, a) => invokeAs(u, 'products:movements', { id: Number(a.productId), limit: 50 }) },
  find_sales: {
    description: 'البحث في المبيعات (الوصولات) في فترة، أو برقم الوصل أو اسم الزبون',
    params: { ...RANGE, search: S('رقم الوصل أو اسم الزبون'), method: S('cash | credit | mixed') },
    run: (u, a) => invokeAs(u, 'sales:list', { ...range(a), search: str(a.search) || undefined, method: str(a.method) || undefined, limit: 50 }),
  },
  sale_details: {
    description: 'تفاصيل وصل: الأصناف، الكميات، الأسعار، الخصم، الدفع، البائع، المرتجع',
    params: { receiptNo: S('رقم الوصل مثل 000123') },
    required: ['receiptNo'],
    run: async (u, a) => {
      const no = str(a.receiptNo).replace(/\D/g, '');
      const row = getDb().prepare('SELECT id FROM sales WHERE receipt_no = ? OR CAST(receipt_no AS INTEGER) = ?').get(no, Number(no)) as { id: number } | undefined;
      if (!row) return { error: 'لا يوجد وصل بهذا الرقم' };
      return invokeAs(u, 'sales:get', { id: row.id });
    },
  },
  customers: { description: 'زبائن الكريدي (الدين): البحث بالاسم أو الهاتف، مع الدين الحالي', params: { query: S('اسم أو هاتف') }, run: (u, a) => invokeAs(u, 'customers:search', { search: str(a.query) }) },
  customer_ledger: { description: 'كشف حساب زبون كريدي: المشتريات بالدين والدفعات', params: { customerId: N('رقم الزبون') }, required: ['customerId'], run: (u, a) => invokeAs(u, 'customers:ledger', { id: Number(a.customerId), limit: 50 }) },
  workers: { description: 'العمال: الاسم، نوع الأجر، الأجر، هل حضر اليوم', run: (u) => invokeAs(u, 'employees:list', { includeInactive: true }) },
  worker_wages: { description: 'أجور العمال في فترة: أيام الحضور، المستحق، المدفوع، الباقي', params: RANGE, run: (u, a) => invokeAs(u, 'employees:wages', range(a)) },
  worker_attendance: { description: 'أيام حضور عامل في شهر', params: { workerId: N('رقم العامل'), month: S('YYYY-MM') }, required: ['workerId'], run: (u, a) => invokeAs(u, 'attendance:month', { employeeId: Number(a.workerId), month: str(a.month) }) },
  cash: { description: 'حالة صندوق النقود الحالي: الافتتاح، المتوقع، الحركات', run: (u) => invokeAs(u, 'cash:status') },
  expenses: { description: 'المصاريف في فترة مع الفئات', params: { ...RANGE, query: S('بحث') }, run: (u, a) => invokeAs(u, 'expenses:list', { ...range(a), search: str(a.query) || undefined, limit: 100 }) },
  purchases: { description: 'المشتريات (استلام البضاعة) في فترة، أو بالمورد', params: { ...RANGE, query: S('اسم المورد') }, run: (u, a) => invokeAs(u, 'purchases:list', { ...range(a), search: str(a.query) || undefined, limit: 50 }) },
  purchase_details: { description: 'تفاصيل عملية شراء', params: { purchaseId: N('رقم المشتريات') }, required: ['purchaseId'], run: (u, a) => invokeAs(u, 'purchases:get', { id: Number(a.purchaseId) }) },
  audit_log: { description: 'سجل العمليات (من فعل ماذا ومتى) — للمدير فقط', params: { ...RANGE, action: S('بداية اسم العملية مثل sale أو product أو auth') }, run: (u, a) => invokeAs(u, 'audit:list', { ...range(a), action: str(a.action) || undefined, limit: 60 }) },
};

const declarations = Object.entries(TOOLS).map(([name, t]) => ({
  name,
  description: t.description,
  ...(t.params ? { parameters: { type: 'OBJECT', properties: t.params, ...(t.required ? { required: t.required } : {}) } } : {}),
}));

function systemPrompt(u: SessionUser): string {
  const shop = getSetting<{ name: string; currency: string }>('shop');
  const d = new Date();
  return [
    `أنت محاسب محل «${shop?.name ?? 'المحل'}» ومساعده الذكي داخل برنامج نقطة البيع. تعرف كل شيء عن المحل عبر الأدوات.`,
    `تاريخ اليوم ${isoDate(d)} (${['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'][d.getDay()]}). العملة ${shop?.currency ?? 'DA'}.`,
    `المستخدم الحالي: ${u.fullName} (${u.role === 'admin' ? 'المدير' : 'عامل'}).`,
    'القواعد:',
    '- استعمل الأدوات دائماً للحصول على الأرقام. لا تخترع أي رقم أو اسم أو تاريخ. إذا لم تجد المعلومة قل ذلك.',
    '- «اليوم/أمس/هذا الأسبوع/هذا الشهر» حوّلها إلى تواريخ YYYY-MM-DD بنفسك.',
    '- أجب دائماً بلهجة جزائرية واضحة ومفهومة، حتى لو كُتب السؤال بالفصحى. اكتب الرد نصاً فقط، باختصار ووضوح، مع الأرقام والعملة. استعمل قوائم أو جداول Markdown صغيرة عند الحاجة.',
    '- افهم الدارجة الجزائرية والتهجئات المختلفة ومزجها بالفرنسية. كلمات مثل «شحال/قداه» تعني كم، «واش كاين» تعني ما المتوفر، «درك» تعني الآن، و«ما بقاش/سالا» تعني نفد. استعمل المعجم أدناه، واستنتج المعنى من السياق إذا لم تجد اللفظة حرفياً.',
    '- لا تحوّل الرد إلى الفصحى، ولا تنشئ أي رد صوتي. افهم كلام المستخدم كما كتبه أو كما وصل حرفياً من التفريغ الصوتي، ولا تعِد صياغة السؤال.',
    '- إذا بقي معنى كلمة محلية ملتبساً بعد قراءة السياق والمعجم، اسأل سؤال توضيح قصيراً بدل افتراض معنى أو إعطاء رقم خاطئ.',
    'معجم جزائري شائع (اللفظة = المعنى):',
    ALGERIAN_DARIJA_GLOSSARY_TEXT,
    '- إذا رفضت أداة بسبب الصلاحيات فأخبر المستخدم أن هذه المعلومة غير متاحة لحسابه.',
    '- أنت للقراءة والتحليل فقط: لا تستطيع تعديل البيانات أو البيع.',
  ].join('\n');
}

function clip(v: unknown): unknown {
  const s = JSON.stringify(v ?? null);
  if (s.length <= 24_000) return v;
  return { truncated: true, data: s.slice(0, 24_000) };
}

export async function ask(u: SessionUser, history: AiMessage[], question: string): Promise<{ answer: string; tools: string[]; model: string }> {
  const q = String(question ?? '').trim().slice(0, 2000);
  if (!q) throw new CloudError('اكتب سؤالك');
  const contents: Content[] = [
    ...history.slice(-10).map((m) => ({ role: m.role === 'user' ? ('user' as const) : ('model' as const), parts: [{ text: String(m.text).slice(0, 4000) }] })),
    { role: 'user', parts: [{ text: q }] },
  ];
  const used: string[] = [];
  let model = '';
  for (let round = 0; round < 8; round++) {
    const r = await geminiGenerate({
      systemInstruction: { parts: [{ text: systemPrompt(u) }] },
      contents,
      tools: [{ functionDeclarations: declarations }],
      generationConfig: { temperature: 0.2 },
    });
    model = r.model;
    const calls = r.parts.filter((p) => p.functionCall);
    if (calls.length === 0) {
      const answer = r.parts
        .map((p) => p.text ?? '')
        .join('')
        .trim();
      audit(u.id, 'ai.ask', 'ai', null, { q: q.slice(0, 200), tools: used });
      return { answer: answer || 'لم أستطع الإجابة، أعد صياغة السؤال.', tools: used, model };
    }
    contents.push({ role: 'model', parts: r.parts });
    const responses: Part[] = [];
    for (const c of calls) {
      const name = c.functionCall!.name;
      used.push(name);
      let result: unknown;
      try {
        const tool = TOOLS[name];
        result = tool ? await tool.run(u, c.functionCall!.args ?? {}) : { error: 'أداة غير معروفة' };
      } catch (e) {
        result = { error: e instanceof Error ? e.message : String(e) };
      }
      responses.push({ functionResponse: { ...(c.functionCall!.id ? { id: c.functionCall!.id } : {}), name, response: { result: clip(result) } } });
    }
    contents.push({ role: 'user', parts: responses });
  }
  return { answer: 'السؤال يحتاج خطوات كثيرة — جرّب سؤالاً أبسط.', tools: used, model };
}

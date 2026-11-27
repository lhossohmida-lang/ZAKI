// IPC for cloud sync (Firebase) and the AI assistant (Gemini).
import { handle } from '../ipc/registry';
import { AppError } from '../errors';
import type { AiMessage, AiSettings } from '../../shared/types';
import { CloudError } from './firebase';
import { cloudStatus, link, ownerSession, setCustomerCatalog, syncNow, unlink, startCloudSync, type CloudStatus } from './sync';
import { pairWorker, unpairWorker, workerPhones, type WorkerPhone } from './workers';
import { aiSettings, ask, saveAiSettings, transcribeAudio } from './gemini';

/** Network errors → readable message for the UI (never INTERNAL). */
async function friendly<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CloudError) throw new AppError('VALIDATION', e.message);
    throw e;
  }
}

export function registerCloud(): void {
  handle<void, CloudStatus>('cloud:status', { perm: 'settings' }, () => cloudStatus());
  handle<{ email: string; password: string; create: boolean }, CloudStatus>('cloud:link', { admin: true }, (a, { user }) =>
    friendly(() => {
      if (typeof a?.email !== 'string' || typeof a?.password !== 'string') throw new AppError('VALIDATION', 'أدخل البريد وكلمة المرور');
      return link(a.email, a.password, !!a.create, user!);
    }),
  );
  handle<void, CloudStatus>('cloud:unlink', { admin: true }, (_a, { user }) => unlink(user!));
  handle<void, CloudStatus>('cloud:syncNow', { perm: 'settings' }, () => friendly(() => syncNow()));
  handle<{ enabled: boolean }, CloudStatus>('cloud:setCustomerCatalog', { admin: true }, (a, { user }) => {
    if (typeof a?.enabled !== 'boolean') throw new AppError('VALIDATION', 'اختيار نشر الكتالوج غير صالح');
    return friendly(() => setCustomerCatalog(a.enabled, user!));
  });

  handle<void, WorkerPhone[]>('cloud:workerPhones', { admin: true }, () => workerPhones());
  handle<{ userId: number }, { code: string; fullName: string }>('cloud:pairWorker', { admin: true }, (a, { user }) =>
    friendly(async () => {
      if (!cloudStatus().linked) throw new CloudError('اربط حساب السحابة أولاً');
      const o = await ownerSession();
      return pairWorker(o.uid, o.idToken, Number(a?.userId), user!);
    }),
  );
  handle<{ userId: number }, true>('cloud:unpairWorker', { admin: true }, (a, { user }) =>
    friendly(async () => {
      const o = await ownerSession();
      await unpairWorker(o.idToken, o.uid, Number(a?.userId), user!);
      return true as const;
    }),
  );

  handle<void, AiSettings>('ai:settings', {}, () => aiSettings());
  handle<{ apiKey?: string | null; shareWithPhone?: boolean }, AiSettings>('ai:saveSettings', { admin: true }, (a, { user }) => friendly(() => saveAiSettings(a ?? {}, user!)));
  handle<{ history: AiMessage[]; question: string }, { answer: string; tools: string[]; model: string }>('ai:ask', {}, (a, { user }) =>
    friendly(() => ask(user!, Array.isArray(a?.history) ? a.history : [], a?.question)),
  );
  handle<{ mimeType: string; audioBase64: string }, { text: string }>('ai:transcribe', {}, (a) =>
    friendly(() => transcribeAudio({ mimeType: a?.mimeType, audioBase64: a?.audioBase64 })),
  );
}

export { startCloudSync };

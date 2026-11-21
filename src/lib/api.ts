import type { ApiChannels, Channel, IpcError, IpcResult } from '../../shared/ipc';

export class ApiError extends Error {
  constructor(
    public code: IpcError['code'],
    message: string,
  ) {
    super(message);
  }
}

type ArgsOf<C extends Channel> = ApiChannels[C]['args'] extends void ? [] : [ApiChannels[C]['args']];

/** Typed IPC call. Throws ApiError with an Arabic message on failure. */
export async function api<C extends Channel>(channel: C, ...args: ArgsOf<C>): Promise<ApiChannels[C]['result']> {
  if (!window.api) throw new ApiError('INTERNAL', 'التطبيق يعمل خارج Electron');
  const res = (await window.api.invoke(channel, args[0])) as IpcResult<ApiChannels[C]['result']>;
  if (!res.ok) {
    if (res.error.code === 'UNAUTHENTICATED') window.dispatchEvent(new Event('auth:expired'));
    throw new ApiError(res.error.code, res.error.message);
  }
  return res.data;
}

export function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

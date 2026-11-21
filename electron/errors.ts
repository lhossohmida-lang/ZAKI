import type { IpcError } from '../shared/ipc';

/** Expected, user-facing error. Message is Arabic and shown as-is in the UI. */
export class AppError extends Error {
  constructor(
    public code: IpcError['code'],
    message: string,
  ) {
    super(message);
  }
}

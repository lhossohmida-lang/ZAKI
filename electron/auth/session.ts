import type { SessionUser } from '../../shared/permissions';

// One window, one logged-in user, held in the main process only.
// The renderer can never forge it: every IPC handler reads it from here.
let current: SessionUser | null = null;

export function getSession(): SessionUser | null {
  return current;
}

export function setSession(user: SessionUser | null): void {
  current = user;
}

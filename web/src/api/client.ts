import { firebaseAuth } from '../firebase';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    readonly reason: string,
    message: string,
    readonly details: Record<string, unknown> = {},
    readonly status = 0,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const TRANSIENT_STATUS = new Set([502, 503, 504]);

async function postOnce<T>(action: string, payload: unknown, token: string): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  let response: Response;
  let parsed: Record<string, unknown>;
  try {
    response = await fetch(`${API_BASE}/api/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload ?? {}),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    const text = await response.text();
    try {
      parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || (response.ok && !('result' in parsed))) throw new Error();
    } catch {
      // A proxy can return an HTML gateway error. Don't display server HTML or
      // let the raw parser message reach the user.
      throw new ApiError('INVALID_RESPONSE', 'The service did not return a valid response.', {}, response.status);
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('NETWORK', 'Could not reach the server.', {}, 0);
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    const error = (parsed.error ?? {}) as { reason?: string; message?: string; details?: Record<string, unknown> };
    throw new ApiError(error.reason ?? 'INTERNAL', error.message ?? 'Request failed.', error.details ?? {}, response.status);
  }
  return parsed.result as T;
}

/**
 * A timeout does not tell us whether the server committed. Only retry a
 * read or the very same keyed wake-up while its gesture is still fresh.
 * In particular, never automatically redeem an already-consumed invitation.
 */
export async function callAction<T>(action: string, payload: unknown = {}): Promise<T> {
  if (API_BASE) {
    let url: URL;
    try {
      url = new URL(API_BASE);
    } catch {
      throw new ApiError('CONFIGURATION', 'The service address is invalid.');
    }
    const devHost = import.meta.env.DEV && ['127.0.0.1', 'localhost'].includes(url.hostname);
    if (url.origin !== API_BASE || !(url.protocol === 'https:' || (devHost && url.protocol === 'http:'))) {
      throw new ApiError('CONFIGURATION', 'The service requires a secure origin.');
    }
  }
  const auth = firebaseAuth();
  const user = auth.currentUser;
  if (!user) throw new ApiError('UNAUTHENTICATED', 'Sign in again to continue.');
  const wake = action === 'triggerAlarm';
  const retry = action === 'getMyState' || (wake && Boolean((payload as { idempotencyKey?: string })?.idempotencyKey));
  const deadline = Date.now() + 12_000;
  const token = await user.getIdToken();
  for (let attempt = 0; ; attempt++) {
    if (auth.currentUser !== user) throw new ApiError('UNAUTHENTICATED', 'Sign in again to continue.');
    if (!navigator.onLine || Date.now() >= deadline || (wake && document.hidden)) {
      throw new ApiError('NETWORK', 'Check your connection and refresh.');
    }
    try {
      return await postOnce<T>(action, payload, token);
    } catch (error) {
      const transient = error instanceof ApiError && (error.reason === 'NETWORK' || TRANSIENT_STATUS.has(error.status));
      if (!retry || !transient || attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
}

/** Friendly text for a server reason. The server message is already safe to show. */
export function friendlyError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.reason === 'NETWORK') return 'No response. Wake-ups are never queued here. Refresh to check the latest status.';
    if (error.reason === 'UNAPPROVED') return 'This account is not approved for WakeMate.';
    if (error.reason === 'UNAUTHENTICATED') return 'Your session expired. Sign in again.';
    return error.message;
  }
  return 'Something went wrong. Try again.';
}

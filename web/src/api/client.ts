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
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload ?? {}),
      cache: 'no-store',
      credentials: 'omit',
    });
  } catch {
    throw new ApiError('NETWORK', 'Could not reach the server.', {}, 0);
  }

  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!response.ok) {
    const error = (parsed.error ?? {}) as { reason?: string; message?: string; details?: Record<string, unknown> };
    throw new ApiError(error.reason ?? 'INTERNAL', error.message ?? 'Request failed.', error.details ?? {}, response.status);
  }
  return parsed.result as T;
}

/**
 * Authenticated call with at most two retries, and only for failures where the
 * server definitely did not act (network error or gateway error). The payload,
 * including its idempotency key, is reused so a retry cannot create a second alarm.
 */
export async function callAction<T>(action: string, payload: unknown = {}): Promise<T> {
  const auth = firebaseAuth();
  const user = auth.currentUser;
  if (!user) throw new ApiError('UNAUTHENTICATED', 'Sign in again to continue.');
  const token = await user.getIdToken();

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await postOnce<T>(action, payload, token);
    } catch (error) {
      lastError = error;
      const retryable = error instanceof ApiError && (error.reason === 'NETWORK' || TRANSIENT_STATUS.has(error.status));
      if (!retryable) throw error;
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  throw lastError;
}

/** Friendly text for a server reason. The server message is already safe to show. */
export function friendlyError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.reason === 'NETWORK') return 'No connection. Wake-ups are never queued, so try again when you are back online.';
    if (error.reason === 'UNAPPROVED') return 'This account is not approved for WakeMate.';
    if (error.reason === 'UNAUTHENTICATED') return 'Your session expired. Sign in again.';
    return error.message;
  }
  return 'Something went wrong. Try again.';
}

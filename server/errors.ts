/**
 * Stable, machine-readable error reasons. Clients map these to friendly copy;
 * messages never carry another account's internal data.
 */

export type ErrorReason =
  | 'UNAUTHENTICATED'
  | 'UNAPPROVED'
  | 'INVALID_ARGUMENT'
  | 'INVALID_INVITE'
  | 'EXPIRED_INVITE'
  | 'PAIR_PENDING'
  | 'PAIR_REVOKED'
  | 'REMOTE_DISABLED'
  | 'OUTSIDE_WINDOW'
  | 'DEVICE_NOT_READY'
  | 'COOLDOWN'
  | 'SESSION_LIMIT'
  | 'DAILY_LIMIT'
  | 'ALREADY_RINGING'
  | 'ALREADY_AWAKE'
  | 'CONFLICT'
  | 'INVALID_TOKEN'
  | 'TEMPORARILY_UNAVAILABLE'
  | 'NOT_FOUND'
  | 'POLICY_CHANGED'
  | 'PRECONDITION'
  | 'RATE_LIMITED'
  | 'METHOD_NOT_ALLOWED'
  | 'INTERNAL';

const HTTP_STATUS: Record<ErrorReason, number> = {
  UNAUTHENTICATED: 401,
  UNAPPROVED: 403,
  INVALID_ARGUMENT: 400,
  INVALID_INVITE: 400,
  EXPIRED_INVITE: 400,
  PAIR_PENDING: 409,
  PAIR_REVOKED: 403,
  REMOTE_DISABLED: 409,
  OUTSIDE_WINDOW: 409,
  DEVICE_NOT_READY: 409,
  COOLDOWN: 429,
  SESSION_LIMIT: 429,
  DAILY_LIMIT: 429,
  ALREADY_RINGING: 409,
  ALREADY_AWAKE: 409,
  CONFLICT: 409,
  INVALID_TOKEN: 409,
  TEMPORARILY_UNAVAILABLE: 503,
  NOT_FOUND: 404,
  POLICY_CHANGED: 409,
  PRECONDITION: 409,
  RATE_LIMITED: 429,
  METHOD_NOT_ALLOWED: 405,
  INTERNAL: 500,
};

/** Copy shown to a human. Deliberately generic for invite and pairing errors. */
const DEFAULT_MESSAGE: Record<ErrorReason, string> = {
  UNAUTHENTICATED: 'Sign in again to continue.',
  UNAPPROVED: 'This account is not approved for WakeMate.',
  INVALID_ARGUMENT: 'That request was not valid.',
  INVALID_INVITE: 'That pairing code is not valid or has expired.',
  EXPIRED_INVITE: 'That pairing code is not valid or has expired.',
  PAIR_PENDING: 'Waiting for the receiver to approve the pairing.',
  PAIR_REVOKED: 'This pairing is no longer active.',
  REMOTE_DISABLED: 'Remote wake-ups are turned off on the phone.',
  OUTSIDE_WINDOW: 'Wake-ups are not allowed at this time.',
  DEVICE_NOT_READY: 'The phone is not ready. Ask the owner to check setup.',
  COOLDOWN: 'A new attempt is allowed shortly.',
  SESSION_LIMIT: 'This wake-up has used all its attempts.',
  DAILY_LIMIT: 'The daily limit for remote wake-ups has been reached.',
  ALREADY_RINGING: 'A wake-up is already in progress. Check for a response from the phone.',
  ALREADY_AWAKE: 'He already confirmed he is awake.',
  CONFLICT: 'That request conflicts with the current state.',
  INVALID_TOKEN: 'The phone needs to be registered again.',
  TEMPORARILY_UNAVAILABLE: 'Try again in a moment.',
  NOT_FOUND: 'Not found.',
  POLICY_CHANGED: 'The phone settings changed. Reload and try again.',
  PRECONDITION: 'The current state does not allow that.',
  RATE_LIMITED: 'Too many attempts. Wait a while.',
  METHOD_NOT_ALLOWED: 'Method not allowed.',
  INTERNAL: 'Something went wrong on our side.',
};

export class AppError extends Error {
  readonly reason: ErrorReason;
  readonly details: Record<string, unknown>;
  readonly status: number;

  constructor(reason: ErrorReason, message?: string, details: Record<string, unknown> = {}) {
    super(message ?? DEFAULT_MESSAGE[reason]);
    this.name = 'AppError';
    this.reason = reason;
    this.details = details;
    this.status = HTTP_STATUS[reason];
  }
}

export function fail(reason: ErrorReason, message?: string, details?: Record<string, unknown>): never {
  throw new AppError(reason, message, details);
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/** Never leaks stack traces or internals to the client. */
export function toErrorBody(error: unknown): {
  status: number;
  body: { error: { reason: string; message: string; details: Record<string, unknown> } };
} {
  if (isAppError(error)) {
    return { status: error.status, body: { error: { reason: error.reason, message: error.message, details: error.details } } };
  }
  return { status: 500, body: { error: { reason: 'INTERNAL', message: DEFAULT_MESSAGE.INTERNAL, details: {} } } };
}

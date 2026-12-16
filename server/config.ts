/**
 * Server-wide constants. Every value here is a product default from
 * IMPLEMENTATION_PLAN.md section 1.2 and section 10, not a platform guarantee.
 */

/** Firestore location. Documented in docs/deployment.md. */
export const FIRESTORE_LOCATION = 'asia-south1';

export interface Limits {
  maxAttemptsPerSession: number;
  retryCooldownMs: number;
  sessionMaxDurationMs: number;
  dailyAttemptCap: number;
  commandValidityMs: number;
  maxRingSeconds: number;
  inviteTtlMs: number;
  inviteFailureLimit: number;
  inviteFailureWindowMs: number;
  inviteCooldownMs: number;
  requestKeyTtlMs: number;
  dispatchLeaseMs: number;
  dispatchMaxSendAttempts: number;
}

export const LIMITS: Limits = {
  maxAttemptsPerSession: 5,
  retryCooldownMs: 30_000,
  sessionMaxDurationMs: 10 * 60_000,
  dailyAttemptCap: 10,
  commandValidityMs: 30_000,
  maxRingSeconds: 90,
  inviteTtlMs: 10 * 60_000,
  inviteFailureLimit: 5,
  inviteFailureWindowMs: 10 * 60_000,
  inviteCooldownMs: 10 * 60_000,
  requestKeyTtlMs: 24 * 60 * 60_000,
  dispatchLeaseMs: 45_000,
  dispatchMaxSendAttempts: 3,
};

export const PATHS = {
  members: 'members',
  receivers: 'receivers',
  devices: 'devices',
  pairs: 'pairs',
  invites: 'invites',
  sessions: 'sessions',
  attempts: 'attempts',
  dispatchOutbox: 'dispatchOutbox',
  requestKeys: 'requestKeys',
  rateLimits: 'rateLimits',
  pairViews: 'pairViews',
  sessionViews: 'sessionViews',
  counters: 'counters',
} as const;

/** Policy applied to a receiver that has never been configured. */
export const DEFAULT_POLICY = {
  armed: false,
  allowedDays: [0, 1, 2, 3, 4, 5, 6],
  startMinute: 5 * 60 + 30,
  endMinute: 7 * 60,
  timezone: 'Asia/Kolkata',
  requireConfirmation: false,
  localRepeatEnabled: false,
  maxRingSeconds: 90,
  policyRevision: 1,
} as const;

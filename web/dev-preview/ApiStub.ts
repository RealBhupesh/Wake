/**
 * Preview-only stand-in for api/client, used by vite.preview.config.ts to render the
 * signed-in screens without a Firebase project or a deployed API. Never shipped.
 */
import type { MyState, TriggerResult } from '../src/api/types';

const NOW = Date.UTC(2026, 11, 17, 0, 35, 0);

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

export const previewState: MyState = {
  serverTimeMs: NOW,
  role: 'controller',
  uid: '22222222-2222-4222-8222-222222222222',
  displayName: 'Aarav',
  pair: {
    pairId: '3c4d5e6f-3e6c-4d01-be30-2c3d4e5f6071',
    status: 'ACTIVE',
    pairEpoch: 3,
    receiverDisplayName: 'Bhupesh',
    controllerDisplayName: 'Aarav',
    approvedAtMs: NOW - 86_400_000,
  },
  receiver: {
    displayName: 'Bhupesh',
    armed: true,
    policyRevision: 8,
    allowedDays: [0, 1, 2, 3, 4, 5, 6],
    startMinute: 330,
    endMinute: 420,
    timezone: 'Asia/Kolkata',
    requireConfirmation: false,
    localRepeatEnabled: false,
    maxRingSeconds: 90,
    pendingPairId: null,
    device: {
      deviceId: '5e6f7081-4f7d-4e12-8f41-3d4e5f607182',
      enabled: true,
      ready: true,
      readiness: { notifications: true, foregroundService: true, fullScreen: true, exactAlarm: true, ready: true },
      appVersion: '1.0.0',
      registrationEpoch: 2,
      lastContactAtMs: NOW - 45_000,
      fcmTokenValid: true,
    },
  },
  session: {
    sessionId: '6f1a3c9e-1c4a-4b8f-9c1e-0a1b2c3d4e5f',
    status: 'OPEN',
    attemptCount: 1,
    maxAttempts: 5,
    nextRetryAtMs: NOW + 12_000,
    expiresAtMs: NOW + 600_000,
    confirmedAtMs: null,
    terminalReason: null,
    activeAttempt: {
      attemptId: '9b2d4e6f-2d5b-4c90-ad2f-1b2c3d4e5f60',
      sequence: 1,
      dispatchStatus: 'FCM_ACCEPTED',
      deviceStatus: 'RINGING',
      requestedAtMs: NOW - 3_000,
      expiresAtMs: NOW + 27_000,
      startedAtMs: NOW - 1_000,
      endedAtMs: null,
      terminalReason: null,
    },
  },
  limits: {
    maxAttemptsPerSession: 5,
    retryCooldownMs: 30_000,
    maxRingSeconds: 90,
    commandValidityMs: 30_000,
    dailyAttemptCap: 10,
  },
};

export const previewTrigger: TriggerResult = {
  sessionId: previewState.session!.sessionId,
  attemptId: 'a2b3c4d5-6e7f-4a80-9b1c-2d3e4f5a6b7c',
  replayed: false,
  sessionStatus: 'OPEN',
  attemptExpiresAtMs: NOW + 30_000,
  ringSeconds: 90,
  sequence: 2,
  nextRetryAtMs: NOW + 30_000,
  dispatch: { status: 'FCM_ACCEPTED' },
};

export async function callAction<T>(action: string): Promise<T> {
  if (action === 'getMyState') return previewState as unknown as T;
  if (action === 'triggerAlarm') return previewTrigger as unknown as T;
  return {} as T;
}

export function friendlyError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : 'Something went wrong.';
}

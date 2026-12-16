import { describe, expect, it } from 'vitest';
import { LIMITS } from '../server/config';
import { commitTrigger, policyFromReceiver } from '../server/sessions';
import { instantForLocalMinute } from '../server/time';
import { MemoryStore } from '../server/store';
import {
  CONTROLLER_UID,
  DEVICE_ID,
  INSIDE_WINDOW_MS,
  PAIR_ID,
  RECEIVER_UID,
  baseStore,
  triggerRequest,
} from './helpers';

const NOW = INSIDE_WINDOW_MS;

function attemptPaths(store: MemoryStore): string[] {
  return store.paths().filter((path) => path.includes('/attempts/'));
}

function openSessionDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sessionId: 'session-seeded',
    pairId: PAIR_ID,
    receiverUid: RECEIVER_UID,
    controllerUid: CONTROLLER_UID,
    deviceId: DEVICE_ID,
    status: 'OPEN',
    createdAtMs: NOW - 120_000,
    expiresAtMs: NOW + 300_000,
    attemptCount: 1,
    activeAttemptId: null,
    nextRetryAtMs: null,
    policyRevision: 8,
    pairEpoch: 3,
    confirmedAtMs: null,
    terminalReason: null,
    updatedAtMs: NOW,
    ...overrides,
  };
}

describe('commitTrigger', () => {
  it('creates a session, an attempt and a dispatch outbox row', async () => {
    const store = baseStore();
    const result = await commitTrigger(store, triggerRequest('key-aaaaaaaa'), NOW);

    expect(result.replayed).toBe(false);
    expect(result.sequence).toBe(1);
    expect(result.ringSeconds).toBe(90);
    expect(result.sessionStatus).toBe('OPEN');
    expect(result.attemptExpiresAtMs).toBe(NOW + LIMITS.commandValidityMs);

    const session = store.read(`sessions/${result.sessionId}`) as Record<string, any>;
    expect(session).toMatchObject({
      status: 'OPEN',
      attemptCount: 1,
      activeAttemptId: result.attemptId,
      policyRevision: 8,
      pairEpoch: 3,
      nextRetryAtMs: NOW + LIMITS.retryCooldownMs,
      createdAtMs: NOW,
    });

    const attempt = store.read(`sessions/${result.sessionId}/attempts/${result.attemptId}`) as Record<string, any>;
    expect(attempt).toMatchObject({
      sequence: 1,
      dispatchStatus: 'REQUESTED',
      deviceStatus: 'NO_ACK',
      pairEpoch: 3,
      policyRevision: 8,
      registrationEpoch: 2,
      ringSeconds: 90,
    });

    const outbox = store.read(`dispatchOutbox/${result.attemptId}`) as Record<string, any>;
    expect(outbox.status).toBe('REQUESTED');
    expect(outbox.sendAttempts).toBe(0);
    expect((outbox.command as Record<string, string>).attemptId).toBe(result.attemptId);
    expect((outbox.command as Record<string, string>).sequence).toBe('1');

    expect(store.read(`counters/${RECEIVER_UID}`)).toMatchObject({ dayKey: '2026-12-17', count: 1 });
    expect(store.read(`receivers/${RECEIVER_UID}`)).toMatchObject({ activeSessionId: result.sessionId });
    expect(store.read(`sessionViews/${result.sessionId}`)).toMatchObject({ status: 'OPEN', attemptCount: 1 });
    expect(store.read(`pairViews/${PAIR_ID}`)).toMatchObject({ liveSessionId: result.sessionId });
  });

  it('returns the same attempt for a repeated idempotency key', async () => {
    const store = baseStore();
    const first = await commitTrigger(store, triggerRequest('key-bbbbbbbb'), NOW);
    const second = await commitTrigger(store, triggerRequest('key-bbbbbbbb'), NOW + 5_000);

    expect(second.replayed).toBe(true);
    expect(second.attemptId).toBe(first.attemptId);
    expect(second.sessionId).toBe(first.sessionId);
    expect(attemptPaths(store)).toHaveLength(1);
    expect(store.read(`counters/${RECEIVER_UID}`)).toMatchObject({ count: 1 });
  });

  it('rejects an idempotency key reused for a different pair', async () => {
    const store = baseStore();
    await commitTrigger(store, triggerRequest('key-cccccccc'), NOW);
    await expect(
      commitTrigger(store, { ...triggerRequest('key-cccccccc'), pairId: 'another-pair' }, NOW),
    ).rejects.toMatchObject({ reason: 'CONFLICT' });
  });

  it('enforces the retry cooldown between attempts in one session', async () => {
    const store = baseStore({
      receiver: { activeSessionId: 'session-seeded' },
      extra: {
        'sessions/session-seeded': openSessionDoc({ activeAttemptId: 'attempt-seeded', nextRetryAtMs: NOW + 20_000 }),
        'sessions/session-seeded/attempts/attempt-seeded': {
          attemptId: 'attempt-seeded',
          sessionId: 'session-seeded',
          sequence: 1,
          requestedAtMs: NOW - 40_000,
          expiresAtMs: NOW - 10_000,
          ringSeconds: 90,
          dispatchStatus: 'FCM_ACCEPTED',
          deviceStatus: 'STOPPED',
        },
      },
    });

    await expect(commitTrigger(store, triggerRequest('key-dddddddd'), NOW)).rejects.toMatchObject({ reason: 'COOLDOWN' });
    const allowed = await commitTrigger(store, triggerRequest('key-eeeeeeee'), NOW + 21_000);
    expect(allowed.replayed).toBe(false);
    expect(allowed.sessionId).toBe('session-seeded');
    expect(allowed.sequence).toBe(2);
  });

  it('stops a second attempt while the first is still ringing', async () => {
    const store = baseStore({
      receiver: { activeSessionId: 'session-ringing' },
      extra: {
        'sessions/session-ringing': openSessionDoc({
          sessionId: 'session-ringing',
          activeAttemptId: 'attempt-ringing',
          nextRetryAtMs: NOW,
          createdAtMs: NOW,
        }),
        'sessions/session-ringing/attempts/attempt-ringing': {
          attemptId: 'attempt-ringing',
          sessionId: 'session-ringing',
          sequence: 1,
          requestedAtMs: NOW,
          expiresAtMs: NOW + 30_000,
          ringSeconds: 90,
          dispatchStatus: 'FCM_ACCEPTED',
          deviceStatus: 'RINGING',
        },
      },
    });
    await expect(commitTrigger(store, triggerRequest('key-ffffffff'), NOW + 1_000)).rejects.toMatchObject({
      reason: 'ALREADY_RINGING',
    });
  });

  it('caps attempts per session', async () => {
    const store = baseStore({
      receiver: { activeSessionId: 'session-full' },
      extra: {
        'sessions/session-full': openSessionDoc({
          sessionId: 'session-full',
          activeAttemptId: 'attempt-last',
          attemptCount: LIMITS.maxAttemptsPerSession,
          nextRetryAtMs: NOW,
        }),
        'sessions/session-full/attempts/attempt-last': {
          attemptId: 'attempt-last',
          sessionId: 'session-full',
          sequence: LIMITS.maxAttemptsPerSession,
          requestedAtMs: NOW - 60_000,
          expiresAtMs: NOW - 30_000,
          ringSeconds: 90,
          dispatchStatus: 'FCM_ACCEPTED',
          deviceStatus: 'TIMED_OUT',
        },
      },
    });
    await expect(commitTrigger(store, triggerRequest('key-gggggggg'), NOW)).rejects.toMatchObject({ reason: 'SESSION_LIMIT' });
  });

  it('enforces the daily cap', async () => {
    const store = baseStore({
      extra: { [`counters/${RECEIVER_UID}`]: { dayKey: '2026-12-17', count: LIMITS.dailyAttemptCap } },
    });
    await expect(commitTrigger(store, triggerRequest('key-hhhhhhhh'), NOW)).rejects.toMatchObject({ reason: 'DAILY_LIMIT' });
  });

  it('refuses outside the allowed window and reports the next opening', async () => {
    const store = baseStore();
    const threeAm = instantForLocalMinute('Asia/Kolkata', 2026, 12, 17, 3 * 60);
    await expect(commitTrigger(store, triggerRequest('key-iiiiiiii'), threeAm)).rejects.toMatchObject({
      reason: 'OUTSIDE_WINDOW',
      details: { nextWindowOpenAtMs: instantForLocalMinute('Asia/Kolkata', 2026, 12, 17, 330) },
    });
  });

  it('refuses when remote wake-ups are disarmed', async () => {
    const store = baseStore({ receiver: { armed: false } });
    await expect(commitTrigger(store, triggerRequest('key-jjjjjjjj'), NOW)).rejects.toMatchObject({ reason: 'REMOTE_DISABLED' });
  });

  it('refuses while the pairing is pending or revoked', async () => {
    await expect(
      commitTrigger(baseStore({ pair: { status: 'PENDING' } }), triggerRequest('key-kkkkkkkk'), NOW),
    ).rejects.toMatchObject({ reason: 'PAIR_PENDING' });
    await expect(
      commitTrigger(baseStore({ pair: { status: 'REVOKED' } }), triggerRequest('key-llllllll'), NOW),
    ).rejects.toMatchObject({ reason: 'PAIR_REVOKED' });
  });

  it('refuses for a controller that is not on the pairing', async () => {
    const store = baseStore();
    await expect(
      commitTrigger(store, { ...triggerRequest('key-mmmmmmmm'), controllerUid: 'someone-else' }, NOW),
    ).rejects.toMatchObject({ reason: 'PAIR_REVOKED' });
  });

  it('refuses when the phone is not ready', async () => {
    const store = baseStore({ device: { readiness: { ready: false } } });
    await expect(commitTrigger(store, triggerRequest('key-nnnnnnnn'), NOW)).rejects.toMatchObject({ reason: 'DEVICE_NOT_READY' });
  });

  it('refuses once the receiver confirmed they are awake', async () => {
    const store = baseStore({
      receiver: { activeSessionId: 'session-awake' },
      extra: {
        'sessions/session-awake': openSessionDoc({
          sessionId: 'session-awake',
          status: 'AWAKE_CONFIRMED',
          activeAttemptId: 'attempt-awake',
          confirmedAtMs: NOW - 30_000,
        }),
      },
    });
    await expect(commitTrigger(store, triggerRequest('key-oooooooo'), NOW)).rejects.toMatchObject({ reason: 'ALREADY_AWAKE' });
  });

  it('opens a new session after the previous one expired', async () => {
    const store = baseStore({
      receiver: { activeSessionId: 'session-old' },
      extra: {
        'sessions/session-old': openSessionDoc({
          sessionId: 'session-old',
          createdAtMs: NOW - 900_000,
          expiresAtMs: NOW - 1,
          attemptCount: 3,
          activeAttemptId: 'attempt-old',
          nextRetryAtMs: NOW - 500_000,
        }),
      },
    });
    const result = await commitTrigger(store, triggerRequest('key-pppppppp'), NOW);
    expect(result.sessionId).not.toBe('session-old');
    expect(result.sequence).toBe(1);
  });

  it('refuses when the policy revision moved under an open session', async () => {
    const store = baseStore({
      receiver: { activeSessionId: 'session-stale' },
      extra: {
        'sessions/session-stale': openSessionDoc({ sessionId: 'session-stale', policyRevision: 7 }),
      },
    });
    await expect(commitTrigger(store, triggerRequest('key-qqqqqqqq'), NOW)).rejects.toMatchObject({ reason: 'POLICY_CHANGED' });
  });
});

describe('policyFromReceiver', () => {
  it('fills documented defaults for an unconfigured receiver', () => {
    const policy = policyFromReceiver({});
    expect(policy).toMatchObject({
      armed: false,
      allowedDays: [0, 1, 2, 3, 4, 5, 6],
      startMinute: 330,
      endMinute: 420,
      timezone: 'Asia/Kolkata',
      maxRingSeconds: 90,
    });
  });
});

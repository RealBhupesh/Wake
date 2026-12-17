import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { commitAck } from '../server/acknowledgments';
import { claimForDispatch, recordDispatchResult } from '../server/dispatch';
import { commitTrigger, TriggerResult } from '../server/sessions';
import { readState } from '../server/state';
import { AckEventType } from '../server/stateMachine';
import { baseStore, CONTROLLER_UID, DEVICE_ID, INSIDE_WINDOW_MS as now, PAIR_ID, RECEIVER_UID, triggerRequest } from './helpers';

const sender = { uid: CONTROLLER_UID, role: 'controller' as const, displayName: 'Friend' };
const ownerPath = `receivers/${RECEIVER_UID}`;
const phonePath = `devices/${DEVICE_ID}`;
const event = (request: TriggerResult, eventType: AckEventType) => ({
  sessionId: request.sessionId, attemptId: request.attemptId, deviceId: DEVICE_ID,
  eventId: randomUUID(), eventType, receiverUid: RECEIVER_UID, localOccurredAtMs: now + 100,
});

describe('remote delivery safety', () => {
  it('honors daily cap even on a retry inside an open session', async () => {
    const store = baseStore({ extra: { [`counters/${RECEIVER_UID}`]: { count: 9, dayKey: '2026-12-17' } } });
    const first = await commitTrigger(store, triggerRequest('trigger-first'), now);
    await commitAck(store, event(first, 'STOPPED'), now + 500);
    await expect(commitTrigger(store, triggerRequest('trigger-next'), now + 31_000)).rejects.toMatchObject({ reason: 'DAILY_LIMIT' });
  });

  it('never lets late responses overwrite a newer attempt or revive a canceled session', async () => {
    const store = baseStore();
    const first = await commitTrigger(store, triggerRequest('trigger-first'), now);
    const second = await commitTrigger(store, triggerRequest('trigger-next'), now + 95_000);
    await commitAck(store, event(second, 'RINGING'), now + 97_000);
    expect(await commitAck(store, event(first, 'STOPPED'), now + 98_000)).toMatchObject({ accepted: false });
    expect(store.read(`sessionViews/${second.sessionId}`)).toMatchObject({
      activeAttemptId: second.attemptId, activeAttempt: { attemptId: second.attemptId, deviceStatus: 'RINGING' },
    });
    store.update(`sessions/${second.sessionId}`, { status: 'CANCELED' });
    expect(await commitAck(store, event(second, 'AWAKE_CONFIRMED'), now + 99_000)).toMatchObject({
      accepted: false, sessionStatus: 'CANCELED',
    });
  });

  it('never exposes details to a stale controller even with an idempotency key', async () => {
    const store = baseStore();
    const original = triggerRequest('trigger-original');
    await commitTrigger(store, original, now);
    store.update(ownerPath, { activePairId: 'other' });
    expect(await readState(store, sender, now)).toMatchObject({ receiver: null, session: null, pair: null });
    await expect(commitTrigger(store, original, now + 50)).rejects.toMatchObject({ reason: 'PAIR_REVOKED' });
  });

  it('bounds dispatch expiry by shorter requested playback and binds that length to the replay key', async () => {
    const store = baseStore();
    const request = { ...triggerRequest('trigger-fast'), requestedRingSeconds: 12 };
    const first = await commitTrigger(store, request, now);
    expect(first.attemptExpiresAtMs).toBe(now + 12000);
    await expect(commitTrigger(store, { ...request, requestedRingSeconds: 13 }, now + 1)).rejects.toMatchObject({ reason: 'CONFLICT' });
  });

  it.each([
    [ownerPath, { activePairId: 'changed' }],
    [ownerPath, { activeDeviceId: 'changed' }],
    [ownerPath, { activeSessionId: 'changed' }],
    [phonePath, { readiness: { ready: false } }],
    [`members/${RECEIVER_UID}`, { enabled: false }],
    [`members/${CONTROLLER_UID}`, { enabled: false }],
    [`pairs/${PAIR_ID}`, { controllerUid: 'other' }],
  ] as const)('rechecks %s before send: %j', async (path, changes) => {
    const store = baseStore();
    const first = await commitTrigger(store, triggerRequest('trigger-original'), now);
    store.update(path, changes);
    expect(await claimForDispatch(store, first.attemptId, now)).toMatchObject({ kind: 'skip', reason: 'NOT_ELIGIBLE' });
  });

  it('does not invalidate the replacement FCM token after an older send fails', async () => {
    const store = baseStore();
    const first = await commitTrigger(store, triggerRequest('trigger-original'), now);
    const claim = await claimForDispatch(store, first.attemptId, now);
    if (claim.kind !== 'send') throw new Error('Expected a lease');
    store.update(phonePath, { fcmToken: 'new-synthetic-token' });
    await recordDispatchResult(store, claim.plan, { ok: false, permanent: true }, now + 50);
    expect(store.read(phonePath)).toMatchObject({ fcmTokenValid: true });
  });
});

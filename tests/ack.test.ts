import { describe, expect, it } from 'vitest';
import { commitAck } from '../server/acknowledgments';
import { commitTrigger } from '../server/sessions';
import { AttemptState, mergeAckEvent } from '../server/stateMachine';
import { DEVICE_ID, INSIDE_WINDOW_MS, RECEIVER_UID, baseStore, triggerRequest } from './helpers';

const NOW = INSIDE_WINDOW_MS;

function attempt(overrides: Partial<AttemptState> = {}): AttemptState {
  return { deviceStatus: 'NO_ACK', ackAtMs: null, startedAtMs: null, endedAtMs: null, terminalReason: null, ...overrides };
}

describe('mergeAckEvent', () => {
  it('walks forward through received, ringing and stopped', () => {
    const received = mergeAckEvent(attempt(), { eventType: 'RECEIVED', occurredAtMs: NOW, receivedAtMs: NOW });
    expect(received.next.deviceStatus).toBe('RECEIVED');
    expect(received.next.ackAtMs).toBe(NOW);

    const ringing = mergeAckEvent(received.next, { eventType: 'RINGING', occurredAtMs: NOW, receivedAtMs: NOW + 500 });
    expect(ringing.next.deviceStatus).toBe('RINGING');
    expect(ringing.next.startedAtMs).toBe(NOW + 500);

    const stopped = mergeAckEvent(ringing.next, { eventType: 'STOPPED', occurredAtMs: NOW, receivedAtMs: NOW + 5_000, reason: 'local_stop' });
    expect(stopped.next.deviceStatus).toBe('STOPPED');
    expect(stopped.next.endedAtMs).toBe(NOW + 5_000);
    expect(stopped.next.terminalReason).toBe('local_stop');
  });

  it('accepts a terminal action even when the intermediate ack was lost', () => {
    const stopped = mergeAckEvent(attempt(), { eventType: 'STOPPED', occurredAtMs: NOW, receivedAtMs: NOW });
    expect(stopped.changed).toBe(true);
    expect(stopped.next.deviceStatus).toBe('STOPPED');
  });

  it('never regresses or reopens a terminal attempt', () => {
    const stopped = attempt({ deviceStatus: 'STOPPED', endedAtMs: NOW });
    expect(mergeAckEvent(stopped, { eventType: 'RINGING', occurredAtMs: NOW, receivedAtMs: NOW + 1 }).ignoredReason).toBe('TERMINAL');
    expect(mergeAckEvent(stopped, { eventType: 'STOPPED', occurredAtMs: NOW, receivedAtMs: NOW + 1 }).ignoredReason).toBe('TERMINAL');
    const ringing = attempt({ deviceStatus: 'RINGING' });
    expect(mergeAckEvent(ringing, { eventType: 'RECEIVED', occurredAtMs: NOW, receivedAtMs: NOW }).ignoredReason).toBe('REGRESSION');
    expect(mergeAckEvent(ringing, { eventType: 'RINGING', occurredAtMs: NOW, receivedAtMs: NOW }).ignoredReason).toBe('DUPLICATE');
  });

  it('treats AWAKE_CONFIRMED as a session effect', () => {
    const merge = mergeAckEvent(attempt({ deviceStatus: 'RINGING' }), { eventType: 'AWAKE_CONFIRMED', occurredAtMs: NOW, receivedAtMs: NOW });
    expect(merge.sessionEffect).toBe('AWAKE_CONFIRMED');
    expect(merge.next.deviceStatus).toBe('RINGING');
  });
});

describe('commitAck', () => {
  async function freshAttempt() {
    const store = baseStore();
    const trigger = await commitTrigger(store, triggerRequest('key-ack-0001'), NOW);
    return { store, trigger };
  }

  const ackBase = (trigger: { sessionId: string; attemptId: string }) => ({
    receiverUid: RECEIVER_UID,
    deviceId: DEVICE_ID,
    sessionId: trigger.sessionId,
    attemptId: trigger.attemptId,
    localOccurredAtMs: NOW,
  });

  it('merges an event and updates the client-safe view', async () => {
    const { store, trigger } = await freshAttempt();
    const result = await commitAck(store, { ...ackBase(trigger), eventId: 'event-0001', eventType: 'RINGING' }, NOW + 900);
    expect(result.accepted).toBe(true);
    expect(result.deviceStatus).toBe('RINGING');

    const attemptDoc = store.read(`sessions/${trigger.sessionId}/attempts/${trigger.attemptId}`) as Record<string, any>;
    expect(attemptDoc.deviceStatus).toBe('RINGING');
    expect(attemptDoc.startedAtMs).toBe(NOW + 900);
    expect(attemptDoc.eventIds).toEqual(['event-0001']);

    const view = store.read(`sessionViews/${trigger.sessionId}`) as Record<string, any>;
    expect(view.activeAttempt.deviceStatus).toBe('RINGING');
  });

  it('ignores a duplicate event id', async () => {
    const { store, trigger } = await freshAttempt();
    await commitAck(store, { ...ackBase(trigger), eventId: 'event-0002', eventType: 'RECEIVED' }, NOW + 100);
    const duplicate = await commitAck(store, { ...ackBase(trigger), eventId: 'event-0002', eventType: 'RECEIVED' }, NOW + 200);
    expect(duplicate.accepted).toBe(false);
    expect(duplicate.ignoredReason).toBe('DUPLICATE_EVENT_ID');
  });

  it('ignores a late event that would regress a terminal status', async () => {
    const { store, trigger } = await freshAttempt();
    await commitAck(store, { ...ackBase(trigger), eventId: 'event-0003', eventType: 'STOPPED', reason: 'local_stop' }, NOW + 1_000);
    const late = await commitAck(store, { ...ackBase(trigger), eventId: 'event-0004', eventType: 'RINGING' }, NOW + 2_000);
    expect(late.accepted).toBe(false);
    expect(late.ignoredReason).toBe('TERMINAL');
    const attemptDoc = store.read(`sessions/${trigger.sessionId}/attempts/${trigger.attemptId}`) as Record<string, any>;
    expect(attemptDoc.deviceStatus).toBe('STOPPED');
  });

  it('finalizes the session on AWAKE_CONFIRMED and blocks further triggers', async () => {
    const { store, trigger } = await freshAttempt();
    const result = await commitAck(store, { ...ackBase(trigger), eventId: 'event-0005', eventType: 'AWAKE_CONFIRMED' }, NOW + 3_000);
    expect(result.sessionStatus).toBe('AWAKE_CONFIRMED');
    expect(result.confirmedAtMs).toBe(NOW + 3_000);

    const session = store.read(`sessions/${trigger.sessionId}`) as Record<string, any>;
    expect(session.status).toBe('AWAKE_CONFIRMED');
    expect(session.nextRetryAtMs).toBeNull();

    await expect(commitTrigger(store, triggerRequest('key-ack-0002'), NOW + 4_000)).rejects.toMatchObject({ reason: 'ALREADY_AWAKE' });
  });

  it('rejects an ack from a device that is not the receiver owner', async () => {
    const { store, trigger } = await freshAttempt();
    await expect(
      commitAck(store, { ...ackBase(trigger), receiverUid: 'someone-else', eventId: 'event-0006', eventType: 'RINGING' }, NOW),
    ).rejects.toMatchObject({ reason: 'PAIR_REVOKED' });
  });
});

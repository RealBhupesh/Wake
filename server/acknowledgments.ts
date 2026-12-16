import { PATHS } from './config';
import { fail } from './errors';
import { sessionViewFromAttempt } from './sessions';
import { AckEventType, DeviceStatus, SessionStatus, mergeAckEvent } from './stateMachine';
import { DocData, TxStore, asBool, asNumber, asString, asStringArray } from './store';

export interface AckInput {
  receiverUid: string;
  deviceId: string;
  sessionId: string;
  attemptId: string;
  eventId: string;
  eventType: AckEventType;
  localOccurredAtMs: number;
  reason?: string;
  appVersion?: string;
}

export interface AckResult {
  accepted: boolean;
  ignoredReason?: string;
  sessionStatus: SessionStatus;
  deviceStatus: DeviceStatus;
  confirmedAtMs: number | null;
}

const MAX_TRACKED_EVENTS = 12;

/**
 * Idempotent, monotonic acknowledgment merge. Duplicate event ids are harmless,
 * out-of-order events never regress state, and a valid terminal action is
 * accepted even when an intermediate acknowledgment was lost.
 */
export async function commitAck(store: TxStore, input: AckInput, nowMs: number): Promise<AckResult> {
  const device = await store.get(`${PATHS.devices}/${input.deviceId}`);
  if (!device || asString(device.ownerUid) !== input.receiverUid) fail('PAIR_REVOKED');
  if (!asBool(device.enabled)) fail('DEVICE_NOT_READY');

  const sessionPath = `${PATHS.sessions}/${input.sessionId}`;
  const attemptPath = `${sessionPath}/${PATHS.attempts}/${input.attemptId}`;
  const session = await store.get(sessionPath);
  if (!session || asString(session.receiverUid) !== input.receiverUid) fail('NOT_FOUND');
  const attempt = await store.get(attemptPath);
  if (!attempt || asString(attempt.sessionId) !== input.sessionId) fail('NOT_FOUND');

  const seenEvents = asStringArray(attempt.eventIds);
  if (seenEvents.includes(input.eventId)) {
    return {
      accepted: false,
      ignoredReason: 'DUPLICATE_EVENT_ID',
      sessionStatus: asString(session.status, 'OPEN') as SessionStatus,
      deviceStatus: asString(attempt.deviceStatus, 'NO_ACK') as DeviceStatus,
      confirmedAtMs: typeof session.confirmedAtMs === 'number' ? session.confirmedAtMs : null,
    };
  }

  const merged = mergeAckEvent(
    {
      deviceStatus: asString(attempt.deviceStatus, 'NO_ACK') as DeviceStatus,
      ackAtMs: typeof attempt.ackAtMs === 'number' ? attempt.ackAtMs : null,
      startedAtMs: typeof attempt.startedAtMs === 'number' ? attempt.startedAtMs : null,
      endedAtMs: typeof attempt.endedAtMs === 'number' ? attempt.endedAtMs : null,
      terminalReason: typeof attempt.terminalReason === 'string' ? attempt.terminalReason : null,
    },
    { eventType: input.eventType, occurredAtMs: input.localOccurredAtMs, receivedAtMs: nowMs, reason: input.reason },
  );

  const nextEventIds = [...seenEvents, input.eventId].slice(-MAX_TRACKED_EVENTS);
  const attemptData: DocData = {
    deviceStatus: merged.next.deviceStatus,
    ackAtMs: merged.next.ackAtMs,
    startedAtMs: merged.next.startedAtMs,
    endedAtMs: merged.next.endedAtMs,
    terminalReason: merged.next.terminalReason,
    localOccurredAtMs: input.localOccurredAtMs,
    appVersion: input.appVersion ?? null,
    eventIds: nextEventIds,
    updatedAtMs: nowMs,
  };
  store.set(attemptPath, attemptData, { merge: true });

  let sessionStatus = asString(session.status, 'OPEN') as SessionStatus;
  let confirmedAtMs = typeof session.confirmedAtMs === 'number' ? session.confirmedAtMs : null;

  if (merged.sessionEffect === 'AWAKE_CONFIRMED') {
    sessionStatus = 'AWAKE_CONFIRMED';
    confirmedAtMs = nowMs;
    store.set(sessionPath, {
      status: 'AWAKE_CONFIRMED',
      confirmedAtMs: nowMs,
      nextRetryAtMs: null,
      terminalReason: 'AWAKE_CONFIRMED',
      updatedAtMs: nowMs,
    }, { merge: true });
  }

  const nextSession: DocData = {
    ...session,
    status: sessionStatus,
    confirmedAtMs,
    nextRetryAtMs: merged.sessionEffect === 'AWAKE_CONFIRMED' ? null : session.nextRetryAtMs ?? null,
    updatedAtMs: nowMs,
  };
  const nextAttempt: DocData = { ...attempt, ...attemptData };
  store.set(`${PATHS.sessionViews}/${input.sessionId}`, sessionViewFromAttempt(nextSession, nextAttempt));

  return {
    accepted: merged.changed,
    ignoredReason: merged.ignoredReason,
    sessionStatus,
    deviceStatus: merged.next.deviceStatus,
    confirmedAtMs,
  };
}

/** Attempts today for one receiver, derived from the daily counter document. */
export async function readDailyCount(store: TxStore, receiverUid: string): Promise<{ dayKey: string; count: number }> {
  const counter = await store.get(`${PATHS.counters}/${receiverUid}`);
  return { dayKey: asString(counter?.dayKey), count: asNumber(counter?.count) };
}

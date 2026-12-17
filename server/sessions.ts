import { LIMITS, Limits, PATHS } from './config';
import { buildCommand } from './command';
import { newId, requestKeyPath, sha256Hex } from './codes';
import { fail } from './errors';
import {
  DeviceSnapshot,
  DailyCounterSnapshot,
  PairSnapshot,
  ReceiverPolicy,
  SessionSnapshot,
  TriggerDenialReason,
  evaluateTrigger,
} from './policy';
import { DeviceStatus, SessionStatus } from './stateMachine';
import { DocData, TxStore, asBool, asNullableNumber, asNumber, asNumberArray, asString } from './store';
import { localDayKey, windowEndInstant } from './time';

export interface TriggerRequest {
  controllerUid: string;
  pairId: string;
  idempotencyKey: string;
  requestedRingSeconds?: number;
}

export interface TriggerResult {
  sessionId: string;
  attemptId: string;
  replayed: boolean;
  sessionStatus: SessionStatus;
  sessionExpiresAtMs: number;
  attemptExpiresAtMs: number;
  ringSeconds: number;
  sequence: number;
  nextRetryAtMs: number | null;
  dispatchStatus: string;
}

const DENIAL_TO_ERROR: Record<TriggerDenialReason, Parameters<typeof fail>[0]> = {
  PAIR_PENDING: 'PAIR_PENDING',
  PAIR_REVOKED: 'PAIR_REVOKED',
  REMOTE_DISABLED: 'REMOTE_DISABLED',
  DEVICE_NOT_READY: 'DEVICE_NOT_READY',
  OUTSIDE_WINDOW: 'OUTSIDE_WINDOW',
  COOLDOWN: 'COOLDOWN',
  SESSION_LIMIT: 'SESSION_LIMIT',
  DAILY_LIMIT: 'DAILY_LIMIT',
  ALREADY_RINGING: 'ALREADY_RINGING',
  ALREADY_AWAKE: 'ALREADY_AWAKE',
  POLICY_CHANGED: 'POLICY_CHANGED',
};

export function policyFromReceiver(receiver: DocData): ReceiverPolicy {
  return {
    armed: asBool(receiver.armed),
    policyRevision: asNumber(receiver.policyRevision, 1),
    allowedDays: asNumberArray(receiver.allowedDays).length > 0 ? asNumberArray(receiver.allowedDays) : [0, 1, 2, 3, 4, 5, 6],
    startMinute: asNumber(receiver.startMinute, 5 * 60 + 30),
    endMinute: asNumber(receiver.endMinute, 7 * 60),
    timezone: asString(receiver.timezone, 'Asia/Kolkata'),
    requireConfirmation: asBool(receiver.requireConfirmation),
    localRepeatEnabled: asBool(receiver.localRepeatEnabled),
    maxRingSeconds: asNumber(receiver.maxRingSeconds, 90),
  };
}

export function deviceSnapshot(device: DocData | null): DeviceSnapshot {
  if (!device) return { enabled: false, registrationEpoch: 0, ready: false, tokenValid: false };
  const readiness = (device.readiness ?? {}) as DocData;
  return {
    enabled: asBool(device.enabled),
    registrationEpoch: asNumber(device.registrationEpoch, 0),
    ready: asBool(readiness.ready),
    tokenValid: asBool(device.fcmTokenValid, true),
  };
}

export function sessionSnapshot(session: DocData | null, attempt: DocData | null): SessionSnapshot | null {
  if (!session) return null;
  return {
    id: asString(session.sessionId),
    status: asString(session.status, 'OPEN') as SessionStatus,
    expiresAtMs: asNumber(session.expiresAtMs),
    attemptCount: asNumber(session.attemptCount),
    nextRetryAtMs: asNullableNumber(session.nextRetryAtMs),
    policyRevision: asNumber(session.policyRevision, 1),
    activeAttempt: attempt
      ? {
          id: asString(attempt.attemptId),
          deviceStatus: asString(attempt.deviceStatus, 'NO_ACK') as DeviceStatus,
          expiresAtMs: asNumber(attempt.expiresAtMs),
          ringEndsAtMs: asNumber(attempt.requestedAtMs) + asNumber(attempt.ringSeconds, 90) * 1000,
        }
      : null,
  };
}

function sessionView(session: DocData): DocData {
  return {
    sessionId: session.sessionId,
    pairId: session.pairId,
    receiverUid: session.receiverUid,
    controllerUid: session.controllerUid,
    status: session.status,
    attemptCount: session.attemptCount,
    maxAttempts: LIMITS.maxAttemptsPerSession,
    nextRetryAtMs: session.nextRetryAtMs,
    expiresAtMs: session.expiresAtMs,
    policyRevision: session.policyRevision,
    activeAttemptId: session.activeAttemptId,
    confirmedAtMs: session.confirmedAtMs ?? null,
    terminalReason: session.terminalReason ?? null,
    updatedAtMs: session.updatedAtMs,
  };
}

export function sessionViewFromAttempt(session: DocData, attempt: DocData | null): DocData {
  const view = sessionView(session);
  view.activeAttempt = attempt
    ? {
        attemptId: attempt.attemptId,
        sequence: attempt.sequence,
        dispatchStatus: attempt.dispatchStatus,
        deviceStatus: attempt.deviceStatus,
        requestedAtMs: attempt.requestedAtMs,
        expiresAtMs: attempt.expiresAtMs,
        ringSeconds: attempt.ringSeconds,
        startedAtMs: attempt.startedAtMs ?? null,
        endedAtMs: attempt.endedAtMs ?? null,
        terminalReason: attempt.terminalReason ?? null,
      }
    : null;
  return view;
}

/**
 * Stage A of triggerAlarm: one transaction that reads the authoritative state,
 * decides eligibility and writes the attempt plus its dispatch outbox row.
 * No network call happens inside the transaction.
 */
export async function commitTrigger(
  store: TxStore,
  request: TriggerRequest,
  nowMs: number,
  limits: Limits = LIMITS,
): Promise<TriggerResult> {
  const operation = `triggerAlarm:${request.pairId}`;
  const keyPath = requestKeyPath(request.controllerUid, 'triggerAlarm', request.idempotencyKey);
  const existingKey = await store.get(keyPath);
  if (existingKey && (
    asString(existingKey.operation) !== operation ||
    asNullableNumber(existingKey.requestedRingSeconds) !== (request.requestedRingSeconds ?? null) ||
    asNumber(existingKey.expiresAtMs) <= nowMs
  )) {
    fail('CONFLICT', 'That idempotency key is expired or bound to another request.');
  }
  const pairDoc = await store.get(`${PATHS.pairs}/${request.pairId}`);
  if (!pairDoc || asString(pairDoc.controllerUid) !== request.controllerUid) {
    fail('PAIR_REVOKED');
  }
  const pair: PairSnapshot = {
    status: asString(pairDoc.status, 'REVOKED') as PairSnapshot['status'],
    pairEpoch: asNumber(pairDoc.pairEpoch, 0),
    receiverUid: asString(pairDoc.receiverUid),
    controllerUid: asString(pairDoc.controllerUid),
  };

  const receiverDoc = pair.receiverUid ? await store.get(`${PATHS.receivers}/${pair.receiverUid}`) : null;
  const owner = pair.receiverUid ? await store.get(`${PATHS.members}/${pair.receiverUid}`) : null;
  const sender = await store.get(`${PATHS.members}/${request.controllerUid}`);
  if (pair.status === 'PENDING') fail('PAIR_PENDING');
  if (!receiverDoc || owner?.role !== 'receiver' || owner.enabled !== true ||
      pair.status !== 'ACTIVE' || receiverDoc.activePairId !== request.pairId ||
      sender?.activePairId !== request.pairId || sender.enabled !== true || sender.role !== 'controller') {
    fail('PAIR_REVOKED');
  }
  if (existingKey) {
    const sessionId = asString(existingKey.sessionId);
    const attemptId = asString(existingKey.attemptId);
    const session = await store.get(`${PATHS.sessions}/${sessionId}`);
    const attempt = await store.get(`${PATHS.sessions}/${sessionId}/${PATHS.attempts}/${attemptId}`);
    return {
      sessionId,
      attemptId,
      replayed: true,
      sessionStatus: asString(session?.status, 'OPEN') as SessionStatus,
      sessionExpiresAtMs: asNumber(session?.expiresAtMs),
      attemptExpiresAtMs: asNumber(attempt?.expiresAtMs),
      ringSeconds: asNumber(attempt?.ringSeconds, 0),
      sequence: asNumber(attempt?.sequence, 0),
      nextRetryAtMs: asNullableNumber(session?.nextRetryAtMs),
      dispatchStatus: asString(attempt?.dispatchStatus, 'REQUESTED'),
    };
  }

  const deviceId = asString(receiverDoc.activeDeviceId);
  const deviceDoc = deviceId ? await store.get(`${PATHS.devices}/${deviceId}`) : null;
  if (deviceDoc?.ownerUid !== pair.receiverUid) fail('DEVICE_NOT_READY');
  const policy = policyFromReceiver(receiverDoc);
  const device = deviceSnapshot(deviceDoc);
  if (!asString(deviceDoc.fcmToken)) fail('DEVICE_NOT_READY');

  const activeSessionId = asString(receiverDoc.activeSessionId);
  const sessionDoc = activeSessionId ? await store.get(`${PATHS.sessions}/${activeSessionId}`) : null;
  if (sessionDoc && (sessionDoc.pairId !== request.pairId || sessionDoc.pairEpoch !== pair.pairEpoch ||
      sessionDoc.deviceId !== deviceId || sessionDoc.controllerUid !== request.controllerUid ||
      sessionDoc.receiverUid !== pair.receiverUid)) fail('POLICY_CHANGED');
  const activeAttemptId = sessionDoc ? asString(sessionDoc.activeAttemptId) : '';
  const attemptDoc = sessionDoc && activeAttemptId
    ? await store.get(`${PATHS.sessions}/${activeSessionId}/${PATHS.attempts}/${activeAttemptId}`)
    : null;
  const session = sessionSnapshot(sessionDoc, attemptDoc);

  const counterDoc = await store.get(`${PATHS.counters}/${pair.receiverUid}`);
  const daily: DailyCounterSnapshot | null = counterDoc
    ? { dayKey: asString(counterDoc.dayKey), count: asNumber(counterDoc.count) }
    : null;

  const decision = evaluateTrigger(
    {
      nowMs,
      pair,
      policy,
      device,
      session,
      daily,
      requestedRingSeconds: request.requestedRingSeconds,
    },
    limits,
  );

  if (!decision.allowed) {
    fail(DENIAL_TO_ERROR[decision.reason], undefined, {
      nextRetryAtMs: decision.nextRetryAtMs ?? null,
      nextWindowOpenAtMs: decision.nextWindowOpenAtMs ?? null,
      reason: decision.reason,
    });
  }

  const sessionId = decision.mode === 'new-session' ? newId() : asString(sessionDoc?.sessionId);
  const attemptId = newId();
  const sequence = decision.sequence;
  const nextRetryAtMs = nowMs + limits.retryCooldownMs;
  const registrationEpoch = asNumber(deviceDoc?.registrationEpoch, 0);

  const sessionData: DocData = {
    sessionId,
    pairId: request.pairId,
    receiverUid: pair.receiverUid,
    controllerUid: pair.controllerUid,
    deviceId,
    status: 'OPEN' satisfies SessionStatus,
    createdAtMs: decision.mode === 'new-session' ? nowMs : asNumber(sessionDoc?.createdAtMs, nowMs),
    expiresAtMs: decision.sessionExpiresAtMs,
    windowEndAtMs: windowEndInstant(nowMs, policy),
    attemptCount: sequence,
    activeAttemptId: attemptId,
    nextRetryAtMs,
    policyRevision: policy.policyRevision,
    pairEpoch: pair.pairEpoch,
    confirmedAtMs: null,
    terminalReason: null,
    updatedAtMs: nowMs,
  };

  const attemptData: DocData = {
    attemptId,
    sessionId,
    pairId: request.pairId,
    deviceId,
    sequence,
    idempotencyKeyHash: sha256Hex(`${request.controllerUid}|${request.idempotencyKey}`),
    requestedAtMs: nowMs,
    expiresAtMs: decision.attemptExpiresAtMs,
    ringSeconds: decision.ringSeconds,
    dispatchStatus: 'REQUESTED',
    deviceStatus: 'NO_ACK' satisfies DeviceStatus,
    ackAtMs: null,
    startedAtMs: null,
    endedAtMs: null,
    terminalReason: null,
    pairEpoch: pair.pairEpoch,
    policyRevision: policy.policyRevision,
    registrationEpoch,
    eventIds: [],
    updatedAtMs: nowMs,
  };

  const command = buildCommand({
    sessionId,
    attemptId,
    sequence,
    pairId: request.pairId,
    pairEpoch: pair.pairEpoch,
    policyRevision: policy.policyRevision,
    deviceId,
    registrationEpoch,
    issuedAtMs: nowMs,
    expiresAtMs: decision.attemptExpiresAtMs,
    maxRingSeconds: decision.ringSeconds,
  });

  const outboxData: DocData = {
    attemptId,
    sessionId,
    pairId: request.pairId,
    receiverUid: pair.receiverUid,
    controllerUid: pair.controllerUid,
    deviceId,
    registrationEpoch,
    pairEpoch: pair.pairEpoch,
    policyRevision: policy.policyRevision,
    command,
    issuedAtMs: nowMs,
    expiresAtMs: decision.attemptExpiresAtMs,
    status: 'REQUESTED',
    leaseUntilMs: 0,
    leaseId: null,
    sendAttempts: 0,
    messageId: null,
    errorCode: null,
    createdAtMs: nowMs,
  };

  store.set(`${PATHS.sessions}/${sessionId}`, sessionData);
  store.set(`${PATHS.sessions}/${sessionId}/${PATHS.attempts}/${attemptId}`, attemptData);
  store.set(`${PATHS.dispatchOutbox}/${attemptId}`, outboxData);
  store.set(`${PATHS.counters}/${pair.receiverUid}`, bumpDailyCounter(counterDoc, localDayKey(nowMs, policy.timezone), nowMs));
  store.set(keyPath, {
    actor: request.controllerUid,
    operation,
    requestedRingSeconds: request.requestedRingSeconds ?? null,
    sessionId,
    attemptId,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + limits.requestKeyTtlMs,
  });
  store.set(`${PATHS.receivers}/${pair.receiverUid}`, { activeSessionId: sessionId, updatedAtMs: nowMs }, { merge: true });
  store.set(`${PATHS.sessionViews}/${sessionId}`, sessionViewFromAttempt(sessionData, attemptData));
  store.set(`${PATHS.pairViews}/${request.pairId}`, {
    liveSessionId: sessionId,
    lastAttemptAtMs: nowMs,
    updatedAtMs: nowMs,
  }, { merge: true });

  return {
    sessionId,
    attemptId,
    replayed: false,
    sessionStatus: 'OPEN',
    sessionExpiresAtMs: decision.sessionExpiresAtMs,
    attemptExpiresAtMs: decision.attemptExpiresAtMs,
    ringSeconds: decision.ringSeconds,
    sequence,
    nextRetryAtMs,
    dispatchStatus: 'REQUESTED',
  };
}

/** Daily cap counter, applied in the same transaction as the attempt. */
export function bumpDailyCounter(current: DocData | null, dayKey: string, nowMs: number): DocData {
  const sameDay = current !== null && asString(current.dayKey) === dayKey;
  return {
    dayKey,
    count: (sameDay ? asNumber(current?.count) : 0) + 1,
    updatedAtMs: nowMs,
  };
}

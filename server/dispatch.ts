import type { Firestore } from 'firebase-admin/firestore';
import { CommandPayload, fcmTtlSeconds, validateCommand } from './command';
import { LIMITS, Limits, PATHS } from './config';
import { newId } from './codes';
import { sessionViewFromAttempt } from './sessions';
import { DeviceStatus, isTerminalDeviceStatus } from './stateMachine';
import { DocData, TxStore, asBool, asNumber, asString, withTransaction } from './store';

export interface Transport {
  /** Sends a data-only message and resolves with the FCM message id. */
  send(token: string, data: Record<string, string>, ttlSeconds: number): Promise<string>;
}

export class PermanentTransportError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'PermanentTransportError';
  }
}

export class TransientTransportError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'TransientTransportError';
  }
}

export interface DispatchPlan {
  attemptId: string;
  sessionId: string;
  deviceId: string;
  outboxPath: string;
  attemptPath: string;
  devicePath: string;
  sessionPath: string;
  token: string;
  leaseId: string;
  command: CommandPayload;
  ttlSeconds: number;
}

export type ClaimSkipReason =
  | 'MISSING'
  | 'ALREADY_SENT'
  | 'EXPIRED'
  | 'LEASED'
  | 'NOT_ELIGIBLE'
  | 'NO_TOKEN'
  | 'ATTEMPTS_EXHAUSTED';

export type ClaimResult = { kind: 'send'; plan: DispatchPlan } | { kind: 'skip'; reason: ClaimSkipReason };

function markExpired(store: TxStore, outboxPath: string, attemptPath: string, nowMs: number): void {
  store.set(outboxPath, { status: 'EXPIRED', leaseUntilMs: 0, updatedAtMs: nowMs }, { merge: true });
  store.set(attemptPath, { dispatchStatus: 'EXPIRED', updatedAtMs: nowMs }, { merge: true });
}

/**
 * Claims a short lease on one outbox row after re-checking every condition that
 * could have changed since the trigger committed. Returns a plan to send, or a
 * reason to skip. Idempotent: a second call after a successful send skips.
 */
export async function claimForDispatch(
  store: TxStore,
  attemptId: string,
  nowMs: number,
  limits: Limits = LIMITS,
): Promise<ClaimResult> {
  const outboxPath = `${PATHS.dispatchOutbox}/${attemptId}`;
  const outbox = await store.get(outboxPath);
  if (!outbox) return { kind: 'skip', reason: 'MISSING' };

  const sessionId = asString(outbox.sessionId);
  const attemptPath = `${PATHS.sessions}/${sessionId}/${PATHS.attempts}/${attemptId}`;
  const sessionPath = `${PATHS.sessions}/${sessionId}`;

  const status = asString(outbox.status, 'REQUESTED');
  if (status === 'FCM_ACCEPTED') return { kind: 'skip', reason: 'ALREADY_SENT' };
  if (status === 'EXPIRED' || asNumber(outbox.expiresAtMs) <= nowMs) {
    markExpired(store, outboxPath, attemptPath, nowMs);
    return { kind: 'skip', reason: 'EXPIRED' };
  }
  if (asNumber(outbox.leaseUntilMs) > nowMs) return { kind: 'skip', reason: 'LEASED' };
  if (asNumber(outbox.sendAttempts) >= limits.dispatchMaxSendAttempts) {
    return { kind: 'skip', reason: 'ATTEMPTS_EXHAUSTED' };
  }

  const pairPath = `${PATHS.pairs}/${asString(outbox.pairId)}`;
  const receiverPath = `${PATHS.receivers}/${asString(outbox.receiverUid)}`;
  const devicePath = `${PATHS.devices}/${asString(outbox.deviceId)}`;

  const [pair, receiver, device, session, attempt, sender, owner] = await Promise.all([
    store.get(pairPath),
    store.get(receiverPath),
    store.get(devicePath),
    store.get(sessionPath),
    store.get(attemptPath),
    store.get(`${PATHS.members}/${asString(outbox.controllerUid)}`),
    store.get(`${PATHS.members}/${asString(outbox.receiverUid)}`),
  ]);

  if (!pair || !receiver || !device || !session || !attempt) {
    markExpired(store, outboxPath, attemptPath, nowMs);
    return { kind: 'skip', reason: 'NOT_ELIGIBLE' };
  }

  const stillEligible =
    owner?.enabled === true && owner.role === 'receiver' &&
    sender?.activePairId === outbox.pairId && sender?.enabled === true && sender.role === 'controller' &&
    pair.receiverUid === outbox.receiverUid && pair.controllerUid === outbox.controllerUid &&
    receiver.activePairId === outbox.pairId && receiver.activeDeviceId === outbox.deviceId &&
    receiver.activeSessionId === sessionId && device.ownerUid === outbox.receiverUid &&
    asBool(device.fcmTokenValid) && asBool((device.readiness as DocData | undefined)?.ready) &&
    session.pairId === outbox.pairId && session.deviceId === outbox.deviceId &&
    asNumber(session.expiresAtMs) > nowMs &&
    asString(pair.status) === 'ACTIVE' &&
    asNumber(pair.pairEpoch) === asNumber(outbox.pairEpoch) &&
    asBool(receiver.armed) &&
    asNumber(receiver.policyRevision) === asNumber(outbox.policyRevision) &&
    asBool(device.enabled) &&
    asNumber(device.registrationEpoch) === asNumber(outbox.registrationEpoch) &&
    asString(session.status) === 'OPEN' &&
    asString(session.activeAttemptId) === attemptId &&
    !isTerminalDeviceStatus(asString(attempt.deviceStatus, 'NO_ACK') as DeviceStatus);

  if (!stillEligible) {
    markExpired(store, outboxPath, attemptPath, nowMs);
    return { kind: 'skip', reason: 'NOT_ELIGIBLE' };
  }

  const token = asString(device.fcmToken);
  if (!token) return { kind: 'skip', reason: 'NO_TOKEN' };

  const command = validateCommand(outbox.command);
  const leaseId = newId();
  store.set(outboxPath, {
    status: 'QUEUED',
    leaseUntilMs: nowMs + limits.dispatchLeaseMs,
    leaseId,
    sendAttempts: asNumber(outbox.sendAttempts) + 1,
    updatedAtMs: nowMs,
  }, { merge: true });

  return {
    kind: 'send',
    plan: {
      attemptId,
      sessionId,
      deviceId: asString(outbox.deviceId),
      outboxPath,
      attemptPath,
      devicePath,
      sessionPath,
      token,
      leaseId,
      command,
      ttlSeconds: fcmTtlSeconds(command, nowMs),
    },
  };
}

export interface DispatchRecord {
  ok: boolean;
  messageId?: string;
  errorCode?: string;
  permanent?: boolean;
}

/** Records the transport outcome. FCM acceptance is not delivery. */
export async function recordDispatchResult(
  store: TxStore,
  plan: DispatchPlan,
  record: DispatchRecord,
  nowMs: number,
): Promise<void> {
  const lease = await store.get(plan.outboxPath);
  if (!lease || lease.leaseId !== plan.leaseId || lease.status !== 'QUEUED') return;
  const boundDevice = record.permanent ? await store.get(plan.devicePath) : null;
  const session = await store.get(plan.sessionPath);
  const attempt = await store.get(plan.attemptPath);

  if (record.ok) {
    store.set(plan.outboxPath, {
      status: 'FCM_ACCEPTED',
      messageId: record.messageId ?? null,
      sentAtMs: nowMs,
      leaseUntilMs: 0,
      errorCode: null,
      updatedAtMs: nowMs,
    }, { merge: true });
    if (attempt) {
      store.set(plan.attemptPath, { dispatchStatus: 'FCM_ACCEPTED', updatedAtMs: nowMs }, { merge: true });
    }
  } else {
    store.set(plan.outboxPath, {
      status: 'SEND_FAILED',
      errorCode: record.errorCode ?? 'unknown',
      leaseUntilMs: 0,
      updatedAtMs: nowMs,
    }, { merge: true });
    if (attempt) {
      store.set(plan.attemptPath, { dispatchStatus: 'SEND_FAILED', updatedAtMs: nowMs }, { merge: true });
    }
    if (record.permanent && boundDevice?.fcmToken === plan.token &&
        boundDevice.registrationEpoch === Number(plan.command.registrationEpoch)) {
      store.set(plan.devicePath, { fcmTokenValid: false, updatedAtMs: nowMs }, { merge: true });
    }
  }

  if (session?.status === 'OPEN' && session.activeAttemptId === plan.attemptId) {
    session.updatedAtMs = nowMs;
    const nextAttempt = attempt
      ? {
          ...attempt,
          dispatchStatus: record.ok ? 'FCM_ACCEPTED' : 'SEND_FAILED',
        }
      : null;
    store.set(`${PATHS.sessionViews}/${plan.sessionId}`, sessionViewFromAttempt(session, nextAttempt as DocData | null));
  }
}

/** Runs a unit of work against a transactional store. Production wraps Firestore. */
export interface TxRunner {
  run<T>(work: (store: TxStore) => Promise<T>): Promise<T>;
}

export function firestoreRunner(db: Firestore): TxRunner {
  return { run: (work) => withTransaction(db, work) };
}

export interface DispatchDeps {
  tx: TxRunner;
  transport: Transport;
  now: () => number;
  sleep?: (ms: number) => Promise<void>;
  limits?: Limits;
}

export interface DispatchOutcome {
  attemptId: string;
  status: 'FCM_ACCEPTED' | 'SEND_FAILED' | 'SKIPPED';
  messageId?: string;
  reason?: ClaimSkipReason;
  errorCode?: string;
}

/**
 * Stage B: claim, send, record. Transient failures are retried within this
 * invocation while the command is still valid. A send that succeeds but fails
 * to record is safe because the receiver deduplicates by attempt id.
 */
export async function dispatchAttempt(deps: DispatchDeps, attemptId: string): Promise<DispatchOutcome> {
  const limits = deps.limits ?? LIMITS;
  const sleep = deps.sleep ?? (async (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  for (let send = 0; send < limits.dispatchMaxSendAttempts; send += 1) {
    const claim = await deps.tx.run((store) => claimForDispatch(store, attemptId, deps.now(), limits));
    if (claim.kind === 'skip') {
      if (claim.reason === 'LEASED' && send < limits.dispatchMaxSendAttempts - 1) {
        await sleep(400);
        continue;
      }
      return { attemptId, status: 'SKIPPED', reason: claim.reason };
    }

    const plan = claim.plan;
    const sendTime = deps.now();
    if (sendTime >= Number(plan.command.expiresAtMs)) return { attemptId, status: 'SKIPPED', reason: 'EXPIRED' };
    let messageId: string;
    try {
      messageId = await deps.transport.send(plan.token, plan.command, fcmTtlSeconds(plan.command, sendTime));
    } catch (error) {
      const permanent = error instanceof PermanentTransportError;
      const errorCode = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'unknown';
      await deps.tx.run((store) => recordDispatchResult(store, plan, { ok: false, errorCode, permanent }, deps.now()));
      if (permanent) return { attemptId, status: 'SEND_FAILED', errorCode };
      if (deps.now() >= Number(plan.command.expiresAtMs)) {
        return { attemptId, status: 'SEND_FAILED', errorCode };
      }
      await sleep(300 * (send + 1));
      continue;
    }
    // A write failure after FCM acceptance is *not* a send failure. Leave
    // the lease in place; every retry would carry the same attempt id.
    await deps.tx.run((store) => recordDispatchResult(store, plan, { ok: true, messageId }, deps.now()));
    return { attemptId, status: 'FCM_ACCEPTED', messageId };
  }

  return { attemptId, status: 'SEND_FAILED', errorCode: 'attempts_exhausted' };
}

import type { Firestore } from 'firebase-admin/firestore';
import { Member } from './auth';
import { LIMITS, PATHS } from './config';
import { fail } from './errors';
import { policyFromReceiver } from './sessions';
import { DocData, TxStore, asBool, asNumber, asString, withTransaction } from './store';
import { isValidTimeZone, normalizeDays } from './time';

export interface SetPolicyInput {
  expectedRevision: number;
  armed?: boolean;
  allowedDays?: number[];
  startMinute?: number;
  endMinute?: number;
  timezone?: string;
  requireConfirmation?: boolean;
  localRepeatEnabled?: boolean;
  maxRingSeconds?: number;
}

export interface PolicyState {
  policyRevision: number;
  armed: boolean;
  allowedDays: number[];
  startMinute: number;
  endMinute: number;
  timezone: string;
  requireConfirmation: boolean;
  localRepeatEnabled: boolean;
  maxRingSeconds: number;
}

/**
 * Compare-and-set policy update. Disarming cancels any open session in the same
 * transaction so a queued command cannot ring after the owner turned remote
 * wake-ups off.
 */
export async function setPolicy(
  db: Firestore,
  receiver: Member,
  input: SetPolicyInput,
  nowMs: number,
): Promise<PolicyState> {
  return withTransaction(db, async (store: TxStore) => {
    const receiverDoc = await store.get(`${PATHS.receivers}/${receiver.uid}`);
    if (!receiverDoc) fail('PRECONDITION', 'This receiver is not provisioned.');

    const currentRevision = asNumber(receiverDoc.policyRevision, 1);
    if (currentRevision !== input.expectedRevision) {
      fail('CONFLICT', 'The phone settings changed since you loaded them.', { currentRevision });
    }

    const current = policyFromReceiver(receiverDoc);
    const timezone = input.timezone ?? current.timezone;
    if (!isValidTimeZone(timezone)) fail('INVALID_ARGUMENT', 'Unknown time zone.');

    const allowedDays = input.allowedDays ? normalizeDays(input.allowedDays) : current.allowedDays;
    if (allowedDays.length === 0) fail('INVALID_ARGUMENT', 'At least one allowed day is required.');

    const merged = {
      armed: input.armed ?? current.armed,
      allowedDays,
      startMinute: input.startMinute ?? current.startMinute,
      endMinute: input.endMinute ?? current.endMinute,
      timezone,
      requireConfirmation: input.requireConfirmation ?? current.requireConfirmation,
      localRepeatEnabled: input.localRepeatEnabled ?? current.localRepeatEnabled,
      maxRingSeconds: Math.min(input.maxRingSeconds ?? current.maxRingSeconds, LIMITS.maxRingSeconds),
    };

    if (merged.armed) {
      const pairId = asString(receiverDoc.activePairId);
      const deviceId = asString(receiverDoc.activeDeviceId);
      if (!pairId || !deviceId) fail('PRECONDITION', 'Pair a friend and register this phone before arming.');
      const pair = await store.get(`${PATHS.pairs}/${pairId}`);
      if (!pair || asString(pair.status) !== 'ACTIVE') fail('PAIR_REVOKED');
      const device = await store.get(`${PATHS.devices}/${deviceId}`);
      if (!device || !asBool(device.enabled)) fail('DEVICE_NOT_READY');
      const readiness = (device.readiness ?? {}) as DocData;
      if (!asBool(readiness.ready)) fail('DEVICE_NOT_READY', 'Finish the setup checklist before arming.');
    }

    const policyRevision = currentRevision + 1;
    const next: DocData = { ...merged, policyRevision, updatedAtMs: nowMs };
    store.set(`${PATHS.receivers}/${receiver.uid}`, next, { merge: true });

    if (!merged.armed) {
      const sessionId = asString(receiverDoc.activeSessionId);
      if (sessionId) {
        store.set(`${PATHS.sessions}/${sessionId}`, {
          status: 'CANCELED',
          terminalReason: 'DISARMED',
          nextRetryAtMs: null,
          updatedAtMs: nowMs,
        }, { merge: true });
        store.set(`${PATHS.sessionViews}/${sessionId}`, {
          sessionId,
          pairId: asString(receiverDoc.activePairId),
          receiverUid: receiver.uid,
          controllerUid: '',
          status: 'CANCELED',
          attemptCount: 0,
          maxAttempts: LIMITS.maxAttemptsPerSession,
          nextRetryAtMs: null,
          expiresAtMs: 0,
          policyRevision,
          activeAttempt: null,
          confirmedAtMs: null,
          terminalReason: 'DISARMED',
          updatedAtMs: nowMs,
        });
      }
      store.set(`${PATHS.receivers}/${receiver.uid}`, { activeSessionId: null }, { merge: true });
    }

    const pairId = asString(receiverDoc.activePairId);
    if (pairId) {
      store.set(`${PATHS.pairViews}/${pairId}`, {
        policy: {
          armed: merged.armed,
          allowedDays: merged.allowedDays,
          startMinute: merged.startMinute,
          endMinute: merged.endMinute,
          timezone: merged.timezone,
          policyRevision,
        },
        updatedAtMs: nowMs,
      }, { merge: true });
    }

    return { policyRevision, ...merged };
  });
}

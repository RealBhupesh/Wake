import type { Firestore } from 'firebase-admin/firestore';
import { Member } from './auth';
import { LIMITS, PATHS } from './config';
import { policyFromReceiver, sessionSnapshot } from './sessions';
import { DocData, asBool, asNumber, asString } from './store';

export interface DeviceView {
  deviceId: string;
  enabled: boolean;
  ready: boolean;
  readiness: DocData;
  appVersion: string;
  registrationEpoch: number;
  lastContactAtMs: number | null;
  fcmTokenValid: boolean;
}

export interface PairViewState {
  pairId: string;
  status: string;
  pairEpoch: number;
  receiverDisplayName: string;
  controllerDisplayName: string;
  approvedAtMs: number | null;
}

export interface SessionViewState {
  sessionId: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAtMs: number | null;
  expiresAtMs: number;
  confirmedAtMs: number | null;
  terminalReason: string | null;
  activeAttempt: DocData | null;
}

export interface MyState {
  serverTimeMs: number;
  role: string;
  uid: string;
  displayName: string;
  pair: PairViewState | null;
  receiver: {
    displayName: string;
    armed: boolean;
    policyRevision: number;
    allowedDays: number[];
    startMinute: number;
    endMinute: number;
    timezone: string;
    requireConfirmation: boolean;
    localRepeatEnabled: boolean;
    maxRingSeconds: number;
    pendingPairId: string | null;
    device: DeviceView | null;
  } | null;
  session: SessionViewState | null;
  limits: {
    maxAttemptsPerSession: number;
    retryCooldownMs: number;
    maxRingSeconds: number;
    commandValidityMs: number;
    dailyAttemptCap: number;
  };
}

function deviceView(device: DocData | null): DeviceView | null {
  if (!device) return null;
  const readiness = (device.readiness ?? {}) as DocData;
  return {
    deviceId: asString(device.deviceId),
    enabled: asBool(device.enabled),
    ready: asBool(readiness.ready),
    readiness,
    appVersion: asString(device.appVersion),
    registrationEpoch: asNumber(device.registrationEpoch, 0),
    lastContactAtMs: typeof device.lastContactAtMs === 'number' ? device.lastContactAtMs : null,
    fcmTokenValid: asBool(device.fcmTokenValid, true),
  };
}

function pairView(pair: DocData | null): PairViewState | null {
  if (!pair) return null;
  const names = (pair.trustedDisplayNames ?? {}) as DocData;
  return {
    pairId: asString(pair.pairId),
    status: asString(pair.status),
    pairEpoch: asNumber(pair.pairEpoch),
    receiverDisplayName: asString(names.receiver, 'Receiver'),
    controllerDisplayName: asString(names.controller, 'Friend'),
    approvedAtMs: typeof pair.approvedAtMs === 'number' ? pair.approvedAtMs : null,
  };
}

/** Authoritative, sanitized snapshot for one signed-in member. No tokens, no internal ids. */
export async function getMyState(db: Firestore, member: Member, nowMs: number): Promise<MyState> {
  const memberDoc = (await db.doc(`${PATHS.members}/${member.uid}`).get()).data() as DocData | undefined;
  const pointerPairId = asString(memberDoc?.activePairId);

  let receiverUid = member.role === 'receiver' ? member.uid : '';
  let pairDoc: DocData | null = null;

  if (member.role === 'receiver') {
    const receiverDoc = (await db.doc(`${PATHS.receivers}/${member.uid}`).get()).data() as DocData | undefined;
    const activePairId = asString(receiverDoc?.activePairId) || asString(receiverDoc?.pendingPairId);
    if (activePairId) {
      pairDoc = (await db.doc(`${PATHS.pairs}/${activePairId}`).get()).data() as DocData ?? null;
    }
  } else if (pointerPairId) {
    pairDoc = (await db.doc(`${PATHS.pairs}/${pointerPairId}`).get()).data() as DocData ?? null;
    receiverUid = asString(pairDoc?.receiverUid);
  }

  const receiverDoc = receiverUid
    ? ((await db.doc(`${PATHS.receivers}/${receiverUid}`).get()).data() as DocData | undefined)
    : undefined;

  let device: DeviceView | null = null;
  const deviceId = asString(receiverDoc?.activeDeviceId);
  if (deviceId) {
    device = deviceView((await db.doc(`${PATHS.devices}/${deviceId}`).get()).data() as DocData ?? null);
  }

  let session: SessionViewState | null = null;
  const sessionId = asString(receiverDoc?.activeSessionId);
  if (sessionId) {
    const sessionDoc = (await db.doc(`${PATHS.sessions}/${sessionId}`).get()).data() as DocData | undefined;
    if (sessionDoc) {
      const attemptId = asString(sessionDoc.activeAttemptId);
      const attemptDoc = attemptId
        ? ((await db.doc(`${PATHS.sessions}/${sessionId}/${PATHS.attempts}/${attemptId}`).get()).data() as DocData | undefined)
        : undefined;
      const snapshot = sessionSnapshot(sessionDoc, attemptDoc ?? null);
      session = {
        sessionId,
        status: asString(sessionDoc.status, 'OPEN'),
        attemptCount: asNumber(sessionDoc.attemptCount),
        maxAttempts: LIMITS.maxAttemptsPerSession,
        nextRetryAtMs: typeof sessionDoc.nextRetryAtMs === 'number' ? sessionDoc.nextRetryAtMs : null,
        expiresAtMs: asNumber(sessionDoc.expiresAtMs),
        confirmedAtMs: typeof sessionDoc.confirmedAtMs === 'number' ? sessionDoc.confirmedAtMs : null,
        terminalReason: typeof sessionDoc.terminalReason === 'string' ? sessionDoc.terminalReason : null,
        activeAttempt: attemptDoc
          ? {
              attemptId: asString(attemptDoc.attemptId),
              sequence: asNumber(attemptDoc.sequence),
              dispatchStatus: asString(attemptDoc.dispatchStatus),
              deviceStatus: asString(attemptDoc.deviceStatus, 'NO_ACK'),
              requestedAtMs: asNumber(attemptDoc.requestedAtMs),
              expiresAtMs: asNumber(attemptDoc.expiresAtMs),
              startedAtMs: typeof attemptDoc.startedAtMs === 'number' ? attemptDoc.startedAtMs : null,
              endedAtMs: typeof attemptDoc.endedAtMs === 'number' ? attemptDoc.endedAtMs : null,
              terminalReason: typeof attemptDoc.terminalReason === 'string' ? attemptDoc.terminalReason : null,
            }
          : null,
      };
      void snapshot;
    }
  }

  const policy = receiverDoc ? policyFromReceiver(receiverDoc) : null;

  return {
    serverTimeMs: nowMs,
    role: member.role,
    uid: member.uid,
    displayName: member.displayName,
    pair: pairView(pairDoc),
    receiver: receiverDoc && policy
      ? {
          displayName: asString(receiverDoc.displayName, 'Receiver'),
          armed: policy.armed,
          policyRevision: policy.policyRevision,
          allowedDays: policy.allowedDays,
          startMinute: policy.startMinute,
          endMinute: policy.endMinute,
          timezone: policy.timezone,
          requireConfirmation: policy.requireConfirmation,
          localRepeatEnabled: policy.localRepeatEnabled,
          maxRingSeconds: policy.maxRingSeconds,
          pendingPairId: asString(receiverDoc.pendingPairId) || null,
          device,
        }
      : null,
    session,
    limits: {
      maxAttemptsPerSession: LIMITS.maxAttemptsPerSession,
      retryCooldownMs: LIMITS.retryCooldownMs,
      maxRingSeconds: LIMITS.maxRingSeconds,
      commandValidityMs: LIMITS.commandValidityMs,
      dailyAttemptCap: LIMITS.dailyAttemptCap,
    },
  };
}

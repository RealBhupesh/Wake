import type { Firestore } from 'firebase-admin/firestore';
import { Member } from './auth';
import { LIMITS, PATHS } from './config';
import { policyFromReceiver } from './sessions';
import { localDayKey } from './time';
import { firestoreTxStore, TxStore, DocData, asBool, asNumber, asString } from './store';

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
  updatedAtMs: number;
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
    device: Pick<DeviceView, 'ready' | 'enabled' | 'lastContactAtMs' | 'fcmTokenValid'> & Partial<DeviceView> | null;
    remainingAttemptsToday: number;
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

// Use one point-in-time read. Revocation cannot splice the new owner's
// policy or session into an earlier pair's response between document reads.
export async function getMyState(db: Firestore, member: Member, nowMs: number): Promise<MyState> {
  return db.runTransaction(
    tx => readState(firestoreTxStore(db, tx), member, nowMs),
    { readOnly: true },
  );
}

export async function readState(store: TxStore, member: Member, nowMs: number): Promise<MyState> {
  const isOwner = member.role === 'receiver';
  const ownDoc = await store.get(`${isOwner ? PATHS.receivers : PATHS.members}/${member.uid}`);
  const pairId = asString(ownDoc?.activePairId) || (isOwner ? asString(ownDoc?.pendingPairId) : '');
  let pairDoc = pairId ? await store.get(`${PATHS.pairs}/${pairId}`) : null;
  const receiverUid = isOwner ? member.uid : asString(pairDoc?.receiverUid);
  let receiverDoc = isOwner ? ownDoc : null;
  if (isOwner) {
    if (pairDoc?.receiverUid !== member.uid) pairDoc = null;
  } else if (receiverUid && pairDoc?.controllerUid === member.uid && pairDoc.pairId === pairId &&
             ownDoc?.enabled === true && ownDoc.role === 'controller') {
    const owner = await store.get(`${PATHS.receivers}/${receiverUid}`);
    const account = await store.get(`${PATHS.members}/${receiverUid}`);
    if (account?.enabled !== true || account.role !== 'receiver') pairDoc = null;
    else if (pairDoc.status === 'ACTIVE' && owner?.activePairId === pairId) receiverDoc = owner;
    else if (pairDoc.status !== 'PENDING' || owner?.pendingPairId !== pairId) pairDoc = null;
    // Pending controller sees the invitation only, never the phone or policy.
  } else {
    pairDoc = null;
  }

  let device: NonNullable<MyState['receiver']>['device'] = null;
  const deviceId = asString(receiverDoc?.activeDeviceId);
  if (deviceId) {
    const record = await store.get(`${PATHS.devices}/${deviceId}`);
    const full = record?.ownerUid === receiverUid ? deviceView(record) : null;
    if (full) device = isOwner ? full : {
      enabled: full.enabled, ready: full.ready, lastContactAtMs: full.lastContactAtMs, fcmTokenValid: full.fcmTokenValid,
    };
  }

  let session: SessionViewState | null = null;
  const sessionId = asString(receiverDoc?.activeSessionId);
  if (sessionId) {
    const sessionDoc = await store.get(`${PATHS.sessions}/${sessionId}`);
    if (sessionDoc?.receiverUid === receiverUid && sessionDoc.pairId === pairId &&
        sessionDoc.controllerUid === pairDoc?.controllerUid && pairDoc?.status === 'ACTIVE') {
      const attemptId = asString(sessionDoc.activeAttemptId);
      const attemptDoc = attemptId
        ? await store.get(`${PATHS.sessions}/${sessionId}/${PATHS.attempts}/${attemptId}`)
        : null;
      session = {
        sessionId,
        updatedAtMs: Math.max(asNumber(sessionDoc.updatedAtMs), asNumber(attemptDoc?.updatedAtMs)),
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
              ringSeconds: asNumber(attemptDoc.ringSeconds, LIMITS.maxRingSeconds),
              startedAtMs: typeof attemptDoc.startedAtMs === 'number' ? attemptDoc.startedAtMs : null,
              endedAtMs: typeof attemptDoc.endedAtMs === 'number' ? attemptDoc.endedAtMs : null,
              terminalReason: typeof attemptDoc.terminalReason === 'string' ? attemptDoc.terminalReason : null,
            }
          : null,
      };
    }
  }

  const policy = receiverDoc ? policyFromReceiver(receiverDoc) : null;

  const daily = policy ? await store.get(`${PATHS.counters}/${receiverUid}`) : null;
  const used = policy && daily?.dayKey === localDayKey(nowMs, policy.timezone) ? asNumber(daily.count) : 0;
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
          remainingAttemptsToday: Math.max(0, LIMITS.dailyAttemptCap - used),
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

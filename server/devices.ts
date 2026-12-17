import type { Firestore } from 'firebase-admin/firestore';
import { Member } from './auth';
import { DEFAULT_POLICY, PATHS } from './config';
import { sessionViewFromAttempt } from './sessions';
import { fail } from './errors';
import { DocData, TxStore, asBool, asNumber, asString, withTransaction } from './store';

export interface RegisterDeviceInput {
  installationId: string;
  fcmToken: string;
  appVersion: string;
  platform: 'android';
  confirmReplace?: boolean;
}

export interface RegisterDeviceResult {
  deviceId: string;
  registrationEpoch: number;
  policyRevision: number;
  armed: boolean;
  replacedDevice: boolean;
}

const EMPTY_READINESS: DocData = {
  ready: false,
  notifications: false,
  foregroundService: false,
  fullScreen: false,
  exactAlarm: false,
};

async function cancelOpenSession(store: TxStore, receiver: DocData, nowMs: number, reason: string): Promise<void> {
  const sessionId = asString(receiver.activeSessionId);
  const session = sessionId ? await store.get(`${PATHS.sessions}/${sessionId}`) : null;
  if (session?.status === 'OPEN') {
    const canceled = { ...session, status: 'CANCELED', terminalReason: reason, nextRetryAtMs: null, updatedAtMs: nowMs };
    store.set(`${PATHS.sessions}/${sessionId}`, canceled);
    store.set(`${PATHS.sessionViews}/${sessionId}`, sessionViewFromAttempt(canceled, null));
  }
  if (receiver.activePairId) {
    store.set(`${PATHS.pairViews}/${receiver.activePairId}`, {
      policy: { armed: false }, liveSessionId: null, updatedAtMs: nowMs,
    }, { merge: true });
  }
}

/** Binds one installation to the receiver. Replacing an installation needs explicit confirmation. */
export async function registerDevice(
  db: Firestore,
  receiver: Member,
  input: RegisterDeviceInput,
  nowMs: number,
): Promise<RegisterDeviceResult> {
  return withTransaction(db, async (store: TxStore) => {
    const receiverDoc = await store.get(`${PATHS.receivers}/${receiver.uid}`);
    const current = receiverDoc ?? { ...DEFAULT_POLICY, displayName: receiver.displayName };
    const devicePath = `${PATHS.devices}/${input.installationId}`;
    const existingDevice = await store.get(devicePath);

    if (existingDevice && asString(existingDevice.ownerUid) !== receiver.uid) {
      fail('INVALID_ARGUMENT', 'That installation id is already registered to another account.');
    }

    const activeDeviceId = asString(current.activeDeviceId);
    const replacing = activeDeviceId !== '' && activeDeviceId !== input.installationId;
    let oldEpoch = 0;

    if (replacing) {
      const oldDevice = await store.get(`${PATHS.devices}/${activeDeviceId}`);
      oldEpoch = oldDevice ? asNumber(oldDevice.registrationEpoch, 0) : 0;
      if (oldDevice && asBool(oldDevice.enabled) && input.confirmReplace !== true) {
        fail('PRECONDITION', 'Replacing the registered phone needs explicit confirmation.', {
          reason: 'DEVICE_REPLACEMENT_REQUIRES_CONFIRMATION',
          activeDeviceId,
        });
      }
      await cancelOpenSession(store, current, nowMs, 'DEVICE_REPLACED');
      if (oldDevice) {
        store.set(`${PATHS.devices}/${activeDeviceId}`, {
          enabled: false,
          fcmToken: '',
          fcmTokenValid: false,
          replacedAtMs: nowMs,
          updatedAtMs: nowMs,
        }, { merge: true });
      }
    }

    const sameInstallation = !replacing && activeDeviceId === input.installationId && existingDevice?.enabled === true;
    const registrationEpoch = sameInstallation
      ? asNumber(existingDevice.registrationEpoch, 1)
      : Math.max(oldEpoch, asNumber(existingDevice?.registrationEpoch)) + 1;

    const device: DocData = {
      deviceId: input.installationId,
      ownerUid: receiver.uid,
      platform: input.platform,
      fcmToken: input.fcmToken,
      tokenUpdatedAtMs: nowMs,
      fcmTokenValid: true,
      appVersion: input.appVersion,
      enabled: true,
      registrationEpoch,
      readiness: sameInstallation ? existingDevice.readiness ?? EMPTY_READINESS : EMPTY_READINESS,
      lastContactAtMs: nowMs,
      createdAtMs: existingDevice ? asNumber(existingDevice.createdAtMs, nowMs) : nowMs,
      updatedAtMs: nowMs,
    };
    store.set(devicePath, device);

    const policyRevision = replacing ? asNumber(current.policyRevision, 1) + 1 : asNumber(current.policyRevision, 1);

    const nextReceiver: DocData = {
      ...(receiverDoc ?? { ...DEFAULT_POLICY }),
      displayName: asString(current.displayName, receiver.displayName),
      activeDeviceId: input.installationId,
      activeInviteDigest: replacing ? null : (current.activeInviteDigest ?? null),
      armed: replacing ? false : asBool(current.armed),
      activeSessionId: replacing ? null : (current.activeSessionId ?? null),
      policyRevision,
      updatedAtMs: nowMs,
    };
    store.set(`${PATHS.receivers}/${receiver.uid}`, nextReceiver);

    return {
      deviceId: input.installationId,
      registrationEpoch,
      policyRevision,
      armed: asBool(nextReceiver.armed),
      replacedDevice: replacing,
    };
  });
}

/** Owner-side unregister: routing stops, remote access disarms, any open session is canceled. */
export async function unregisterDevice(
  db: Firestore,
  receiver: Member,
  deviceId: string,
  nowMs: number,
): Promise<{ deviceId: string; armed: boolean; policyRevision: number }> {
  return withTransaction(db, async (store: TxStore) => {
    const device = await store.get(`${PATHS.devices}/${deviceId}`);
    if (!device || asString(device.ownerUid) !== receiver.uid) fail('NOT_FOUND');

    const receiverDoc = await store.get(`${PATHS.receivers}/${receiver.uid}`);
    if (receiverDoc?.activeDeviceId !== deviceId) fail('PRECONDITION', 'That installation is no longer active.');
    await cancelOpenSession(store, receiverDoc, nowMs, 'DEVICE_UNREGISTERED');

    store.set(`${PATHS.devices}/${deviceId}`, {
      enabled: false,
      fcmToken: '',
      fcmTokenValid: false,
      updatedAtMs: nowMs,
    }, { merge: true });

    const policyRevision = asNumber(receiverDoc?.policyRevision, 1) + 1;
    store.set(`${PATHS.receivers}/${receiver.uid}`, {
      activeDeviceId: null,
      activeInviteDigest: null,
      armed: false,
      activeSessionId: null,
      policyRevision,
      updatedAtMs: nowMs,
    }, { merge: true });

    return { deviceId, armed: false, policyRevision };
  });
}

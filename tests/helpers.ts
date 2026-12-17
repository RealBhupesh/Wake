import { DocData, MemoryStore } from '../server/store';
import { Transport, TransientTransportError, PermanentTransportError } from '../server/dispatch';

export const PAIR_ID = '3c4d5e6f-3e6c-4d01-be30-2c3d4e5f6071';
export const RECEIVER_UID = '11111111-1111-4111-8111-111111111111';
export const CONTROLLER_UID = '22222222-2222-4222-8222-222222222222';
export const DEVICE_ID = '5e6f7081-4f7d-4e12-8f41-3d4e5f607182';

/** 2026-12-17T00:35:00Z = 06:05 Asia/Kolkata, inside the default 05:30-07:00 window. */
export const INSIDE_WINDOW_MS = Date.UTC(2026, 11, 17, 0, 35, 0);

export interface WorldOverrides {
  receiver?: DocData;
  device?: DocData;
  pair?: DocData;
  extra?: Record<string, DocData>;
}

export function baseStore(overrides: WorldOverrides = {}): MemoryStore {
  const receiver: DocData = {
    displayName: 'Bhupesh',
    armed: true,
    policyRevision: 8,
    allowedDays: [0, 1, 2, 3, 4, 5, 6],
    startMinute: 330,
    endMinute: 420,
    timezone: 'Asia/Kolkata',
    requireConfirmation: false,
    localRepeatEnabled: false,
    maxRingSeconds: 90,
    activeDeviceId: DEVICE_ID,
    activePairId: PAIR_ID,
    activeSessionId: null,
    ...overrides.receiver,
  };
  const device: DocData = {
    deviceId: DEVICE_ID,
    ownerUid: RECEIVER_UID,
    enabled: true,
    registrationEpoch: 2,
    fcmToken: 'fcm-token-abc',
    fcmTokenValid: true,
    readiness: { ready: true, notifications: true, foregroundService: true, fullScreen: true, exactAlarm: true },
    ...overrides.device,
  };
  const pair: DocData = {
    pairId: PAIR_ID,
    receiverUid: RECEIVER_UID,
    controllerUid: CONTROLLER_UID,
    status: 'ACTIVE',
    pairEpoch: 3,
    trustedDisplayNames: { receiver: 'Bhupesh', controller: 'Aarav' },
    ...overrides.pair,
  };
  return new MemoryStore({
    [`pairs/${PAIR_ID}`]: pair,
    [`receivers/${RECEIVER_UID}`]: receiver,
    [`devices/${DEVICE_ID}`]: device,
    [`members/${RECEIVER_UID}`]: { role: 'receiver', enabled: true, displayName: 'Bhupesh' },
    [`members/${CONTROLLER_UID}`]: { role: 'controller', enabled: true, displayName: 'Aarav', activePairId: PAIR_ID },
    ...(overrides.extra ?? {}),
  });
}

export function triggerRequest(idempotencyKey: string, extra: Record<string, unknown> = {}) {
  return {
    controllerUid: CONTROLLER_UID,
    pairId: PAIR_ID,
    idempotencyKey,
    ...extra,
  };
}

export class FakeTransport implements Transport {
  readonly calls: Array<{ token: string; data: Record<string, string>; ttl: number }> = [];

  constructor(private readonly behaviour: Array<'ok' | 'transient' | 'permanent'> = ['ok']) {}

  async send(token: string, data: Record<string, string>, ttl: number): Promise<string> {
    this.calls.push({ token, data, ttl });
    const mode = this.behaviour[Math.min(this.calls.length - 1, this.behaviour.length - 1)];
    if (mode === 'transient') throw new TransientTransportError('messaging/internal-error', 'transient failure');
    if (mode === 'permanent') throw new PermanentTransportError('messaging/registration-token-not-registered', 'token gone');
    return `projects/demo/messages/${this.calls.length}`;
  }
}

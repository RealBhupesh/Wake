/**
 * Session/attempt state. Transport state and device state stay separate, and
 * no late or duplicate event may regress a terminal outcome.
 */

export type SessionStatus = 'OPEN' | 'AWAKE_CONFIRMED' | 'ENDED' | 'CANCELED' | 'EXPIRED';

export type DeviceStatus =
  | 'NO_ACK'
  | 'RECEIVED'
  | 'RINGING'
  | 'STOPPED'
  | 'TIMED_OUT'
  | 'INTERRUPTED'
  | 'REJECTED'
  | 'FAILED';

export type DispatchStatus = 'REQUESTED' | 'QUEUED' | 'LEASED' | 'FCM_ACCEPTED' | 'SEND_FAILED' | 'EXPIRED';

export type AckEventType = 'RECEIVED' | 'RINGING' | 'STOPPED' | 'TIMED_OUT' | 'INTERRUPTED' | 'REJECTED' | 'FAILED' | 'AWAKE_CONFIRMED';

export const ACK_EVENT_TYPES: AckEventType[] = [
  'RECEIVED',
  'RINGING',
  'STOPPED',
  'TIMED_OUT',
  'INTERRUPTED',
  'REJECTED',
  'FAILED',
  'AWAKE_CONFIRMED',
];

const DEVICE_RANK: Record<DeviceStatus, number> = {
  NO_ACK: 0,
  RECEIVED: 1,
  RINGING: 2,
  STOPPED: 3,
  TIMED_OUT: 3,
  INTERRUPTED: 3,
  REJECTED: 3,
  FAILED: 3,
};

export const TERMINAL_DEVICE_STATUSES: DeviceStatus[] = [
  'STOPPED',
  'TIMED_OUT',
  'INTERRUPTED',
  'REJECTED',
  'FAILED',
];

export function isTerminalDeviceStatus(status: DeviceStatus): boolean {
  return TERMINAL_DEVICE_STATUSES.includes(status);
}

export interface AttemptState {
  deviceStatus: DeviceStatus;
  ackAtMs: number | null;
  startedAtMs: number | null;
  endedAtMs: number | null;
  terminalReason: string | null;
}

export interface AckEvent {
  eventType: AckEventType;
  occurredAtMs: number;
  receivedAtMs: number;
  reason?: string;
}

export interface AckMerge {
  /** True when the event changed stored state. */
  changed: boolean;
  next: AttemptState;
  /** Effect on the parent session, if any. */
  sessionEffect: 'NONE' | 'AWAKE_CONFIRMED';
  ignoredReason?: 'TERMINAL' | 'REGRESSION' | 'DUPLICATE';
}

/**
 * Idempotent, monotonic merge. A terminal device status is final; a terminal
 * local action (for example Stop) is accepted even when an intermediate
 * RECEIVED/RINGING acknowledgment was lost.
 */
export function mergeAckEvent(current: AttemptState, event: AckEvent): AckMerge {
  if (event.eventType === 'AWAKE_CONFIRMED') {
    return { changed: true, next: { ...current }, sessionEffect: 'AWAKE_CONFIRMED' };
  }

  const incoming = event.eventType as DeviceStatus;
  const currentRank = DEVICE_RANK[current.deviceStatus];
  const incomingRank = DEVICE_RANK[incoming];

  if (isTerminalDeviceStatus(current.deviceStatus)) {
    return { changed: false, next: { ...current }, sessionEffect: 'NONE', ignoredReason: 'TERMINAL' };
  }
  if (incomingRank === currentRank) {
    return { changed: false, next: { ...current }, sessionEffect: 'NONE', ignoredReason: 'DUPLICATE' };
  }
  if (incomingRank < currentRank) {
    return { changed: false, next: { ...current }, sessionEffect: 'NONE', ignoredReason: 'REGRESSION' };
  }

  const next: AttemptState = {
    deviceStatus: incoming,
    ackAtMs: current.ackAtMs ?? event.receivedAtMs,
    startedAtMs: current.startedAtMs,
    endedAtMs: current.endedAtMs,
    terminalReason: current.terminalReason,
  };
  if (incoming === 'RINGING') next.startedAtMs = event.receivedAtMs;
  if (isTerminalDeviceStatus(incoming)) {
    next.endedAtMs = event.receivedAtMs;
    next.terminalReason = event.reason ?? incoming;
  }
  return { changed: true, next, sessionEffect: 'NONE' };
}

/** Session status that a device terminal event implies, if any. */
export function sessionStatusForDeviceStatus(status: DeviceStatus): SessionStatus | null {
  if (status === 'STOPPED' || status === 'TIMED_OUT' || status === 'INTERRUPTED') return 'OPEN';
  if (status === 'REJECTED' || status === 'FAILED') return 'OPEN';
  return null;
}

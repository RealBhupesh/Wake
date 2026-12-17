import { LIMITS, Limits } from './config';
import { DeviceStatus, SessionStatus, isTerminalDeviceStatus } from './stateMachine';
import { WindowSpec, isWithinWindow, localDayKey, nextWindowOpenInstant, windowEndInstant } from './time';

export interface ReceiverPolicy {
  armed: boolean;
  policyRevision: number;
  allowedDays: number[];
  startMinute: number;
  endMinute: number;
  timezone: string;
  requireConfirmation: boolean;
  localRepeatEnabled: boolean;
  maxRingSeconds: number;
}

export interface DeviceSnapshot {
  enabled: boolean;
  registrationEpoch: number;
  ready: boolean;
  tokenValid: boolean;
}

export interface PairSnapshot {
  status: 'PENDING' | 'ACTIVE' | 'REVOKED';
  pairEpoch: number;
  receiverUid: string;
  controllerUid: string;
}

export interface AttemptSnapshot {
  id: string;
  deviceStatus: DeviceStatus;
  expiresAtMs: number;
  ringEndsAtMs: number;
}

export interface SessionSnapshot {
  id: string;
  status: SessionStatus;
  expiresAtMs: number;
  attemptCount: number;
  nextRetryAtMs: number | null;
  policyRevision: number;
  activeAttempt: AttemptSnapshot | null;
}

export interface DailyCounterSnapshot {
  dayKey: string;
  count: number;
}

export type TriggerDenialReason =
  | 'PAIR_PENDING'
  | 'PAIR_REVOKED'
  | 'REMOTE_DISABLED'
  | 'DEVICE_NOT_READY'
  | 'OUTSIDE_WINDOW'
  | 'COOLDOWN'
  | 'SESSION_LIMIT'
  | 'DAILY_LIMIT'
  | 'ALREADY_RINGING'
  | 'ALREADY_AWAKE'
  | 'POLICY_CHANGED';

export interface TriggerAllowance {
  allowed: true;
  mode: 'new-session' | 'new-attempt';
  sessionExpiresAtMs: number;
  attemptExpiresAtMs: number;
  ringSeconds: number;
  sequence: number;
}

export interface TriggerDenial {
  allowed: false;
  reason: TriggerDenialReason;
  nextRetryAtMs?: number;
  nextWindowOpenAtMs?: number;
}

export type TriggerDecision = TriggerAllowance | TriggerDenial;

export interface TriggerInput {
  nowMs: number;
  pair: PairSnapshot;
  policy: ReceiverPolicy;
  device: DeviceSnapshot;
  session: SessionSnapshot | null;
  daily: DailyCounterSnapshot | null;
  requestedRingSeconds?: number;
}

export function policyWindow(policy: ReceiverPolicy): WindowSpec {
  return {
    allowedDays: policy.allowedDays,
    startMinute: policy.startMinute,
    endMinute: policy.endMinute,
    timezone: policy.timezone,
  };
}

function clampRingSeconds(requested: number | undefined, policy: ReceiverPolicy, remainingMs: number, limits: Limits): number {
  const wanted = Math.floor(requested ?? policy.maxRingSeconds);
  const bounded = Math.min(wanted, limits.maxRingSeconds, policy.maxRingSeconds);
  const remainingSeconds = Math.floor(remainingMs / 1000);
  return Math.max(0, Math.min(bounded, remainingSeconds));
}

function deny(reason: TriggerDenialReason, extra: Partial<TriggerDenial> = {}): TriggerDenial {
  return { allowed: false, reason, ...extra };
}

/**
 * Pure eligibility decision. The caller owns persistence; this function owns
 * every rule about when a remote alarm may start.
 */
export function evaluateTrigger(input: TriggerInput, limits: Limits = LIMITS): TriggerDecision {
  const { nowMs, pair, policy, device, session, daily } = input;

  if (pair.status === 'PENDING') return deny('PAIR_PENDING');
  if (pair.status !== 'ACTIVE') return deny('PAIR_REVOKED');
  if (!policy.armed) return deny('REMOTE_DISABLED');
  if (!device.enabled || !device.ready || !device.tokenValid) return deny('DEVICE_NOT_READY');

  const window = policyWindow(policy);
  if (!isWithinWindow(nowMs, window)) {
    return deny('OUTSIDE_WINDOW', { nextWindowOpenAtMs: nextWindowOpenInstant(nowMs, window) });
  }
  const windowEnd = windowEndInstant(nowMs, window);

  const dayKey = localDayKey(nowMs, policy.timezone);
  const usedToday = daily && daily.dayKey === dayKey ? daily.count : 0;
  if (usedToday >= limits.dailyAttemptCap) return deny('DAILY_LIMIT');

  if (session) {
    if (session.status === 'AWAKE_CONFIRMED' && nowMs < session.expiresAtMs) {
      return deny('ALREADY_AWAKE');
    }
    if (session.status === 'OPEN' && nowMs < session.expiresAtMs) {
      if (session.policyRevision !== policy.policyRevision) {
        return deny('POLICY_CHANGED');
      }
      const active = session.activeAttempt;
      if (active && !isTerminalDeviceStatus(active.deviceStatus) && nowMs < Math.max(active.expiresAtMs, active.ringEndsAtMs)) {
        return deny('ALREADY_RINGING');
      }
      if (session.nextRetryAtMs !== null && nowMs < session.nextRetryAtMs) {
        return deny('COOLDOWN', { nextRetryAtMs: session.nextRetryAtMs });
      }
      if (session.attemptCount >= limits.maxAttemptsPerSession) {
        return deny('SESSION_LIMIT');
      }
      const sessionExpiresAtMs = Math.min(session.expiresAtMs, windowEnd);

      const ringSeconds = clampRingSeconds(input.requestedRingSeconds, policy, sessionExpiresAtMs - nowMs, limits);
      const attemptExpiresAtMs = Math.min(nowMs + limits.commandValidityMs, nowMs + ringSeconds * 1000);
      if (attemptExpiresAtMs <= nowMs || ringSeconds < 1) {
        return deny('OUTSIDE_WINDOW', { nextWindowOpenAtMs: nextWindowOpenInstant(nowMs, window) });
      }
      return {
        allowed: true,
        mode: 'new-attempt',
        sessionExpiresAtMs,
        attemptExpiresAtMs,
        ringSeconds,
        sequence: session.attemptCount + 1,
      };
    }
  }

  const sessionExpiresAtMs = Math.min(nowMs + limits.sessionMaxDurationMs, windowEnd);

  const ringSeconds = clampRingSeconds(input.requestedRingSeconds, policy, sessionExpiresAtMs - nowMs, limits);
  const attemptExpiresAtMs = Math.min(nowMs + limits.commandValidityMs, nowMs + ringSeconds * 1000);
  if (attemptExpiresAtMs <= nowMs || ringSeconds < 1) {
    return deny('OUTSIDE_WINDOW', { nextWindowOpenAtMs: nextWindowOpenInstant(nowMs, window) });
  }

  return {
    allowed: true,
    mode: 'new-session',
    sessionExpiresAtMs,
    attemptExpiresAtMs,
    ringSeconds,
    sequence: 1,
  };
}

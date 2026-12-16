import { describe, expect, it } from 'vitest';
import { LIMITS } from '../server/config';
import { TriggerInput, evaluateTrigger } from '../server/policy';
import { instantForLocalMinute } from '../server/time';
import { CONTROLLER_UID, INSIDE_WINDOW_MS, RECEIVER_UID } from './helpers';

function input(overrides: Partial<TriggerInput> = {}): TriggerInput {
  return {
    nowMs: INSIDE_WINDOW_MS,
    pair: { status: 'ACTIVE', pairEpoch: 3, receiverUid: RECEIVER_UID, controllerUid: CONTROLLER_UID },
    policy: {
      armed: true,
      policyRevision: 8,
      allowedDays: [0, 1, 2, 3, 4, 5, 6],
      startMinute: 330,
      endMinute: 420,
      timezone: 'Asia/Kolkata',
      requireConfirmation: false,
      localRepeatEnabled: false,
      maxRingSeconds: 90,
    },
    device: { enabled: true, registrationEpoch: 2, ready: true, tokenValid: true },
    session: null,
    daily: null,
    ...overrides,
  };
}

const openSession = (overrides: Record<string, unknown> = {}) => ({
  id: 'session-1',
  status: 'OPEN' as const,
  expiresAtMs: INSIDE_WINDOW_MS + 5 * 60_000,
  attemptCount: 1,
  nextRetryAtMs: null,
  policyRevision: 8,
  activeAttempt: null,
  ...overrides,
});

describe('evaluateTrigger', () => {
  it('allows a first attempt and computes bounded deadlines', () => {
    const decision = evaluateTrigger(input());
    expect(decision.allowed).toBe(true);
    if (!decision.allowed) return;
    expect(decision.mode).toBe('new-session');
    expect(decision.sequence).toBe(1);
    expect(decision.attemptExpiresAtMs).toBe(INSIDE_WINDOW_MS + LIMITS.commandValidityMs);
    expect(decision.sessionExpiresAtMs).toBe(INSIDE_WINDOW_MS + LIMITS.sessionMaxDurationMs);
    expect(decision.ringSeconds).toBe(90);
  });

  it('never rings past the end of the allowed window', () => {
    const late = instantForLocalMinute('Asia/Kolkata', 2026, 12, 17, 6 * 60 + 59) + 30_000;
    const decision = evaluateTrigger(input({ nowMs: late }));
    expect(decision.allowed).toBe(true);
    if (!decision.allowed) return;
    expect(decision.sessionExpiresAtMs).toBe(instantForLocalMinute('Asia/Kolkata', 2026, 12, 17, 420));
    expect(decision.ringSeconds).toBe(30);
  });

  it('accepts a shorter requested ring and clamps a longer one', () => {
    const short = evaluateTrigger(input({ requestedRingSeconds: 45 }));
    expect(short.allowed && short.ringSeconds).toBe(45);
    const long = evaluateTrigger(input({ requestedRingSeconds: 300 }));
    expect(long.allowed && long.ringSeconds).toBe(90);
  });

  it('refuses while the pairing is only pending', () => {
    const decision = evaluateTrigger(input({ pair: { ...input().pair, status: 'PENDING' } }));
    expect(decision).toMatchObject({ allowed: false, reason: 'PAIR_PENDING' });
  });

  it('refuses after the pairing is revoked', () => {
    const decision = evaluateTrigger(input({ pair: { ...input().pair, status: 'REVOKED' } }));
    expect(decision).toMatchObject({ allowed: false, reason: 'PAIR_REVOKED' });
  });

  it('refuses when the owner disarmed remote wake-ups', () => {
    const decision = evaluateTrigger(input({ policy: { ...input().policy, armed: false } }));
    expect(decision).toMatchObject({ allowed: false, reason: 'REMOTE_DISABLED' });
  });

  it('refuses when the device is not ready or the token is invalid', () => {
    expect(evaluateTrigger(input({ device: { ...input().device, ready: false } }))).toMatchObject({ allowed: false, reason: 'DEVICE_NOT_READY' });
    expect(evaluateTrigger(input({ device: { ...input().device, tokenValid: false } }))).toMatchObject({ allowed: false, reason: 'DEVICE_NOT_READY' });
    expect(evaluateTrigger(input({ device: { ...input().device, enabled: false } }))).toMatchObject({ allowed: false, reason: 'DEVICE_NOT_READY' });
  });

  it('reports the next opening time outside the window', () => {
    const outside = instantForLocalMinute('Asia/Kolkata', 2026, 12, 17, 3 * 60);
    const decision = evaluateTrigger(input({ nowMs: outside }));
    expect(decision.allowed).toBe(false);
    if (decision.allowed) return;
    expect(decision.reason).toBe('OUTSIDE_WINDOW');
    expect(decision.nextWindowOpenAtMs).toBe(instantForLocalMinute('Asia/Kolkata', 2026, 12, 17, 330));
  });

  it('refuses a second attempt while one is still ringing', () => {
    const decision = evaluateTrigger(
      input({
        session: openSession({
          activeAttempt: { id: 'attempt-1', deviceStatus: 'RINGING', expiresAtMs: INSIDE_WINDOW_MS + 30_000, ringEndsAtMs: INSIDE_WINDOW_MS + 90_000 },
        }),
      }),
    );
    expect(decision).toMatchObject({ allowed: false, reason: 'ALREADY_RINGING' });
  });

  it('enforces the retry cooldown and reports when it ends', () => {
    const decision = evaluateTrigger(input({ session: openSession({ nextRetryAtMs: INSIDE_WINDOW_MS + 12_000 }) }));
    expect(decision.allowed).toBe(false);
    if (decision.allowed) return;
    expect(decision.reason).toBe('COOLDOWN');
    expect(decision.nextRetryAtMs).toBe(INSIDE_WINDOW_MS + 12_000);
  });

  it('allows the next attempt once the cooldown has passed', () => {
    const decision = evaluateTrigger(
      input({
        session: openSession({
          attemptCount: 2,
          nextRetryAtMs: INSIDE_WINDOW_MS - 1,
          activeAttempt: { id: 'attempt-2', deviceStatus: 'STOPPED', expiresAtMs: INSIDE_WINDOW_MS - 10_000, ringEndsAtMs: INSIDE_WINDOW_MS - 5_000 },
        }),
      }),
    );
    expect(decision.allowed).toBe(true);
    if (!decision.allowed) return;
    expect(decision.mode).toBe('new-attempt');
    expect(decision.sequence).toBe(3);
  });

  it('enforces the per-session attempt cap', () => {
    const decision = evaluateTrigger(input({ session: openSession({ attemptCount: LIMITS.maxAttemptsPerSession }) }));
    expect(decision).toMatchObject({ allowed: false, reason: 'SESSION_LIMIT' });
  });

  it('blocks a new session once the receiver confirmed they are awake', () => {
    const decision = evaluateTrigger(input({ session: openSession({ status: 'AWAKE_CONFIRMED', attemptCount: 1 }) }));
    expect(decision).toMatchObject({ allowed: false, reason: 'ALREADY_AWAKE' });
  });

  it('starts a fresh session after the previous one expired', () => {
    const decision = evaluateTrigger(
      input({ session: openSession({ status: 'AWAKE_CONFIRMED', expiresAtMs: INSIDE_WINDOW_MS - 1 }) }),
    );
    expect(decision.allowed).toBe(true);
    if (!decision.allowed) return;
    expect(decision.mode).toBe('new-session');
  });

  it('refuses when the policy revision moved under the session', () => {
    const decision = evaluateTrigger(input({ session: openSession({ policyRevision: 7 }) }));
    expect(decision).toMatchObject({ allowed: false, reason: 'POLICY_CHANGED' });
  });

  it('enforces the daily cap for the receiver time zone day', () => {
    const blocked = evaluateTrigger(input({ daily: { dayKey: '2026-12-17', count: LIMITS.dailyAttemptCap } }));
    expect(blocked).toMatchObject({ allowed: false, reason: 'DAILY_LIMIT' });
    const fresh = evaluateTrigger(input({ daily: { dayKey: '2026-12-16', count: LIMITS.dailyAttemptCap } }));
    expect(fresh.allowed).toBe(true);
  });
});

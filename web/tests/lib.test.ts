import { describe, expect, it } from 'vitest';
import { newIdempotencyKey } from '../src/lib/idempotency';
import { sendGuard } from '../src/lib/offline';
import { describeSession, retryEligibility } from '../src/lib/status';
import { describeWindow, formatCountdown, formatClock } from '../src/lib/window';

const NOW = Date.UTC(2026, 11, 17, 0, 35, 0);

describe('status copy', () => {
  it('never claims delivery from push acceptance alone', () => {
    const view = describeSession({ sessionStatus: 'OPEN', dispatchStatus: 'FCM_ACCEPTED', deviceStatus: 'NO_ACK', nowMs: NOW, updatedAtMs: NOW });
    expect(view.label).toBe('Sent, waiting for the phone');
    expect(view.tone).toBe('pending');
  });

  it('reports ringing, stopped and awake distinctly', () => {
    expect(describeSession({ sessionStatus: 'OPEN', deviceStatus: 'RINGING', nowMs: NOW, updatedAtMs: NOW }).label).toBe('Alarm started ringing');
    expect(describeSession({ sessionStatus: 'OPEN', deviceStatus: 'STOPPED', nowMs: NOW }).label).toBe('Alarm stopped, not confirmed awake');
    expect(describeSession({ sessionStatus: 'AWAKE_CONFIRMED', nowMs: NOW, receiverName: 'Bhupesh' }).label).toBe('Bhupesh confirmed he is awake');
  });

  it('marks a stale ringing snapshot instead of promising sound', () => {
    const view = describeSession({ sessionStatus: 'OPEN', deviceStatus: 'RINGING', nowMs: NOW, updatedAtMs: NOW - 5 * 60_000 });
    expect(view.label).toBe('Last reported ringing');
    expect(view.stale).toBe(true);
  });

  it('explains a send failure and an expired command', () => {
    expect(describeSession({ sessionStatus: 'OPEN', dispatchStatus: 'SEND_FAILED', nowMs: NOW }).label).toBe('Not sent');
    expect(describeSession({ sessionStatus: 'OPEN', dispatchStatus: 'EXPIRED', nowMs: NOW }).label).toBe('No confirmation');
  });

  it('distinguishes delivery expiry from a bounded playback report', () => {
    const request = { sessionStatus: 'OPEN', dispatchStatus: 'FCM_ACCEPTED', nowMs: NOW, expiresAtMs: NOW - 1 };
    expect(describeSession(request).label).toBe('No confirmation');
    expect(describeSession({ ...request, deviceStatus: 'RINGING', ringEndsAtMs: NOW + 1 }).label).toBe('Alarm started ringing');
    expect(describeSession({ ...request, deviceStatus: 'RINGING', ringEndsAtMs: NOW }).label).toBe('Last reported ringing');
  });

  it('starts neutral with no session', () => {
    expect(describeSession({ nowMs: NOW }).label).toBe('No wake-up yet');
  });
});

describe('retry eligibility', () => {
  it('blocks retries after the receiver confirmed awake', () => {
    expect(retryEligibility({ nowMs: NOW, sessionStatus: 'AWAKE_CONFIRMED' }).canRetry).toBe(false);
  });

  it('counts down the cooldown', () => {
    const eligibility = retryEligibility({ nowMs: NOW, sessionStatus: 'OPEN', nextRetryAtMs: NOW + 12_000, attemptCount: 1, maxAttempts: 5 });
    expect(eligibility.canRetry).toBe(false);
    expect(eligibility.waitMs).toBe(12_000);
  });

  it('allows a retry once the cooldown passed and attempts remain', () => {
    expect(retryEligibility({ nowMs: NOW, sessionStatus: 'OPEN', nextRetryAtMs: NOW - 1, attemptCount: 2, maxAttempts: 5 }).canRetry).toBe(true);
  });

  it('allows a new window after confirmation but never bypasses daily limits or quiet hours', () => {
    const request = { nowMs: NOW, sessionStatus: 'AWAKE_CONFIRMED', sessionExpiresAtMs: NOW - 1 };
    expect(retryEligibility(request).canRetry).toBe(true);
    expect(retryEligibility({ ...request, attemptsLeftToday: 0 }).canRetry).toBe(false);
    expect(retryEligibility({ ...request, withinWindow: false }).canRetry).toBe(false);
  });

  it('blocks when disarmed, unready or out of attempts', () => {
    expect(retryEligibility({ nowMs: NOW, armed: false }).reason).toMatch(/turned off/);
    expect(retryEligibility({ nowMs: NOW, deviceReady: false }).reason).toMatch(/not ready/);
    expect(retryEligibility({ nowMs: NOW, attemptCount: 5, maxAttempts: 5 }).canRetry).toBe(false);
  });
});

describe('send guard', () => {
  it('refuses while offline', () => {
    expect(sendGuard({ online: false, inFlight: false, canRetry: true, retryReason: '' }).canSend).toBe(false);
  });
  it('refuses while a request is in flight', () => {
    expect(sendGuard({ online: true, inFlight: true, canRetry: true, retryReason: '' }).canSend).toBe(false);
  });
  it('allows a deliberate, eligible request', () => {
    expect(sendGuard({ online: true, inFlight: false, canRetry: true, retryReason: '' }).canSend).toBe(true);
  });
});

describe('idempotency keys', () => {
  it('generates distinct keys per action', () => {
    const keys = new Set(Array.from({ length: 200 }, () => newIdempotencyKey()));
    expect(keys.size).toBe(200);
  });
});

describe('window and time formatting', () => {
  it('describes the default window', () => {
    expect(describeWindow([0, 1, 2, 3, 4, 5, 6], 330, 420, 'Asia/Kolkata')).toBe('Every day, 05:30–07:00 (Asia/Kolkata)');
  });
  it('describes weekdays and weekends', () => {
    expect(describeWindow([1, 2, 3, 4, 5], 330, 420, 'Asia/Kolkata')).toMatch(/^Weekdays/);
    expect(describeWindow([0, 6], 330, 420, 'Asia/Kolkata')).toMatch(/^Weekends/);
  });
  it('formats a countdown', () => {
    expect(formatCountdown(12_000)).toBe('12s');
    expect(formatCountdown(65_000)).toBe('1m 05s');
  });
  it('formats a clock in the receiver zone', () => {
    expect(formatClock(NOW, 'Asia/Kolkata')).toBe('06:05');
    expect(formatClock(null, 'Asia/Kolkata')).toBe('—');
  });
});

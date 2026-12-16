import { describe, expect, it } from 'vitest';
import { dispatchAttempt, TxRunner } from '../server/dispatch';
import { commitTrigger } from '../server/sessions';
import { MemoryStore } from '../server/store';
import { DEVICE_ID, INSIDE_WINDOW_MS, RECEIVER_UID, baseStore, triggerRequest, FakeTransport } from './helpers';

const NOW = INSIDE_WINDOW_MS;

function runnerFor(store: MemoryStore): TxRunner {
  return { run: (work) => work(store) };
}

async function freshAttempt(overrides: Parameters<typeof baseStore>[0] = {}) {
  const store = baseStore(overrides);
  const trigger = await commitTrigger(store, triggerRequest('key-disp-0001'), NOW);
  return { store, trigger };
}

describe('dispatchAttempt', () => {
  it('sends the validated command and records FCM acceptance, not delivery', async () => {
    const { store, trigger } = await freshAttempt();
    const transport = new FakeTransport(['ok']);
    const outcome = await dispatchAttempt({ tx: runnerFor(store), transport, now: () => NOW }, trigger.attemptId);

    expect(outcome.status).toBe('FCM_ACCEPTED');
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]?.token).toBe('fcm-token-abc');
    expect(transport.calls[0]?.data.attemptId).toBe(trigger.attemptId);
    expect(transport.calls[0]?.ttl).toBe(30);

    const outbox = store.read(`dispatchOutbox/${trigger.attemptId}`) as Record<string, any>;
    expect(outbox.status).toBe('FCM_ACCEPTED');
    expect(outbox.leaseUntilMs).toBe(0);
    expect(outbox.sendAttempts).toBe(1);

    const attempt = store.read(`sessions/${trigger.sessionId}/attempts/${trigger.attemptId}`) as Record<string, any>;
    expect(attempt.dispatchStatus).toBe('FCM_ACCEPTED');
    expect(attempt.deviceStatus).toBe('NO_ACK');
  });

  it('does not send the same attempt twice', async () => {
    const { store, trigger } = await freshAttempt();
    const transport = new FakeTransport(['ok']);
    const deps = { tx: runnerFor(store), transport, now: () => NOW };
    await dispatchAttempt(deps, trigger.attemptId);
    const second = await dispatchAttempt(deps, trigger.attemptId);
    expect(second.status).toBe('SKIPPED');
    expect(second.reason).toBe('ALREADY_SENT');
    expect(transport.calls).toHaveLength(1);
  });

  it('never sends an expired command and marks it expired', async () => {
    const { store, trigger } = await freshAttempt();
    const transport = new FakeTransport(['ok']);
    const outcome = await dispatchAttempt({ tx: runnerFor(store), transport, now: () => NOW + 31_000 }, trigger.attemptId);

    expect(outcome).toMatchObject({ status: 'SKIPPED', reason: 'EXPIRED' });
    expect(transport.calls).toHaveLength(0);
    expect(store.read(`dispatchOutbox/${trigger.attemptId}`)).toMatchObject({ status: 'EXPIRED' });
    expect(store.read(`sessions/${trigger.sessionId}/attempts/${trigger.attemptId}`)).toMatchObject({ dispatchStatus: 'EXPIRED' });
  });

  it('re-checks arming immediately before sending', async () => {
    const { store, trigger } = await freshAttempt();
    store.set(`receivers/${RECEIVER_UID}`, { armed: false }, { merge: true });
    const transport = new FakeTransport(['ok']);
    const outcome = await dispatchAttempt({ tx: runnerFor(store), transport, now: () => NOW }, trigger.attemptId);
    expect(outcome).toMatchObject({ status: 'SKIPPED', reason: 'NOT_ELIGIBLE' });
    expect(transport.calls).toHaveLength(0);
  });

  it('re-checks the policy revision immediately before sending', async () => {
    const { store, trigger } = await freshAttempt();
    store.set(`receivers/${RECEIVER_UID}`, { policyRevision: 9 }, { merge: true });
    const transport = new FakeTransport(['ok']);
    const outcome = await dispatchAttempt({ tx: runnerFor(store), transport, now: () => NOW }, trigger.attemptId);
    expect(outcome).toMatchObject({ status: 'SKIPPED', reason: 'NOT_ELIGIBLE' });
  });

  it('retries a transient transport failure within the command lifetime', async () => {
    const { store, trigger } = await freshAttempt();
    const transport = new FakeTransport(['transient', 'ok']);
    const outcome = await dispatchAttempt(
      { tx: runnerFor(store), transport, now: () => NOW, sleep: async () => undefined },
      trigger.attemptId,
    );
    expect(outcome.status).toBe('FCM_ACCEPTED');
    expect(transport.calls).toHaveLength(2);
  });

  it('marks the device token invalid on a permanent transport failure', async () => {
    const { store, trigger } = await freshAttempt();
    const transport = new FakeTransport(['permanent']);
    const outcome = await dispatchAttempt(
      { tx: runnerFor(store), transport, now: () => NOW, sleep: async () => undefined },
      trigger.attemptId,
    );
    expect(outcome.status).toBe('SEND_FAILED');
    expect(store.read(`devices/${DEVICE_ID}`)).toMatchObject({ fcmTokenValid: false });
    expect(transport.calls).toHaveLength(1);
  });

  it('gives up after the bounded number of send attempts', async () => {
    const { store, trigger } = await freshAttempt();
    const transport = new FakeTransport(['transient']);
    const outcome = await dispatchAttempt(
      { tx: runnerFor(store), transport, now: () => NOW, sleep: async () => undefined },
      trigger.attemptId,
    );
    expect(outcome.status).toBe('SEND_FAILED');
    expect(transport.calls.length).toBeLessThanOrEqual(3);
  });

  it('respects a lease held by another worker', async () => {
    const { store, trigger } = await freshAttempt();
    store.set(`dispatchOutbox/${trigger.attemptId}`, { leaseUntilMs: NOW + 10_000 }, { merge: true });
    const transport = new FakeTransport(['ok']);
    const outcome = await dispatchAttempt(
      { tx: runnerFor(store), transport, now: () => NOW, sleep: async () => undefined },
      trigger.attemptId,
    );
    expect(outcome).toMatchObject({ status: 'SKIPPED', reason: 'LEASED' });
    expect(transport.calls).toHaveLength(0);
  });
});

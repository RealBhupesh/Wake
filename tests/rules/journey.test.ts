/**
 * Real Admin SDK transactions against the local emulator + HTTP action router.
 * Use synthetic validated identities and a transport spy, never real FCM.
 */
import { randomUUID } from 'node:crypto';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest } from '../../server/router';
import { LIMITS } from '../../server/config';
import { hmacDigest } from '../../server/codes';
import { fcmTransport } from '../../server/transport';

vi.mock('../../server/transport', () => ({ fcmTransport: { send: vi.fn(async () => 'fake-id') } }));

const origin = 'https://wake.example';
const secret = 'synthetic-test-hmac-only';
const app = initializeApp({ projectId: 'demo-wakemate' }, 'emulator-only');
const db = getFirestore(app);
db.settings({ host: '127.0.0.1:8081', ssl: false });
let owner = '';
let sender = '';
let deviceId = '';
let now = 0;

async function request(role: 'receiver' | 'controller', action: string, body = {}, expectedStatus = 200) {
  const response = await handleRequest({
    db, secret, now: () => now, allowedOrigins: [origin],
    verifyToken: async (uid) => ({ uid, role, approved: true }),
  }, {
    method: 'POST', contentType: 'application/json', body, origin, action,
    authorization: `Bearer ${role === 'receiver' ? owner : sender}`,
  });
  expect(response.status, JSON.stringify(response.body)).toBe(expectedStatus);
  expect(response.headers['Cache-Control']).toBe('no-store');
  const data = response.body as { result: Record<string, any>; error: { reason: string } };
  return expectedStatus === 200 ? data.result : data.error as Record<string, any>;
}

const phone = (name: string, data = {}, status = 200) => request('receiver', name, data, status);
const web = (name: string, data = {}, status = 200) => request('controller', name, data, status);
const readiness = (alarmVolumeAudible = true) => phone('reportReadiness', {
  deviceId, policyRevision: 1, appVersion: '1.0',
  readiness: { notifications: true, foregroundService: true, fullScreen: false, exactAlarm: false, alarmVolumeAudible },
});
const makePair = async () => {
  const { code } = await phone('createPairCode');
  const { pairId } = await web('redeemPairCode', { code });
  return { code, pairId };
};

beforeEach(async () => {
  vi.clearAllMocks();
  owner = randomUUID();
  sender = randomUUID();
  deviceId = randomUUID();
  now = Date.now();
  await db.doc(`members/${owner}`).set({ enabled: true, role: 'receiver', displayName: 'Owner' });
  await db.doc(`members/${sender}`).set({ enabled: true, role: 'controller', displayName: 'Friend' });
  await phone('registerDevice', { installationId: deviceId, fcmToken: 'fake-only-not-a-real-fcm-token', appVersion: '1.0', platform: 'android' });
});

afterAll(async () => {
  await deleteApp(app);
});

describe('private remote wake-up over the HTTP action contract', () => {
  it('commits invalid-code counters and enforces the cooldown before even a valid attempt', async () => {
    const { code } = await phone('createPairCode');
    for (let i = 0; i < LIMITS.inviteFailureLimit; i++) {
      expect(await web('redeemPairCode', { code: 'ABCDEFG0' }, 400)).toMatchObject({ reason: 'INVALID_INVITE' });
    }
    expect(await web('redeemPairCode', { code }, 429)).toMatchObject({ reason: 'RATE_LIMITED' });
    now += LIMITS.inviteCooldownMs + 1;
    expect(await web('redeemPairCode', { code }, 400)).toMatchObject({ reason: 'INVALID_INVITE' });
    expect((await db.doc(`invites/${hmacDigest(code, secret)}`).get()).data()?.status).toBe('EXPIRED');
  });

  it('requires approval and separate arming, deduplicates parallel taps, then reports actual Android events', async () => {
    const { code, pairId } = await makePair();
    await web('redeemPairCode', { code }, 400);
    expect(await web('getMyState')).toMatchObject({ pair: { pairId, status: 'PENDING' }, receiver: null, session: null });
    expect(await phone('getMyState')).toMatchObject({
      pair: { controllerDisplayName: 'Friend' }, receiver: { pendingPairId: pairId, device: { deviceId, registrationEpoch: 1 } },
    });
    const payload = { pairId, idempotencyKey: randomUUID() };
    expect(await web('triggerAlarm', payload, 409)).toMatchObject({ reason: 'PAIR_PENDING' });
    await phone('resolvePair', { pairId, decision: 'approve' });
    expect(await web('triggerAlarm', payload, 409)).toMatchObject({ reason: 'REMOTE_DISABLED' });
    expect((await readiness(false)).ready).toBe(false);
    expect((await readiness()).ready).toBe(true);
    // Pick a zone far from midnight, even when CI is just before UTC midnight.
    const timezone = new Date(now).getUTCHours() < 12 ? 'Asia/Kolkata' : 'America/Los_Angeles';
    await phone('setPolicy', { expectedRevision: 1, armed: true, timezone, startMinute: 0, endMinute: 0 });
    expect(await web('triggerAlarm', { ...payload, intentExpiresAtMs: now - 1 }, 409)).toMatchObject({ reason: 'PRECONDITION' });

    const [a, b] = await Promise.all([web('triggerAlarm', payload), web('triggerAlarm', payload)]);
    expect(a.attemptId).toBe(b.attemptId);
    expect(a.replayed).not.toBe(b.replayed);
    expect(fcmTransport.send).toHaveBeenCalledTimes(1);
    const state = await web('getMyState');
    expect(state.session.activeAttempt).toMatchObject({ dispatchStatus: 'FCM_ACCEPTED', deviceStatus: 'NO_ACK' });
    expect(state.receiver.device).not.toHaveProperty('deviceId');
    expect(state.receiver.device).not.toHaveProperty('fcmToken');
    expect(state.receiver.remainingAttemptsToday).toBe(9);
    const event = (eventType: string) => phone('ackEvent', {
      deviceId, eventType, attemptId: a.attemptId, sessionId: a.sessionId, eventId: randomUUID(), localOccurredAtMs: ++now,
    });
    for (const type of ['RECEIVED', 'RINGING', 'STOPPED']) {
      await event(type);
      expect((await web('getMyState')).session.activeAttempt.deviceStatus).toBe(type);
    }
    await event('AWAKE_CONFIRMED');
    now += LIMITS.sessionMaxDurationMs + 1;
    expect(await web('triggerAlarm', { pairId, idempotencyKey: randomUUID() }, 409)).toMatchObject({ reason: 'ALREADY_AWAKE' });
    await web('revokePair', { pairId });
    expect(await web('getMyState')).toMatchObject({ receiver: null, pair: null, session: null });
    await web('triggerAlarm', payload, 403);
    expect(fcmTransport.send).toHaveBeenCalledTimes(1);
  });

  it('invalidates an open invitation when the phone is unregistered', async () => {
    const { code } = await phone('createPairCode');
    await phone('unregisterDevice', { deviceId });
    await phone('createPairCode', {}, 409);
    await phone('registerDevice', {
      installationId: deviceId, fcmToken: 'fake-new-registration-token', platform: 'android', appVersion: '1.1',
    });
    expect(await web('redeemPairCode', { code }, 400)).toMatchObject({ reason: 'INVALID_INVITE' });
    expect((await phone('getMyState')).receiver.device.registrationEpoch).toBe(2);
  });

  it('isolates old, canceled, rejected and replacement pairings and devices', async () => {
    const { pairId } = await makePair();
    await phone('createPairCode', {}, 409);
    await web('revokePair', { pairId });
    const denied = await makePair();
    await phone('resolvePair', { pairId: denied.pairId, decision: 'reject' });
    const next = await makePair();
    await phone('resolvePair', { pairId: next.pairId, decision: 'approve' });
    await web('revokePair', { pairId });
    await web('revokePair', { pairId: denied.pairId });
    expect((await web('getMyState')).pair).toMatchObject({ pairId: next.pairId, status: 'ACTIVE' });
    const newDevice = randomUUID();
    await phone('registerDevice', {
      installationId: newDevice, fcmToken: 'new-synthetic-registration', confirmReplace: true, platform: 'android', appVersion: '1.1',
    });
    await phone('unregisterDevice', { deviceId }, 409);
    expect((await phone('getMyState')).receiver.device.deviceId).toBe(newDevice);
  });
});

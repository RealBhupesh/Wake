import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RulesTestEnvironment, assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

const RECEIVER = '11111111-1111-4111-8111-111111111111';
const CONTROLLER = '22222222-2222-4222-8222-222222222222';
const STRANGER = '33333333-3333-4333-8333-333333333333';
const PAIR_ID = '3c4d5e6f-3e6c-4d01-be30-2c3d4e5f6071';
const SESSION_ID = '6f1a3c9e-1c4a-4b8f-9c1e-0a1b2c3d4e5f';
const REVOKED_PAIR_ID = '7a8b9c0d-5a8e-4f23-9052-4e5f60718293';
const DEVICE_ID = '5e6f7081-4f7d-4e12-8f41-3d4e5f607182';

let env: RulesTestEnvironment;

describe('Firestore rules', () => {
  beforeEach(async () => {
    if (!env) {
      env = await initializeTestEnvironment({
        projectId: 'demo-wakemate',
        firestore: {
          rules: readFileSync(join(process.cwd(), 'firestore.rules'), 'utf8'),
          host: '127.0.0.1',
          port: 8081,
        },
      });
    }
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'pairViews', PAIR_ID), {
        pairId: PAIR_ID,
        status: 'ACTIVE',
        pairEpoch: 3,
        receiverUid: RECEIVER,
        controllerUid: CONTROLLER,
        receiverDisplayName: 'Bhupesh',
        controllerDisplayName: 'Aarav',
      });
      await setDoc(doc(db, 'pairViews', REVOKED_PAIR_ID), {
        pairId: REVOKED_PAIR_ID,
        status: 'REVOKED',
        pairEpoch: 4,
        receiverUid: RECEIVER,
        controllerUid: CONTROLLER,
        receiverDisplayName: 'Bhupesh',
        controllerDisplayName: 'Aarav',
      });
      await setDoc(doc(db, 'sessionViews', SESSION_ID), {
        sessionId: SESSION_ID,
        pairId: PAIR_ID,
        receiverUid: RECEIVER,
        controllerUid: CONTROLLER,
        status: 'OPEN',
        attemptCount: 1,
      });
      await setDoc(doc(db, 'devices', DEVICE_ID), {
        deviceId: DEVICE_ID,
        ownerUid: RECEIVER,
        fcmToken: 'server-only-token',
      });
      await setDoc(doc(db, 'receivers', RECEIVER), { armed: true, activeDeviceId: DEVICE_ID });
      await setDoc(doc(db, 'pairs', PAIR_ID), { pairId: PAIR_ID, receiverUid: RECEIVER, controllerUid: CONTROLLER });
      await setDoc(doc(db, 'sessions', SESSION_ID), { sessionId: SESSION_ID, receiverUid: RECEIVER });
      await setDoc(doc(db, 'members', RECEIVER), { role: 'receiver', enabled: true, displayName: 'Bhupesh' });
    });
  });

  afterAll(async () => {
    if (env) await env.cleanup();
  });

  const asReceiver = () => env.authenticatedContext(RECEIVER, { approved: true, role: 'receiver' }).firestore();
  const asController = () => env.authenticatedContext(CONTROLLER, { approved: true, role: 'controller' }).firestore();
  const asStranger = () => env.authenticatedContext(STRANGER, { approved: true, role: 'controller' }).firestore();
  const asUnapproved = () => env.authenticatedContext(STRANGER, { approved: false }).firestore();

  it('lets each participant read their pair and session views', async () => {
    await assertSucceeds(getDoc(doc(asReceiver(), 'pairViews', PAIR_ID)));
    await assertSucceeds(getDoc(doc(asController(), 'pairViews', PAIR_ID)));
    await assertSucceeds(getDoc(doc(asReceiver(), 'sessionViews', SESSION_ID)));
    await assertSucceeds(getDoc(doc(asController(), 'sessionViews', SESSION_ID)));
  });

  it('denies a third account, both direct gets and filtered lists', async () => {
    await assertFails(getDoc(doc(asStranger(), 'pairViews', PAIR_ID)));
    await assertFails(getDoc(doc(asStranger(), 'sessionViews', SESSION_ID)));
    // A query that would return the real document is denied ...
    await assertFails(
      getDocs(query(collection(asStranger(), 'pairViews'), where('controllerUid', '==', CONTROLLER))),
    );
    await assertFails(
      getDocs(query(collection(asStranger(), 'sessionViews'), where('receiverUid', '==', RECEIVER))),
    );
    // ... and a query that matches nothing simply returns nothing.
    const empty = await assertSucceeds(
      getDocs(query(collection(asStranger(), 'pairViews'), where('controllerUid', '==', STRANGER))),
    );
    expect(empty.size).toBe(0);
  });

  it('denies an unapproved account even with a valid token', async () => {
    await assertFails(getDoc(doc(asUnapproved(), 'pairViews', PAIR_ID)));
  });

  it('requires list queries to be constrained to the caller', async () => {
    await assertFails(getDocs(collection(asController(), 'pairViews')));
    await assertSucceeds(
      getDocs(query(collection(asController(), 'pairViews'), where('controllerUid', '==', CONTROLLER))),
    );
  });

  it('keeps device tokens and canonical state server-only', async () => {
    for (const build of [asReceiver, asController]) {
      const db = build();
      await assertFails(getDoc(doc(db, 'devices', DEVICE_ID)));
      await assertFails(getDoc(doc(db, 'receivers', RECEIVER)));
      await assertFails(getDoc(doc(db, 'pairs', PAIR_ID)));
      await assertFails(getDoc(doc(db, 'sessions', SESSION_ID)));
      await assertFails(getDoc(doc(db, 'sessions', SESSION_ID, 'attempts', 'attempt-1')));
      await assertFails(getDoc(doc(db, 'dispatchOutbox', 'attempt-1')));
      await assertFails(getDoc(doc(db, 'invites', 'digest')));
    }
  });

  it('denies every client write, even to the caller own view', async () => {
    const db = asReceiver();
    await assertFails(setDoc(doc(db, 'pairViews', PAIR_ID), { status: 'ACTIVE' }));
    await assertFails(setDoc(doc(db, 'sessionViews', SESSION_ID), { status: 'AWAKE_CONFIRMED' }));
    await assertFails(setDoc(doc(db, 'receivers', RECEIVER), { armed: false }));
    await assertFails(setDoc(doc(db, 'devices', DEVICE_ID), { fcmToken: 'attacker' }));
  });

  it('lets a member read only their own membership record', async () => {
    await assertSucceeds(getDoc(doc(asReceiver(), 'members', RECEIVER)));
    await assertFails(getDoc(doc(asController(), 'members', RECEIVER)));
  });

  it('still exposes the revoked view to the participants and nothing more', async () => {
    await assertSucceeds(getDoc(doc(asController(), 'pairViews', REVOKED_PAIR_ID)));
    await assertFails(getDoc(doc(asController(), 'receivers', RECEIVER)));
    await assertFails(setDoc(doc(asController(), 'pairViews', REVOKED_PAIR_ID), { status: 'ACTIVE' }));
  });
});

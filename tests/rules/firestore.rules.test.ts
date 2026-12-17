import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RulesTestEnvironment, assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { afterAll, beforeEach, describe, it } from 'vitest';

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
      await setDoc(doc(db, 'receivers', RECEIVER), { armed: true, activeDeviceId: DEVICE_ID, activePairId: PAIR_ID });
      await setDoc(doc(db, 'pairs', PAIR_ID), { pairId: PAIR_ID, status: 'ACTIVE', receiverUid: RECEIVER, controllerUid: CONTROLLER });
      await setDoc(doc(db, 'pairs', REVOKED_PAIR_ID), {
        pairId: REVOKED_PAIR_ID, status: 'REVOKED', receiverUid: RECEIVER, controllerUid: CONTROLLER,
      });
      await setDoc(doc(db, 'sessions', SESSION_ID), { sessionId: SESSION_ID, receiverUid: RECEIVER });
      await setDoc(doc(db, 'members', RECEIVER), { role: 'receiver', enabled: true, displayName: 'Bhupesh' });
      await setDoc(doc(db, 'members', CONTROLLER), { role: 'controller', enabled: true, activePairId: PAIR_ID });
      await setDoc(doc(db, 'members', STRANGER), { role: 'controller', enabled: true });
    });
  });

  afterAll(async () => {
    if (env) await env.cleanup();
  });

  const asReceiver = () => env.authenticatedContext(RECEIVER, { approved: true, role: 'receiver' }).firestore();
  const asController = () => env.authenticatedContext(CONTROLLER, { approved: true, role: 'controller' }).firestore();
  const asStranger = () => env.authenticatedContext(STRANGER, { approved: true, role: 'controller' }).firestore();
  const asUnapproved = () => env.authenticatedContext(CONTROLLER, { approved: false, role: 'controller' }).firestore();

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
    await assertFails(
      getDocs(query(collection(asStranger(), 'pairViews'), where('controllerUid', '==', STRANGER))),
    );
  });

  it('requires approval and a matching role even for the correct UID', async () => {
    await assertFails(getDoc(doc(asUnapproved(), 'pairViews', PAIR_ID)));
    await assertFails(getDoc(doc(asUnapproved(), 'members', CONTROLLER)));
    const wrongRole = env.authenticatedContext(CONTROLLER, { approved: true, role: 'receiver' }).firestore();
    await assertFails(getDoc(doc(wrongRole, 'sessionViews', SESSION_ID)));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'pairViews', PAIR_ID)));
  });

  it('requires a single document ID even for the correct participant', async () => {
    await assertFails(getDocs(collection(asController(), 'pairViews')));
    await assertFails(
      getDocs(query(collection(asController(), 'pairViews'), where('controllerUid', '==', CONTROLLER))),
    );
    await assertFails(getDocs(query(collection(asReceiver(), 'sessionViews'), where('receiverUid', '==', RECEIVER))));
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

  it('denies revoked pair views, even when the participant IDs are unchanged', async () => {
    await assertFails(getDoc(doc(asController(), 'pairViews', REVOKED_PAIR_ID)));
    await assertFails(getDoc(doc(asController(), 'receivers', RECEIVER)));
    await assertFails(setDoc(doc(asController(), 'pairViews', REVOKED_PAIR_ID), { status: 'ACTIVE' }));
  });

  it('permits a pending pair read but no session until the receiver approves', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'receivers', RECEIVER), { activePairId: null, pendingPairId: PAIR_ID });
      await setDoc(doc(db, 'pairs', PAIR_ID), { status: 'PENDING' }, { merge: true });
      await setDoc(doc(db, 'pairViews', PAIR_ID), { status: 'PENDING' }, { merge: true });
    });
    for (const build of [asController, asReceiver]) {
      const db = build();
      await assertSucceeds(getDoc(doc(db, 'pairViews', PAIR_ID)));
      await assertFails(getDoc(doc(db, 'sessionViews', SESSION_ID)));
    }
  });

  it.each([CONTROLLER, RECEIVER])('honors a membership disable without a token refresh (%s)', async (uid) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'members', uid), { enabled: false }, { merge: true });
    });
    const disabled = uid === RECEIVER ? asReceiver() : asController();
    await assertFails(getDoc(doc(disabled, 'members', uid)));
    await assertFails(getDoc(doc(asController(), 'pairViews', PAIR_ID)));
    await assertFails(getDoc(doc(asReceiver(), 'sessionViews', SESSION_ID)));
  });

  it.each([
    ['members', CONTROLLER, { activePairId: null }],
    ['receivers', RECEIVER, { activePairId: null }],
    ['pairs', PAIR_ID, { status: 'REVOKED' }],
  ] as const)('drops access when canonical %s changes before the old view', async (path, id, patch) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), path, id), patch, { merge: true });
    });
    await assertFails(getDoc(doc(asController(), 'pairViews', PAIR_ID)));
    await assertFails(getDoc(doc(asController(), 'sessionViews', SESSION_ID)));
  });
});

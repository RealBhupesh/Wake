import type { Firestore } from 'firebase-admin/firestore';
import { LIMITS, Limits, PATHS } from './config';
import { generatePairCode, hmacDigest, isValidCodeShape, newId, normalizeCode } from './codes';
import { fail } from './errors';
import { CounterDoc, consumeFailure, isBlocked } from './rateLimit';
import { Member } from './auth';
import { sessionViewFromAttempt } from './sessions';
import { DocData, TxStore, asNumber, asString, withTransaction } from './store';

export interface CreatePairCodeResult {
  code: string;
  expiresAtMs: number;
}

export interface RedeemResult {
  pairId: string;
  status: string;
  receiverDisplayName: string;
  alreadyPaired: boolean;
}

export interface PairSummary {
  pairId: string;
  status: string;
  pairEpoch: number;
}

function pairViewData(pair: DocData): DocData {
  const names = (pair.trustedDisplayNames ?? {}) as DocData;
  return {
    pairId: pair.pairId,
    status: pair.status,
    pairEpoch: pair.pairEpoch,
    receiverUid: pair.receiverUid,
    controllerUid: pair.controllerUid,
    receiverDisplayName: asString(names.receiver, 'Receiver'),
    controllerDisplayName: asString(names.controller, 'Friend'),
    createdAtMs: pair.createdAtMs ?? null,
    approvedAtMs: pair.approvedAtMs ?? null,
    revokedAtMs: pair.revokedAtMs ?? null,
    liveSessionId: pair.liveSessionId ?? null,
    updatedAtMs: pair.updatedAtMs ?? null,
  };
}

async function hasRegisteredPhone(store: TxStore, receiverUid: string, owner: DocData): Promise<boolean> {
  const deviceId = asString(owner.activeDeviceId);
  const device = deviceId ? await store.get(`${PATHS.devices}/${deviceId}`) : null;
  return device?.enabled === true && device.ownerUid === receiverUid;
}

/** Owner-side invite creation. The plaintext code is returned once and never stored. */
export async function createPairCode(
  db: Firestore,
  receiver: Member,
  nowMs: number,
  secret: string,
  limits: Limits = LIMITS,
): Promise<CreatePairCodeResult> {
  const code = generatePairCode();
  const digest = hmacDigest(code, secret);
  const expiresAtMs = nowMs + limits.inviteTtlMs;

  await withTransaction(db, async (store: TxStore) => {
    const receiverDoc = await store.get(`${PATHS.receivers}/${receiver.uid}`);
    if (!receiverDoc || !await hasRegisteredPhone(store, receiver.uid, receiverDoc)) {
      fail('PRECONDITION', 'Register your phone first.');
    }
    if (receiverDoc.activePairId || receiverDoc.pendingPairId) {
      fail('PRECONDITION', 'Resolve or remove the current pairing before creating another code.');
    }
    if (await store.get(`${PATHS.invites}/${digest}`)) {
      fail('TEMPORARILY_UNAVAILABLE', 'Generate another code.');
    }
    const previous = asString(receiverDoc.activeInviteDigest);
    if (previous) {
      const previousInvite = await store.get(`${PATHS.invites}/${previous}`);
      if (previousInvite && asString(previousInvite.status) === 'OPEN') {
        store.set(`${PATHS.invites}/${previous}`, { status: 'SUPERSEDED', updatedAtMs: nowMs }, { merge: true });
      }
    }
    store.set(`${PATHS.invites}/${digest}`, {
      digest,
      receiverUid: receiver.uid,
      status: 'OPEN',
      createdAtMs: nowMs,
      expiresAtMs,
      consumedBy: null,
      consumedAtMs: null,
    });
    store.set(`${PATHS.receivers}/${receiver.uid}`, {
      activeInviteDigest: digest,
      updatedAtMs: nowMs,
    }, { merge: true });
  });

  return { code, expiresAtMs };
}

/** Controller-side redemption. Expiry, single use and failure rate limits are atomic. */
export async function redeemPairCode(
  db: Firestore,
  controller: Member,
  rawCode: string,
  nowMs: number,
  secret: string,
  limits: Limits = LIMITS,
): Promise<RedeemResult> {
  const limitPath = `${PATHS.rateLimits}/invite:${controller.uid}`;

  // A thrown transaction rolls back its writes, including the failure
  // counter. Commit invalid attempts and only then return the generic error.
  const result = await withTransaction(db, async (store: TxStore) => {
    const bucket = await store.get(limitPath);
    if (isBlocked(bucket as CounterDoc | null, nowMs)) {
      fail('RATE_LIMITED', undefined, { nextRetryAtMs: asNumber(bucket?.cooldownUntilMs) });
    }

    const recordFailure = (): null => {
      const consumption = consumeFailure(
        bucket as CounterDoc | null,
        nowMs,
        limits.inviteFailureLimit,
        limits.inviteFailureWindowMs,
        limits.inviteCooldownMs,
      );
      store.set(limitPath, consumption.next as unknown as DocData);
      return null;
    };

    const normalized = normalizeCode(rawCode);
    if (!isValidCodeShape(normalized)) {
      return recordFailure();
    }

    const digest = hmacDigest(normalized, secret);
    const invite = await store.get(`${PATHS.invites}/${digest}`);
    if (!invite) {
      return recordFailure();
    }
    if (asString(invite.status) !== 'OPEN') {
      return recordFailure();
    }
    if (asNumber(invite.expiresAtMs) <= nowMs) {
      store.set(`${PATHS.invites}/${digest}`, { status: 'EXPIRED', updatedAtMs: nowMs }, { merge: true });
      return recordFailure();
    }

    const receiverUid = asString(invite.receiverUid);
    if (!receiverUid || receiverUid === controller.uid) {
      return recordFailure();
    }

    const receiverDoc = await store.get(`${PATHS.receivers}/${receiverUid}`);
    const account = await store.get(`${PATHS.members}/${receiverUid}`);
    if (!receiverDoc || account?.enabled !== true || account.role !== 'receiver' ||
        !await hasRegisteredPhone(store, receiverUid, receiverDoc) || receiverDoc.activeInviteDigest !== digest ||
        receiverDoc.activePairId || receiverDoc.pendingPairId) {
      return recordFailure();
    }
    const sender = await store.get(`${PATHS.members}/${controller.uid}`);
    if (!sender || sender.activePairId) {
      fail('PRECONDITION', 'Remove your existing pairing before connecting to another phone.');
    }

    const pairId = newId();
    const pair: DocData = {
      pairId,
      receiverUid,
      controllerUid: controller.uid,
      trustedDisplayNames: {
        receiver: asString(receiverDoc.displayName, 'Receiver'),
        controller: controller.displayName,
      },
      status: 'PENDING',
      pairEpoch: 1,
      createdAtMs: nowMs,
      approvedAtMs: null,
      revokedAtMs: null,
      liveSessionId: null,
      updatedAtMs: nowMs,
    };

    store.set(`${PATHS.invites}/${digest}`, {
      status: 'CONSUMED',
      consumedBy: controller.uid,
      consumedAtMs: nowMs,
      updatedAtMs: nowMs,
    }, { merge: true });
    store.set(`${PATHS.pairs}/${pairId}`, pair);
    store.set(`${PATHS.pairViews}/${pairId}`, pairViewData(pair));
    store.set(`${PATHS.receivers}/${receiverUid}`, {
      pendingPairId: pairId,
      activeInviteDigest: null,
      updatedAtMs: nowMs,
    }, { merge: true });
    store.set(`${PATHS.members}/${controller.uid}`, { activePairId: pairId, updatedAtMs: nowMs }, { merge: true });

    return {
      pairId,
      status: 'PENDING',
      receiverDisplayName: asString(receiverDoc.displayName, 'Receiver'),
      alreadyPaired: false,
    };
  });
  if (!result) fail('INVALID_INVITE');
  return result;
}

/** Receiver approval or rejection of a pending pairing. */
export async function resolvePair(
  db: Firestore,
  receiver: Member,
  pairId: string,
  decision: 'approve' | 'reject',
  nowMs: number,
): Promise<PairSummary> {
  return withTransaction(db, async (store: TxStore) => {
    const pair = await store.get(`${PATHS.pairs}/${pairId}`);
    if (!pair || asString(pair.receiverUid) !== receiver.uid) fail('NOT_FOUND');
    if (asString(pair.status) !== 'PENDING') fail('PRECONDITION', 'That pairing is not pending.');
    const owner = await store.get(`${PATHS.receivers}/${receiver.uid}`);
    const sender = await store.get(`${PATHS.members}/${asString(pair.controllerUid)}`);
    if (owner?.pendingPairId !== pairId || sender?.activePairId !== pairId || owner.activePairId) {
      fail('PRECONDITION', 'This pairing request is no longer current.');
    }
    if (decision === 'reject') {
      const rejected: DocData = {
        ...pair,
        status: 'REJECTED',
        revokedAtMs: nowMs,
        pairEpoch: asNumber(pair.pairEpoch) + 1,
        updatedAtMs: nowMs,
      };
      store.set(`${PATHS.pairs}/${pairId}`, rejected);
      store.set(`${PATHS.pairViews}/${pairId}`, pairViewData(rejected));
      store.set(`${PATHS.receivers}/${receiver.uid}`, { pendingPairId: null, updatedAtMs: nowMs }, { merge: true });
      store.set(`${PATHS.members}/${asString(pair.controllerUid)}`, { activePairId: null, updatedAtMs: nowMs }, { merge: true });
      return { pairId, status: 'REJECTED', pairEpoch: asNumber(pair.pairEpoch) + 1 };
    }

    if (!await hasRegisteredPhone(store, receiver.uid, owner)) fail('DEVICE_NOT_READY');
    if (sender.enabled !== true || sender.role !== 'controller') fail('UNAPPROVED');
    const approved: DocData = {
      ...pair,
      status: 'ACTIVE',
      approvedAtMs: nowMs,
      pairEpoch: asNumber(pair.pairEpoch) + 1,
      updatedAtMs: nowMs,
    };
    store.set(`${PATHS.pairs}/${pairId}`, approved);
    store.set(`${PATHS.pairViews}/${pairId}`, pairViewData(approved));
    store.set(`${PATHS.receivers}/${receiver.uid}`, {
      activePairId: pairId,
      activeSessionId: null,
      pendingPairId: null,
      armed: false,
      updatedAtMs: nowMs,
    }, { merge: true });
    store.set(`${PATHS.members}/${asString(pair.controllerUid)}`, { activePairId: pairId, updatedAtMs: nowMs }, { merge: true });
    return { pairId, status: 'ACTIVE', pairEpoch: asNumber(pair.pairEpoch) + 1 };
  });
}

/** Either participant can revoke. The device clears local authority first. */
export async function revokePair(
  db: Firestore,
  actor: Member,
  pairId: string,
  nowMs: number,
): Promise<PairSummary> {
  return withTransaction(db, async (store: TxStore) => {
    const pair = await store.get(`${PATHS.pairs}/${pairId}`);
    if (!pair) fail('NOT_FOUND');
    const isReceiver = asString(pair.receiverUid) === actor.uid;
    const isController = asString(pair.controllerUid) === actor.uid;
    if (!isReceiver && !isController) fail('PAIR_REVOKED');

    const receiverUid = asString(pair.receiverUid);
    const controllerUid = asString(pair.controllerUid);
    if (pair.status !== 'ACTIVE' && pair.status !== 'PENDING') {
      return { pairId, status: asString(pair.status), pairEpoch: asNumber(pair.pairEpoch) };
    }
    const ownerPath = `${PATHS.receivers}/${receiverUid}`;
    const senderPath = `${PATHS.members}/${controllerUid}`;
    const owner = await store.get(ownerPath);
    const sender = await store.get(senderPath);
    const current = owner?.activePairId === pairId;
    const sessionId = current ? asString(owner?.activeSessionId) : '';
    if (sessionId) {
      const session = await store.get(`${PATHS.sessions}/${sessionId}`);
      if (session?.pairId === pairId && session.status === 'OPEN') {
        const canceled = {
          ...session, status: 'CANCELED', terminalReason: 'PAIR_REVOKED',
          nextRetryAtMs: null, updatedAtMs: nowMs,
        };
        store.set(`${PATHS.sessions}/${sessionId}`, canceled);
        store.set(`${PATHS.sessionViews}/${sessionId}`, sessionViewFromAttempt(canceled, null));
      }
    }

    const pairEpoch = asNumber(pair.pairEpoch) + 1;
    const revoked = {
      ...pair, status: 'REVOKED', pairEpoch, liveSessionId: null, revokedAtMs: nowMs, updatedAtMs: nowMs,
    };
    store.set(`${PATHS.pairs}/${pairId}`, revoked);
    store.set(`${PATHS.pairViews}/${pairId}`, pairViewData(revoked));
    if (current) {
      store.set(ownerPath, {
        armed: false, activePairId: null, activeSessionId: null,
        policyRevision: asNumber(owner?.policyRevision, 1) + 1, updatedAtMs: nowMs,
      }, { merge: true });
    }
    if (owner?.pendingPairId === pairId) {
      store.set(ownerPath, { pendingPairId: null, updatedAtMs: nowMs }, { merge: true });
    }
    if (sender?.activePairId === pairId) {
      store.set(senderPath, { activePairId: null, updatedAtMs: nowMs }, { merge: true });
    }
    return { pairId, status: 'REVOKED', pairEpoch };
  });
}

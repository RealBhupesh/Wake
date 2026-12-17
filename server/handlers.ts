import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { commitAck } from './acknowledgments';
import { Member, MemberRole } from './auth';
import { LIMITS, PATHS } from './config';
import { registerDevice, unregisterDevice } from './devices';
import { dispatchAttempt, firestoreRunner } from './dispatch';
import { fail } from './errors';
import { createPairCode, redeemPairCode, resolvePair, revokePair } from './pairing';
import { setPolicy } from './policies';
import { commitTrigger } from './sessions';
import { getMyState } from './state';
import { DocData, TxStore, asBool, asNumber, asString, withTransaction } from './store';
import { fcmTransport } from './transport';
import * as validation from './validation';
import { parsePayload } from './validation';

export interface HandlerContext {
  db: Firestore;
  member: Member;
  nowMs: number;
  /** Invite HMAC key. Server-only secret from the environment. */
  secret: string;
}

export interface ActionDefinition {
  roles: MemberRole[];
  schema: z.ZodTypeAny;
  run: (ctx: HandlerContext, payload: any) => Promise<unknown>;
}

async function reportReadiness(
  ctx: HandlerContext,
  payload: {
    deviceId: string;
    policyRevision: number;
    appVersion: string;
    readiness: {
      notifications: boolean;
      foregroundService: boolean;
      fullScreen: boolean;
      exactAlarm: boolean;
      dndAllowsAlarms?: boolean;
      alarmVolumeAudible?: boolean;
    };
  },
): Promise<unknown> {
  return withTransaction(ctx.db, async (store: TxStore) => {
    const receiverDoc = await store.get(`${PATHS.receivers}/${ctx.member.uid}`);
    if (!receiverDoc) fail('PRECONDITION', 'This receiver is not provisioned.');
    if (asString(receiverDoc.activeDeviceId) !== payload.deviceId) {
      fail('PRECONDITION', 'That device is not the active installation.');
    }
    const device = await store.get(`${PATHS.devices}/${payload.deviceId}`);
    if (!device || !asBool(device.enabled) || asString(device.ownerUid) !== ctx.member.uid) fail('NOT_FOUND');

    const ready =
      payload.readiness.notifications &&
      payload.readiness.foregroundService &&
      // Full-screen alerts are optional: the notification has a local Stop
      // action. Exact alarms are for the separately armed fallback only.
      payload.readiness.dndAllowsAlarms !== false &&
      payload.readiness.alarmVolumeAudible !== false;

    const readiness: DocData = { ...payload.readiness, ready };
    store.set(`${PATHS.devices}/${payload.deviceId}`, {
      readiness,
      appVersion: payload.appVersion,
      lastContactAtMs: ctx.nowMs,
      updatedAtMs: ctx.nowMs,
    }, { merge: true });

    // A stale policy revision means the phone is out of date and must resync.
    const policyRevision = asNumber(receiverDoc.policyRevision, 1);
    return {
      deviceId: payload.deviceId,
      ready,
      readiness,
      policyRevision,
      stalePolicy: payload.policyRevision !== policyRevision,
      armed: asBool(receiverDoc.armed),
    };
  });
}

async function triggerAlarm(
  ctx: HandlerContext,
  payload: { pairId: string; idempotencyKey: string; requestedRingSeconds?: number; intentExpiresAtMs?: number },
): Promise<unknown> {
  if (payload.intentExpiresAtMs !== undefined &&
      (ctx.nowMs >= payload.intentExpiresAtMs || payload.intentExpiresAtMs > ctx.nowMs + LIMITS.commandValidityMs)) {
    fail('PRECONDITION', 'This wake-up request expired. Refresh before trying again.');
  }
  const result = await withTransaction(ctx.db, (store) =>
    commitTrigger(store, {
      controllerUid: ctx.member.uid,
      pairId: payload.pairId,
      idempotencyKey: payload.idempotencyKey,
      requestedRingSeconds: payload.requestedRingSeconds,
    }, ctx.nowMs),
  );

  // Stage B runs after the commit. A failure here is reported honestly and is
  // retried by the reconcile endpoint while the command is still valid.
  let dispatch: { status: string; messageId?: string; reason?: string; errorCode?: string } = { status: 'PENDING' };
  try {
    const outcome = await dispatchAttempt(
      { tx: firestoreRunner(ctx.db), transport: fcmTransport, now: () => Date.now() },
      result.attemptId,
    );
    dispatch = { status: outcome.status, messageId: outcome.messageId, reason: outcome.reason, errorCode: outcome.errorCode };
  } catch {
    dispatch = { status: 'UNKNOWN', reason: 'dispatch_error' };
  }

  return { ...result, dispatch };
}

export const ACTIONS: Record<string, ActionDefinition> = {
  registerDevice: {
    roles: ['receiver'],
    schema: validation.registerDeviceSchema,
    run: (ctx, payload) => registerDevice(ctx.db, ctx.member, payload, ctx.nowMs),
  },
  createPairCode: {
    roles: ['receiver'],
    schema: validation.createPairCodeSchema,
    run: (ctx) => createPairCode(ctx.db, ctx.member, ctx.nowMs, ctx.secret),
  },
  redeemPairCode: {
    roles: ['controller'],
    schema: validation.redeemPairCodeSchema,
    run: (ctx, payload) => redeemPairCode(ctx.db, ctx.member, payload.code, ctx.nowMs, ctx.secret),
  },
  resolvePair: {
    roles: ['receiver'],
    schema: validation.resolvePairSchema,
    run: (ctx, payload) => resolvePair(ctx.db, ctx.member, payload.pairId, payload.decision, ctx.nowMs),
  },
  revokePair: {
    roles: ['receiver', 'controller'],
    schema: validation.revokePairSchema,
    run: (ctx, payload) => revokePair(ctx.db, ctx.member, payload.pairId, ctx.nowMs),
  },
  getMyState: {
    roles: ['receiver', 'controller'],
    schema: validation.emptySchema,
    run: (ctx) => getMyState(ctx.db, ctx.member, ctx.nowMs),
  },
  setPolicy: {
    roles: ['receiver'],
    schema: validation.setPolicySchema,
    run: (ctx, payload) => setPolicy(ctx.db, ctx.member, payload, ctx.nowMs),
  },
  reportReadiness: {
    roles: ['receiver'],
    schema: validation.reportReadinessSchema,
    run: reportReadiness,
  },
  triggerAlarm: {
    roles: ['controller'],
    schema: validation.triggerAlarmSchema,
    run: triggerAlarm,
  },
  ackEvent: {
    roles: ['receiver'],
    schema: validation.ackEventSchema,
    run: (ctx, payload) =>
      withTransaction(ctx.db, (store) =>
        commitAck(store, {
          receiverUid: ctx.member.uid,
          deviceId: payload.deviceId,
          sessionId: payload.sessionId,
          attemptId: payload.attemptId,
          eventId: payload.eventId,
          eventType: payload.eventType,
          localOccurredAtMs: payload.localOccurredAtMs,
          reason: payload.reason,
          appVersion: payload.appVersion,
        }, ctx.nowMs),
      ),
  },
  unregisterDevice: {
    roles: ['receiver'],
    schema: validation.unregisterDeviceSchema,
    run: (ctx, payload) => unregisterDevice(ctx.db, ctx.member, payload.deviceId, ctx.nowMs),
  },
};

export function actionNames(): string[] {
  return Object.keys(ACTIONS).sort();
}

/** Role check, then schema validation, then the handler. */
export async function runAction(name: string, ctx: HandlerContext, payload: unknown): Promise<unknown> {
  const action = ACTIONS[name];
  if (!action) fail('NOT_FOUND', 'Unknown action.');
  if (!action.roles.includes(ctx.member.role)) fail('UNAPPROVED');
  const parsed = parsePayload(action.schema, payload);
  return action.run(ctx, parsed);
}

export const SERVER_LIMITS = LIMITS;

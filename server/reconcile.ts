import type { Firestore } from 'firebase-admin/firestore';
import { PATHS } from './config';
import { DispatchDeps, dispatchAttempt } from './dispatch';
import { DocData, asNumber } from './store';

export interface ReconcileDeps {
  db: Firestore;
  dispatch: DispatchDeps;
}

export interface ReconcileResult {
  examined: number;
  dispatched: number;
  expired: number;
  skipped: number;
  results: Array<{ attemptId: string; status: string; reason?: string }>;
}

const OPEN_STATUSES = ['REQUESTED', 'QUEUED', 'SEND_FAILED'];

/**
 * Safety net for outbox rows whose inline dispatch never finished (a crashed
 * invocation). Only unexpired rows are retried; anything past its command
 * expiry is marked EXPIRED and never sent late.
 */
export async function reconcileOutbox(deps: ReconcileDeps, limit = 20): Promise<ReconcileResult> {
  const nowMs = deps.dispatch.now();
  const collection = deps.db.collection(PATHS.dispatchOutbox);

  const pending = await collection
    .where('status', 'in', OPEN_STATUSES)
    .where('expiresAtMs', '>', nowMs)
    .limit(limit)
    .get();

  const stale = await collection
    .where('status', 'in', OPEN_STATUSES)
    .where('expiresAtMs', '<=', nowMs)
    .limit(limit)
    .get();

  let expired = 0;
  for (const doc of stale.docs) {
    const data = doc.data() as DocData;
    const attemptId = String(data.attemptId ?? doc.id);
    const sessionId = String(data.sessionId ?? '');
    await doc.ref.set({ status: 'EXPIRED', leaseUntilMs: 0, updatedAtMs: nowMs }, { merge: true });
    if (sessionId) {
      await deps.db
        .doc(`${PATHS.sessions}/${sessionId}/${PATHS.attempts}/${attemptId}`)
        .set({ dispatchStatus: 'EXPIRED', updatedAtMs: nowMs }, { merge: true });
    }
    expired += 1;
  }

  const results: ReconcileResult['results'] = [];
  let dispatched = 0;
  let skipped = 0;

  for (const doc of pending.docs) {
    const data = doc.data() as DocData;
    const attemptId = String(data.attemptId ?? doc.id);
    if (asNumber(data.leaseUntilMs) > nowMs) {
      skipped += 1;
      results.push({ attemptId, status: 'SKIPPED', reason: 'LEASED' });
      continue;
    }
    const outcome = await dispatchAttempt(deps.dispatch, attemptId);
    if (outcome.status === 'FCM_ACCEPTED') dispatched += 1;
    else skipped += 1;
    results.push({ attemptId, status: outcome.status, reason: outcome.reason });
  }

  return {
    examined: pending.size + stale.size,
    dispatched,
    expired,
    skipped,
    results,
  };
}

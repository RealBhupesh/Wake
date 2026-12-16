import type { VercelRequest, VercelResponse } from '@vercel/node';
import { timingSafeEqual } from 'node:crypto';
import { cronSecret, db } from '../../server/admin';
import { reconcileOutbox } from '../../server/reconcile';
import { firestoreRunner } from '../../server/dispatch';
import { fcmTransport } from '../../server/transport';

function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Outbox safety net for rows whose inline dispatch never completed.
 * Protected by WAKEMATE_CRON_SECRET. Expired rows are marked expired, never sent late.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ error: { reason: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.', details: {} } });
    return;
  }
  const expected = cronSecret();
  if (!expected) {
    res.status(503).json({ error: { reason: 'TEMPORARILY_UNAVAILABLE', message: 'Reconcile is not configured.', details: {} } });
    return;
  }
  const provided = req.headers['x-wakemate-cron-secret'];
  if (typeof provided !== 'string' || !secretMatches(provided, expected)) {
    res.status(401).json({ error: { reason: 'UNAUTHENTICATED', message: 'Not authorized.', details: {} } });
    return;
  }
  try {
    const firestore = db();
    const result = await reconcileOutbox(
      {
        db: firestore,
        dispatch: { tx: firestoreRunner(firestore), transport: fcmTransport, now: () => Date.now() },
      },
      20,
    );
    res.status(200).json({ result });
  } catch {
    res.status(500).json({ error: { reason: 'INTERNAL', message: 'Reconcile failed.', details: {} } });
  }
}

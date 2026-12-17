import type { VercelRequest, VercelResponse } from '@vercel/node';
import { allowedOrigins, auth, db, inviteSecret } from '../server/admin';
import { handleRequest } from '../server/router';

/**
 * One POST endpoint per action: /api/registerDevice, /api/triggerAlarm, and so on.
 * Vercel routes the dynamic segment to this handler; server/router.ts owns the
 * auth, CORS, validation and error contract.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const raw = req.query.action;
  const action = typeof raw === 'string' ? raw : '';

  try {
    const result = await handleRequest(
      {
        db: db(),
        verifyToken: async (idToken: string) => {
          const decoded = await auth().verifyIdToken(idToken, true);
          return {
            uid: decoded.uid,
            role: typeof decoded.role === 'string' ? decoded.role : undefined,
            approved: decoded.approved === true,
          };
        },
        now: () => Date.now(),
        secret: inviteSecret(),
        allowedOrigins: allowedOrigins(),
      },
      {
        method: req.method ?? '',
        action,
        origin: Array.isArray(req.headers.origin) ? '' : req.headers.origin,
        authorization: typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
        contentType: req.headers['content-type'] ?? '',
        contentLength: req.headers['content-length'],
        body: req.body,
      },
    );

    for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
    res.status(result.status);
    if (result.body === null) res.end();
    else res.json(result.body);
  } catch {
    // Configuration problems (missing credentials) must not leak details.
    res.setHeader('Cache-Control', 'no-store');
    res.status(500).json({ error: { reason: 'INTERNAL', message: 'The service is not configured correctly.', details: {} } });
  }
}

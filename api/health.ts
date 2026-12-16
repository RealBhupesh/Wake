import type { VercelRequest, VercelResponse } from '@vercel/node';

/** Unauthenticated liveness probe. Deliberately says nothing about configuration. */
export default function handler(req: VercelRequest, res: VercelResponse): void {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ok: true, service: 'wakemate-api', timeMs: Date.now(), method: req.method });
}

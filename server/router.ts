import type { Firestore } from 'firebase-admin/firestore';
import { AuthClaims, requireMember } from './auth';
import { fail, toErrorBody } from './errors';
import { ACTIONS, HandlerContext, runAction } from './handlers';

export interface RequestLike {
  method: string;
  action: string;
  origin?: string;
  authorization?: string;
  body: unknown;
}

export interface ResponseLike {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface RouterDeps {
  db: Firestore;
  verifyToken: (idToken: string) => Promise<AuthClaims>;
  now: () => number;
  secret: string;
  allowedOrigins: string[];
}

const ALWAYS_ALLOWED_ORIGINS = ['http://localhost:5173', 'http://localhost:3000', 'http://127.0.0.1:5173'];

export function corsHeaders(origin: string | undefined, allowedOrigins: string[]): Record<string, string> | null {
  const base: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600',
    'Cache-Control': 'no-store',
  };
  if (!origin) return base;
  const allowed = new Set([...ALWAYS_ALLOWED_ORIGINS, ...allowedOrigins]);
  if (!allowed.has(origin)) return null;
  return { ...base, 'Access-Control-Allow-Origin': origin };
}

function bearer(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const match = /^Bearer (.+)$/i.exec(authorization.trim());
  return match ? match[1] : null;
}

/**
 * The whole HTTP contract lives here so it is identical in Vercel, in tests and
 * in any future runtime: verify the Firebase ID token, resolve membership,
 * enforce the action's role, validate the payload, run it.
 */
export async function handleRequest(deps: RouterDeps, request: RequestLike): Promise<ResponseLike> {
  const cors = corsHeaders(request.origin, deps.allowedOrigins);
  if (!cors) {
    return {
      status: 403,
      headers: { 'Cache-Control': 'no-store' },
      body: { error: { reason: 'UNAPPROVED', message: 'Origin not allowed.', details: {} } },
    };
  }
  if (request.method === 'OPTIONS') {
    return { status: 204, headers: cors, body: null };
  }
  if (request.method !== 'POST') {
    return {
      status: 405,
      headers: { ...cors, Allow: 'POST, OPTIONS' },
      body: { error: { reason: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.', details: {} } },
    };
  }

  try {
    if (!Object.prototype.hasOwnProperty.call(ACTIONS, request.action)) fail('NOT_FOUND', 'Unknown action.');
    const token = bearer(request.authorization);
    if (!token) fail('UNAUTHENTICATED');
    const claims = await deps.verifyToken(token);
    const member = await requireMember(deps.db, claims, ['receiver', 'controller']);
    const ctx: HandlerContext = { db: deps.db, member, nowMs: deps.now(), secret: deps.secret };
    const result = await runAction(request.action, ctx, request.body);
    return { status: 200, headers: { ...cors, 'Content-Type': 'application/json' }, body: { result } };
  } catch (error) {
    const { status, body } = toErrorBody(error);
    return { status, headers: { ...cors, 'Content-Type': 'application/json' }, body };
  }
}

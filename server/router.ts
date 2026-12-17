import type { Firestore } from 'firebase-admin/firestore';
import { AuthClaims, requireMember } from './auth';
import { fail, toErrorBody } from './errors';
import { ACTIONS, HandlerContext, runAction } from './handlers';

export interface RequestLike {
  method: string;
  action: string;
  origin?: string;
  authorization?: string;
  contentType?: string;
  contentLength?: string;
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

// Largest legal payload is a registration including a 4,096-character token.
const MAX_BODY_BYTES = 16 * 1024;

export function corsHeaders(origin: string | undefined, allowedOrigins: string[]): Record<string, string> | null {
  const base: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600',
    'Cache-Control': 'no-store',
  };
  if (origin === undefined) return base; // Native Android client.
  if (!allowedOrigins.includes(origin)) return null;
  return { ...base, 'Access-Control-Allow-Origin': origin };
}

function bearer(authorization: string | undefined): string | null {
  if (!authorization || authorization.length > 8192) return null;
  const match = /^Bearer (\S+)$/i.exec(authorization.trim());
  return match ? match[1] : null;
}

async function verifyIdentity(deps: RouterDeps, token: string): Promise<AuthClaims> {
  try {
    return await deps.verifyToken(token);
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
    switch (code) {
      case 'auth/argument-error':
      case 'auth/invalid-id-token':
      case 'auth/id-token-expired':
      case 'auth/id-token-revoked':
      case 'auth/user-not-found':
      case 'auth/user-disabled':
        fail('UNAUTHENTICATED');
      default:
        // Infrastructure failures are not a reason to discard valid sessions.
        fail('TEMPORARILY_UNAVAILABLE');
    }
  }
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
    if (request.contentType !== undefined && request.contentType.split(';')[0].trim().toLowerCase() !== 'application/json') {
      fail('INVALID_ARGUMENT', 'Send a JSON object.');
    }
    if (request.contentLength !== undefined && (!/^\d+$/.test(request.contentLength) ||
        Number(request.contentLength) > MAX_BODY_BYTES)) fail('INVALID_ARGUMENT');
    if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) fail('INVALID_ARGUMENT');
    if (Buffer.byteLength(JSON.stringify(request.body)) > MAX_BODY_BYTES) fail('INVALID_ARGUMENT');
    const token = bearer(request.authorization);
    if (!token) fail('UNAUTHENTICATED');
    const claims = await verifyIdentity(deps, token);
    const member = await requireMember(deps.db, claims, ['receiver', 'controller']);
    const ctx: HandlerContext = { db: deps.db, member, nowMs: deps.now(), secret: deps.secret };
    const result = await runAction(request.action, ctx, request.body);
    return { status: 200, headers: { ...cors, 'Content-Type': 'application/json' }, body: { result } };
  } catch (error) {
    const { status, body } = toErrorBody(error);
    return { status, headers: { ...cors, 'Content-Type': 'application/json' }, body };
  }
}

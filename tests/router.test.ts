import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { Member } from '../server/auth';
import { allowedOrigins } from '../server/admin';
import { ACTIONS, actionNames, runAction } from '../server/handlers';
import { corsHeaders, handleRequest } from '../server/router';

/** Minimal Firestore stand-in: only the membership read the router performs. */
function fakeDb(member: Record<string, unknown> | null): Firestore {
  return {
    doc: () => ({
      get: async () => ({ exists: member !== null, data: () => member ?? undefined }),
    }),
  } as unknown as Firestore;
}

const controllerMember = { role: 'controller', enabled: true, displayName: 'Aarav' };

const deps = (member: Record<string, unknown> | null, overrides: Record<string, unknown> = {}) => ({
  db: fakeDb(member),
  verifyToken: async () => ({ uid: 'uid-1', role: String(member?.role ?? ''), approved: true }),
  now: () => 1_797_487_200_000,
  secret: 'x'.repeat(40),
  allowedOrigins: ['https://wakemate.example'],
  ...overrides,
});

describe('CORS', () => {
  it('allows native requests and only the exact configured browser origins', () => {
    expect(corsHeaders(undefined, [])).not.toBeNull();
    expect(corsHeaders('http://localhost:5173', [])).toBeNull();
    expect(corsHeaders('https://wakemate.example', ['https://wakemate.example'])).not.toBeNull();
  });

  it('trusts exact Vercel deployments and explicit HTTPS origins in production', () => {
    const origins = allowedOrigins({
      VERCEL_ENV: 'production',
      VERCEL_URL: 'wake-build.example',
      VERCEL_PROJECT_PRODUCTION_URL: 'wake.example',
      WAKEMATE_ALLOWED_ORIGINS: ' https://app.example/,https://app.example:9443,http://localhost:5173,' +
        'http://insecure.example,https://localhost,https://127.0.0.1,https://unrelated.example/path,null,*',
    });
    expect(origins.sort()).toEqual([
      'https://app.example', 'https://app.example:9443', 'https://wake-build.example', 'https://wake.example',
    ]);
    expect(corsHeaders('https://wake.example', origins)?.['Access-Control-Allow-Origin']).toBe('https://wake.example');
    expect(corsHeaders('https://wake.example.invalid', origins)).toBeNull();
    expect(corsHeaders('null', origins)).toBeNull();
  });

  it('only grants local dev access in explicit development mode', () => {
    expect(allowedOrigins({})).toEqual([]);
    expect(allowedOrigins({ NODE_ENV: 'development' })).toContain('http://localhost:5173');
    expect(allowedOrigins({ NODE_ENV: 'development', VERCEL_ENV: 'preview' })).toEqual([]);
  });

  it('refuses an unknown origin', () => {
    expect(corsHeaders('https://evil.example', ['https://wakemate.example'])).toBeNull();
  });
});

describe('handleRequest', () => {
  it('answers a preflight with 204', async () => {
    const response = await handleRequest(deps(controllerMember), {
      method: 'OPTIONS',
      action: 'getMyState',
      origin: 'https://wakemate.example',
      body: {},
    });
    expect(response.status).toBe(204);
  });

  it('rejects a non-POST method and a disallowed origin', async () => {
    expect((await handleRequest(deps(controllerMember), { method: 'GET', action: 'getMyState', body: {} })).status).toBe(405);
    expect(
      (await handleRequest(deps(controllerMember), { method: 'POST', action: 'getMyState', origin: 'https://evil.example', body: {} }))
        .status,
    ).toBe(403);
  });

  it('rejects an unknown action before touching auth', async () => {
    const verifyToken = vi.fn();
    const response = await handleRequest(deps(controllerMember, { verifyToken }), {
      method: 'POST',
      action: 'dropAllData',
      body: {},
    });
    expect(response.status).toBe(404);
    expect(verifyToken).not.toHaveBeenCalled();
  });

  it('rejects a request with no bearer token', async () => {
    const response = await handleRequest(deps(controllerMember), { method: 'POST', action: 'getMyState', body: {} });
    expect(response.status).toBe(401);
    expect((response.body as { error: { reason: string } }).error.reason).toBe('UNAUTHENTICATED');
  });

  it.each([
    { body: {}, contentType: 'text/plain' },
    { body: {}, contentLength: '20000' },
    { body: { note: 'ø'.repeat(9000) } },
    { body: null },
    { body: [] },
  ])('bounds JSON objects before verifying credentials', async (request) => {
    const verifyToken = vi.fn();
    const response = await handleRequest(deps(controllerMember, { verifyToken }), {
      method: 'POST', action: 'getMyState', authorization: 'Bearer t', ...request,
    });
    expect(response.status).toBe(400);
    expect(verifyToken).not.toHaveBeenCalled();
  });

  it.each([
    ['auth/argument-error', 401], ['auth/invalid-id-token', 401], ['auth/id-token-expired', 401],
    ['auth/id-token-revoked', 401], ['auth/user-disabled', 401], ['auth/user-not-found', 401],
    ['auth/internal-error', 503],
  ] as const)('sanitizes verifier failure %s', async (code, status) => {
    const verifyToken = vi.fn().mockRejectedValue({ code, message: 'internal verifier detail' });
    const response = await handleRequest(deps(controllerMember, { verifyToken }), {
      method: 'POST', action: 'getMyState', authorization: 'Bearer t',
      contentType: 'application/json; charset=utf-8', body: {},
    });
    expect(response.status).toBe(status);
    expect(JSON.stringify(response.body)).not.toContain('internal verifier detail');
    expect(response.headers['Cache-Control']).toBe('no-store');
  });

  it('rejects no membership document, an unapproved claim and a disabled member', async () => {
    const noDoc = await handleRequest(deps(null), { method: 'POST', action: 'getMyState', authorization: 'Bearer t', body: {} });
    expect(noDoc.status).toBe(403);
    const unapproved = await handleRequest(
      deps(controllerMember, { verifyToken: async () => ({ uid: 'uid-1', role: 'controller', approved: false }) }),
      { method: 'POST', action: 'getMyState', authorization: 'Bearer t', body: {} },
    );
    expect(unapproved.status).toBe(403);
    const disabled = await handleRequest(deps({ ...controllerMember, enabled: false }), {
      method: 'POST',
      action: 'getMyState',
      authorization: 'Bearer t',
      body: {},
    });
    expect(disabled.status).toBe(403);
  });
});

describe('action table', () => {
  const ctx = (member: Member) => ({ db: fakeDb(null), member, nowMs: 1_797_487_200_000, secret: 'x'.repeat(40) });

  it('exposes exactly the documented actions', () => {
    expect(actionNames()).toEqual([
      'ackEvent',
      'createPairCode',
      'getMyState',
      'redeemPairCode',
      'registerDevice',
      'reportReadiness',
      'resolvePair',
      'revokePair',
      'setPolicy',
      'triggerAlarm',
      'unregisterDevice',
    ]);
  });

  it('keeps alarm and device actions away from the wrong role', () => {
    expect(ACTIONS.triggerAlarm.roles).toEqual(['controller']);
    expect(ACTIONS.registerDevice.roles).toEqual(['receiver']);
    expect(ACTIONS.setPolicy.roles).toEqual(['receiver']);
    expect(ACTIONS.ackEvent.roles).toEqual(['receiver']);
    expect(ACTIONS.createPairCode.roles).toEqual(['receiver']);
    expect(ACTIONS.redeemPairCode.roles).toEqual(['controller']);
    expect(ACTIONS.revokePair.roles).toEqual(['receiver', 'controller']);
  });

  it('rejects an unknown action and a wrong role', async () => {
    await expect(runAction('nope', ctx({ uid: 'u', role: 'receiver', displayName: 'R' }), {})).rejects.toMatchObject({
      reason: 'NOT_FOUND',
    });
    await expect(
      runAction('triggerAlarm', ctx({ uid: 'u', role: 'receiver', displayName: 'R' }), {}),
    ).rejects.toMatchObject({ reason: 'UNAPPROVED' });
  });

  it('rejects payloads that fail the schema, before any database work', async () => {
    await expect(
      runAction('registerDevice', ctx({ uid: 'u', role: 'receiver', displayName: 'R' }), { installationId: 'not-a-uuid' }),
    ).rejects.toMatchObject({ reason: 'INVALID_ARGUMENT' });
    await expect(
      runAction('triggerAlarm', ctx({ uid: 'u', role: 'controller', displayName: 'C' }), { pairId: 'x', idempotencyKey: 'short' }),
    ).rejects.toMatchObject({ reason: 'INVALID_ARGUMENT' });
    await expect(
      runAction('ackEvent', ctx({ uid: 'u', role: 'receiver', displayName: 'R' }), { eventType: 'PLAYING' }),
    ).rejects.toMatchObject({ reason: 'INVALID_ARGUMENT' });
  });
});

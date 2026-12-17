/**
 * Read-only deployment check. Set WAKEMATE_API_BASE_URL to the exact HTTPS
 * origin, and optionally provide WAKEMATE_ID_TOKEN through a private shell
 * environment (not a command argument). No alarm, account or settings changes.
 *   node --experimental-strip-types scripts/smoke-test.ts
 */
async function main(): Promise<void> {
  const origin = (process.env.WAKEMATE_API_BASE_URL ?? '').trim().replace(/\/$/, '');
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin) throw new Error();

  // Don't forward a bearer token to a redirect, a fallback page, or a URL
  // that hasn't passed the anonymous API checks.
  const call = (route: string, init: RequestInit = {}) => fetch(origin + route, {
    ...init, redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  const health = await call('/api/health');
  const healthBody = (await health.json()) as { ok?: boolean; service?: string };
  const healthy = health.status === 200 && healthBody.ok === true && healthBody.service === 'wakemate-api';
  console.log('WakeMate health OK:', healthy);
  if (!healthy) throw new Error();

  const preflight = await call('/api/getMyState', {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  });
  const allowed = (response: Response) => response.headers.get('access-control-allow-origin') === origin;
  const accepts = (header: string, name: string) =>
    preflight.headers.get(header)?.toLowerCase().split(/\s*,\s*/).includes(name) === true;
  const browserReady = preflight.status === 204 && allowed(preflight) &&
    accepts('access-control-allow-methods', 'post') &&
    accepts('access-control-allow-headers', 'authorization') && accepts('access-control-allow-headers', 'content-type');
  console.log('Browser origin accepted:', browserReady);
  if (!browserReady) throw new Error();

  const post = { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}' };
  const unauthenticated = await call('/api/getMyState', post);
  const rejected = unauthenticated.status === 401 && allowed(unauthenticated) &&
    ((await unauthenticated.json()) as { error?: { reason?: string } }).error?.reason === 'UNAUTHENTICATED';
  console.log('Unauthenticated state rejected:', rejected);
  if (!rejected) throw new Error();

  const unknown = await call('/api/doesNotExist', post);
  const notFound = unknown.status === 404 && allowed(unknown) &&
    ((await unknown.json()) as { error?: { reason?: string } }).error?.reason === 'NOT_FOUND';
  console.log('Unknown action rejected:', notFound);
  if (!notFound) throw new Error();

  const token = process.env.WAKEMATE_ID_TOKEN;
  if (!token) {
    console.log('No ID token provided: authenticated state NOT tested.');
    return;
  }
  const state = await call('/api/getMyState', {
    ...post, headers: { ...post.headers, Authorization: 'Bearer ' + token },
  });
  const { result } = (await state.json()) as { result?: { role?: string } };
  const authorized = state.status === 200 && allowed(state) &&
    (result?.role === 'receiver' || result?.role === 'controller');
  console.log('Authenticated state OK:', authorized);
  if (!authorized) throw new Error();
}

main().catch(() => {
  // Never log response bodies, arbitrary server strings or request headers.
  console.error('Smoke check failed. Check the exact HTTPS origin, deployment and optional ID token.');
  process.exitCode = 1;
});

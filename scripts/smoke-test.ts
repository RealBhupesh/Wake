/**
 * Sanitized smoke test against a deployed API.
 *
 *   WAKEMATE_API_BASE_URL=https://your-app.vercel.app \
 *   WAKEMATE_ID_TOKEN="<a fresh Firebase ID token>" \
 *   node --experimental-strip-types scripts/smoke-test.ts
 *
 * Prints only booleans and reason codes. It never prints the token, the service
 * account, a device token or another person's data.
 */
const base = (process.env.WAKEMATE_API_BASE_URL ?? '').replace(/\/$/, '');
const token = process.env.WAKEMATE_ID_TOKEN ?? '';

async function main(): Promise<void> {
  if (!base) throw new Error('Set WAKEMATE_API_BASE_URL.');

  const health = await fetch(`${base}/api/health`);
  const healthBody = (await health.json()) as { ok?: boolean; service?: string };
  console.log(`health: ${health.status} ok=${healthBody.ok === true}`);

  if (!token) {
    console.log('no WAKEMATE_ID_TOKEN set: skipping authenticated checks');
    return;
  }

  const state = await fetch(`${base}/api/getMyState`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: '{}',
  });
  const body = (await state.json()) as { result?: { role?: string }; error?: { reason?: string } };
  console.log(`getMyState: ${state.status} role=${body.result?.role ?? 'none'} reason=${body.error?.reason ?? 'none'}`);

  const unauthenticated = await fetch(`${base}/api/getMyState`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  console.log(`unauthenticated getMyState rejected: ${unauthenticated.status === 401}`);

  const unknown = await fetch(`${base}/api/doesNotExist`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: '{}',
  });
  console.log(`unknown action rejected: ${unknown.status === 404}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'smoke test failed');
  process.exitCode = 1;
});

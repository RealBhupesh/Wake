/**
 * Smoke-test the real production assets and Firebase JS SDK in isolation.
 * Intercept every non-local request; no accounts, API deployment, or FCM.
 * Run npm run check:mobile after installing Playwright Chromium. Optional:
 * WAKE_BROWSER=webkit, WAKE_CHROMIUM_PATH, WAKE_SCREENSHOT_DIR.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { build, preview } from 'vite';

const outDir = await mkdtemp(join(tmpdir(), 'wake-mobile-'));
let server;
let browser;
try {
  await build({
    envFile: false,
    define: {
      'import.meta.env.VITE_API_BASE_URL': '""',
      'import.meta.env.VITE_FIREBASE_API_KEY': '"fake-key"',
      'import.meta.env.VITE_FIREBASE_PROJECT_ID': '"demo-wakemate"',
      'import.meta.env.VITE_FIREBASE_AUTH_DOMAIN': '"example.invalid"',
      'import.meta.env.VITE_FIREBASE_APP_ID': '"demo-app"',
    },
    build: { outDir, emptyOutDir: true }, logLevel: 'warn',
  });
  server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  const useWebkit = process.env.WAKE_BROWSER === 'webkit';
  browser = useWebkit ? await webkit.launch({ executablePath: webkit.executablePath() }) : await chromium.launch({ executablePath: process.env.WAKE_CHROMIUM_PATH });

  for (const [width, height, colorScheme] of [[320, 568, 'light'], [390, 844, 'dark']]) {
    const context = await browser.newContext({
      viewport: { width, height }, colorScheme, isMobile: true, hasTouch: true, serviceWorkers: 'block',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    const uid = 'synthetic-sender';
    const email = 'friend@example.invalid';
    const user = { localId: uid, email, emailVerified: true, providerUserInfo: [] };
    const seconds = Math.floor(Date.now() / 1000);
    const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const jwt = [encode({ alg: 'none' }), encode({
      sub: uid, user_id: uid, iat: seconds, exp: seconds + 3600, auth_time: seconds, approved: true, role: 'controller',
    }), 'test'].join('.');
    const state = {
      uid, role: 'controller', displayName: 'Sender', receiver: null, pair: null, session: null,
      limits: { maxAttemptsPerSession: 5, retryCooldownMs: 30000, maxRingSeconds: 90, commandValidityMs: 30000, dailyAttemptCap: 10 },
    };
    let sent = 0;
    let virtualTime = Date.now();
    const sessionId = 'demo-session';
    const attemptId = 'demo-attempt';
    const pairId = 'demo-pair';
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname === 'identitytoolkit.googleapis.com') {
        if (url.pathname.endsWith(':lookup')) return route.fulfill({ json: { users: [user] } });
        return route.fulfill({ json: { ...user, idToken: jwt, refreshToken: 'demo-only', expiresIn: '3600' } });
      }
      if (url.hostname === 'securetoken.googleapis.com') {
        return route.fulfill({ json: { id_token: jwt, access_token: jwt, refresh_token: 'demo-only', expires_in: '3600' } });
      }
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const body = request.postDataJSON();
      if (request.headers().authorization !== `Bearer ${jwt}`) errors.push('Wrong bearer token');
      const reply = result => route.fulfill({ json: { result } });
      switch (url.pathname) {
        case '/api/getMyState': return reply({ ...state, serverTimeMs: virtualTime });
        case '/api/redeemPairCode':
          if (body.code !== 'ABCD2345') errors.push('Bad normalized code');
          state.pair = { pairId, status: 'PENDING', receiverDisplayName: 'Alex' };
          return reply(state.pair);
        case '/api/triggerAlarm':
          if (state.pair?.status !== 'ACTIVE' || body.pairId !== pairId || !body.idempotencyKey ||
              !(body.intentExpiresAtMs > virtualTime)) errors.push('Unexpected or invalid wake request');
          sent++;
          state.session = {
            sessionId, status: 'OPEN', attemptCount: 1, maxAttempts: 5, updatedAtMs: virtualTime,
            expiresAtMs: virtualTime + 600000, nextRetryAtMs: virtualTime + 30000,
            activeAttempt: {
              attemptId, deviceStatus: 'NO_ACK', dispatchStatus: 'FCM_ACCEPTED',
              requestedAtMs: virtualTime, expiresAtMs: virtualTime + 30000, ringSeconds: 90,
            },
          };
          return reply({ sessionId, attemptId, attemptExpiresAtMs: virtualTime + 30000, dispatch: { status: 'FCM_ACCEPTED' } });
        case '/api/revokePair':
          if (body.pairId !== pairId) errors.push('Wrong pairing removed');
          Object.assign(state, { receiver: null, session: null, pair: null });
          return reply({ status: 'REVOKED', pairId });
        default: errors.push('Unexpected API call'); return route.abort();
      }
    });

    async function checkScreen(name, selector) {
      await page.getByText(selector, { exact: true }).first().waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name);
      if (process.env.WAKE_SCREENSHOT_DIR) {
        await page.screenshot({ fullPage: true, animations: 'disabled', path: join(process.env.WAKE_SCREENSHOT_DIR, `${width}-${name}.png`) });
      }
    }
    const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const button = name => page.getByRole('button', { name, exact: true });
    await page.goto(base);
    await checkScreen('login', 'Sign in');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('synthetic-not-a-password');
    await button('Sign in').click();
    await page.getByText('Enter a pairing code').click();
    await page.getByLabel('Pairing code').fill('abcd-2345');
    await checkScreen('pair', 'Request pairing');
    await button('Request pairing').click();
    await checkScreen('pending', 'Waiting for approval');
    await page.reload();
    await page.getByText('Waiting for approval').waitFor();
    assert.equal(await button('Wake Alex').count(), 0);
    state.pair.status = 'ACTIVE';
    state.receiver = {
      displayName: 'Alex', armed: false, allowedDays: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 0,
      timezone: 'Asia/Kolkata', maxRingSeconds: 90, remainingAttemptsToday: 10,
      device: { ready: true, enabled: true, lastContactAtMs: virtualTime, fcmTokenValid: true },
    };
    await refresh();
    await checkScreen('disarmed', 'Remote off');
    assert(await button('Wake Alex').isDisabled());
    state.receiver.armed = true;
    await refresh();
    await checkScreen('ready', 'Remote on');
    await context.setOffline(true);
    await page.getByText(/Offline. Wake-ups/).waitFor();
    assert(await button('Wake Alex').isDisabled());
    await context.setOffline(false);
    await button('Wake Alex').click();
    await checkScreen('sent', 'Sent, waiting for the phone');
    assert(await button('Wake Alex').isDisabled());
    state.session.activeAttempt.deviceStatus = 'RINGING';
    await refresh();
    await checkScreen('ringing', 'Alarm started ringing');
    virtualTime += 35000;
    state.session.activeAttempt.deviceStatus = 'STOPPED';
    await refresh();
    await checkScreen('stopped', 'Alarm stopped, not confirmed awake');
    assert(await button('Wake Alex').isEnabled());
    state.session.status = 'AWAKE_CONFIRMED';
    await refresh();
    await checkScreen('awake', 'Alex confirmed he is awake');
    assert(await button('Wake Alex').isDisabled());
    await page.getByRole('link', { name: 'Settings' }).click();
    await checkScreen('settings', 'Remove pairing');
    await button('Remove pairing').click();
    await page.getByText('Pairing removed.').waitFor();
    await button('Sign out').click();
    await button('Sign in').waitFor();
    assert.equal(sent, 1);
    assert.deepEqual(errors, []);
    console.log(`${width} × ${height} ${colorScheme}: sign-in, approval, reload, opt-in, offline, one send, receipts, revoke and sign-out passed`);
    await context.close();
  }
} finally {
  await browser?.close();
  await server?.close();
  await rm(outDir, { recursive: true, force: true });
}

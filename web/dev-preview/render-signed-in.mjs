import { chromium } from 'playwright';

const base = 'http://127.0.0.1:4174';
const NOW = Date.UTC(2026, 11, 17, 0, 35, 0);

const state = {
  serverTimeMs: NOW,
  role: 'controller',
  uid: '22222222-2222-4222-8222-222222222222',
  displayName: 'Aarav',
  pair: {
    pairId: '3c4d5e6f-3e6c-4d01-be30-2c3d4e5f6071',
    status: 'ACTIVE',
    pairEpoch: 3,
    receiverDisplayName: 'Bhupesh',
    controllerDisplayName: 'Aarav',
    approvedAtMs: NOW - 86_400_000,
  },
  receiver: {
    displayName: 'Bhupesh',
    armed: true,
    policyRevision: 8,
    allowedDays: [0, 1, 2, 3, 4, 5, 6],
    startMinute: 330,
    endMinute: 420,
    timezone: 'Asia/Kolkata',
    requireConfirmation: false,
    localRepeatEnabled: false,
    maxRingSeconds: 90,
    pendingPairId: null,
    device: {
      deviceId: '5e6f7081-4f7d-4e12-8f41-3d4e5f607182',
      enabled: true,
      ready: true,
      readiness: { notifications: true, foregroundService: true, fullScreen: true, exactAlarm: true, ready: true },
      appVersion: '1.0.0',
      registrationEpoch: 2,
      lastContactAtMs: NOW - 45_000,
      fcmTokenValid: true,
    },
  },
  session: {
    sessionId: '6f1a3c9e-1c4a-4b8f-9c1e-0a1b2c3d4e5f',
    status: 'OPEN',
    attemptCount: 1,
    maxAttempts: 5,
    nextRetryAtMs: NOW + 12_000,
    expiresAtMs: NOW + 600_000,
    confirmedAtMs: null,
    terminalReason: null,
    activeAttempt: {
      attemptId: '9b2d4e6f-2d5b-4c90-ad2f-1b2c3d4e5f60',
      sequence: 1,
      dispatchStatus: 'FCM_ACCEPTED',
      deviceStatus: 'RINGING',
      requestedAtMs: NOW - 3_000,
      expiresAtMs: NOW + 27_000,
      startedAtMs: NOW - 1_000,
      endedAtMs: null,
      terminalReason: null,
    },
  },
  limits: { maxAttemptsPerSession: 5, retryCooldownMs: 30_000, maxRingSeconds: 90, commandValidityMs: 30_000, dailyAttemptCap: 10 },
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));

await page.route('**/api/getMyState', (route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result: state }) }),
);
await page.route('**/api/triggerAlarm', (route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ result: { sessionId: state.session.sessionId, attemptId: 'a2', replayed: false, sessionStatus: 'OPEN', attemptExpiresAtMs: NOW + 30_000, ringSeconds: 90, sequence: 2, nextRetryAtMs: NOW + 30_000, dispatch: { status: 'FCM_ACCEPTED' } } }),
  }),
);

await page.goto(base, { waitUntil: 'networkidle' });
try {
  await page.waitForSelector('text=Bhupesh', { timeout: 15000 });
} catch (e) {
  console.log('BODY TEXT:\n' + (await page.innerText('body')).slice(0, 1500));
  await page.screenshot({ path: '/downloads/pwa-debug.png', fullPage: true });
  console.log(JSON.stringify({ errors }, null, 2));
  await browser.close();
  process.exit(1);
}
await page.screenshot({ path: '/downloads/pwa-dashboard.png', fullPage: true });

const facts = {
  statusLabel: await page.textContent('.status-label'),
  wakeButtonDisabled: await page.locator('button.btn-wake').isDisabled(),
  window: (await page.textContent('.facts'))?.replace(/\s+/g, ' ').trim(),
  attemptLine: await page.locator('.fineprint').first().textContent(),
};

await page.goto(base + '/settings', { waitUntil: 'networkidle' });
await page.waitForSelector('text=Signed in as', { timeout: 15000 });
await page.screenshot({ path: '/downloads/pwa-settings.png', fullPage: true });

await page.goto(base + '/install', { waitUntil: 'networkidle' });
await page.waitForSelector('text=Add to Home Screen', { timeout: 15000 });
await page.screenshot({ path: '/downloads/pwa-install.png', fullPage: true });

console.log(JSON.stringify({ ...facts, errors }, null, 2));
await browser.close();

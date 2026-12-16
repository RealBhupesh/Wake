import { chromium } from 'playwright';

const base = 'http://127.0.0.1:4173';
const browser = await chromium.launch();
const results = {};

const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await mobile.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));

await page.goto(base, { waitUntil: 'networkidle' });
await page.waitForSelector('text=Sign in', { timeout: 15000 });
await page.screenshot({ path: '/downloads/pwa-signin-mobile.png', fullPage: true });
results.title = await page.title();
results.heading = await page.textContent('h1');
results.hasEmailField = await page.locator('input[type=email]').count();
results.hasPasswordField = await page.locator('input[type=password]').count();
results.buttonDisabled = await page.locator('button[type=submit]').isDisabled();

// manifest and icons
const manifest = await page.evaluate(async () => {
  const res = await fetch('/manifest.webmanifest');
  return { status: res.status, body: await res.json() };
});
results.manifestStatus = manifest.status;
results.manifestName = manifest.body.name;
results.manifestDisplay = manifest.body.display;
results.manifestIcons = manifest.body.icons.map((i) => i.sizes + ':' + i.purpose);

for (const icon of ['/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png', '/icons/apple-touch-icon.png', '/sw.js']) {
  const res = await page.request.get(base + icon);
  results[icon] = res.status();
}

// service worker registers in production builds
const swReady = await page.evaluate(async () => {
  if (!('serviceWorker' in navigator)) return 'unsupported';
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? 'registered' : 'not-registered';
});
results.serviceWorker = swReady;

const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const dpage = await desktop.newPage();
await dpage.goto(base, { waitUntil: 'networkidle' });
await dpage.waitForSelector('text=Sign in', { timeout: 15000 });
await dpage.screenshot({ path: '/downloads/pwa-signin-desktop.png', fullPage: true });

results.consoleErrors = errors.slice(0, 5);
console.log(JSON.stringify(results, null, 2));
await browser.close();

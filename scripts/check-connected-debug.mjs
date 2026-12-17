// Run from android/ via build-apk.sh. Only names and diagnoses, never config values.
import { readFileSync, statSync } from 'node:fs';

const packageName = 'app.wakemate.privatealarm';
const configPath = 'app/google-services.json';

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

const origin = process.env.WAKEMATE_API_BASE_URL_ANDROID || process.env.WAKEMATE_API_BASE_URL || '';
let url;
try {
  url = new URL(origin);
} catch {
  // Do not expose URL parser errors; they can include the original string.
}
if (!url || url.protocol !== 'https:' || (origin !== url.origin && origin !== url.origin + '/')) {
  fail('Connected debug needs WAKEMATE_API_BASE_URL_ANDROID (or WAKEMATE_API_BASE_URL) set to the canonical HTTPS origin, without a path, credentials, query or fragment.');
}

const projectId = process.env.WAKEMATE_FIREBASE_PROJECT_ID_ANDROID || '';
const appId = process.env.WAKEMATE_FIREBASE_APP_ID_ANDROID || '';
if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) {
  fail('Set WAKEMATE_FIREBASE_PROJECT_ID_ANDROID to the intended Firebase Project ID.');
}
if (!/^1:[0-9]+:android:[0-9a-f]+$/.test(appId)) {
  fail('Set WAKEMATE_FIREBASE_APP_ID_ANDROID to the intended Firebase Android App ID, not the web App ID or package name.');
}

let config;
try {
  const metadata = statSync(configPath);
  if (!metadata.isFile() || metadata.size > 1024 * 1024) {
    fail('Use a regular Firebase Android client google-services.json file under 1 MiB.');
  }
  config = JSON.parse(readFileSync(configPath, 'utf8'));
} catch {
  fail('Put a readable Firebase Android client google-services.json in android/app/. Do not use a service account file.');
}

if (config?.project_info?.project_id !== projectId ||
    config.project_info.project_number !== appId.split(':')[1]) {
  fail('The Android client config does not match the expected Firebase project or project number. Download the config from the intended project.');
}
const clients = Array.isArray(config?.client) ? config.client : [];
const matching = clients.filter((client) => client?.client_info?.android_client_info?.package_name === packageName);
if (matching.length !== 1 || matching[0].client_info.mobilesdk_app_id !== appId) {
  fail('The Android client config must contain exactly one WakeMate package registration matching the expected Firebase Android App ID.');
}

console.log('Connected debug configuration matches. Live remote delivery has not been tested.');

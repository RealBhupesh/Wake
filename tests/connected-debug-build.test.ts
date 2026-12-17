import { spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const projectId = 'demo-wakemate-test';
const appId = '1:123456789:android:0123456789abcdef';
const origin = 'https://wake.example.test';
const marker = 'SYNTHETIC_CONFIG_VALUE_DO_NOT_PRINT';
const roots: string[] = [];

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), 'wake-build-test-'));
  roots.push(root);
  for (const path of ['scripts', 'android/app', 'android/gradle/wrapper', 'sdk/build-tools/34.0.0']) {
    mkdirSync(join(root, path), { recursive: true });
  }
  for (const path of ['scripts/build-apk.sh', 'scripts/check-connected-debug.mjs']) {
    copyFileSync(resolve(path), join(root, path));
  }
  writeFileSync(join(root, 'android/gradle/wrapper/gradle-wrapper.jar'), 'stub');
  writeFileSync(join(root, 'android/gradlew'), `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$@" > ../gradle.args
mode=debug
for item in "$@"; do
  [[ "$item" != :app:assembleRelease ]] || mode=release
done
mkdir -p "app/build/outputs/apk/$mode"
printf 'synthetic-APK' > "app/build/outputs/apk/$mode/app-$mode.apk"
`);
  writeFileSync(join(root, 'sdk/build-tools/34.0.0/apksigner'), `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$@" > "$TEST_SIGNER_ARGS"
`, { mode: 0o700 });
  return root;
}

function client(packageName = 'app.wakemate.privatealarm', id = appId) {
  return {
    client_info: { android_client_info: { package_name: packageName }, mobilesdk_app_id: id },
    api_key: [{ current_key: marker }],
  };
}

function config() {
  return { project_info: { project_number: '123456789', project_id: projectId }, client: [client()] };
}

function writeConfig(root: string, value: unknown) {
  writeFileSync(join(root, 'android/app/google-services.json'), JSON.stringify(value));
}

const defaults = {
  WAKEMATE_API_BASE_URL_ANDROID: origin,
  WAKEMATE_FIREBASE_PROJECT_ID_ANDROID: projectId,
  WAKEMATE_FIREBASE_APP_ID_ANDROID: appId,
};

function run(root: string, mode?: string, variables: Record<string, string> = {}) {
  return spawnSync('bash', ['scripts/build-apk.sh', ...(mode ? [mode] : [])], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      ANDROID_HOME: join(root, 'sdk'),
      TEST_SIGNER_ARGS: join(root, 'signer.args'),
      ...variables,
    },
    encoding: 'utf8',
    timeout: 10_000,
  });
}

function rejectsBeforeBuild(root: string, variables: Record<string, string>, diagnosis: string) {
  const result = run(root, 'connected-debug', variables);
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(diagnosis);
  expect(result.stdout + result.stderr).not.toContain(marker);
  expect(existsSync(join(root, 'gradle.args'))).toBe(false);
  expect(existsSync(join(root, 'signer.args'))).toBe(false);
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('explicit connected-debug builds', () => {
  it.each([
    '',
    'http://wake.example.test',
    'https://wake.example.test/api',
    'https://wake.example.test/foo/../',
    `https://${marker}@wake.example.test`,
    `https://wake.example.test/?key=${marker}`,
    'https://wake.example.test/#fragment',
  ])('rejects a missing or non-canonical HTTPS origin before invoking Gradle (%#)', (badOrigin) => {
    const root = makeFixture();
    writeConfig(root, config());
    rejectsBeforeBuild(root, { ...defaults, WAKEMATE_API_BASE_URL_ANDROID: badOrigin }, 'canonical HTTPS origin');
  });

  it('requires independently supplied project and Android app IDs', () => {
    const root = makeFixture();
    writeConfig(root, config());
    rejectsBeforeBuild(root, { ...defaults, WAKEMATE_FIREBASE_PROJECT_ID_ANDROID: '' }, 'Firebase Project ID');
    rejectsBeforeBuild(root, {
      ...defaults, WAKEMATE_FIREBASE_APP_ID_ANDROID: '1:123456789:web:0123456789abcdef',
    }, 'Firebase Android App ID');
  });

  it('requires a readable, bounded, valid Android client JSON, not an Admin file', () => {
    const root = makeFixture();
    rejectsBeforeBuild(root, defaults, 'Android client google-services.json');
    const filename = join(root, 'android/app/google-services.json');
    writeFileSync(filename, `{"not-valid":${marker}`);
    rejectsBeforeBuild(root, defaults, 'Android client google-services.json');
    writeFileSync(filename, ' '.repeat(1024 * 1024 + 1));
    rejectsBeforeBuild(root, defaults, 'under 1 MiB');
    writeConfig(root, { project_id: projectId, credential: marker });
    rejectsBeforeBuild(root, defaults, 'expected Firebase project');
  });

  it('rejects client project and mobile app mismatches or ambiguous package entries', () => {
    const root = makeFixture();
    const data = config();
    writeConfig(root, { ...data, project_info: { ...data.project_info, project_id: 'other-demo-project' } });
    rejectsBeforeBuild(root, defaults, 'expected Firebase project');
    writeConfig(root, { ...data, project_info: { ...data.project_info, project_number: '987654321' } });
    rejectsBeforeBuild(root, defaults, 'expected Firebase project');
    for (const clients of [
      [client('wrong.android.package')],
      [client('app.wakemate.privatealarm', '1:123456789:android:deadbeef')],
      [client(), client()],
    ]) {
      writeConfig(root, { ...data, client: clients });
      rejectsBeforeBuild(root, defaults, 'WakeMate package registration');
    }
  });

  it.each([
    defaults,
    { ...defaults, WAKEMATE_API_BASE_URL_ANDROID: '', WAKEMATE_API_BASE_URL: origin },
  ])('passes matching config to the existing debug tasks and preserves signature checks (%#)', (variables) => {
    const root = makeFixture();
    const data = config();
    writeConfig(root, { ...data, client: [client('other.android.package'), client()] });
    const result = run(root, 'connected-debug', variables);
    expect(result.error).toBeUndefined();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toContain('Live remote delivery has not been tested.');
    expect(result.stdout + result.stderr).not.toContain(marker);
    expect(readFileSync(join(root, 'gradle.args'), 'utf8').trim().split('\n')).toEqual([
      '--no-daemon', `-Pwakemate.apiBaseUrl=${origin}`, ':app:testDebugUnitTest', ':app:lintDebug',
      ':app:assembleDebug', ':app:assembleDebugAndroidTest',
    ]);
    expect(readFileSync(join(root, 'signer.args'), 'utf8').trim().split('\n')).toEqual([
      'verify', '--print-certs', 'app-debug.apk',
    ]);
    expect(readFileSync(join(root, 'android/app/build/outputs/apk/debug/app-debug.apk.sha256'), 'utf8'))
      .toMatch(/^[a-f0-9]{64}  app-debug\.apk\n$/);
  });
});

describe('unchanged local debug and signed release routing', () => {
  it('allows a configuration-free local build without invoking the preflight', () => {
    const root = makeFixture();
    rmSync(join(root, 'scripts/check-connected-debug.mjs'));
    const result = run(root);
    expect(result.error).toBeUndefined();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stderr).toContain('Local checks only');
    expect(readFileSync(join(root, 'gradle.args'), 'utf8')).not.toContain('wakemate.apiBaseUrl');
    expect(readFileSync(join(root, 'signer.args'), 'utf8')).toContain('app-debug.apk');
  });

  it('still refuses incomplete release signing and selects release tasks only with config', () => {
    const root = makeFixture();
    writeConfig(root, config());
    const vars = { WAKEMATE_API_BASE_URL_ANDROID: origin };
    const incomplete = run(root, 'release', vars);
    expect(incomplete.status).toBe(1);
    expect(incomplete.stderr).toContain('private keystore.properties');
    expect(existsSync(join(root, 'gradle.args'))).toBe(false);
    writeFileSync(join(root, 'android/keystore.properties'), 'synthetic-harness-only');
    const result = run(root, 'release', vars);
    expect(result.error).toBeUndefined();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(join(root, 'gradle.args'), 'utf8')).toContain(':app:assembleRelease');
    expect(readFileSync(join(root, 'signer.args'), 'utf8')).toContain('app-release.apk');
  });
});

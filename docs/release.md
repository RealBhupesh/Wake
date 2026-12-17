# Release gates

**An APK is not proof that a phone rang.** Keep three results separate:

| Gate | Evidence to retain |
|---|---|
| 1. Reproducible build | Exact commit, CI run, APK SHA-256 and signer. The CI artifact is local-debug only. |
| 2. Connected build | Matching Firebase apps, deployed rules/indexes, canonical HTTPS site, smoke-test results, owner-signed build. |
| 3. Real delivery | iPhone and locked iQOO on different networks, actual sound and Stop timings, truthful sender states and failure cases. |

## 1. Build checks

Open **GitHub → Actions → CI** for the reviewed revision. The [workflow](../.github/workflows/ci.yml)
runs on pull requests, main pushes or manual dispatch. It checks tracked
configuration, server types and tests, Firestore rules in the emulator, sender
tests/build/mobile browser checks, the Gradle wrapper, Android unit tests,
lint and APK signature. It **compiles** the instrumentation APK; it does not
run it on a phone. No deployment or signing secrets are required.

For a local alarm check, download `wakemate-local-debug-<sha>` from the
trusted run within seven days. Extract the ZIP and run
`sha256sum -c app-debug.apk.sha256` (macOS: `shasum -a 256 -c app-debug.apk.sha256`).
Compare the digest with the build log. Never install an unreviewed contributor's APK.
This artifact has **no remote delivery**; use [Android build instructions](install-android.md)
for a connected or signed build.

## 2. Connected checks

Follow the [setup checklist](setup-checklist.md) and [deployment map](deployment.md).
With Node 22 and dependencies installed, use the verified HTTPS site origin:

```bash
export WAKEMATE_API_BASE_URL=https://your-app.vercel.app
node --experimental-strip-types scripts/smoke-test.ts
```

This does not ring a phone. Require healthy JSON, anonymous access rejected
and unknown action rejected. Verify the browser preflight accepts this exact origin. Repeat with a short-lived `WAKEMATE_ID_TOKEN`
provided privately through the shell environment for each role, then unset it.
A skipped authenticated check is **not** a pass. Check sign-in, pairing,
explicit approval, arm/disarm and revocation from the real clients.

Review [data retention](data-model.md#retention) before storing real usage data. No automatic cloud cleanup is configured.

Avoid local alarm windows that straddle a daylight-saving gap or repeated hour;
see the [known scheduling limitation](../IMPLEMENTATION_STATUS.md#scheduling-limitation).

## 3. Device acceptance

Run `(cd android && bash ./gradlew :app:connectedDebugAndroidTest)` on a
dedicated debug test device or emulator **before** installing a differently
signed build. Then test the actual release on the phones using the
[iQOO sheet](iqoo-device-test.md): at least 20 authorized triggers over
two nights, including 30+ minutes idle. Count misses as well as successes.

Block release on duplicate or expired playback, unauthorized triggers,
false “ringing” status, or offline Stop taking a second or longer. Record
the device and OS, build, network, permissions, observed latency and failures;
never include tokens, pairing codes or personal details in reports.
Keep the phone's normal clock alarm as backup.

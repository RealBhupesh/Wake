# Test matrix

Use [implementation status](../IMPLEMENTATION_STATUS.md) for observed results,
not this checklist. Run each gate against the revision you intend to install.

| Gate | Reproduction from the repository root | What it does not prove |
|---|---|---|
| Source hygiene | `bash scripts/verify-config.sh` after staging | Detects common mistakes; does not establish absence of secrets. |
| Server | `npm ci`, `npm run typecheck`, `npm test` | No real project or push delivery. |
| Rules and API journeys | `npm run test:rules` with a JDK (CI: 21) | Local Firestore, synthetic identities and receiver events. Not a live Firebase deployment. |
| Sender | `npm --prefix web ci`, `npm --prefix web test`, `npm --prefix web run build` | No real login or network. |
| Mobile UI | `(cd web && npx playwright install --with-deps webkit && WAKE_BROWSER=webkit npm run check:mobile)` | Browser engine, bundled application, intercepted Firebase and API traffic. Not physical iPhone Safari. |
| Android | `bash scripts/build-apk.sh debug` | Tests and lint plus compiled APKs. No instrumented execution, sound or FCM evidence. |
| On-device Android | `(cd android && bash ./gradlew :app:connectedDebugAndroidTest)` | Device-side checks still do not prove locked-phone delivery. |
| Deployed API | Follow [release checks](release.md) | Read-only. No alarm, pairing change or delivery test. |
| Private phone pair | [iQOO device sheet](iqoo-device-test.md) | Record observations, not a delivery guarantee. |

Use the same Firebase project across configured clients and server. A green local
or hosted suite does not waive the real device checks.

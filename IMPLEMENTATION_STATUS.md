# WakeMate implementation status

**Private integration build, not a field-verified wake-up service.**
The iPhone sender is an installable web app. The receiver is a Kotlin Android
app. They are designed for different internet connections; they do not need
a shared Wi-Fi network. Both must be online for a remote wake-up.

## What was checked locally

| Area | Evidence | Limits |
|---|---|---|
| Server | Node 22 type check; 129 tests passed, including policy, dispatch, pair authorization, stale acknowledgements and retention guards. | Uses synthetic input, not production credentials. |
| Database and API | 14 Firestore rules cases and four API journeys passed on the local emulator. | Real Admin SDK transactions, simulated auth, device events and push transport. |
| Sender | 35 tests and production build passed. Playwright WebKit passed light 320×568 and dark 390×844 journeys: sign-in, approval, reload, arming, offline block, send, receipts, revoke and sign-out. | Intercepted network, not a physical iPhone. A separate local Chromium executable was unavailable. |
| Android | Gradle 8.9, JDK 17 and Android SDK 35: all 14 JVM tests passed. Debug app and test APKs assembled and both signatures verified. | Android instrumentation was not executed on a device. No connected Firebase build or owner-signed release was made. |
| Release pipeline | Workflow syntax checked with actionlint. Tracked-file guards, redaction, shell syntax, debug origin and explicit release selection checked. | See the [CI run for the exact revision](https://github.com/RealBhupesh/Wake/actions/workflows/ci.yml) for hosted results. |

The 196 automated tests cover server decisions and software behavior. A successful
push response means the messaging service accepted a request. Only the device
can report playback, and even that is not proof the person woke up.

## Scheduling limitation

Use the receiver's actual time zone. The default `Asia/Kolkata` has no clock
change in the tested schedule. For regions with daylight-saving transitions,
an opening inside a skipped hour can be shown late, and a closing time in
a repeated hour can resolve to its first occurrence. Avoid transition-hour
windows until both cases are covered by end-to-end tests; do not rely on the
reported retry time or the awake lock across those boundaries.

## Before relying on the app

1. Use the [setup checklist](docs/setup-checklist.md). The server runs on
   Vercel; Firebase handles Auth, Firestore and FCM without using Cloud Functions.
   Deploy the reviewed rules and indexes, provision the two consenting accounts,
   configure the canonical HTTPS origin and verify the [API checks](docs/release.md).
2. Build a [connected Android receiver](docs/install-android.md) with private
   owner-controlled signing. The CI debug artifact is for local checks only.
   Check the signature, digest, migration and permissions before use.
3. Use Safari and the installed sender with the real iQOO. Run the
   [device test sheet](docs/iqoo-device-test.md) over two nights. Record
   actual audibility, latency, offline Stop, lock-screen behavior, disarm,
   revocation, duplicates and expired deliveries. Keep an ordinary clock alarm.
4. Assign an operator for [retention](docs/data-model.md#retention). A bounded
   outbox cleanup is available; no automatic full-history deletion or live
   maintenance job has been verified.

## Reproduction and history

- [Test matrix](docs/test-matrix.md) and [release gates](docs/release.md)
- [Architecture](docs/architecture.md) and [original product plan](IMPLEMENTATION_PLAN.md)
- [Earlier development notes](https://github.com/RealBhupesh/Wake/blob/873dc7aa82ac95f303c1503d5cc7a75b121a14c9/IMPLEMENTATION_STATUS.md)
  describe the original uncompiled Android snapshot, not this revision.

# Implementation status

Last updated: 17 December 2026, 02:10 IST.
Built from `IMPLEMENTATION_PLAN.md` (the owner's 717-line specification).

Read this file before trusting anything else in the repository. It separates what
was actually run from what was only written.

---

## 1. Decisions that changed the plan

| # | Decision | Why | Where |
|---|---|---|---|
| 1 | **Backend moved from Cloud Functions to Vercel serverless functions** (TypeScript, Firebase Admin SDK) | Owner decision at 01:58 IST on 17 Dec: no Blaze plan, no billing, so no Cloud Functions | `api/`, `server/`, `docs/architecture.md` |
| 2 | Firebase keeps Authentication, Firestore and (optionally) Hosting on the free Spark plan | Only what Spark gives for free | `docs/setup-firebase.md` |
| 3 | **Vercel serves both the PWA and the API on one origin**; Firebase Hosting documented as the static-only alternative | One deploy, no CORS surface in production | `vercel.json`, `docs/architecture.md` |
| 4 | Dispatch runs inline after the trigger transaction, with `POST /api/maintenance/reconcile` as the outbox safety net | A Firestore `onDocumentCreated` trigger was the Cloud Functions mechanism and is gone | `server/dispatch.ts`, `server/reconcile.ts` |
| 5 | Alarm tone is **generated in code** (two-tone pattern through `AudioTrack` with `USAGE_ALARM`) | No licensed audio asset can be shipped from here; a generated tone is original, offline, and cannot be swapped by a remote URL | `android/.../alarms/AlarmTonePlayer.kt` |
| 6 | `server/` has no `firebase-functions` import anywhere | So the handlers can be wrapped as callable functions later without changing logic | `docs/architecture.md` |

---

## 2. What was run, and what it produced

All commands below were executed in this environment (Linux, Node 22.24.0, npm
10.9.9, OpenJDK 11 for the Firestore emulator).

| Command | Result |
|---|---|
| `npm install` (root) | 502 packages, no errors |
| `npx tsc -p tsconfig.server.json --noEmit` | **clean**, no errors (`server/` + `api/`) |
| `npx vitest run` | **8 files, 87 tests, all passing** (includes the HTTP contract: CORS, method, unknown action, auth, role and payload rejection) |
| `npx firebase emulators:exec --only firestore ... vitest run --config vitest.rules.config.ts` | **8 tests, all passing** against the real Firestore emulator |
| `npm --prefix web install` | 263 packages |
| `npm --prefix web run typecheck` (`tsc --noEmit`) | **clean** |
| `npm --prefix web test` (`vitest run`) | **3 files, 30 tests, all passing** (status copy, retry eligibility, send guard, idempotency keys, window formatting, and the API client's retry/no-retry contract) |
| `npm --prefix web run build` (`vite build`) | **built**: `dist/index.html` 1.09 kB, CSS 6.14 kB, JS 612.61 kB (161 kB gzip) |
| Chromium render of a **preview-only** build (`web/vite.preview.config.ts`, which aliases the auth provider and the API client to stubs in `web/dev-preview/`) at 390x844 | **rendered with no console errors**: the friend's dashboard (pair card, allowed window, phone readiness, ringing status card, disabled wake button with its reason), Settings (signed in, unpair, sign out, privacy) and Install. Screenshots: `pwa-dashboard.png`, `pwa-settings.png`, `pwa-install.png`. This exercises the real screens and components with fake data; it is **not** proof that Firebase sign-in or the live API work, and the preview config is never deployed |
| Chromium render of the production build (`npm --prefix web run render:check`, i.e. `vite preview` + Playwright) | **rendered**: title, sign-in form, disabled-until-filled submit, manifest 200 with all three icon purposes, every icon 200, `/sw.js` 200, service worker registered, **no console errors**. Screenshots: `pwa-signin-mobile.png` (390x844) and `pwa-signin-desktop.png` |

Test coverage by area:

- allowed-hours math in `Asia/Kolkata` and `America/New_York`, including a DST
  spring-forward day, a window crossing midnight, weekday selection, boundary
  inclusivity and next-opening calculation;
- trigger eligibility and the real trigger transaction: idempotent replay returns the
  same attempt, a reused key bound to another pair is a conflict, cooldown, one
  active attempt, five-attempt session cap, ten-a-day cap, pending and revoked
  pairings, wrong controller, unready device, awake block, session expiry, policy
  revision change;
- acknowledgment merge: monotonic, terminal-protected, duplicate event ids ignored,
  `AWAKE_CONFIRMED` finalising the session, wrong-owner rejection;
- dispatch: acceptance recorded as acceptance (not delivery), no double send,
  expiry, re-check of armed state and policy revision immediately before send,
  transient retry, permanent token failure marking the device token invalid, lease
  contention;
- command payload: schema, contract fixtures (valid and three invalid), extra-field
  rejection, expiry, TTL;
- pair codes: alphabet, uniqueness over 500 draws, normalization, HMAC digests,
  actor-scoped idempotency keys;
- Firestore rules: participants only, third account denied on get and on a query
  that would return the document, unapproved account denied, unconstrained list
  queries refused, all canonical collections denied to clients, all client writes
  denied, membership readable only by its owner, revoked view still readable to
  participants.

---

## 3. What is written but was never run

**The Android app has not been compiled.** There is no Android SDK, no Gradle and no
`javac` in this environment. Every Kotlin file, the manifest, the resources, the
Gradle scripts and the version catalog are written but unbuilt and untested.

- 28 Kotlin files: application, DI container, DataStore authority, Room entities/DAO/
  database, repository (local state machine), API client, FCM service, playback
  service, tone player, notifications, lock-screen ringing activity, fallback
  scheduler, fallback receiver, boot receiver, ack worker, Compose theme, view model,
  six screens, one JVM test class, one instrumentation placeholder.
- `android/app/src/test/.../RemoteCommandValidatorTest.kt` (8 test methods) has
  **never been executed**: it needs `./gradlew :app:testDebugUnitTest`.
- `android/app/src/androidTest/.../AlarmServiceInstrumentationTest.kt` is a
  placeholder that only asserts the app under test starts. It has never run.
- Version pins were checked for **existence** against the real repositories
  (`dl.google.com` and `repo1.maven.org` metadata), and all of them resolve:
  AGP 8.7.3, Kotlin 2.0.21, KSP 2.0.21-1.0.26, Compose BOM 2024.11.00 (material-icons
  1.7.5), Firebase BOM 33.5.1, Room 2.6.1, Work 2.10.0, DataStore 1.1.1,
  core-ktx 1.15.0, lifecycle 2.8.7 (runtime/viewmodel-compose/service),
  activity-compose 1.9.3, navigation-compose 2.8.4, coroutines 1.9.0,
  serialization-json 1.7.3, google-services 4.4.2, OkHttp 4.12.0, and the test
  libraries (junit ext 1.2.1, runner 1.6.2, espresso 3.6.1, mockk 1.13.13,
  truth 1.4.4). The Gradle 8.9 distribution URL also resolves. **Existence is not
  compatibility**: nothing has been compiled, so AGP/Kotlin/Compose alignment is
  still unproven.
- The Gradle wrapper jar is not committed (binary). Generate it with
  `gradle wrapper --gradle-version 8.9` as described in `docs/install-android.md`.

Other written-but-unrun pieces:

- `api/maintenance/reconcile.ts` — its logic is unit-tested at the dispatch level, but
  the Firestore query path (`where status in [...]` + `where expiresAtMs >`) has never
  executed against a real database. The composite index it needs is declared in
  `firestore.indexes.json`.
- `scripts/provision-users.ts`, `scripts/smoke-test.ts`, `scripts/build-apk.sh`,
  `scripts/verify-config.sh` — written, never executed (they need a real Firebase
  project, or a device toolchain, or a git repository).
- `server/admin.ts` credential loading, `server/transport.ts` real FCM send,
  `server/pairing.ts`, `server/devices.ts`, `server/policies.ts`, `server/state.ts` —
  type-checked and exercised only through in-memory stores or not at all; none has
  touched a real Firestore database or a real FCM endpoint.
- The web app's **signed-in** screens have never been rendered: they need a Firebase
  project and a real account. The signed-out shell was rendered in Chromium and
  inspected (see section 2); everything behind the login is verified only by the type
  checker, the unit tests and the build.
- `web/public/sw.js` (service worker) is written but never exercised.
- The PWA has never been added to a Home Screen on an iPhone, and the service worker
  has been registered in Chromium but never exercised offline.
- No Playwright/WebKit suite exists yet (browser binaries are not available here).

---

### Android compile-risk pass (static, no build)

Checked by reading the source against the pinned versions. Fixed here:

| Issue | Effect if left | Fix |
|---|---|---|
| `BuildConfigFields.kt` used `BuildConfig.API_BASE_URL` without importing the generated class (it lives in `app.wakemate.privatealarm`, the file is in `.app`) | unresolved reference, build fails | added `import app.wakemate.privatealarm.BuildConfig` |
| `debug { applicationIdSuffix = ".debug" }` | the Google services plugin matches `google-services.json` by package name, so a debug build would fail unless `.debug` was registered in Firebase too | removed the suffix, kept `versionNameSuffix` |
| root `build.gradle.kts` did not declare the serialization plugin that the app module applies | plugin resolution could fail on a clean machine | added `alias(libs.plugins.kotlin.serialization) apply false` |

Remaining guesses, stated rather than silently chosen: the exact AGP/Kotlin/Compose
combination is only proven to exist, not to compile; `kotlinOptions { jvmTarget }` is
deprecated in Kotlin 2.0 but still accepted; the Compose Material 3 icons artifact is
pulled through the BOM at 1.7.5; WorkManager 2.10.0 assumes `compileSdk 35`.

### Android runtime pass (static, no build)

A compile would not catch these, and a device test would have surfaced them late:

| Defect | Consequence | Fix |
|---|---|---|
| `WakeMessagingService` handed reserve-and-start to a detached coroutine | `FirebaseMessagingService` stops the process soon after the callback returns, so the command could be lost before playback started | both callbacks now block with `runBlocking { withTimeoutOrNull(15_000) { ... } }` |
| a crash or force-stop during an alarm left the Room row `RINGING` for ever | the next alarm would be refused as "already ringing" until app data was cleared | `recoverInterruptedAttempts()` marks stale rows `INTERRUPTED`, tombstones the attempt id and queues an honest ack; called on app start and before every reservation |
| the single-playback check queried any active row after inserting its own | a second attempt could pass the busy check and stack audio | new DAO query `otherActiveAttempt(attemptId)` excludes the attempt being reserved |
| the playback service called `startActivity` from a background service | blocked on Android 10+, so the lock-screen UI silently failed while the code claimed to open it | removed; the notification's full-screen intent is the only path, and the notification alone is the fallback when the permission is denied |
| the alarm notification was marked `setSilent(true)` | can suppress the heads-up that is the fallback when full-screen is denied | removed; the channel already carries no sound |
| saving the allowed window swallowed every error (`runCatching` then a refresh) and the Home and Settings screens never rendered `state.error` or `state.notice` | a failed save looked exactly like a successful one | `AppViewModel.updateWindow` now reports success or failure, and a `MessageBanner` renders both on Home and Settings |
| the dashboard's countdown and retry check compared server timestamps (`nextRetryAtMs`) against the raw device clock | a phone whose clock was off by hours showed "Ring again in 231m 35s" for a 12-second cooldown, and marked fresh state stale | new `web/src/lib/clock.ts` (`serverNowMs`) corrects the ticking clock by the offset observed in the last snapshot; `Dashboard` uses the corrected clock for retry eligibility and the raw device clock only for snapshot age. 4 tests in `web/tests/clock.test.ts`; re-rendered to confirm "Ring again in 11s" |
| the ringing screen initialised "I'm awake" as enabled before the owner's confirmation preference had loaded | a fast tap could bypass the maths challenge the owner had turned on | the screen now waits for the preference (`confirmationKnown`) and only enables the button when no challenge is set or the answer is correct |
| no audio focus, no DND signal | music played over the alarm, and a DND block looked identical to "ringing" | transient `AUDIOFOCUS_GAIN_TRANSIENT` with alarm attributes, abandoned on stop; the ack reason now distinguishes `player_started`, `alarm_volume_zero` and `dnd_active` |

Checked and found correct: the boot receiver only reschedules a future fallback and
never starts playback or replays a remote command; the ack queue is written before any
network call and survives process death; terminal attempt ids are tombstoned in
DataStore, so a late duplicate cannot ring.

## 4. What is genuinely working (ran, passing)

- The whole backend domain: allowed hours, trigger transaction, idempotency, outbox
  dispatch, acknowledgment merge, pairing/invite HMAC, policy compare-and-set, device
  registration, daily counters, reconcile sweep.
- The HTTP contract: CORS allowlist, ID token verification, membership check, role
  check, payload validation, stable error reasons with HTTP status mapping.
- Firestore rules and indexes as tested against the emulator.
- The PWA production build, and its status/eligibility/idempotency/formatting logic.

---

## 5. What the owner must do next

Nothing below can be done without him. None of it was attempted.

1. **Create the Firebase project** (Spark plan) and enable Email/Password auth.
   `docs/setup-firebase.md` steps 1–3.
2. **Generate a service account** and store it only in Vercel environment variables.
   Same doc, step 4.
3. **Provision the two accounts** with `scripts/provision-users.ts` (it prints each
   generated password once).
4. **Register the web app and the Android app** in Firebase, download
   `google-services.json` into `android/app/` (gitignored), and add the Vercel domain
   to Authentication's authorised domains.
5. **Deploy the API + PWA to Vercel** with the environment variables in
   `docs/deployment.md`, then run `scripts/smoke-test.ts`.
6. **Build the Android app** on a machine with JDK 17 + Android SDK: generate the
   Gradle wrapper, run `:app:testDebugUnitTest`, `:app:assembleDebug`, then
   `:app:assembleRelease` with a keystore he controls.
7. **Run the device test sheet** (`docs/iqoo-device-test.md`) on the iQOO Neo 10,
   including at least two overnight nights. This is the only way to learn whether the
   vendor OS allows the alarm.
8. **Decide** whether he wants the outbox reconcile scheduled (Vercel Cron on Hobby
   runs at most once a day) or left as a manual endpoint.
9. No billing decision is needed: nothing here requires Blaze. If he ever wants Cloud
   Functions back, `docs/architecture.md` shows the 15-line wrapper.

---

## 6. Known gaps and honest limitations

- **Delivery is best effort.** FCM, Doze and vendor battery management can delay or
  drop a message. The UI never claims delivery from FCM acceptance alone, and the
  device test sheet is the only place reliability is proven.
- **Force-stop, power off and no network** mean no remote alarm. This is stated in the
  UI copy, the docs and the plan.
- **Settings screen** edits the allowed window with +/- buttons, not a time picker.
- **History screen** shows the current session from the server; a full 30-day list
  from Room is not built.
- **Optional local repeat and the maths confirmation** exist as settings and the maths
  challenge is implemented in the ringing screen, but the bounded local repeat pattern
  is not implemented (only the setting is stored).
- **No App Check.** Auth, explicit enrolment, epochs and rate limits are the controls.
- The Android build is the biggest unknown: a first compile will very likely surface
  small API mismatches (Compose, Room codegen, DataStore) that no amount of reading
  can rule out. Everything is written to be fixable in one sitting, and the JVM tests
  are ready to run.
- **No web push to the iPhone**, as designed.
- **No emulator-based test of the full API over HTTP**: the handlers are tested at the
  domain level, the router at the unit level, and neither through a live HTTP server.
- The web bundle is a single 613 kB chunk; code splitting would help first paint on a
  slow connection.

---

## 7. File map

| Area | Files |
|---|---|
| Server | `server/` 20 TypeScript modules (config, errors, time, policy, stateMachine, codes, store, command, validation, rateLimit, auth, admin, transport, sessions, dispatch, acknowledgments, pairing, devices, policies, state, reconcile, handlers, router) |
| API | `api/[action].ts`, `api/health.ts`, `api/maintenance/reconcile.ts` |
| Contracts | `contracts/command.schema.json`, `contracts/status.schema.json`, 6 fixtures |
| Tests | `tests/` 6 unit files + `tests/rules/` + `tests/helpers.ts` |
| Web | `web/src/` 19 modules + `web/tests/` 3 files + `web/public/` (manifest, icons, service worker) |
| Web preview (verification only, not deployed) | `web/vite.preview.config.ts`, `web/dev-preview/` (auth stub, API stub, render script) |
| Android | `android/` 28 Kotlin files, manifest, resources, Gradle files |
| Docs | 9 documents in `docs/`, `README.md`, `SECURITY.md`, `IMPLEMENTATION_PLAN.md` |
| CI | `.github/workflows/ci.yml` (server + rules + web + Android unit tests + secret scan) |
| Scripts | `provision-users.ts`, `verify-config.sh`, `build-apk.sh`, `smoke-test.ts` |

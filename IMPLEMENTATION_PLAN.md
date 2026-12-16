# WakeMate — Full implementation specification for Codex

**Version:** 1.0 · 17 December 2026  
**Product:** private, consent-based remote wake-up alarm  
**Target:** iQOO Neo 10 (Android receiver) + iPhone (Safari/home-screen PWA controller)  
**Primary goal:** A trusted friend can remotely make the receiver's phone ring at the agreed wake-up time, see whether it actually started ringing, and retry if needed. The receiver can always stop the alarm, disarm remote access, or revoke the pairing. The product must work without maintaining a permanently running socket or asking the receiver to leave the app open.

---

## 0. Instructions for Codex

You are the senior Android, frontend, backend, security, and QA engineer implementing WakeMate from scratch. Build the actual end-to-end product, not a mockup or a demo with simulated alarms. Follow the specification below. Deliver a repository with an installable Android APK, a deployable iPhone PWA, secure Firebase backend, reproducible tests, deployment scripts and documentation.

1. Inspect the existing repo and available toolchain first. If empty, scaffold the monorepo described below. Preserve existing user work.
2. Verify current stable Kotlin, Android Gradle Plugin, Compose, Firebase SDK, Node.js/Firebase Functions runtime and web package compatibility against official documentation. Pin versions in version catalogs, dependency lockfiles and Gradle wrapper. Do not guess unsupported versions or use deprecated APIs without justification.
3. Implement a thin, real vertical slice before refining the design: authenticated web button → backend → real FCM → Android alarm → device acknowledgment → live web status. Test this on a real Android device as soon as the user can provide a Firebase project and physical device. An emulator can test behavior but not prove Vivo/iQOO overnight reliability.
4. Work phase-by-phase. Commit working milestones. Maintain `IMPLEMENTATION_STATUS.md` with completed tasks, commands run, test results, blockers, decisions and next steps.
5. Use emulators and mock transport for deterministic automated tests, but label all mock behavior. Production mode must not silently use mock transport, fake live statuses, or simulate playing audio.
6. Ask the owner only for information that cannot safely be inferred: Firebase project access, billing choice, initial account emails, signing credentials or physical-device testing. Never put passwords, private keys, service account JSON, invite codes or FCM tokens in Git, logs, screenshots or browser bundles.
7. Do not deploy to a paid service, enable billing, change the user's account configuration, publish to an app store or send unsolicited alarms without explicit authorization. Provide exact manual setup instructions where access is unavailable.
8. Do not claim a working release until the acceptance criteria are satisfied; distinguish automated passes, emulator tests and real-device manual tests. If an alarm limitation cannot be fixed within documented platform rules, disclose it and show a graceful degradation.
9. Implement only the scoped MVP first. Do not spend time on social feeds, voice calls, ads, AI, location or unrelated features.

### Definition of done

A private user can install a signed APK, sign in, enable remote wake-ups, pair the iPhone via a one-time code, send a live alarm command with the iPhone Safari page, hear an alarm on the Android phone while locked, dismiss it locally, and see truthful status on the iPhone. Repeat requests are allowed within consent and safety limits; stale, duplicate, expired, revoked or unauthorized requests never start a fresh alarm. UI is polished, usable and accessible. A real-device test sheet is included.

---

## 1. Product decisions and boundaries

### 1.1 Roles

- **Receiver / owner:** Android phone owner (Bhupesh). Can create a pairing, approve it, arm/disarm, configure allowed hours and alarm volume, stop/snooze, confirm awake, unpair, and set a local fallback.
- **Controller / friend:** iPhone user. Can use the web app and add it to the Home Screen; redeem an invite, see the paired receiver and trigger/retry alarms when allowed. Cannot remotely turn on the receiver's permissions, change volume, enroll another receiver without approval, remotely access files/sensors, or disable the receiver's stop button.

Support one receiver device and one controller account in MVP. Architect data with IDs rather than hardcoded names so future expansion is possible; do not expose multi-device functionality yet.

### 1.2 Defaults (owner-configurable where specified)

| Setting | Default |
|---|---|
| Remote wake-ups | OFF until explicitly armed on Android |
| Allowed days | Every day |
| Allowed local time | 05:30–07:00, Asia/Kolkata |
| Wake-up target | 06:00 |
| Local fallback | Off until explicitly enabled; suggest 06:05 |
| Alarm sound | Bundled original or licensed tone, gradually ramps |
| Alarm volume | Owner's selected level; never force or remotely raise system volume |
| Maximum single ring | 90 seconds |
| Retry cooldown | 30 seconds between accepted new attempts |
| Maximum attempts | 5 per wake-up session (initial attempt included) |
| Session duration | At most 10 minutes; never continue beyond allowed hours |
| Optional local repeat | Off by default; if enabled, repeat a bounded alarm pattern locally within session limits and stop immediately on owner action |
| Command validity | 30 seconds from issue; short FCM TTL |
| Pair code | 8 human-friendly cryptographically random characters; expires after 10 minutes, single use |
| Wake-up confirmation | Large “I'm awake” button; optional simple arithmetic challenge with separate always-available Stop |
| Alarm log retention | 30 days; disclose any delayed cleanup |

These are product defaults, not hard promises about platform delivery. Users retain an immediate local Stop and Disable button. Disarming and unpairing must work locally even offline. Do not offer infinite forced ringing, hide the stop action, require a remote controller to stop sound, prevent uninstall, use accessibility/device-admin tricks, or bypass OS safety features.

### 1.3 Non-goals

Receiving remote alarms on the iPhone, native iOS app, Apple developer account, App Store publishing, external public registration, continuous background polling, social network, SMS automation, voice calling, contact scraping, device management, push-to-iPhone in MVP, guaranteed delivery when force-stopped/offline/powered off.

### 1.4 Expected reliability matrix

- Android app in foreground: actual alarm with requested permissions.
- Screen locked, app backgrounded or task swiped away: expected under normal Android/FCM conditions; test each state on iQOO.
- Doze: high-priority user-visible messages may wake the device; delivery is best effort.
- Silent ringer: alarm audio uses Android alarm audio attributes, which are distinct from ringer volume; behavior depends on local settings.
- Do Not Disturb: alarms must be allowed by user's settings; do not silently override.
- No internet: remote command cannot arrive; only explicitly configured local fallback may ring.
- Force-stopped or powered off: remote alarm is not reliable/available. Explain that the user may need to reopen app after force-stop.
- Reboot: restore allowed local fallback after OS permits it; remote delivery requires device availability and may require first unlock. Never auto-replay an old remote event.
- Bluetooth/headphones: routing depends on system; show test guidance and respect local choices. Do not force unsafe loudness.

---

## 2. Architecture and stack

| Layer | Implementation |
|---|---|
| Android | Kotlin, Jetpack Compose + Material 3, coroutines/Flow, AndroidX lifecycle, Room (durable commands/events), DataStore (settings), WorkManager (bounded retries for acknowledgments) |
| Web | React + TypeScript + Vite, React Router if needed, responsive CSS, accessible components, Firebase Web JS SDK, PWA manifest and service worker |
| Authentication | Firebase Auth with email/password for two pre-provisioned accounts; email verification or admin-provisioned verified identities; no public enrollment UI; signed role claims |
| Backend | TypeScript Firebase Cloud Functions 2nd gen, callable HTTPS APIs, Firebase Admin SDK, Firestore transactions, FCM server-side messaging |
| Storage | Firestore for canonical pairing, policy, session and status; local Room/DataStore for fail-safe receiver state |
| Hosting | Firebase Hosting for HTTPS PWA; Firebase Functions endpoint |
| Tests/CI | Firebase Emulator Suite, Vitest, Firebase Rules Unit Testing, Playwright + WebKit, JUnit, Android instrumentation, GitHub Actions |
| Time | UTC instants for server timestamps; IANA receiver time zone for allowed hours and schedules; monotonic clock for local playback timeouts |

No WebSocket or long-running background service while idle. Use Firebase Cloud Messaging to wake Android for an authorized, short-lived foreground alarm operation. Use Firestore listeners only for active UI, never as the background command delivery mechanism. The iPhone is a sender and does not need APNs, background scheduling, a native app or critical alert permission.

### 2.1 System diagram

```mermaid
flowchart LR
  W[iPhone PWA] -->|Firebase ID token| F[Callable Cloud Functions]
  A[Android receiver] -->|Authenticated policy and device APIs| F
  F --> D[(Firestore)]
  F -->|Server-only high-priority FCM| C[Firebase Cloud Messaging]
  C -->|Short-lived command| M[Android messaging service]
  M --> V[Local authorization and dedup]
  V --> R[Alarm foreground service]
  R --> Q[Audio, notification, lock-screen UI]
  R -->|Durable disposition and ack| F
  A -->|Stop and disarm locally immediately| R
  D -->|Authorized read-only listener| W
  L[Local AlarmManager fallback] --> R
```

### 2.2 Repository

```text
wakemate/
  README.md
  IMPLEMENTATION_STATUS.md
  SECURITY.md
  .gitignore
  .github/workflows/ci.yml
  docs/
    architecture.md
    setup-firebase.md
    install-android.md
    install-iphone.md
    iqoo-device-test.md
    deployment.md
    troubleshooting.md
    data-model.md
    test-matrix.md
  android/
    gradlew
    gradlew.bat
    gradle/wrapper/
    gradle/libs.versions.toml
    settings.gradle.kts
    build.gradle.kts
    app/
      build.gradle.kts
      src/main/
        AndroidManifest.xml
        java/.../wakemate/
          app/
          auth/
          pairing/
          settings/
          notifications/
          messaging/
          alarms/
          data/
          network/
          ui/
        res/
      src/test/
      src/androidTest/
  web/
    package.json
    package-lock.json
    vite.config.ts
    src/
      auth/
      api/
      components/
      pages/
      hooks/
      pwa/
      styles/
    public/
      icons/
      manifest.webmanifest
    tests/
  functions/
    package.json
    package-lock.json
    src/
      index.ts
      auth.ts
      pairing.ts
      devices.ts
      policies.ts
      sessions.ts
      dispatch.ts
      acknowledgments.ts
      rateLimit.ts
      validation.ts
      errors.ts
      time.ts
    tests/
  contracts/
    command.schema.json
    status.schema.json
    fixtures/
  firebase.json
  firestore.rules
  firestore.indexes.json
  .firebaserc.example
  scripts/
    provision-users.ts
    verify-config.sh
    build-apk.sh
    smoke-test.ts
```

Use a stable owner-approved Android package name such as `app.wakemate.privatealarm`. Prefer native Kotlin (not a WebView, React Native or Flutter) for the alarm receiver. Keep Gradle, Android SDK and local configuration reproducible across the user's MacBook Air and CI.

---

## 3. User experience and design

### 3.1 Design language

Create an original, premium, calm morning-themed interface. Warm cream/light and deep ink/dark themes, purple accent, coral for trigger/stop, clear status indicators, generous spacing. Avoid stock dashboards and excessive decoration. Use platform-native patterns where appropriate. Include original app icon (simple rising sun + alarm bell), appropriate safe-area support, and high contrast. Respect reduced-motion and dynamic text settings; never depend on color alone. Minimum touch target ~44pt web / 48dp Android. No unnecessary account information shown on lock screen.

### 3.2 Android screens

1. **Welcome / authentication:** private app; sign in, password reset; no public sign-up. Clearly state that paired friend can trigger an alarm only with consent.
2. **Setup checklist:** notification permission, full-screen alarm permission when applicable, alarm audio test, Do Not Disturb check, iQOO background settings guide. Optional exact-alarm access for fallback. Display actionable warnings, never fake approval.
3. **Home:** prominent armed/disarmed toggle, friend name/pairing state, time window, next fallback time, test alarm button, device readiness and recent event.
4. **Pairing:** create one-time code; expiry countdown; copy/share; QR optional only if useful; pending controller identity; approve/reject; revoke existing pairing with confirmation.
5. **Settings:** allowed days/window and time zone, local alarm sample and volume guidance, max ring time/retry preference within hard limits, optional local repeat, optional math confirmation, fallback schedule, privacy/history.
6. **Ringing screen:** large time, “Wake up!” and sender display name if allowed, elapsed duration; large Stop, optional Snooze where enabled, I'm awake. Stop immediately works without network or solving a puzzle. If puzzle is enabled, it affects confirmation only, never the ability to stop/disarm.
7. **Diagnostics:** active permissions, FCM registration status, last real contact, test alarm, fallback scheduling status; guide to iQOO settings; sanitized export for debugging.
8. **History:** session and attempts, true state (requested, received, ringing, stopped, confirmed awake, failed, expired), timestamp, privacy controls.

### 3.3 iPhone PWA screens

1. Sign in using provisioned controller account.
2. Enter pairing code; show “waiting for approval” until owner approves on Android.
3. Dashboard: receiver display name; remote enabled/disabled; authorized time window; large “Wake him up” button; latest status and timestamp; “Ring again” when eligible.
4. Live session view: awaiting recipient, received, ringing, stopped/unconfirmed, awake, expired, unavailable. Show countdown to next allowed retry. A press during a live ring must not stack audio; surface “Already ringing” instead. Use explicit confirmation for a manual re-trigger after a local Stop (and only if policy still allows). A confirmation of awake ends the session.
5. Settings: account sign-out, unpair (removes controller authority), install instructions, basic history.
6. Install helper for iPhone Safari: Share → Add to Home Screen (label may vary by iOS release). Launch standalone and verify login continuity. Browser mode remains fully supported.

When offline, UI may show cached data with a stale indicator, but disable alarm submission; never queue an alarm for later send via service worker/background sync. On reconnect, refresh state before enabling controls. Do not persist credentials manually in localStorage; use supported Firebase Auth persistence. Never cache authenticated API responses. Keep command button disabled while request in flight; only show delivery after an actual recipient acknowledgment.

---

## 4. Identity, pairing and permission model

### 4.1 Accounts

Create two private accounts through a controlled Admin SDK script or Firebase Console. Provision role custom claims (`receiver` / `controller`) and an `approved: true` claim. Validate identity, verified email/admin-approved identity policy, role and approval server-side on every API; claims may need token refresh following provisioning. No endpoint may grant itself a role. Disable public sign-up where supported; assume a malicious third party may still create an unapproved Firebase Auth account, so deny all backend APIs and Firestore reads to unapproved identities regardless. For a strictly private launch, also check a backend-controlled membership record for immediate account disable.

Use Firebase Auth SDK for both platforms, no custom password database. Implement sign-out/re-auth and password-reset guidance. Owner logout clears local authority, stops remote alarm, unregisters token when online, and disarms remote access.

### 4.2 Pairing flow

1. Owner signs in and registers the selected Android installation.
2. Owner generates code via authenticated backend. Use crypto-secure randomness (8 chars from a 32-character unambiguous alphabet, ~40 bits), expiry 10m. Store only HMAC-SHA256 of normalized code using backend Secret Manager key, not plaintext. Never log the code; expire old invite on regeneration. Show full code only in immediate response.
3. Friend signs in and redeems code. Endpoint validates account, rate limits, checks expiry, and consumes code atomically in a transaction. Create PENDING pairing and record both UIDs. Code cannot be redeemed again.
4. Receiver UI shows pending controller account display name/email hint and explicit approval controls.
5. Owner approves pairing; server creates ACTIVE pairing with monotonic `pairEpoch`; receiver syncs and persists authority locally, then reports policy readiness.
6. Until consent and device setup are both ready, commands are blocked.
7. Owner revokes pairing or disables feature immediately on-device, stops any remote alarm, increments or invalidates local authority, writes tombstone/durable pending sync. Backend removes active authority, terminates session, increments pairing/policy revision. Controller's UI updates. Offline disable is locally effective immediately; backend may temporarily accept requests until synchronization, but Android rejects them.
8. Re-enable or re-pair only after authenticated reconciliation with server, new policy revision and explicit owner interaction. Never auto-arm after reinstall, logout, restore, device replacement or app data reset.

### 4.3 Trust boundaries

- FCM Admin credentials remain in Cloud Functions runtime using managed identity; no service-account file in app, frontend or APK.
- Firebase public project config is not equivalent to a server secret; apply API restrictions as appropriate and enforce auth/rules server-side.
- Do not use FCM topics for private alarm dispatch. One currently registered device token only.
- Device-token registration is receiver-only, bound to the approved owner and stable random per-install ID; handle token rotation with `onNewToken`, owner session changes, and invalid token cleanup. Require explicit confirmation to replace installation; old device locally cleared on sign-out and rejects old commands once informed. Treat replacement as new epoch, require re-arm; disclose that offline old devices cannot be instantly remotely synchronized, so commands expire rapidly.
- All alarm control endpoints validate current pairing + device + armed status + policy window + session quotas. Local app independently checks persisted authority, pair ID, epochs, device ID, disabled state, current local time and expiry.
- Strictly validate data types, lengths and allowed values. No arbitrary FCM routing, sound URI, URL, volume, shell command, or free-form remote execution in command payloads.
- Only internal app components may start the alarm service; non-exported service/activities/receivers except documented system-required entry points; immutable PendingIntents and unique request codes. Reject unknown actions and external intent data. Do not provide a public deep-link for triggering sound.
- Consider App Check as defense in depth; validate actual distribution compatibility (sideloaded Android APK may not satisfy Play Integrity's default recognition requirements). Never ship a public debug App Check token or treat App Check as user authorization. Use auth, explicit enrollment and rate limits even without App Check.
- Use generic errors for invalid/expired invite so guessing does not reveal whether an account exists. Limit code attempts per controller + broader project/IP where available. No plaintext tokens, code, credentials or unnecessary personal fields in logs.

---

## 5. Data model and Firestore rules

Use server timestamps; all fields validated by server endpoints, not accepted blindly from clients. Start with one device and one active pair. Use documents with predictable indexed queries, no unbounded arrays.

| Collection / document | Important fields |
|---|---|
| `members/{uid}` | role, enabled, displayName, createdAt |
| `receivers/{uid}` | activeDeviceId, activePairId, policyRevision, armed, allowedDays, startMinute, endMinute, timezone, requireConfirmation, localRepeatEnabled, updatedAt |
| `devices/{deviceId}` | ownerUid, platform, fcmToken (server-only), tokenUpdatedAt, appVersion, enabled, registrationEpoch, readiness, lastContactAt |
| `pairs/{pairId}` | receiverUid, controllerUid, trustedDisplayNames, status (PENDING/ACTIVE/REVOKED), pairEpoch, createdAt, approvedAt, revokedAt |
| `invites/{hmacDigest}` | receiverUid, status, expiresAt, consumedBy, createdAt; server-only |
| `sessions/{sessionId}` | pairId, receiverUid, controllerUid, deviceId, status, createdAt, expiresAt, attemptCount, activeAttemptId, nextRetryAt, policyRevision, terminalReason |
| `sessions/{sessionId}/attempts/{attemptId}` | idempotencyKeyHash, sequence, requestedAt, expiresAt, dispatchStatus, transportMessageId (internal or separate), deviceStatus, ackAt, startedAt, endedAt, terminalReason |
| `dispatchOutbox/{attemptId}` | immutable target & command metadata, delivery lease, attempt count, dispatch result, expiresAt; server-only |
| `requestKeys/{hash}` | actor, operation, resource binding, resultId, expiresAt (e.g. 24h); server-only |
| `rateLimits/{key}` | windowStart, count, cooldownUntil, expiresAt; server-only |

Suggested minimal safe read views:
- `pairViews/{pairId}`: client-safe status, identities, authorized participants, policy and live session pointer.
- `sessionViews/{sessionId}`: client-safe status, timestamps, reason, remaining attempts and next retry; no device tokens, internal IDs not needed by UI or transport credentials.
- Optional `receiverViews/{uid}` and sanitized history query scoped to owner.

Prefer explicit projection docs updated transactionally with source mutations. Do not let the browser read the private device docs. Configure rules deny-by-default. Approved/current members can read only their authorized views where participant UID matches. For sensitive pairing revocation use membership and canonical active pairing check in rules; test access after revoke, including queries and direct document gets. No client writes to authoritative collections, even to its own status. All mutations only via callable backend (Admin SDK bypasses rules, so explicit authorization in each function is required). Limit list queries and avoid exposing other users' data. Use the emulator to test forbidden access with a third account.

Firestore TTL, where enabled, handles eventual deletion rather than exact-time enforcement; always enforce expiresAt at read/dispatch time and apply explicit cleanup in maintenance. If parent session is deleted, clean subcollections separately; TTL does not cascade to subcollections. Provide a private data-deletion script and explain platform billing for automated cleanup.

---

## 6. Backend API contract

Use callable HTTPS functions, typed request/response schemas (e.g. Zod). Firebase ID token on every protected call; server derives actor UID and role, ignores caller-supplied actor. Choose a nearby supported deployment region and co-locate Firestore/Functions where possible; document chosen region and configure SDK clients. Auth claims + membership validation centralized. Server timestamps authoritative and consistent. Expose stable machine-readable error reasons.

| API | Caller | Request / effect |
|---|---|---|
| `registerDevice` | Receiver | installationId, fcmToken, appVersion; bind or rotate token; explicit replacement flow |
| `createPairCode` | Receiver | Returns code + expiry once; invalidates previous invite |
| `redeemPairCode` | Controller | code; atomic consume, creates PENDING pair |
| `resolvePair` | Receiver | pairId, approve/reject; validate pending ownership |
| `getMyState` | Both | Sanitized authoritative role/pair/policy/session snapshot |
| `setPolicy` | Receiver | expectedRevision, armed, days, window, tz, repeat preference; validates changes, CAS, session cancel on disarm or relevant policy change |
| `reportReadiness` | Receiver | deviceId, policyRevision, local permission and armed readiness summary, appVersion |
| `triggerAlarm` | Controller | pairId, idempotencyKey, optional existingSessionId; creates a session/attempt or returns existing result |
| `ackEvent` | Receiver | deviceId, sessionId, attemptId, eventId, eventType, localOccurredAt, reason enum; auth-bound, idempotent, monotonic merge |
| `revokePair` | Either participant | pairId; cancels authority and session; receiver local revoke first |
| `unregisterDevice` | Receiver | deviceId; disables routing and related armed state |

Useful errors: UNAUTHENTICATED, UNAPPROVED, INVALID_INVITE, EXPIRED_INVITE (generic publicly), PAIR_PENDING, PAIR_REVOKED, REMOTE_DISABLED, OUTSIDE_WINDOW, DEVICE_NOT_READY, COOLDOWN (include nextRetryAt), SESSION_LIMIT, ALREADY_RINGING, ALREADY_AWAKE, CONFLICT, INVALID_TOKEN, TEMPORARILY_UNAVAILABLE. Do not reveal other accounts' internal data in errors. Display friendly versions in clients.

### 6.1 Trigger transaction and dispatch

Implement `triggerAlarm` as two stages, not a transaction wrapping a network call.

A. Transaction:
- Authenticate controller; read the active pair, receiver policy/device, readiness, active session, current rate limit and idempotency record.
- Validate active enrollment, roles, allowed hours/days according to receiver IANA time zone (handle cross-midnight with explicit start-day semantics), eligibility, cooldown, attempt and session caps.
- If same idempotency key and same normalized operation: return same attempt/session. If bound to a different operation: conflict.
- For an existing active attempt with no terminal outcome, don't create a new alarm until its validity/ring window has ended or its explicit outcome permits a retry. Return already ringing/in-progress with correct state; do not restart playback. Use bounded uncertainty timeout if no ack.
- If session confirmed awake, stop and block further attempts for this wake-up window unless the owner deliberately opens a new window/re-arms. Subsequent controller taps alone cannot reopen it.
- Create the attempt with UUID, sequence, immutable issue/expiry timestamps, current epochs, and atomic outbox row; update limits, session and safe projections. Store idempotency result.
- Commit.

B. Dispatch:
- Outbox worker or Firestore-triggered Function claims an atomic short lease. Re-check current pairing, armed policy revision, epoch, device registration, session status and expiry immediately before sending.
- Send FCM outside transaction using Admin SDK to exactly the registered token. Update outbox and status. Use retry only for transient failures, bounded to the original expiry deadline, same attempt ID. If a worker crashes after sending before recording result, eventual redelivery of the same ID is safe because Android deduplicates.
- Permanent token error marks device unavailable and asks owner to reopen/re-register. Avoid retries past expiry. Cap worker attempts and runtime. Functions event delivery is at-least-once; design for it. Use a bounded retry strategy or Firestore trigger retry and lease recovery; document how any abandoned outbox items are reconciled without sending late messages. If expiry elapses, mark expired on backend read/reconciliation and UI timer; do not depend on a continuously running process.
- Treat FCM message ID as accepted for delivery, NOT delivered to device. On dispatch failure, show honest error, no fake ringing.
- If cancellation races with an already sent message, the receiver's local policy/terminal state and short expiry provide defense in depth. No claim of instant network-wide revocation on an offline device.

### 6.2 FCM command format

Use a supported current Firebase Android messaging API capable of user-visible urgent delivery. Start with documented legacy high-priority **data-only** FCM plus Android `onMessageReceived` if the pinned SDK/API supports it: a notification-only or mixed payload may be handled by system tray without invoking wake-up code when backgrounded. Firebase documentation now also describes AndroidConfigV2 and notification callbacks; if using that newer API, verify callback behavior under lock/Doze before adopting it. Never depend on a tap to produce the core alarm.

Example logical command (data values serialized as strings in legacy FCM):

```json
{
  "v": "1",
  "type": "REMOTE_ALARM",
  "sessionId": "uuid",
  "attemptId": "uuid",
  "sequence": "1",
  "pairId": "uuid",
  "pairEpoch": "3",
  "policyRevision": "8",
  "deviceId": "uuid",
  "registrationEpoch": "2",
  "issuedAtMs": "1797487200000",
  "expiresAtMs": "1797487230000",
  "maxRingSeconds": "90"
}
```

Numbers here are illustrative fixtures, not live commands. Calculate real TTL as remaining validity, up to 30 seconds; ensure backend and device reject expired requests, including messages delivered after reconnection. For strict immediate-only behavior TTL=0 may discard a message when delivery cannot occur immediately; choose after physical tests. Use high priority only for eligible user-visible alarm commands, not status sync or polling. No sensitive personal data in payload. Validate schema at both ends. Do not set a collapse strategy that accidentally replaces distinct attempts; duplicate transport messages must map to same attempt ID.

---

## 7. Android implementation details

### 7.1 Build and permissions

Target current stable Android SDK and test the iQOO OS version; minSdk 26 is a reasonable initial decision if dependencies support it. Avoid deliberately targeting old APIs to bypass restrictions. Manifest will need core permissions appropriate to selected implementation:

- INTERNET
- POST_NOTIFICATIONS (runtime prompt API 33+)
- FOREGROUND_SERVICE and applicable FOREGROUND_SERVICE_MEDIA_PLAYBACK
- VIBRATE (optional owner-enabled)
- WAKE_LOCK (only bounded while playing if necessary)
- USE_FULL_SCREEN_INTENT when applicable to alarm UI, gated by Android 14+ settings and policy
- SCHEDULE_EXACT_ALARM if implementing owner-scheduled exact fallback through special access; verify appropriate alternative for alarm-only app distribution; do not request both indiscriminately
- RECEIVE_BOOT_COMPLETED only to restore explicitly enabled future fallback alarms after boot.

Do not request microphone, contacts, location, storage, AccessibilityService, Device Admin or unrelated special access. Notification and FGS restrictions vary with Android version. Check permissions rather than assuming manifest declarations suffice. For full screen on API 34+, use `NotificationManager.canUseFullScreenIntent()` and supported settings intent when needed. If denied, show high-importance notification and accessible Stop; no background Activity launch hack. Treat Do Not Disturb as a user-controlled condition. No automatic system volume modification.

### 7.2 Setup and device registration

- Authenticate via Firebase Android SDK. Persist secure local settings, installation ID and authorized pair/policy snapshot (no plaintext passwords).
- Initial registration + token refresh via `FirebaseMessagingService.onNewToken`; reconcile on app launch; keep token upload bounded.
- Owner arms only after confirmed pairing, valid installation, permission readiness and server policy revision. Disable locally first; enable server handshake then persist local armed with matching revision and report readiness. If partially completed, default disarmed.
- Use local stored policy revision, pair epoch and installation epoch when verifying commands. Use a serialization mechanism for command handling and UI actions (e.g. repository mutex plus Room transactions). Persist terminal/disarm decision before it can be overridden by late arrivals. Fail closed if local authority missing, mismatched or corrupted.
- Config changes must round-trip to backend with expected revision; local deny/off decisions win during sync. A stale successful server response must never re-enable a locally disabled switch.

### 7.3 Receive and play flow

1. `WakeMessagingService` receives real FCM data on a worker thread. Parse strict schema; reject malformed payloads, unsupported version/type, expired/implausible timestamps, wrong installation/pair/revision, disabled state, outside allowed time/day, locally terminated session or previously processed attempt. Bound clock skew and warn on unreasonable device clock. Never fetch arbitrary remote audio or rely on network for audio.
2. Atomically reserve the attempt in Room; enforce owner-selected duration, max attempts, cooldown and overall caps locally as well as on backend. Reject duplicate while pending, ringing or terminal. Handle out-of-order sequences; local terminal tombstones reject repeats after awake/disarm. If another alarm is actively ringing, do not create a second player; acknowledge busy/already ringing.
3. Quickly post a user-visible alarm notification and start the appropriate foreground service when permitted. Check actual received FCM priority and Android restrictions. Starting media playback foreground service may be allowed for high-priority FCM, but not if Android downgraded the message; catch `ForegroundServiceStartNotAllowedException`/security failures and show an actionable notification with honest failed/degraded status. If launch fails do not secretly bypass OS restrictions or repeatedly restart services.
4. `AlarmPlaybackService` is non-exported; calls startForeground promptly with required type and notification. Re-validates local authority and expiry immediately before playback; reserves single playback instance; has explicit immutable actions for Stop/Snooze/I'm awake. Use safe service lifecycle (prefer non-sticky for remote commands), do not restart old remote alarms after crash or force-stop. If process dies before playback, mark failed/interrupted on restart; never silently replay expired command.
5. Play bundled local sound through MediaPlayer or appropriate native playback API with `AudioAttributes.USAGE_ALARM` and appropriate content type. Use one loop player. Respect local alarm audio settings, reasonable ramp and audio focus; notify about zero alarm volume or device routing. Use vibration only if owner opted in. Acknowledge playback started only after actual player start success, not merely receipt or service launch. Acknowledge that hardware audibility cannot be proven by software.
6. Maintain hard timeout using monotonic elapsed time; enforce earlier of 90s/default configured duration, session deadline and end of allowed window. Limit wake lock with timeout, release it and audio focus, stop vibration, release player and remove foreground notification on completion, user action, unpair, policy disarm or error.
7. Show lock-screen alarm activity via supported high-priority CATEGORY_ALARM notification with full-screen PendingIntent when granted/applicable; use setShowWhenLocked/setTurnScreenOn as appropriate for that UI. Do not attempt to unlock secure lockscreen or circumvent Android background launch restrictions. If actual screen remains locked or full-screen denied, still provide the supported notification and Stop.
8. Store acknowledgment event durably in Room and send via authenticated API promptly when network is available. Use bounded WorkManager retry/expedited work as appropriate for pending acknowledgments, not as a precise alarm scheduler. Queue events ordered per attempt, idempotently submitted. Show pending sync if offline, no status claim on web until backend receives it.
9. Local Stop ends sound immediately. Default: stops current attempt and cancels local repeat; permits a new explicit controller request only within limits and policy. Local I'm awake marks session terminal, blocks further commands for that window, syncs confirmation. Disable switch stops and blocks all remote alarms immediately, including queued ones. Optional snooze must be local, bounded and cancelable; only schedule it if the owner explicitly selects it, not from a remote command. Finish all actions safely if network unavailable.

### 7.4 Notification channels

Create visible alarm channel with high importance and alarm category. Use separate channel for general status notifications. To avoid double audio, design the alarm notification to be visible without an extra competing sound when the service plays the actual alarm; test head-up and full-screen eligibility on target Android. For degraded mode, provide an appropriate alert/notification that honestly indicates it could not start continuous alarm playback. Channel behavior can be changed by the owner in system settings; inspect and display relevant warnings. Once created, do not assume channel properties can be overwritten. Provide a Stop action even if Activity cannot launch. Never simulate a phone call.

### 7.5 Local fallback alarm

Store a separate explicit local fallback time/day schedule (suggest 06:05) using AlarmManager.setAlarmClock or documented supported exact-alarm method with permission. Check canScheduleExactAlarms when required, request supported access through system settings and gracefully handle refusal. Do not guarantee exact scheduling without access; provide approximate or disabled fallback and clearly label. Compute next calendar occurrence in owner time zone, use unique immutable PendingIntent, reschedule after fire/boot/time zone or clock change and when permission granted. Do not start playback directly at boot; restore only future scheduled events and respect first-unlock constraints. On fallback trigger, use same native alarm service through a locally authorized action. If already awake in that day's window, avoid duplicate fallback; owner can independently decide whether local fallback remains enabled when remote mode is disabled. When remote alarm and fallback overlap, merge to one safe playback; never stack audio. No network dependency or remote command queue.

### 7.6 iQOO/Vivo reliability guide

Provide a device-specific checklist, with exact menu labels only after verifying the actual OS build. Likely settings include notifications, alarms & reminders, full-screen alerts, app battery/background usage, auto-start if available and Do Not Disturb exceptions for alarms. In-app guidance should open documented settings screens or show steps; never automatically modify proprietary settings or use unsupported battery-optimization bypasses. Test overnight without USB/ADB connected, screen off and device idle. If the vendor OS kills the app despite configuration, report that limitation and recommend the local fallback; no unconditional promises.

---

## 8. State machines and delivery semantics

### 8.1 Pair state

```text
UNPAIRED -> INVITE_CREATED -> PENDING_APPROVAL -> ACTIVE/DISARMED
  -> ACTIVE/ARMED -> ACTIVE/DISARMED or REVOKED
PENDING_APPROVAL -> REJECTED/EXPIRED
REVOKED -> fresh invite only
```

### 8.2 Session/attempt status

Keep transport and device state separate instead of one ambiguous boolean.

- Session: OPEN, AWAKE_CONFIRMED, ENDED, CANCELED, EXPIRED. Final states immutable (except audit metadata).
- Dispatch: REQUESTED → QUEUED/LEASED → FCM_ACCEPTED or SEND_FAILED / EXPIRED.
- Device: NO_ACK → RECEIVED → RINGING → STOPPED / TIMED_OUT / INTERRUPTED; REJECTED/FAILED allowed from earlier valid states; AWAKE_CONFIRMATION can finalize an open session. No later receipt/regressive event changes terminal status.
- If no receipt by command expiry, show “No confirmation — phone may be offline or restricted” rather than “delivered.” Allow a new bounded attempt when eligible. If receipt but no ringing ack, show received not ringing. If ringing status grows stale past expected duration, show “Last reported ringing; waiting for update,” not a permanent guarantee. Mark backend local-sync statuses as observed, not inferred.
- Store events with stable event ID, attempt ID and sequence/revision. Merge idempotently in transaction; acknowledge duplicate events harmlessly. Preserve local occurred time for display/audit but server receipt time controls lifecycle. Out-of-order events must not regress state; accept a valid terminal local action even if intermediate ack was lost. Ignore stale event's effect on a newer session.
- A canceled/disarmed/awake session cannot be revived by delayed dispatch or ack. Session confirmation is not reset merely because the friend reloads the page.

### 8.3 Controller status copy

| Internal event | User sees |
|---|---|
| trigger committed | Alarm requested |
| FCM accepted | Sent — waiting for phone |
| RECEIVED | Phone received the request |
| RINGING | Alarm started ringing |
| STOPPED | Alarm stopped — not yet confirmed awake |
| AWAKE_CONFIRMED | Bhupesh confirmed he's awake |
| No ack by expiry | No confirmation; try again if allowed |
| Outside window | Wake-ups allowed 05:30–07:00 |
| Remote disabled | Bhupesh has turned off remote alarms |
| Token invalid / permission failure | Phone not ready — ask him to check setup |
| Cached/out of date | Last updated at … |

“Connected” should mean a real recent event/registration, not proof the phone is currently reachable. Use “Paired” as default; show last contact timestamp separately.

---

## 9. PWA technical requirements

- Vite React TS production build; route handling configured with Firebase Hosting rewrites. Responsive down to 320px; test current iPhone Safari and standalone Home Screen display; support desktop for testing.
- Valid manifest with name, short_name, start_url, display standalone, theme/background, 192/512px and maskable icons; apple-touch-icon, safe-area CSS and appropriate mobile viewport. Use HTTPS.
- Service worker caches only versioned static shell/assets and safe offline screen. Do not cache Firestore/functions auth responses, FCM data, or session endpoints; no alarm background sync or offline queuing. Show a manual update action if SW version changes. Avoid service worker trapping users on old builds.
- Firebase Auth initialization and protected routes; no access to unapproved roles. Persist only via Auth SDK. Logout clears reactive state and sensitive UI. Rehydrate real status on foreground/resume/focus.
- A single authenticated callable client for API methods; typed responses. Generate random idempotency key once per deliberate controller action and keep it across automatic HTTP retries with bounded retries; new explicit retry gets a new key. Retry only transient network failures and show ambiguous status until reconciled. Do not retransmit a request without checking expiration and existing status.
- Firestore subscribe to authorized pair/session view while page active; unsubscribe on navigation; timeouts locally update labels based on server timestamps without modifying authoritative state.
- Browser timers are not reliable while iPhone is locked or Safari suspended. Do not implement unattended automatic repeats using browser timers. MVP repeat button requires open page. If enabled, bounded repeat pattern runs on Android under owner consent while its foreground alarm service is active. Future genuinely new server-driven retries require a scheduler/Cloud Tasks with revocation checks and cost approval; see phase 2.
- Use WebKit browser automated tests as approximation, then manual Safari and Home Screen on actual iPhone.

---

## 10. Security, privacy and cost safeguards

### Threats and controls

| Risk | Mitigation |
|---|---|
| Random stranger triggering alarm | Pre-approved roles, pairing approval, server and local permission checks |
| Brute-force code guesses | Random high-entropy code, HMAC at rest, expiry, one-time consume, rate limits, generic error |
| Stolen or stale auth | Approved membership check, token refresh/revocation procedures, session sign-out, no auto re-arm |
| Flooding, accidental taps | Atomic cooldown, global/pair/actor/device quotas, per-session caps, one playback instance, visible stop |
| Late push while asleep later in day | Short TTL, issued/expires check, local window, pair/policy revision, terminal tombstones |
| Replay / duplicate worker | Idempotent backend request/outbox, Android Room uniqueness, no repeated start after terminal |
| Data leak | Firestore deny-by-default, client-safe read projections, server token storage, redact logs |
| Network loss while ringing | Offline Stop/disarm, local hard timeout, durable ack queue |
| Changed permissions | Readiness check plus local final checks, degraded notification/reporting |
| Unsafe volume | Local owner volume choice, ramp and test, no forced max/system volume changes |
| Cloud abuse / unexpected bill | Restrict membership, bounded dispatch, maximum function instances, no idle instances unless approved, billing alerts and quotas |

Collect minimum data: account identity/display name, pairing, device push token, owner-selected allowed hours, attempts and acknowledgments. No location, microphone, photos, contacts, browsing or continuous surveillance. Explain data retention and deletion; delete/revoke identity with documented operator process. Store logs with opaque IDs; do not log invitation codes, FCM tokens, complete auth identity data or ID tokens. Set accessible error states rather than exposing stack traces.

Rate limits: start with 30s retry cooldown, 5 attempts per wake-up session, no more than 10 accepted remote attempts per receiver/day (hard upper cap), five invite redemption failures per approved controller per 10min with additional backend-wide defenses. Expose user-friendly next eligible time. Verify atomic rate policy, not just frontend debouncing. Validate quotas with security tests.

Cost: Firebase Cloud Messaging is generally no-charge; Hosting, Firestore and Functions have quotas/pricing. Deploying Cloud Functions typically requires the Blaze billing plan with linked billing account, even if usage remains within included quotas. For two people cost may be negligible or zero at low usage, but is not guaranteed. Confirm current pricing and owner billing consent before production deploy. Set budget alerts (not a hard spend cap), max instances (e.g. 1–2 for MVP), minInstances=0, restrained logs, limited Function timeouts and rate limits. Avoid unnecessary periodic jobs. If billing card is unacceptable, use local emulators for development and propose a separately approved free-tier serverless backend using Firebase Admin credentials securely; do not falsely label it always free or silently change stack.

---

## 11. Build phases (deliver sequentially)

### Phase 0 — Project bootstrap, contracts and setup

- Scaffold Android, web, Functions, Firebase config, contracts, docs and CI.
- Configure local Firebase emulator for Auth, Firestore and Functions; create test user fixtures; production config separated from emulator.
- Create clear environment instructions: required JDK, Android SDK, Node, Gradle, Firebase CLI, Git. Define env example with placeholders, never secrets.
- Implement request/command schemas and shared fixtures. Verify all projects compile.
- **Exit:** reproducible local setup commands, clean build/test baseline.

### Phase 1 — Prove alarm reliability first (critical path)

- Build Android native alarm engine, Setup screen, test alarm, Stop, timeout, audio, notification and full-screen fallback.
- Build FCM message handler, device registration, strict local authorization test fixtures. Set up development Firebase project when approved.
- Create a minimal authenticated callable sender and a minimal iPhone test page; test one real command with explicit owner approval. Keep development trigger restricted; delete or secure test endpoints before production.
- Real iQOO smoke test: foreground, locked screen, task swiped, Doze and several idle periods, both Wi-Fi and mobile data. Validate actual sound and actual ack. Record evidence and limitations.
- **Exit:** actual remote alarm plays and stops; if OS/device blocks, diagnose before expanding scope.

### Phase 2 — Private accounts, consent and pairing

- Provision users, claims and member check.
- Implement invite creation, redemption, approval, revoke, device registration replacement, policy update and readiness.
- Implement rules and projections; local data persistence and immediate disarm.
- **Exit:** both users can authenticate and pair; third account cannot access/trigger; revoked/disabled/expired commands fail closed.

### Phase 3 — Sessions, retry and truthful live status

- Implement transactional trigger with idempotency keys, outbox lease/retry, TTL and FCM Admin transport.
- Android dedup, checks, terminal tombstones, durable event queue, server acknowledgment merge.
- Implement status views and live listener in PWA, cooldown and bounded re-trigger.
- **Exit:** duplicate retry does not create multiple players; status tracks actual playback, local stop and confirmation; race and stale delivery tests pass.

### Phase 4 — Complete polished UIs and PWA installation

- Finish all Android screens and settings; iPhone pairing/dashboard/status/history, install UX and offline protections.
- Implement local fallback scheduling and optional local bounded repeat/math confirmation after core stable.
- Add accessible themes, icons, real errors, setup test, battery guide, privacy copy.
- **Exit:** polished flows, no fake buttons or placeholder runtime data, successful Home Screen launch.

### Phase 5 — Release hardening and deployment

- Run tests below, security review, dependency audit, secret scan, CI.
- Set up production Firebase project with owner consent, private accounts, Firestore rules/indexes, Functions and Hosting; deploy only after approval.
- Generate signed Android APK with local keystore or protected CI signing. Document SHA-256 checksum, build version, signing-key backup. Avoid debug APK as final release.
- Verify Safari install URL (actual deployed HTTPS URL) and final signed Android install. Test fresh install and upgrade, authentication persistence, revoke/offline behavior and overnight schedule.
- **Exit:** release artifacts, deploy records, test report, known limitations and owner handover.

### Phase 6 — Optional improvements only after MVP

- A server-scheduled bounded retry mode using Cloud Tasks, each task checks active session + policy + owner-configured caps and expiry immediately before send; idempotent attempt IDs; no retries after awake/disarm; separate billing/security approval.
- iPhone notification/status updates via web push if installed and authorized, only if needed. No iOS receiving alarm guarantees.
- Multi-pair access, optional owner-approved custom wake-up message, configurable schedules.
- Avoid calls, stealth service, tracking or intrusive privileges.

---

## 12. Testing strategy and acceptance matrix

Test deterministic business logic using faked clock and transport; test real FCM separately because Firebase Emulator Suite does not prove actual message delivery. Use emulator auth/rules tests to prove security, plus physical devices for system integration.

### 12.1 Automated checks

**Backend unit/integration:**
- Valid pair approval, reject/redeem race, code expiry, code guessed repeatedly, duplicate redemption, wrong actor/role, unapproved account, revoked membership.
- Atomic trigger idempotency when 20 parallel calls share a key: exactly one attempt.
- Different parallel keys: policy permits at most one active attempt; quotas/cooldown enforced.
- Outbox send transient failure, worker duplicate, permanent invalid token, send-then-crash, expiration before retry, disable before dispatch and late ack.
- Session cap, timezone handling, crossing midnight, start/end boundary, weekdays, daily reset; exact equality at expiry.
- Status monotonic despite reordered, duplicate, delayed events and receiver confirmation after earlier ack missing.
- Firestore rules: third party denied direct docs and list queries, private token denied even to controller, client writes denied, revoke removes permission.

**Android unit / instrumentation:**
- Schema/type errors, missing fields, expired/future command, wrong installation, wrong pair/epoch/revision, remote disabled, local terminal session, duplicate or reordered sequence.
- Single-player invariant under concurrent commands, playback canceled by stop/disarm, timeout and permission denied cleanup, no leaked wake lock/player/service.
- Durable ack queue, duplicate event IDs, network reconnect, force-stop/reopen behavior as far as testable, process death and no replay of expired command.
- Local fallback compute and cancel, reboot restore future alarms, DST/time-zone changes, denied exact-alarm permission, remote+fallback overlap.
- Real audio output tested manually, not inferred from mock state.

**Web:**
- Sign in/out, invalid/expired pairing, pending approval, authorized dashboard, button disable while pending/cooldown, correct status, failed request and refresh after unknown result.
- Offline disables sending, cached state marked stale, no service-worker queued command; reconnect does not accidentally send.
- Responsive/mobile layout, keyboard navigation, reduced motion, screen reader labels, real PWA manifest, service worker update.
- No sensitive keys in compiled JS; role changes/revoke reflected.

### 12.2 Physical-device test matrix

Record device/OS/app build, Wi-Fi/mobile status, permission settings, issuedAt, receivedAt, startedAt, observed audible sound, web ack, result, defects. Use explicit test consent; never send test alarms unexpectedly.

| Scenario | Expected result |
|---|---|
| Fresh installation and permissions granted | Test alarm audible; ready status accurate |
| iPhone Safari → unlocked Android | Real alarm, correct live ack |
| Safari standalone home-screen app | Same real request and observable status |
| Android screen off/locked for 30+ min | Starts if allowed, Stop accessible; measure actual latency |
| Overnight idle (at least 2 nights) | Expected remote alert under configured settings; record any missed alarms |
| Doze via ADB then real unplugged idle | Expected best-effort delivery; no fake success if not delivered |
| Android task removed/swiped | Behavior documented; actual playback if delivery permitted |
| Force-stop Android | Do not claim success; app reopen restores proper state |
| Silent ringer / alarm volume nonzero | Alarm evaluated using device's actual settings |
| DND allowing alarms vs blocking alarms | Respect device settings, warning/degraded status as appropriate |
| Full-screen denied | Alarm or supported notification where permitted; usable Stop |
| Wi-Fi and mobile network separately | Works when reachable; measure latency |
| Phone offline, then online after expiry | No stale remote ring |
| Owner offline Stop/disarm | Immediate local sound stop; future stale commands rejected; ack on reconnect |
| Same attempt delivered twice | Exactly one playback start |
| Friend repeatedly taps rapidly | No overlapping or unlimited alarms |
| User confirms awake; friend retries | Rejected until new owner-approved wake-up window |
| Pair revoked immediately before/after send | No fresh eligible command; local checks reject stale delivery |
| Remote toggle off during alarm | Stops immediately, no local repeat |
| Reboot + future fallback | Future schedule restored where permitted, no old remote replay |
| Remote and local fallback same minute | Single sound instance, no competing alarm players |
| Bluetooth/headphones in use | Document actual routing; no forced volume changes |
| iPhone closes/reopens app during session | Correct restored live status |
| App upgrade | Pair remains only if expected; authority fails closed if migrations fail |

### 12.3 Acceptance criteria

- Core real-device flow passes on both phones, with at least 20 authorized test triggers distributed across relevant device states (including multiple overnight/idle trials), recorded sample count/misses and observed latency. Aim for at least 95% successful audible delivery and median start within 3s on reachable, properly configured devices; not a guarantee or a claim from a small sample. If evidence falls short, disclose and diagnose; do not declare tested reliability just from emulators.
- Local Stop must halt audio promptly even when offline (target under 1s) and release resources. Remote disarm takes effect locally immediately.
- No duplicate playback, no old command replay, no forged/unauthorized trigger, no stacking during concurrent requests.
- Real web state shows actual ack; never labels FCM acceptance as delivery/ringing.
- Local fallback fires on tested reachable/normal device settings and while network disconnected; document exact alarm permission limitations.
- All required automated tests pass; CI reproducible; no secrets checked in; deployment and rollback documented.
- Owner can remove pairing or uninstall app normally.

---

## 13. Local development, deployment and handover

### 13.1 Local

Codex should choose exact compatible versions and complete scripts, then document verified commands similar to:

```bash
# after installing supported Node, JDK, Android SDK, Firebase CLI
npm --prefix functions ci
npm --prefix web ci
npm --prefix functions run build
npm --prefix web run build
firebase emulators:start --only auth,firestore,functions
# web development
npm --prefix web run dev
# Android build/test using committed wrapper
cd android
./gradlew testDebugUnitTest assembleDebug
./gradlew connectedDebugAndroidTest
```

Use emulator endpoints correctly: localhost from web, 10.0.2.2 from Android emulator where appropriate, a controlled LAN address for physical development test if explicitly configured. Never accidentally connect debug/emulator build to production. Real FCM requires a real Firebase project and Android configuration; keep a separate dev project where possible. Do not expose emulator services to public internet.

### 13.2 Firebase production prerequisites

1. Owner creates/authorizes Firebase project(s).
2. Confirm region and pricing/billing option. If owner approves Blaze, configure budget alerts and bounded Functions settings; document that alerts are not spending caps.
3. Enable Auth provider, provision two users and claims with script, verify membership records. No password passed as command argument or placed in source.
4. Register Android application ID, download Firebase config, register web app and populate public web client config. Keep service credentials private. Configure authorized Hosting domain and correct functions region.
5. Initialize Firestore, deploy restrictive rules and indexes, configure TTL only after approval. Set invite HMAC key via Firebase Secret Manager, use managed runtime identity with least privilege.
6. Deploy Firebase Functions and Hosting using verified commands and explicit project alias. Run sanitized smoke test. If an actual external deployment is unavailable, leave configuration example and exact manual commands, never claim a deployed URL.

Illustrative deployment commands to validate against project tooling:

```bash
firebase use <approved-project-alias>
npm --prefix functions ci
npm --prefix functions run build
npm --prefix web ci
npm --prefix web run build
firebase deploy --only firestore:rules,firestore:indexes,functions,hosting
```

### 13.3 Android release

Use a release keystore held by owner or secret-managed CI. Never commit keystore/password. Configure signing through local Gradle properties/environment; APK should be self-contained compatible with receiver. Verify signature using Android SDK apksigner, generate SHA-256 checksum and store in release notes. Install via user-approved sideloading (Android's Install unknown apps permissions for chosen installer; do not leave unnecessary permissions on). Updates must use same application ID and signing key. Provide rollback plan that preserves data or explicitly warns of uninstall data loss. Document how to remove application and disable remote mode.

### 13.4 iPhone install

Send the actual HTTPS Hosting URL to friend only when user requests sharing or shares it themselves. In Safari, sign in, open Share and choose Add to Home Screen. Launch icon, verify sign-in persistence, enter pairing code, owner approves. No Apple Developer membership needed for the controller web app. Do not claim that the PWA can itself play remote iOS alarms.

### 13.5 Deliverables

- Complete source repository and README with exact commands.
- Signed APK with version, checksum, release notes (or explicit debug-only output if signing access missing).
- Working HTTPS PWA URL (or deployable dist and documented deployment blocker).
- Firebase config, secure rules, indexes, callable Functions and provisioning script.
- Tests and documented run logs; real-device evidence separated from simulated/emulator passes.
- User setup guide: 5-minute install/pair/arm/test instructions for both phones.
- Troubleshooting/operations guide, billing note, privacy/security checklist.
- Known issues and decisions; no false claims about unperformed actions.

---

## 14. Official implementation references

Re-check these during implementation because SDKs, Android behavior, Firebase pricing and browser installation behavior can change.

- Firebase — Android receive callbacks and notification vs data behavior: https://firebase.google.com/docs/cloud-messaging/android/receive-messages
- Firebase — priority and Doze: https://firebase.google.com/docs/cloud-messaging/android-message-priority
- Firebase — message TTL and acceptance vs delivery: https://firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan
- Android — background foreground-service start restrictions: https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start
- Android — foreground service types and media playback permissions: https://developer.android.com/about/versions/14/changes/fgs-types-required
- Android — full-screen intent changes: https://developer.android.com/about/versions/14/behavior-changes-14
- Android — scheduling alarms: https://developer.android.com/develop/background-work/services/alarms
- Android — exact alarm permission: https://developer.android.com/about/versions/14/changes/schedule-exact-alarms
- Firebase — pricing plan and Cloud Functions billing requirement: https://firebase.google.com/docs/projects/billing/firebase-pricing-plans
- Firebase — pricing: https://firebase.google.com/pricing/
- Firebase — backend security rules and tests: https://firebase.google.com/docs/firestore/security/get-started
- Firebase — callable functions: https://firebase.google.com/docs/functions/callable
- Firebase — transactions: https://firebase.google.com/docs/firestore/manage-data/transactions
- Firebase — emulator setup: https://firebase.google.com/docs/emulator-suite

Reference links are provided for Codex to verify before writing code. The production architecture and feature defaults are deliberately conservative design choices, not claims of tested behavior.

## 15. First message to Codex

Copy this whole file into your repository as `IMPLEMENTATION_PLAN.md` and give Codex this instruction:

> Read IMPLEMENTATION_PLAN.md completely. You are responsible for implementing WakeMate end to end, following the milestones and acceptance tests. Start immediately with the repo inspection, bootstrap and real vertical slice. Implement as much as possible locally and test continuously. Do not stop at a plan or UI mock. Use secure defaults, no embedded secrets, no fake remote alarm or live statuses, and no paid deployment without permission. Keep IMPLEMENTATION_STATUS.md current and ask me only when Firebase access, billing approval, signing credentials or physical-device actions are needed. At the end, produce source, an installable Android build, the iPhone PWA, deployment/setup docs, test results and a truthful list of any remaining blockers.


# Architecture

## Shape of the system

```
 iPhone PWA (controller)                    Android phone (receiver)
   Firebase Auth ID token                     Firebase Auth ID token
        |                                            |
        v                                            v
   Vercel serverless API (TypeScript, Firebase Admin SDK)
        |              |                  |
        v              v                  v
   Firestore      FCM (data-only,     Firestore projection
   (canonical)     high priority)     views (pairViews, sessionViews)
        |
        v
   Alarm playback service (foreground, USAGE_ALARM, hard timeout)
```

- The iPhone only sends. It never receives an alarm and needs no APNs.
- The Android phone only rings. It never accepts a command without a local
  authorization check.
- Firestore listeners are used for live UI only. Delivery is FCM.

## Why the backend is on Vercel, not Cloud Functions

The owner's decision on 17 December 2026: no Blaze plan, so no Cloud Functions.
Firebase keeps Authentication, Firestore and (optionally) Hosting on the free plan.
The request handlers live in `server/` and know nothing about the runtime:

```
api/[action].ts        Vercel adapter: CORS, ID token verification, JSON body
server/router.ts       the HTTP contract: auth, role, validation, error mapping
server/handlers.ts     the action table (one entry per endpoint)
server/*.ts            transactions, policy, dispatch, pairing, state
```

To move back to Cloud Functions, wrap the same table:

```ts
// functions/src/index.ts (not shipped)
import { onCall } from 'firebase-functions/v2/https';
import { runAction } from '../../server/handlers';

export const action = onCall({ region: 'asia-south1' }, async (request) => {
  const name = String(request.data?.action ?? '');
  const ctx = { db: db(), member, nowMs: Date.now(), secret: inviteSecret() };
  return runAction(name, ctx, request.data?.payload ?? {});
});
```

Nothing else changes. The only Cloud Functions-specific behaviour that was dropped
is the Firestore `onDocumentCreated` dispatch trigger; the outbox is now drained
inline after the trigger transaction and by `POST /api/maintenance/reconcile`
(protected by `WAKEMATE_CRON_SECRET`).

## Hosting choice

Vercel serves both the static PWA and API on one origin. The API still checks
browser origins; explicitly allow custom domains even for same-origin requests. Firebase Hosting remains a supported alternative for
the static files only (`firebase deploy --only hosting` with a `hosting` block in
`firebase.json`); if you use it, add the Hosting domain to
`WAKEMATE_ALLOWED_ORIGINS` so the API accepts its requests.

## Trigger flow, in order

1. `POST /api/triggerAlarm` with `{pairId, idempotencyKey}`.
2. `server/router.ts` verifies the Firebase ID token (revocation checked), loads
   `members/{uid}` and enforces the controller role.
3. `server/sessions.ts:commitTrigger` runs one Firestore transaction:
   idempotency record, pairing, receiver policy, device readiness, allowed window in
   the receiver's IANA zone, active session, cooldown, attempt cap, daily cap and
   awake state; then it writes the session, the attempt, the dispatch outbox row,
   the daily counter and the client-safe views.
4. `server/dispatch.ts` claims a short lease in a second transaction, re-checks that
   the pair is still active, the phone is still armed, the policy revision and
   registration epoch still match and the command has not expired, then sends one
   data-only FCM message.
5. The Android `WakeMessagingService` parses the payload strictly, re-checks local
   authority, reserves the attempt in Room (primary key = attempt id), then starts
   `AlarmPlaybackService`.
6. Playback acknowledges `RINGING` only after the audio player actually started.
   Stop, timeout, interruption and "I'm awake" are queued durably in Room and sent by
   `AckWorker` when the network allows.
7. `sessionViews/{sessionId}` is updated in the same transaction as each
   acknowledgment, and the PWA listens to it while the page is open.

## Truthfulness rules encoded in code

- FCM acceptance is never reported as delivery. `dispatchStatus` and `deviceStatus`
  are separate fields and the PWA maps them separately (`web/src/lib/status.ts`).
- A ringing status older than two minutes is shown as "last reported ringing".
- Expired commands are rejected at both ends; an expired outbox row is marked
  `EXPIRED`, never sent late.
- A terminal attempt cannot be reopened, and an out-of-order acknowledgment cannot
  regress it (`server/stateMachine.ts`).
- The receiver's local armed flag, epochs and window are checked again inside the
  playback service, after the push was accepted.

## Limits

| Limit | Value | Where |
|---|---|---|
| Command validity | 30 s | `server/config.ts` |
| Retry cooldown | 30 s | same |
| Attempts per session | 5 | same |
| Session duration | 10 min | same |
| Ring duration | 90 s | same |
| Daily attempts per receiver | 10 | same |
| Pair code | 8 chars, 10 min, single use | `server/codes.ts` |
| Dispatch lease | 45 s | same |

## Time

Instants are UTC epoch milliseconds everywhere. Allowed hours are evaluated in the
receiver's IANA time zone, with explicit start-day semantics for a window that
crosses midnight, and a DST-safe conversion (`server/time.ts`). A command's validity
is clamped so a ring can never run past the end of the allowed window.

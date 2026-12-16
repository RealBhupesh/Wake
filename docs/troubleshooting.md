# Troubleshooting

## "This account is not approved for WakeMate"

The ID token has no `approved: true` claim, or `members/{uid}` is missing or
`enabled: false`. Re-run `scripts/provision-users.ts`, then sign out and in again: the
claims are only read on a fresh token.

## Sign-in fails with a configuration error

`VITE_FIREBASE_*` are missing from the build. Vite inlines them at build time, so a
missing value means rebuilding, not just restarting.

## API returns 500 with "The service is not configured correctly"

A server environment variable is missing or malformed. The adapter deliberately hides
the detail. Check in the Vercel dashboard: `FIREBASE_SERVICE_ACCOUNT_JSON` (valid
base64 JSON with `project_id`, `client_email`, `private_key`) and
`WAKEMATE_INVITE_HMAC_KEY` (32+ characters).

## API returns 403 "Origin not allowed"

The browser origin is not in the allowlist. Same-origin requests, `localhost:5173`,
`localhost:3000` and `127.0.0.1:5173` are always allowed; add anything else to
`WAKEMATE_ALLOWED_ORIGINS`.

## "The phone is not ready" / `DEVICE_NOT_READY`

One of: no device registered, device disabled, readiness incomplete, or the FCM token
was rejected permanently. On the phone, open Diagnostics, re-run the setup checklist,
then "Sync now". A permanent token failure sets `fcmTokenValid: false`; registering
again clears it.

## Alarm does not ring

Check in this order:

1. Is the phone armed? `REMOTE_DISABLED` is returned when not.
2. Is the current time inside the allowed window in the phone's time zone?
   `OUTSIDE_WINDOW` carries the next opening time.
3. Is the alarm channel muted or the alarm volume at zero? The app reports
   `alarm_volume_zero` in the acknowledgment reason instead of pretending.
4. Did Android refuse the foreground service (`foreground_service_blocked`)? The app
   posts an honest degraded notification.
5. Is the app force-stopped? FCM does not deliver to a force-stopped app; reopen it.
6. iQOO battery restrictions: allow auto-start and unrestricted battery use.

## "Sent, waiting for the phone" never changes

FCM accepted the message; the phone has not acknowledged. Usually the phone is
offline, in a restricted state, or the app was force-stopped. After the command
expires the page shows "No confirmation" and a new attempt is allowed when the policy
allows it.

## Outbox rows stuck in `REQUESTED`

The inline dispatch did not finish (for example the function was killed). Call
`POST /api/maintenance/reconcile` with the `x-wakemate-cron-secret` header. Unexpired
rows are retried once; expired rows are marked `EXPIRED` and never sent.

## Pair code rejected

Codes expire in 10 minutes and work once. Five failures per ten minutes per
controller trigger a cooldown; wait, then create a new code on the phone.

## "COOLDOWN" or "This wake-up has used all its attempts"

Working as designed: 30 seconds between attempts, five attempts per session, ten
accepted attempts per day.

## Deleting a person's data

Private operator procedure, run by the owner with the service account:

1. Revoke the pairing (the app's Unpair button, or `revokePair`).
2. Delete `sessions/*`, `dispatchOutbox/*`, `requestKeys/*`, `rateLimits/*`,
   `counters/*`, `invites/*` for that pair.
3. Delete `devices/*`, `receivers/{uid}`, `members/{uid}`, `pairViews/*`,
   `sessionViews/*`.
4. Delete the Auth user.

Subcollections are not deleted with their parent document; delete
`sessions/{id}/attempts/*` explicitly.

## Useful signals

- `bash scripts/verify-config.sh` for local config and secret hygiene.
- `scripts/smoke-test.ts` for a deployed API (health, authenticated state, auth
  rejection, unknown action).
- On the phone: Diagnostics shows device id, epochs, policy revision, armed state,
  token validity and last contact.

# Security

WakeMate is a private, two-person tool. Treat every report as if the reporter has
the owner's phone in their hands.

## Secrets

| Secret | Where it lives | Never |
|---|---|---|
| Firebase Admin service account | Vercel env var `FIREBASE_SERVICE_ACCOUNT_JSON` (or the three `FIREBASE_*` parts) | in git, in the web bundle, in the APK, in chat, in logs |
| `WAKEMATE_INVITE_HMAC_KEY` | Vercel env var, 32+ characters | committed, logged, printed |
| `WAKEMATE_CRON_SECRET` | Vercel env var | committed, logged |
| Release keystore and passwords | `android/keystore.properties`, gitignored, backed up by the owner | committed, emailed |
| `google-services.json` | `android/app/`, gitignored | committed |
| Firebase web config (`VITE_FIREBASE_*`) | public by design | treated as a secret |

`bash scripts/verify-config.sh` scans tracked files for secret patterns before a
commit or a handover.

## Authorization model

- Firebase Authentication issues the identity. Custom claims carry `role`
  (`receiver` or `controller`) and `approved: true`.
- Every request verifies the ID token with revocation checking, then reads
  `members/{uid}`. A disabled member is refused even with a valid token.
- The server derives the actor from the token. A client cannot name itself.
- Firestore rules deny everything by default. Clients can read only
  `pairViews/{pairId}` and `sessionViews/{sessionId}`, and only where their UID is a
  participant. Device tokens, invites, sessions, the outbox and rate limits have no
  client read path.
- The receiver independently re-checks armed state, pairing epoch, policy revision,
  device registration epoch, command expiry and the allowed window before any sound.
  A locally disarmed phone rejects every command, even a fresh one.

## Alarm-specific controls

- Pair codes: 8 characters from a 32-character unambiguous alphabet, stored only as
  an HMAC-SHA256 digest, single use, 10-minute expiry, five failures per ten minutes
  per controller.
- Commands expire 30 seconds after issue and carry the attempt id. Duplicate
  deliveries map to one attempt; terminal attempts cannot be replayed.
- Hard limits: 90-second ring, 30-second retry cooldown, five attempts per session,
  ten accepted attempts per receiver per day, ten-minute session cap.
- Stop, disarm and unpair work offline. The alarm has a hard monotonic timeout.
- No remote audio, no remote volume change, no remote unlock, no accessibility or
  device-admin tricks, and no way for the controller to disable Stop.

## Reporting a vulnerability

Contact the owner directly (Bhupesh Cholake). Do not open a public issue with a
working exploit. Expect an acknowledgement within two days.

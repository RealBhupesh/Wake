# Test matrix

Three tiers, kept separate on purpose: what actually runs, what needs an emulator,
and what needs the two phones.

## Tier 1: runs here, no network (all passing)

`npm test` -> 7 files, 76 tests.

| File | Covers |
|---|---|
| `tests/time.test.ts` | local time conversion, window boundaries, weekdays, cross-midnight, DST, next opening, day key |
| `tests/policy.test.ts` | trigger eligibility: armed, window, device readiness, ringing, cooldown, session cap, awake, expired session, policy revision, daily cap, ring clamping |
| `tests/trigger.test.ts` | the real transaction: session/attempt/outbox writes, idempotent replay, conflict on a reused key, cooldown, single active attempt, session cap, daily cap, pending/revoked pairing, wrong controller, unready device, awake block, new session after expiry |
| `tests/ack.test.ts` | monotonic merge, terminal protection, duplicate event ids, AWAKE_CONFIRMED finalising the session, wrong-owner rejection |
| `tests/dispatch.test.ts` | FCM acceptance recorded as acceptance, no double send, expiry, re-check before send (armed, policy revision), transient retry, permanent token failure, lease contention |
| `tests/command.test.ts` | payload schema, contract fixtures, extra-field rejection, expiry, TTL |
| `tests/codes.test.ts` | code alphabet, uniqueness, normalization, HMAC digests, idempotency key derivation |

Web: `npm --prefix web test` -> 17 tests over status copy, retry eligibility, the send
guard, idempotency keys and window formatting.

## Tier 2: runs with the Firestore emulator (passing here)

`npm run test:rules` -> 8 tests, real emulator, real rules file.

- participants can read their pair and session views
- a third account cannot, by direct get or by a query that would return the document
- an unapproved account cannot read even with a valid token
- unconstrained list queries are refused; constrained ones work
- device tokens, receivers, pairs, sessions, attempts, outbox and invites are denied
  to every client
- every client write is denied, including to the caller's own view
- a member can read only their own membership record
- the revoked view stays readable to participants while the canonical receiver
  document stays closed

Not covered by rules tests: query-limit behaviour at scale, and TTL.

## Tier 3: needs a real device or a browser engine (not run)

| Area | Why not run | Where the sheet is |
|---|---|---|
| Android build, unit tests, APK | no Android SDK, Gradle or `javac` here | `docs/install-android.md` |
| Real alarm playback, lock screen, Doze, iQOO vendor behaviour | needs the phone | `docs/iqoo-device-test.md` |
| Real FCM delivery | needs a Firebase project and a registered device | same |
| Playwright/WebKit Safari approximation | browser binaries not installed here | `web/` has no e2e suite yet |
| Firebase Auth sign-in, Firestore live listener in the browser | needs a real project | manual |

## Deliberately not tested

- Anything that requires a second real person's account.
- Billing and quota behaviour (no paid project exists).
- Push delivery guarantees: they are best effort by design and are reported as such.

## How to reproduce

```bash
npm ci
npm --prefix web ci
npm run typecheck          # clean
npm test                   # 76 passed
npm run test:rules         # 8 passed (Java 11+ required for the emulator)
npm --prefix web test      # 17 passed
npm --prefix web run build # production bundle
```

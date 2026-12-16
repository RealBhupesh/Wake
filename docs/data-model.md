# Data model

All timestamps are epoch milliseconds written by the server, never by a client.
Collections are deny-by-default in `firestore.rules`; only the two `*Views`
collections are readable by participants.

## Canonical (server only)

| Path | Purpose | Key fields |
|---|---|---|
| `members/{uid}` | Membership and role, authoritative over claims | `role`, `enabled`, `displayName`, `activePairId` |
| `receivers/{uid}` | Receiver policy and pointers | `armed`, `policyRevision`, `allowedDays`, `startMinute`, `endMinute`, `timezone`, `requireConfirmation`, `localRepeatEnabled`, `maxRingSeconds`, `activeDeviceId`, `activePairId`, `activeSessionId`, `pendingPairId`, `activeInviteDigest` |
| `devices/{deviceId}` | One installation | `ownerUid`, `platform`, `fcmToken` (server only), `fcmTokenValid`, `registrationEpoch`, `readiness`, `lastContactAtMs`, `appVersion` |
| `pairs/{pairId}` | Pairing state machine | `receiverUid`, `controllerUid`, `trustedDisplayNames`, `status`, `pairEpoch`, `approvedAtMs`, `revokedAtMs`, `liveSessionId` |
| `invites/{hmacDigest}` | One-time pair code, stored as a digest | `receiverUid`, `status`, `expiresAtMs`, `consumedBy` |
| `sessions/{sessionId}` | One wake-up session | `pairId`, `receiverUid`, `controllerUid`, `deviceId`, `status`, `createdAtMs`, `expiresAtMs`, `attemptCount`, `activeAttemptId`, `nextRetryAtMs`, `policyRevision`, `pairEpoch`, `confirmedAtMs`, `terminalReason` |
| `sessions/{sessionId}/attempts/{attemptId}` | One command | `sequence`, `idempotencyKeyHash`, `requestedAtMs`, `expiresAtMs`, `ringSeconds`, `dispatchStatus`, `deviceStatus`, `ackAtMs`, `startedAtMs`, `endedAtMs`, `terminalReason`, `eventIds` |
| `dispatchOutbox/{attemptId}` | Immutable send record and lease | `command`, `status`, `leaseUntilMs`, `leaseId`, `sendAttempts`, `messageId`, `errorCode` |
| `requestKeys/{hash}` | Idempotency | `actor`, `operation`, `sessionId`, `attemptId`, `expiresAtMs` |
| `rateLimits/{key}` | Fixed-window counters | `windowStartMs`, `count`, `cooldownUntilMs`, `expiresAtMs` |
| `counters/{receiverUid}` | Daily accepted attempts | `dayKey` (local date), `count` |

`invites` and `dispatchOutbox` are keyed by content: the digest of the code and the
attempt id. No query is needed and nothing can be enumerated.

## Client-safe projections

| Path | Readable by | Fields |
|---|---|---|
| `pairViews/{pairId}` | `receiverUid` or `controllerUid` | `status`, `pairEpoch`, display names, `approvedAtMs`, `revokedAtMs`, `liveSessionId`, `policy` |
| `sessionViews/{sessionId}` | `receiverUid` or `controllerUid` | `status`, `attemptCount`, `maxAttempts`, `nextRetryAtMs`, `expiresAtMs`, `activeAttempt` (transport and device status only), `confirmedAtMs`, `terminalReason` |

No device token, invite digest, rate-limit counter or idempotency record is ever
projected into a view.

## State machines

Pairing:

```
UNPAIRED -> INVITE_CREATED -> PENDING_APPROVAL -> ACTIVE/DISARMED
   -> ACTIVE/ARMED -> ACTIVE/DISARMED or REVOKED
PENDING_APPROVAL -> REJECTED
REVOKED -> a fresh invite is the only way back
```

Session: `OPEN` -> `AWAKE_CONFIRMED` | `ENDED` | `CANCELED` | `EXPIRED`. Final states
are immutable apart from audit fields.

Dispatch: `REQUESTED` -> `QUEUED` (lease) -> `FCM_ACCEPTED` | `SEND_FAILED` |
`EXPIRED`.

Device: `NO_ACK` -> `RECEIVED` -> `RINGING` -> `STOPPED` | `TIMED_OUT` |
`INTERRUPTED`; `REJECTED` and `FAILED` are reachable from any earlier state. The
first terminal value wins and later events are ignored (`server/stateMachine.ts`).

## Retention

Sessions, attempts and outbox rows are operational data; the product promise is 30
days. Firestore TTL can delete `invites`, `requestKeys` and `rateLimits`, but TTL is
eventual: expiry is always enforced at read and dispatch time, never by deletion.
TTL does not cascade into subcollections, so `sessions/{id}/attempts/*` needs its own
cleanup if TTL is enabled. See `docs/troubleshooting.md` for the deletion script.

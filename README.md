# WakeMate

A private, consent-based remote wake-up alarm. An Android phone is the receiver: it
rings. An iPhone PWA is the controller: a trusted friend can ring it, inside the
hours the owner allows, and see whether it actually started ringing.

Nothing here is a mockup. The alarm audio, the authorization checks, the idempotency
and the status reporting are real code. What has not been run is listed in
[IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) and labelled there.

## What is in the repository

```
api/            Vercel serverless routes (one POST endpoint per action)
server/         Portable request handlers, transactions, dispatch and policy
contracts/      Command and status JSON schemas plus fixtures
web/            React + Vite PWA (controller)
android/        Kotlin + Compose receiver app
tests/          Backend unit tests and Firestore rules tests
docs/           Setup, architecture, testing and operations
scripts/        Provisioning, config check, APK build, smoke test
```

`IMPLEMENTATION_PLAN.md` is the owner's specification and stays authoritative for
product behaviour.

## Stack, and the one deviation from the plan

| Layer | Implementation |
|---|---|
| Backend | **Vercel serverless functions (TypeScript)** with the Firebase Admin SDK |
| Auth | Firebase Authentication, email/password, private accounts only |
| Data | Cloud Firestore, deny-by-default rules, client-safe projection views |
| Push | Firebase Cloud Messaging, data-only, high priority, server-side send |
| Controller | React + TypeScript + Vite PWA, installable on iOS |
| Receiver | Kotlin, Compose, Room, DataStore, WorkManager, AlarmManager |

The plan specified Firebase Cloud Functions. The owner changed that on 17 December
2026: no Blaze plan, so no Cloud Functions. The handlers in `server/` are
runtime-agnostic (nothing imports `firebase-functions`), so they can be wrapped in
callable functions later without touching the logic. `docs/architecture.md` explains
the split and how to move it back.

## Local development

Requirements: Node 22, npm 10, Java 11+ for the Firestore emulator. JDK 17, the
Android SDK and Gradle 8.9 for the Android app (see `docs/install-android.md`).

```bash
npm ci                     # server + test tooling
npm --prefix web ci        # web dependencies

npm run typecheck          # tsc over server/ and api/
npm test                   # backend unit tests
npm run test:rules         # Firestore rules tests (needs the emulator)
npm run build:web          # production PWA build

npx vercel dev             # one API locally, with .env filled in from .env.example
```

The API needs server-only environment variables; copy `.env.example` to `.env`.
Never commit `.env`, `google-services.json`, `keystore.properties` or a service
account.

## Deploying

Short version: create the Firebase project, deploy the rules and indexes, provision
the two accounts, deploy the API and the PWA to Vercel, add the Vercel domain to the
Firebase authorised domains, then build the Android app against that URL. Exact
commands are in `docs/setup-firebase.md` and `docs/deployment.md`.

## What this product will not do

- It cannot wake a phone that is powered off, force-stopped or offline.
- It cannot receive the alarm on the iPhone.
- It cannot raise the system volume or bypass Do Not Disturb.
- It cannot stop the owner from stopping the alarm: Stop works locally, offline.

## Documentation

- [Architecture](docs/architecture.md)
- [Setup checklist (start here)](docs/setup-checklist.md)
- [Firebase setup](docs/setup-firebase.md)
- [Deployment](docs/deployment.md)
- [Install the Android app](docs/install-android.md)
- [Install the iPhone PWA](docs/install-iphone.md)
- [iQOO device test sheet](docs/iqoo-device-test.md)
- [Data model](docs/data-model.md)
- [Test matrix](docs/test-matrix.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Security policy](SECURITY.md)

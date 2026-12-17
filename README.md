# WakeMate

A private, consent-based remote wake-up alarm. An Android phone is the receiver: it
rings. An iPhone PWA is the controller: a trusted friend can ring it, inside the
hours the owner allows, and see whether it actually started ringing.

**Release status:** the [CI APK](docs/release.md) is for local checks only.
Remote wake-ups require [private setup](docs/setup-checklist.md), a configured
Android build and both phones online. See [what was actually tested](IMPLEMENTATION_STATUS.md).
Keep a normal alarm as backup until real locked-phone tests pass.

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

Use Node 22 and npm 10. CI uses Java 21 for the Firestore emulator, and
JDK 17 plus the Android SDK for the receiver. Gradle 8.9 is pinned in the repo.

```bash
npm ci
npm --prefix web ci
npm run typecheck
npm test
npm run test:rules         # local Firestore emulator; no real account
npm --prefix web test
npm --prefix web run build
(cd web && npx playwright install --with-deps webkit && WAKE_BROWSER=webkit npm run check:mobile)
bash scripts/build-apk.sh debug   # see docs/install-android.md
```

Run `bash scripts/verify-config.sh` after staging. Keep configuration private;
never commit real environment files, Firebase credentials, keystores or APKs.
The [test matrix](docs/test-matrix.md) explains what each check covers.

## Deploying

Short version: create the Firebase project, deploy the rules and indexes, provision
the two accounts, deploy the API and the PWA to Vercel, add the Vercel domain to the
Firebase authorised domains, then build the Android app against that URL. Use the
[setup checklist](docs/setup-checklist.md) and [release gates](docs/release.md).

## What this product will not do

- It cannot wake a phone that is powered off, force-stopped or offline.
- It cannot receive the alarm on the iPhone.
- It cannot raise the system volume or bypass Do Not Disturb.
- It cannot stop the owner from stopping the alarm: Stop works locally, offline.

## Documentation

- [Release gates and CI APK](docs/release.md)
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

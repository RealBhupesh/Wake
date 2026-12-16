# Deployment

Two deployables: the Vercel project (PWA + API) and the Android app. Firebase hosts
only data and auth in this setup.

## Vercel project

1. Import the repository at <https://vercel.com/new>. Framework preset: **Other**
   (`vercel.json` supplies the build).
2. Build settings are already in `vercel.json`: install `npm ci && npm --prefix web ci`,
   build `npm --prefix web run build`, output `web/dist`, functions `api/**/*.ts` at
   15 s and 512 MB.
3. Environment variables (Production and Preview):

| Name | Value |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_JSON` | base64 of the service account JSON |
| `WAKEMATE_INVITE_HMAC_KEY` | 32+ random characters |
| `WAKEMATE_CRON_SECRET` | 16+ random characters |
| `WAKEMATE_ALLOWED_ORIGINS` | optional extra origins, comma separated |
| `VITE_FIREBASE_API_KEY` | web config |
| `VITE_FIREBASE_AUTH_DOMAIN` | web config |
| `VITE_FIREBASE_PROJECT_ID` | web config |
| `VITE_FIREBASE_APP_ID` | web config |
| `VITE_API_BASE_URL` | leave empty (same origin) |

Generate the two secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

4. Deploy. Then add the deployment domain to Firebase Authentication's authorised
   domains and re-run the smoke test.

### Region

Firestore is `asia-south1`. Set the Vercel function region to `bom1` (Mumbai) in the
project settings so the API sits next to Firestore.

### Outbox reconcile

`POST /api/maintenance/reconcile` retries outbox rows whose inline dispatch did not
finish and marks expired rows `EXPIRED`. It needs the `x-wakemate-cron-secret`
header. The primary path is the inline dispatch inside `triggerAlarm`; this endpoint
is only a safety net.

```json
{ "crons": [{ "path": "/api/maintenance/reconcile", "schedule": "0 4 * * *" }] }
```

Vercel Cron on the free plan runs at most once a day. If your plan cannot send the
header, call the endpoint from any scheduler you control, or not at all.

### Cost

Firebase Spark plan, no Cloud Functions. Firestore's free tier is far above what two
people use, FCM is free, and Vercel Hobby is free within its invocation allowance.
Check the Firebase console usage page after the first week.

## Android

See `docs/install-android.md`. The APK must be built where a JDK 17 and the Android
SDK exist: the owner's machine or CI. It cannot be built in this workspace.

## Rollback

- API/PWA: Vercel keeps every deployment; promote the previous one.
- Rules: `npx firebase deploy --only firestore:rules` from the previous commit.
- Android: reinstall the previous APK (same application id and signing key). A
  downgrade keeps data; an uninstall clears it, including the pairing.

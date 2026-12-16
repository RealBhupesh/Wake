# Setup checklist

One page, in order, for setting WakeMate up from a phone. Every variable the code
reads appears here with where its value comes from. `.env.example` is the same list
with placeholders; this page adds the order and the verification step.

Nothing here creates a project, enables billing or deploys on its own.

## 1. Firebase project

- [ ] <https://console.firebase.google.com> -> Add project. Spark plan. No billing.
- [ ] Authentication -> Sign-in method -> Email/Password -> Enable.

## 2. Firestore

- [ ] Build -> Firestore Database -> Create database -> production mode -> `asia-south1`.
- [ ] From a laptop: `npx firebase login`, `npx firebase use --add` (writes
      `.firebaserc`, gitignored; `.firebaserc.example` shows the shape), then
      `npx firebase deploy --only firestore:rules,firestore:indexes`.

`.firebaserc` is JSON, so it cannot carry comments. Its only content is the project
alias, and the alias name (`default`, `dev`) is what every `firebase` command uses.

## 3. Server secrets (Vercel -> Settings -> Environment Variables)

| Variable | Where the value comes from | Required |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Firebase -> Project settings -> Service accounts -> Generate new private key, then `base64 -w0 that.json` | yes |
| `FIREBASE_PROJECT_ID` | the same JSON (`project_id`), only if you prefer the three-part form | alt |
| `FIREBASE_CLIENT_EMAIL` | the same JSON (`client_email`), same note | alt |
| `FIREBASE_PRIVATE_KEY` | the same JSON (`private_key`), same note | alt |
| `WAKEMATE_INVITE_HMAC_KEY` | your own: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` | yes |
| `WAKEMATE_CRON_SECRET` | your own, 16+ characters, same command | yes |
| `WAKEMATE_ALLOWED_ORIGINS` | extra browser origins, comma separated; usually empty | no |

Delete the downloaded JSON after base64-ing it. It must never enter git, the web
bundle, the APK, a screenshot or a chat.

## 4. Accounts

- [ ] From a laptop with the service account in the environment:

```bash
export FIREBASE_SERVICE_ACCOUNT_JSON="$(base64 -w0 service-account.json)"
node --experimental-strip-types scripts/provision-users.ts \
  --receiver-email you@example.com --controller-email friend@example.com --generate
```

Each generated password is printed once. Save both in a password manager.

## 5. Web app

- [ ] Firebase -> Project settings -> General -> Your apps -> Web app. Copy the four
      public values into Vercel (or `web/.env.local`).

| Variable | Source |
|---|---|
| `VITE_FIREBASE_API_KEY` | the web app config (`apiKey`) |
| `VITE_FIREBASE_AUTH_DOMAIN` | the web app config (`authDomain`) |
| `VITE_FIREBASE_PROJECT_ID` | the web app config (`projectId`) |
| `VITE_FIREBASE_APP_ID` | the web app config (`appId`) |
| `VITE_API_BASE_URL` | leave empty when Vercel serves the API too |

- [ ] Authentication -> Settings -> Authorised domains -> add the Vercel domain.

## 6. Android app

- [ ] Firebase -> Add app -> Android -> package `app.wakemate.privatealarm`.
- [ ] Add the release keystore's SHA-1 (`keytool -list -v -keystore wakemate-release.jks`).
- [ ] Download `google-services.json` into `android/app/` (gitignored).
- [ ] Create the keystore and `android/keystore.properties` from
      `android/keystore.properties.example` (`storeFile`, `storePassword`,
      `keyAlias`, `keyPassword`).
- [ ] Build with the API origin baked in:
      `./gradlew :app:assembleRelease -Pwakemate.apiBaseUrl=https://your-app.vercel.app`

## 7. Deploy and verify

- [ ] Import the repo in Vercel, set the variables above, deploy.
- [ ] `bash scripts/verify-config.sh` (no tracked secrets, config present).
- [ ] `WAKEMATE_API_BASE_URL=https://your-app.vercel.app WAKEMATE_ID_TOKEN=... node --experimental-strip-types scripts/smoke-test.ts`
- [ ] Install the PWA on the iPhone (Share -> Add to Home Screen) and sign in.
- [ ] Install the APK on the iQOO, sign in, run the setup checklist, pair, arm.
- [ ] Run `docs/iqoo-device-test.md`, including two overnight nights.

## Every variable, in one list

Server: `FIREBASE_SERVICE_ACCOUNT_JSON` (or `FIREBASE_PROJECT_ID`,
`FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`), `WAKEMATE_INVITE_HMAC_KEY`,
`WAKEMATE_CRON_SECRET`, `WAKEMATE_ALLOWED_ORIGINS`.
Web build: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
`VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_API_BASE_URL`.
Android build: Gradle property `wakemate.apiBaseUrl`, `android/app/google-services.json`,
`android/keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`).
Scripts: `WAKEMATE_API_BASE_URL`, `WAKEMATE_ID_TOKEN`, `WAKEMATE_API_BASE_URL_ANDROID`.
Files never committed: `.env`, `web/.env.local`, `.firebaserc`,
`android/keystore.properties`, `*.jks`, `android/app/google-services.json`.

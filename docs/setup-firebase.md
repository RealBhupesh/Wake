# Firebase setup

Everything here is done by the owner, once, with their own Google account. Nothing
in this repository creates a project, enables billing or deploys anything.

## 1. Create the project

1. <https://console.firebase.google.com> -> Add project. Pick a name (for example
   `wakemate-private`). Google Analytics is not needed.
2. The free Spark plan is enough for Authentication, Firestore and Hosting. Cloud
   Functions are not used, so no Blaze plan is required.

## 2. Authentication

1. Build -> Authentication -> Get started -> Sign-in method -> Email/Password ->
   Enable. Leave "Email link" off.
2. Do not add users by hand in the console. Use the provisioning script so the role
   claims and membership documents are written too:

```bash
export FIREBASE_SERVICE_ACCOUNT_JSON="$(base64 -w0 path/to/service-account.json)"
node --experimental-strip-types scripts/provision-users.ts \
  --receiver-email you@example.com \
  --controller-email friend@example.com \
  --generate
```

The script prints each generated password exactly once. Save them in a password
manager. It writes `members/{uid}` with `role` and `enabled: true`, sets the custom
claims `{role, approved: true}`, and seeds `receivers/{uid}` with the documented
defaults. Re-running it only updates claims and membership.

3. Authentication -> Settings -> Authorised domains: add the Vercel domain (for
   example `wakemate.vercel.app`) and any custom domain. `localhost` is already
   there.

## 3. Firestore

1. Build -> Firestore Database -> Create database -> **production mode** ->
   location `asia-south1` (Mumbai). The location cannot be changed later.
2. Deploy the rules and indexes from this repository:

```bash
npm ci
npx firebase login
npx firebase use --add            # alias the project, writes .firebaserc (gitignored)
npx firebase deploy --only firestore:rules,firestore:indexes
```

3. Optional, only after the owner approves: enable TTL on `invites` (`expiresAtMs`)
   and `rateLimits` (`expiresAtMs`). TTL is eventual; the server enforces expiry
   itself.

## 4. Service account for the API

1. Project settings -> Service accounts -> Generate new private key. A JSON file
   downloads once.
2. Base64 it and store it **only** as a Vercel environment variable:

```bash
base64 -w0 service-account.json       # macOS: base64 -i service-account.json
```

3. Delete the local file afterwards. It must never enter git, the web bundle, the
   APK, a screenshot or a chat message.

## 5. Web app registration

Project settings -> General -> Your apps -> Web app. Copy `apiKey`, `authDomain`,
`projectId` and `appId` into the Vercel environment (or `web/.env.local`). These are
public values, not secrets.

## 6. Android app registration

1. Project settings -> General -> Your apps -> Android app.
2. Package name: `app.wakemate.privatealarm`.
3. Add the SHA-1 of your **release** keystore (and the debug one if you want debug
   builds to receive push): `keytool -list -v -keystore wakemate-release.jks`.
4. Download `google-services.json` into `android/app/google-services.json`. It is
   gitignored; the Gradle build applies the Google services plugin only when the file
   exists.

## 7. Cloud Messaging

Nothing to configure: the server sends data-only, high-priority messages with the
Admin SDK. Do not create topics; WakeMate uses one device token per installation.

## Checks

```bash
bash scripts/verify-config.sh
WAKEMATE_API_BASE_URL=https://your-app.vercel.app \
WAKEMATE_ID_TOKEN="<token from the signed-in web app>" \
node --experimental-strip-types scripts/smoke-test.ts
```

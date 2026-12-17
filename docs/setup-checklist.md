# Private setup checklist

Start from a reviewed commit. The [release gates](release.md) distinguish
a local demonstration from a working internet alarm. Configure one dedicated
Firebase project, two accounts, one HTTPS website/API and the Android app.
Nothing in CI provisions accounts, enables billing, signs a release or deploys.

## 1. Firebase and policy

- [ ] Install Node 22 and run `npm ci` at the root. Use a **dedicated** project on Firebase Spark. Do not enable billing or Cloud Functions.
- [ ] Enable email/password authentication. Create Firestore in production mode (planned region: `asia-south1`).
- [ ] Review the target project ID, rules and indexes. As project owner, run `npx firebase login`, then `npx firebase deploy --project YOUR_PROJECT_ID --only firestore:rules,firestore:indexes`. Wait for the indexes to be ready.
- [ ] In Firebase project settings, register the web app and Android package `app.wakemate.privatealarm`. Keep both client configurations separate from Admin credentials.

## 2. Server, clients and secrets

- [ ] Follow the [configuration table](deployment.md) and [.env.example](../.env.example). Use distinct, randomly generated invite and reconciliation secrets. An example generator for each is `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` in a private terminal.
- [ ] Store server-only secrets in protected production settings. Keep the Firebase Admin credential out of the repository, chat, CI, screenshots and build artifacts.
- [ ] Set the public web configuration at build time. Add the deployed hostname to Firebase Authentication's authorized domains. Add any custom HTTPS origin to `WAKEMATE_ALLOWED_ORIGINS`.
- [ ] Deploy the reviewed sender and API together from the repository root. Check anonymous API responses and the browser preflight before using real accounts.

## 3. Private accounts

Only after verifying both people's identities and consent, provide
`FIREBASE_SERVICE_ACCOUNT_JSON` privately as raw JSON or base64 in an
interactive local shell, then replace the placeholders below:

```bash
node --experimental-strip-types scripts/provision-users.ts \
  --project YOUR_PROJECT_ID \
  --receiver-email you@example.com --controller-email friend@example.com \
  --receiver-name Alex --controller-name Sam --generate
unset FIREBASE_SERVICE_ACCOUNT_JSON
```

- [ ] Save generated passwords privately; each is shown once. Do not record the terminal. If a previous run was interrupted, inspect Auth and membership before retrying.
- [ ] Existing authorized accounts with matching roles remain unchanged. Disabled, unknown or mismatched existing accounts require identity review; the script does not grant access just because an email matches.
- [ ] Sign in again to refresh claims. Run the [authenticated smoke check](release.md) for each role without exposing the ID tokens.

## 4. Connect the phones

- [ ] Use the stable HTTPS API origin and Android client config to [build and install the receiver](install-android.md). Keep the signing key offline and backed up.
- [ ] Complete Android setup, including an audible local test. Open [the sender in Safari](install-iphone.md). Neither phone needs to join the other's Wi-Fi.
- [ ] Generate an Android pairing code. Enter it on the iPhone, approve the correct person on Android, set the time window, and arm separately. Check disarm and revocation.
- [ ] Record the [iQOO acceptance tests](iqoo-device-test.md) over two nights. Keep another alarm set.

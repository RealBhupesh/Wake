# Firebase setup

Follow [the setup checklist](setup-checklist.md) in order. Use one dedicated
Firebase Spark project for Authentication, Firestore and Cloud Messaging.
The API and sender run on Vercel, not Cloud Functions. The project does not
need a billing upgrade for this architecture. Stop and review if prompted
to enable paid features.

| Registration | What it is for | Where it belongs |
|---|---|---|
| Firebase web app | Sender sign-in and client-safe session views | Public `VITE_FIREBASE_*` settings from [deployment](deployment.md) |
| Firebase Android app | Receiver sign-in and device messaging | `android/app/google-services.json` for `app.wakemate.privatealarm` |
| Server service account | Verify identity, enforce membership, write canonical data and send FCM | Protected server environment and trusted operator tools **only** |

Enable email/password authentication and add the sender hostname under
Authentication → Authorized domains. Create the Firestore database and deploy
the reviewed rules and indexes **before** provisioning accounts. Use the
provisioning script, not manual Auth user creation, so membership and custom
claims agree.

Check the Firebase Cloud Messaging API is available to the server identity.
There are no public topics. On Android, check the certificate fingerprint,
project ID, client package and device registration. An FCM acceptance confirms
transport submission, not playback.

Do not enable TTL or assume data disappears when a command expires.
See [retention](data-model.md#retention) for the operator's responsibilities.

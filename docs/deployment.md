# Internet deployment

The iPhone sender and Android receiver can be on separate networks. The stable
HTTPS site serves both the sender and API. Firebase handles authentication,
Firestore and push messaging. Remote delivery requires connectivity and a
configured receiver; it is not an emergency service. See [setup](setup-checklist.md)
for the ordered steps and [release checks](release.md) before relying on it.

## Configuration ownership

| Where | Configuration |
|---|---|
| Vercel server only | `FIREBASE_SERVICE_ACCOUNT_JSON` (raw or base64) **or** `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` together. `WAKEMATE_INVITE_HMAC_KEY` (32+ random characters); separate `WAKEMATE_CRON_SECRET` (16+ if reconciliation enabled). |
| API browser policy | `WAKEMATE_ALLOWED_ORIGINS`: comma-separated exact sender HTTPS origins, no paths or wildcards. Add custom domains explicitly, even for same-origin use. Trusted Vercel deployment and production URL variables are read automatically. Localhost is for development only. |
| Sender build (public) | `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` from the Firebase web app. Leave `VITE_API_BASE_URL` empty for same-origin. Rebuild after changes. |
| Android build | Matching Firebase Android client config, HTTPS API origin and local signing key. See [Android](install-android.md). |
| Automated checks | No real deployment, Firebase or signing credentials. The rules emulator uses a demo project. |

Never use a `VITE_` variable for a secret. Base64 is not encryption.
Do not give preview or untrusted branch builds access to production credentials;
use an isolated test project or leave them unconfigured.

## Deploy and verify

1. Keep Firebase on Spark without enabling billing. Use the same project for Admin, both client registrations, Auth users and deployed Firestore rules/indexes. Review quotas before relying on the service.
2. Import the **repository root** in Vercel with preset **Other** and Node 22.
   `vercel.json` defines dependency installation, sender build, `web/dist`, API
   functions and routing. For private, non-commercial use, choose a personal Vercel
   Hobby project and leave function memory at the Fluid Compute default. If
   Firestore is in Mumbai (`asia-south1`), select Mumbai (`bom1`) for the functions
   in Vercel when available.
3. Configure production values before deploying the reviewed commit. Add the site hostname to Firebase Authentication's authorized domains. Confirm API routes return JSON, not the single-page app's HTML.
4. From a trusted shell, point `WAKEMATE_API_BASE_URL` at the canonical HTTPS origin and run the [release smoke test](release.md). Only use an ID token after independently verifying that origin.
5. Install a receiver built for this exact API. A successful website build cannot update the URL or Firebase app inside an existing APK.

## Reconciliation

The sender request dispatches inline. The optional safety net is
`POST /api/maintenance/reconcile` with an `x-wakemate-cron-secret` header
matching the server secret. Use only a trusted scheduler capable of sending that
header. A plain scheduled GET without the header does not authenticate.
Expired rows must never wake the receiver. Infrequent cleanup cannot guarantee
a retry within a short alarm validity window. No scheduler is installed by CI.

## Rollback

Disarm remote wake first. Restore a compatible API and sender revision together;
review Firestore rules and data compatibility before reverting rules. For Android,
build the known-good revision with a higher version code and the same signing key.
Do not count on an in-place downgrade. Re-run the smoke and device checks before
rearming; use a separate clock until then.

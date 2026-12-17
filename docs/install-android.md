# Android receiver: build, sign and install

Choose the build before installing:

- **Local debug** from [CI](release.md): tests the receiver UI and local alarm. It has no Firebase Android registration or deployed API. It cannot receive a remote wake.
- **Connected debug**: built locally with the Firebase Android configuration and the deployed API origin. Use the explicit connected-debug mode for initial
  tests, not distribution.
- **Signed release**: same project and origin, owner-controlled key and release checks. Only the [device test](iqoo-device-test.md) establishes what happens on the locked phone.

## Build

Use JDK 17, Android SDK Platform 35 and Build-Tools 34.0.0. Set `ANDROID_HOME` to the SDK directory. Gradle 8.9 is pinned by the checked-in wrapper and distribution checksum; **do not regenerate it**. Run from the repository root:

```bash
bash scripts/build-apk.sh debug
```

For internet use, complete [setup](setup-checklist.md). Put the **Android client**
`google-services.json` for `app.wakemate.privatealarm` at
`android/app/google-services.json`. Do not substitute a Firebase Admin key.
Use the stable HTTPS API origin, **not** a URL ending in `/api`:

```bash
export WAKEMATE_API_BASE_URL_ANDROID=https://your-app.vercel.app
export WAKEMATE_FIREBASE_PROJECT_ID_ANDROID=your-project-id
export WAKEMATE_FIREBASE_APP_ID_ANDROID=1:123456789:android:0123456789abcdef
bash scripts/build-apk.sh connected-debug
```

Use Node 22 for connected-debug. Copy the **Project ID** and the Android
**App ID** from Firebase Project settings, not the web App ID, package name, or
an Admin credential. The preflight checks the origin's form and that the app,
package and project in the client file match those IDs. It fails before Gradle
if configuration is incomplete or mismatched; it neither contacts the origin
nor checks what the deployed server or sender actually uses. The result is still
the debug APK, not an owner-signed release or proof that the phone rang.

All variants accept the origin variable; `WAKEMATE_API_BASE_URL` is the fallback.
The existing `debug` command still allows local-only builds.
The Gradle equivalent is `-Pwakemate.apiBaseUrl=https://your-app.vercel.app`.
The default emulator address `http://10.0.2.2:3000` is not a phone deployment.
The script reads **exported shell variables**, not a dotenv file.

## Release signing

Use the existing release key for updates. **Only for a new app**, generate one outside the repo:

```bash
keytool -genkeypair -keystore "$HOME/wakemate-release.jks" -alias wakemate \
  -keyalg RSA -keysize 4096 -validity 10000
cp -n android/keystore.properties.example android/keystore.properties
chmod 600 android/keystore.properties
```

Edit the properties privately: set `storeFile` to the absolute keystore path
(no literal `$HOME` or `~`), `keyAlias`, `storePassword` and `keyPassword`.
Keep a secure backup of the key and credentials; never upload them to GitHub.
Register the signing certificate fingerprint in the matching Firebase Android app.
Then, with the HTTPS origin exported as above:

```bash
bash scripts/build-apk.sh release
```

The script runs variant-specific unit tests and lint, builds the selected APK,
verifies its signature and writes the checksum next to it. Compare the signer
SHA-256 fingerprint with the owner's trusted record; a valid signature alone
does not prove the signer is the correct one. Outputs:

- `android/app/build/outputs/apk/debug/app-debug.apk`
- `android/app/build/outputs/apk/release/app-release.apk`

## Install

1. Check the matching `.apk.sha256` in the APK's folder. Transfer the verified APK directly to the receiver phone.
2. Android may require permission to install from this source. Limit that permission to this install, then disable it.
3. Debug and release use the **same package name**. Different signing keys cannot update one another. Uninstalling clears data and requires setup and pairing again; disarm and revoke first. CI debug keys can also change between runs.
4. For the configured app, sign in as receiver, verify alarm volume, grant the setup permissions, test the local alarm, pair and arm. Keep a normal clock alarm as backup.

## What the app asks for, and why

| Permission | Why |
|---|---|
| `INTERNET` | Auth, API, FCM |
| `POST_NOTIFICATIONS` | The alarm and its Stop action |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK` | Playing the alarm while the screen is off |
| `WAKE_LOCK` | Keeping the CPU awake only while ringing (120 s cap) |
| `VIBRATE` | Optional owner-enabled vibration |
| `USE_FULL_SCREEN_INTENT` | Lock-screen alarm UI where the OS allows it |
| `SCHEDULE_EXACT_ALARM` | The owner-configured local fallback |
| `RECEIVE_BOOT_COMPLETED` | Restoring a future fallback after a reboot |

It asks for no microphone, contacts, location, storage, accessibility or device-admin
access.

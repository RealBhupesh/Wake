# Install the Android app

The receiver app is native Kotlin. It must be built on a machine with a JDK 17 and
the Android SDK. This repository was produced in an environment with **no Android
SDK, no Gradle and no `javac`**, so the Android source here has never been compiled.
Treat the first build as the moment it gets validated.

## Requirements

| Tool | Version | Notes |
|---|---|---|
| JDK | 17 | AGP 8.7 requires 17 |
| Android SDK | Platform 35, Build-Tools 35.x | `compileSdk`/`targetSdk` 35 |
| Gradle | 8.9 | via the wrapper you generate below |
| Android Studio | Ladybug or newer | optional but easiest |

Versions are pinned in `android/gradle/libs.versions.toml`. They were chosen from
stable releases but **not verified against the official release notes** in this
environment; check AGP, Kotlin, Compose BOM and the Firebase BOM before the first
build and bump if the tooling complains.

## Generate the Gradle wrapper

The wrapper jar is a binary, so it is not committed. Generate it once:

```bash
cd android
gradle wrapper --gradle-version 8.9 --distribution-type bin
cd ..
```

That creates `gradlew`, `gradlew.bat` and `gradle/wrapper/gradle-wrapper.jar`.

## Firebase config

Put `google-services.json` for package `app.wakemate.privatealarm` at
`android/app/google-services.json` (see `docs/setup-firebase.md`). Without it the app
still compiles, but FCM registration fails and remote wake-ups cannot arrive.

## Build and test

```bash
cd android
./gradlew :app:testDebugUnitTest          # JVM unit tests (validator, fallback math)
./gradlew :app:assembleDebug              # debug APK
./gradlew :app:connectedDebugAndroidTest  # needs a device or emulator
```

Point the app at your API:

```bash
./gradlew :app:assembleDebug -Pwakemate.apiBaseUrl=https://your-app.vercel.app
```

The default is `http://10.0.2.2:3000`, which is `localhost:3000` from the Android
emulator (useful with `npx vercel dev`). A physical phone needs the LAN address or the
deployed HTTPS URL.

## Release signing

```bash
keytool -genkeypair -v -keystore wakemate-release.jks -alias wakemate \
  -keyalg RSA -keysize 4096 -validity 10000
cp android/keystore.properties.example android/keystore.properties   # then edit
./gradlew :app:assembleRelease -Pwakemate.apiBaseUrl=https://your-app.vercel.app
```

`keystore.properties` and `*.jks` are gitignored. Back the keystore up: updates must
use the same key, and losing it means every install must be uninstalled first.

Record the checksum in the release notes:

```bash
sha256sum android/app/build/outputs/apk/release/app-release.apk
```

## Install on the phone

1. Transfer the APK to the iQOO phone.
2. Allow "Install unknown apps" for the app you use to open it (Files, Chrome).
3. Install, open, sign in with the receiver account.
4. Work through the setup checklist, then pair and arm.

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

## Known gaps in this build

- The Android source has not been compiled or run. See `IMPLEMENTATION_STATUS.md`.
- The settings screen edits the window with +/- buttons rather than a time picker.
- The history screen shows the current session from the server, not a full 30-day
  list from Room.

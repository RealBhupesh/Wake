#!/usr/bin/env bash
# Builds the Android app. Requires a JDK 17, the Android SDK and a Gradle wrapper
# jar (see docs/install-android.md: `gradle wrapper --gradle-version 8.9`).
set -euo pipefail

cd "$(dirname "$0")/.."

if [ ! -f android/gradlew ]; then
  echo "android/gradlew is missing. Generate the wrapper first:" >&2
  echo "  cd android && gradle wrapper --gradle-version 8.9" >&2
  exit 1
fi

if [ ! -f android/app/google-services.json ]; then
  echo "WARNING: android/app/google-services.json is missing; FCM will not work." >&2
fi

API_BASE="${WAKEMATE_API_BASE_URL:-}"
if [ -z "$API_BASE" ]; then
  echo "WARNING: WAKEMATE_API_BASE_URL is not set; the app will point at http://10.0.2.2:3000." >&2
fi

cd android
./gradlew --no-daemon :app:testDebugUnitTest
./gradlew --no-daemon :app:assembleDebug
if [ -n "$API_BASE" ]; then
  ./gradlew --no-daemon :app:assembleRelease -Pwakemate.apiBaseUrl="$API_BASE"
fi

cd ..
for apk in android/app/build/outputs/apk/debug/app-debug.apk android/app/build/outputs/apk/release/app-release.apk; do
  if [ -f "$apk" ]; then
    echo "built: $apk"
    if command -v sha256sum >/dev/null 2>&1; then sha256sum "$apk"; else shasum -a 256 "$apk"; fi
  fi
done

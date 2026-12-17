#!/usr/bin/env bash
# Local build only. Never deploy, publish or select a release by implicit config.
set -euo pipefail
cd "$(dirname "$0")/../android"

die() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }
mode=${1:-debug}
[[ $# -le 1 && ( "$mode" == debug || "$mode" == connected-debug || "$mode" == release ) ]] ||
  die 'Usage: bash scripts/build-apk.sh [debug|connected-debug|release]'
variant=$mode
if [[ "$mode" == connected-debug ]]; then
  variant=debug
  command -v node >/dev/null || die 'Connected debug preflight needs Node 22.'
  node ../scripts/check-connected-debug.mjs
fi
[[ -f gradlew && -f gradle/wrapper/gradle-wrapper.jar ]] || die 'Missing committed Gradle wrapper.'

# Accept the Android-specific setting from .env.example or the shared shell setting.
origin=${WAKEMATE_API_BASE_URL_ANDROID:-${WAKEMATE_API_BASE_URL:-}}
args=(--no-daemon)
if [[ -n "$origin" ]]; then
  [[ "$origin" == https://* ]] || die 'Use an HTTPS API origin without a path.'
  args+=("-Pwakemate.apiBaseUrl=$origin")
fi

if [[ "$variant" == release ]]; then
  [[ -n "$origin" && -f app/google-services.json && -f keystore.properties ]] ||
    die 'Release needs an HTTPS API origin, app/google-services.json and private keystore.properties.'
  args+=(:app:testReleaseUnitTest :app:lintRelease :app:assembleRelease)
else
  if [[ -z "$origin" || ! -f app/google-services.json ]]; then
    echo 'Local checks only: remote wake requires Firebase Android config and an HTTPS API origin.' >&2
  fi
  args+=(:app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest)
fi

sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
signer=${sdk}/build-tools/34.0.0/apksigner
if [[ ! -x "$signer" ]]; then
  signer=$(command -v apksigner) || die 'Set ANDROID_HOME to the SDK with Build-Tools 34.0.0 or add apksigner to PATH.'
fi

bash ./gradlew "${args[@]}"
cd "app/build/outputs/apk/$variant"
apk=app-$variant.apk
[[ -s "$apk" ]] || die "Expected signed output $apk was not produced."
"$signer" verify --print-certs "$apk"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$apk" > "$apk.sha256"
else
  shasum -a 256 "$apk" > "$apk.sha256"
fi
echo "Built: $PWD/$apk"
cat "$apk.sha256"

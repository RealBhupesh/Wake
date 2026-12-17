#!/usr/bin/env bash
# A guard against accidental commits, not a substitute for reviewing the diff.
# Only print paths and presence, never matching lines or values.
set -euo pipefail
cd "$(dirname "$0")/.."
git rev-parse --is-inside-work-tree >/dev/null

forbidden=$(git ls-files -- \
  ':(glob)**/.env' ':(glob)**/.env.*' ':(exclude,glob)**/.env.example' \
  ':(glob)**/.firebaserc' ':(glob)**/google-services.json' ':(glob)**/keystore.properties' \
  ':(glob)**/*.jks' ':(glob)**/*.keystore' ':(glob)**/*.p12' ':(glob)**/*.pem' \
  ':(glob)**/*.apk' ':(glob)**/*.aab' ':(glob)**/local.properties')
if [[ -n "$forbidden" ]]; then
  printf 'Remove private config or builds from the index:\n%s\n' "$forbidden" >&2
  exit 1
fi

patterns='BEGIN (RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY|"private_key"[[:space:]]*:[[:space:]]*"|AIza[0-9A-Za-z_-]{30,}|"type"[[:space:]]*:[[:space:]]*"service_account"'
if git grep --cached -I -l -E "$patterns" -- . ':!scripts/verify-config.sh'; then
  echo 'Possible secret in the listed tracked files.' >&2
  exit 1
else
  status=$?
  [[ $status -eq 1 ]] || exit "$status"  # 1: no matches; other errors must fail CI
fi
echo 'No forbidden paths or key patterns found in the git index.'

for path in firestore.rules firestore.indexes.json; do
  [[ -s "$path" ]] || { echo "Missing: $path" >&2; exit 1; }
done
echo 'Local configuration (optional for CI):'
for key in FIREBASE_SERVICE_ACCOUNT_JSON WAKEMATE_INVITE_HMAC_KEY WAKEMATE_CRON_SECRET WAKEMATE_ALLOWED_ORIGINS; do
  if [[ -n "${!key:-}" ]]; then echo "$key: set"; else echo "$key: not set"; fi
done
for path in android/app/google-services.json android/keystore.properties web/dist/index.html; do
  if [[ -s "$path" ]]; then echo "$path: present"; else echo "$path: missing"; fi
done

#!/usr/bin/env bash
# Checks that the repo is safe to commit and that the local config is present.
# Run from the repository root: bash scripts/verify-config.sh
set -uo pipefail

fail=0
note() { printf '%s\n' "$1"; }
bad() { printf 'FAIL: %s\n' "$1"; fail=1; }

note '== Secret scan (tracked files only) =='
if command -v git >/dev/null 2>&1 && git rev-parse --git-dir >/dev/null 2>&1; then
  patterns='BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|"private_key"[[:space:]]*:[[:space:]]*"|AIza[0-9A-Za-z_-]{30,}|"type"[[:space:]]*:[[:space:]]*"service_account"'
  if git grep -I -n -E "$patterns" -- . ':!*.md' ':!.env.example' ':!scripts/verify-config.sh' 2>/dev/null; then
    bad 'possible secret found in tracked files'
  else
    note 'no secret patterns found in tracked files'
  fi
  if git ls-files --error-unmatch android/app/google-services.json >/dev/null 2>&1; then
    bad 'android/app/google-services.json is tracked'
  fi
else
  note 'not a git repository yet, skipping tracked-file scan'
fi

note '== Ignored files =='
for path in .env web/.env.local android/keystore.properties android/app/google-services.json; do
  if [ -e "$path" ]; then note "present (must stay untracked): $path"; fi
done

note '== Server environment =='
for key in FIREBASE_SERVICE_ACCOUNT_JSON WAKEMATE_INVITE_HMAC_KEY WAKEMATE_CRON_SECRET; do
  if [ -n "${!key:-}" ]; then note "$key: set"; else note "$key: not set in this shell"; fi
done

note '== Build artefacts =='
[ -f web/dist/index.html ] && note 'web build present' || note 'web build missing (npm --prefix web run build)'
[ -f firestore.rules ] && note 'firestore rules present' || bad 'firestore.rules missing'
[ -f firestore.indexes.json ] && note 'firestore indexes present' || bad 'firestore.indexes.json missing'
[ -f android/app/google-services.json ] && note 'google-services.json present' || note 'google-services.json missing (Android FCM will not work until added)'

note '== Android toolchain =='
for tool in java javac gradle adb; do
  if command -v "$tool" >/dev/null 2>&1; then note "$tool: $(command -v "$tool")"; else note "$tool: missing"; fi
done

exit "$fail"

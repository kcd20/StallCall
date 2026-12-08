#!/usr/bin/env bash
# Triggers Render deploys of exactly commit $SHA (the one CI just passed) for
# the services that changed since $BEFORE. Run by CI's deploy job; see
# .github/workflows/ci.yml. Each HOOK_* is a service's secret deploy hook URL.
set -euo pipefail

# A service redeploys when its own code, the shared package or the
# dependencies change.
declare -A PATHS=(
  [menu]="services/menu-service/"
  [order]="services/order-service/"
  [payment]="services/payment-service/"
  [notification]="services/notification-service/"
)
SHARED='^(packages/shared/|package\.json$|package-lock\.json$)'

# No usable "before" (a new branch, or history rewritten): deploy everything.
if [[ -z "${BEFORE:-}" || "$BEFORE" =~ ^0+$ ]] || ! git cat-file -e "$BEFORE^{commit}" 2>/dev/null; then
  changed=$(printf '%s\n' "${!PATHS[@]}")
  echo "No previous commit to compare with: deploying every service."
else
  files=$(git diff --name-only "$BEFORE" "$SHA")
  changed=""
  for name in "${!PATHS[@]}"; do
    if grep -qE "^${PATHS[$name]}|$SHARED" <<<"$files"; then changed+="$name"$'\n'; fi
  done
fi

if [[ -z "$changed" ]]; then
  echo "No service changed in this push: nothing to deploy."
  exit 0
fi

failed=0
for name in $(sort <<<"$changed"); do
  var="HOOK_${name^^}"
  hook="${!var:-}"
  if [[ -z "$hook" ]]; then
    echo "::error::Secret RENDER_DEPLOY_HOOK_${name^^} is not set, so stallcall-$name can't be deployed."
    failed=1
    continue
  fi
  # 200: deploy started; 202: queued behind a deploy in progress.
  status=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "${hook}&ref=${SHA}") || status="error"
  case "$status" in
    200 | 202) echo "stallcall-$name: deploying ${SHA:0:7} (HTTP $status)" ;;
    *) echo "::error::stallcall-$name: the deploy hook answered $status"; failed=1 ;;
  esac
done
exit "$failed"

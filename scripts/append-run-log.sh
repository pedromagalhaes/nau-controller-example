#!/usr/bin/env bash
# Adds one run record to the append-only run-log branch; usage: append-run-log.sh <record.json> [name].
# Needs GH_TOKEN, GITHUB_REPOSITORY, BOT_NAME and BOT_EMAIL (RUN_LOG_URL overrides the remote for tests).
set -euo pipefail

RECORD="$1"
NAME="${2:-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT:-1}}"
BRANCH="run-log"
folder=runs
if [[ "${MANUAL_QA:-false}" == true ]]; then folder=manual-qa; fi
URL="${RUN_LOG_URL:-https://x-access-token:${GH_TOKEN:-}@github.com/${GITHUB_REPOSITORY:-}.git}"
DIR="$(mktemp -d)"

jq -e 'type == "object"' "$RECORD" >/dev/null

git init --quiet "$DIR"
cd "$DIR"
git config user.name "$BOT_NAME"
git config user.email "$BOT_EMAIL"
git remote add origin "$URL"

for attempt in 1 2 3; do
  if git fetch --quiet --depth 1 origin "$BRANCH" 2>/dev/null; then
    git checkout --quiet -B "$BRANCH" FETCH_HEAD
  else
    git checkout --quiet --orphan "$BRANCH"
    git rm -rf --quiet . 2>/dev/null || true
    printf 'Append-only log of AI delivery pipeline runs, one JSON file per run.\n' > README.md
    git add README.md
  fi

  if [[ -e "$folder/$NAME.json" ]]; then
    echo "$folder/$NAME.json already logged"
    exit 0
  fi
  mkdir -p "$folder"
  cp "$RECORD" "$folder/$NAME.json"
  git add "$folder/$NAME.json"
  git commit --quiet -m "Log run $NAME"

  if git push --quiet origin "HEAD:refs/heads/$BRANCH"; then
    echo "Logged $folder/$NAME.json"
    exit 0
  fi
  echo "Push rejected (attempt $attempt), retrying"
  sleep $((attempt * 2))
done

echo "Could not append runs/$NAME.json after 3 attempts" >&2
exit 1

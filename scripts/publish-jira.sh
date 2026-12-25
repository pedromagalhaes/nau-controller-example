#!/usr/bin/env bash
set -euo pipefail

destination="$(node "$(dirname "$0")/platform-cli.ts" publish)"
repo="${destination%%$'\n'*}"
base="${destination#*$'\n'}"
branch="ai/jira-$JIRA_KEY-$CHANGE_ID"
record="$RUNNER_TEMP/run.json"
level="$(jq -er .risk "$record")"
[[ "$level" =~ ^R[012]$ ]]
[[ "$(git rev-parse HEAD)" == "$BASE_SHA" ]]
git apply --whitespace=nowarn --index --binary "$RUNNER_TEMP/patch/changes.patch" 2>/dev/null
[[ "$(git write-tree)" == "$CHECKED_TREE" ]]
[[ "$(gh api "repos/$repo/git/ref/heads/$base" --jq .object.sha)" == "$BASE_SHA" ]]
[[ -z "$(git ls-remote --heads origin "refs/heads/$branch")" ]]
git config user.name "$BOT_NAME"
git config user.email "$BOT_EMAIL"
title="$JIRA_KEY change for $AGENT_TARGET"
if [[ "${MANUAL_QA:-false}" == true ]]; then
  [[ "$level" == R0 ]]
  title="$JIRA_KEY manual QA validation for $AGENT_TARGET (no AI)"
fi
git commit -q -m "$title"
[[ "$(git rev-parse 'HEAD^{tree}')" == "$CHECKED_TREE" ]]
git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push origin "HEAD:refs/heads/$branch"
if [[ "${MANUAL_QA:-false}" == true ]]; then
  jq --arg sha "$(git rev-parse HEAD)" --arg tree "$CHECKED_TREE" '.manualHead=$sha | .manualTree=$tree' "$record" > "$record.tmp"
  mv "$record.tmp" "$record"
fi
set --
if [[ "$level" == R2 ]]; then set -- --draft; fi
url="$(gh pr create --repo "$repo" --base "$base" --head "$branch" --title "$title" \
  --body "Review the proposed change for $JIRA_KEY. Risk $level. [Checks]($(jq -r .runUrl "$record"))" \
  --label "risk:$level" "$@")"
number="${url##*/}"
[[ "$number" =~ ^[1-9][0-9]*$ && "$url" == "https://github.com/$repo/pull/$number" ]]
jq --arg url "$url" --argjson number "$number" '.prUrl=$url | .prNumber=$number' "$record" > "$record.tmp"
mv "$record.tmp" "$record"
echo "PR $url" >> "$GITHUB_STEP_SUMMARY"

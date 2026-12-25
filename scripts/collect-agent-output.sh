#!/usr/bin/env bash
# Turns the agent's work tree into a patch using a git dir the agent never had access to.
# Usage: collect-agent-output.sh <work-dir> <git-dir> <out-dir>
set -euo pipefail

WORK="$1"
GIT_DIR_PATH="$2"
OUT="$3"
mkdir -p "$OUT"

shadow() { git --git-dir="$GIT_DIR_PATH" --work-tree="$WORK" -c core.hooksPath=/dev/null -c core.fsmonitor=false "$@"; }
shadow add --all
shadow diff --cached --binary HEAD > "$OUT/changes.patch"
echo "Patch: $(shadow diff --cached --numstat HEAD | wc -l | tr -d ' ') file(s)"

# The result file is agent-written: only a small regular file is accepted, never a symlink.
RESULT="$WORK/.agent/result.json"
if [[ ! -L "$WORK/.agent" && -f "$RESULT" && ! -L "$RESULT" && $(wc -c < "$RESULT") -le 102400 ]]; then
  cp "$RESULT" "$OUT/result.json"
else
  echo "No usable result file"
fi

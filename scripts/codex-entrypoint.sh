#!/usr/bin/env bash
set -euo pipefail
export CODEX_HOME=/tmp/nau-codex
mkdir -p "$HOME" "$CODEX_HOME"
cd "$HOME"
cp /opt/nau/codex.toml "$CODEX_HOME/config.toml"
/opt/agent-cli/node_modules/.bin/codex exec --ephemeral --skip-git-repo-check \
  --sandbox read-only --model "$AGENT_MODEL" --json \
  --output-schema /opt/nau/result-schema.json \
  --output-last-message /tmp/nau-final.json - < /opt/prompt.md >&2
cat /tmp/nau-final.json

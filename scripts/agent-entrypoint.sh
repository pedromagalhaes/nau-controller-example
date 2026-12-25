#!/usr/bin/env bash
# Runs inside the agent container: no network except the model proxy, no credentials.
set -euo pipefail

mkdir -p "$HOME"

if [[ "${NAU_PHASE:-}" == analysis ]]; then
  exec /opt/agent-cli/node_modules/.bin/claude -p "$(cat /opt/prompt.md)" \
    --model "$AGENT_MODEL" --permission-mode dontAsk --tools "" \
    --max-budget-usd "$AGENT_MAX_BUDGET_USD" --output-format json
fi

[[ -n "${AGENT_TARGET:-}" ]] || exit 2
mapfile -t commands < /opt/agent-commands
(( ${#commands[@]} > 0 )) || exit 2
tools=()
for command in "${commands[@]}"; do
  [[ "$command" =~ ^pnpm\ [a-z:-]+$ ]] || exit 2
  tools+=("Bash($command)")
done

exec /opt/agent-cli/node_modules/.bin/claude -p "$(cat /opt/prompt.md)" \
  --model "$AGENT_MODEL" \
  --permission-mode dontAsk \
  --allowedTools Read Glob Grep Edit Write "${tools[@]}" \
  --disallowedTools WebFetch WebSearch \
  --max-budget-usd "$AGENT_MAX_BUDGET_USD" \
  --output-format json

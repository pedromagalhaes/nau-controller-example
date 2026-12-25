#!/usr/bin/env bash
# Creates or updates the risk labels in a delivery target. Usage: scripts/setup-labels.sh <owner/repo>
set -euo pipefail

REPO="${1:-}"
node "$(dirname "$0")/platform-cli.ts" labels "$REPO" "$(gh api user --jq .login)"

label() { gh label create "$1" --repo "$REPO" --color "$2" --description "$3" --force; }

label "risk:R0" "c2e0c6" "Content or design token change only"
label "risk:R1" "bfd4f2" "Small change in allowed code"
label "risk:R2" "f9d0c4" "Larger change requiring developer triage"
label "risk:R3" "b60205" "Forbidden area - blocked"

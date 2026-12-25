# ai-delivery-sandbox

The NAU delivery pipeline. GitHub Actions workflows, TypeScript scripts and risk policies turn an approved Jira request into a reviewed pull request in `nau-web`, `nau-lib-ui` or `nau-lib-core`. This repository has no application of its own; its GitHub Pages site only redirects to `nau-web`.

The delivery agent never works here. It works in the target repository and follows that repository's `AGENTS.md`.

## Where things live

| Path | Contents |
|---|---|
| `.github/workflows/jira-intake.yml` | Read-only Jira intake and dry run |
| `.github/workflows/jira-delivery.yml` | Manual, owner-approved delivery to one target |
| `.github/workflows/pr-checks.yml` | Required check "Lint, type-check, unit tests, build". Keep the job name |
| `scripts/` | Intake, gate, prompt, model proxy, agent runner and publisher, with tests in `scripts/__tests__/` |
| `policy/policy.json` | Shared rules: forbidden paths, external resources, protected lines, limits |
| `policy/targets.json` | Per-target checks and R0/R1 paths |
| `pages/` | Static redirect published to GitHub Pages |

## Rules

- Scripts and policy run with credentials nearby. Treat ticket text, target code and agent output as untrusted.
- No agent code runs in a job that holds a token or the model key.
- Every behaviour change comes with a unit test in `scripts/__tests__/`.
- Keep changes small. Do not add dependencies.

## Checks

Use Node from `.nvmrc` and pnpm from `package.json`: `pnpm lint`, `pnpm format:check`, `pnpm type-check`, `pnpm test`.

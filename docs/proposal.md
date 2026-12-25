# NAU delivery architecture and roadmap

NAU demonstrates how a fictional request can lead to a real, reviewed change.
A visitor can inspect the resulting code, checks, model cost and review history.

[Project site](https://pedromagalhaes.github.io/nau-web/) · [Sandbox setup](../README.md) · [Jira setup](jira-intake.md)

## What works today

The automatic Jira check ends before code generation. The owner can separately
authorize [manual Jira delivery](jira-delivery.md) for a specific transition.

```mermaid
flowchart TD
    Form[Jira form] --> Ticket[NAU ticket]
    Ticket -->|To Do to Ready for AI| Rule[Jira Automation]
    Rule -->|workflow_dispatch| Read[Read ticket and check current status]
    Preview[Manual preview] -->|Any status| Parse[Validate ticket fields]
    Read --> Parse
    Parse --> Summary[Report target and criteria count in Actions]
    Summary -->|Configured transition only| Approval[Check latest change and receipt]
    Approval -->|Fresh explicit target| Dry[Prepare prompt and pin target main]
    Dry --> Receipt[Record preparation receipt]
    Receipt --> Baseline[Check unchanged target with selected profile]

    Manual[Owner dispatch with change ID] --> Access[Verify App access and target]
    Access -->|Delivery enabled for this transition| Claim[Reserve approval on run-log]
    Claim --> Recheck[Recheck Jira and target before model call]
    Recheck --> Isolated[Agent in selected repository]
    Isolated --> Policy[Target policy and isolated checks]
    Policy -->|Eligible tree and fresh approval| TargetPR[New target PR for review]
    TargetPR --> Log[run-log branch]
    Log --> Snapshot[Build nau-web snapshot]
```

For example, the Jira request to update the homepage headline selected
`nau-web`. The [delivery run](https://github.com/pedromagalhaes/ai-delivery-sandbox/actions/runs/50839273707)
changed both translations, passed the six site checks and opened
[nau-web#4](https://github.com/pedromagalhaes/nau-web/pull/4) at risk R1.

## Repository responsibilities

| Repository | Owns today | Example change |
|---|---|---|
| [ai-delivery-sandbox](../README.md) | Workflows, intake, risk policy and reporting | Adjust a risk rule |
| [nau-web](https://github.com/pedromagalhaes/nau-web) | Site pages, translations, snapshot and metrics | Update a translated headline |
| [nau-lib-ui](https://github.com/pedromagalhaes/nau-lib-ui) | Vue components, design tokens and shared CSS | Fix how a countdown lays out its labels |
| [nau-lib-core](https://github.com/pedromagalhaes/nau-lib-core) | TypeScript logic, models, services and fixtures | Fix how a countdown computes remaining time |

A library fix reaches the site after a maintainer releases a version and the
site adopts it. Check the installed version when investigating a site issue.

## Delivery decisions

The agent container has no repository credentials. It reaches the model
through a proxy with a separate spending limit. The [gate](../scripts/gate.ts)
classifies the patch using the [shared policy](../policy/policy.json) and the
[stack profile](stack-profiles.md).

| Result | Handling |
|---|---|
| R0 or R1, checks pass | Open a PR for review |
| R2, such as a change exceeding five files or 150 lines, checks pass | Draft PR for developer triage |
| R3, failed or missing checks | No PR |
| More information needed or outside scope | No PR. The outcome stays in the Actions run |

See [manual delivery](jira-delivery.md#boundaries-and-results) for the full publication rules.

The checks job runs generated code with network access. The workflow takes
the E2E suite from the base revision. Separate PR checks and human review
remain important. The agent cannot approve or merge its PR.

## Review and release

The sandbox and its three targets require a PR and CI. The owner can submit a change without
self-approval. On a PR from another author, including the GitHub App, the
**Owner approval** check requires a review from the repository owner on the
current head commit. A new commit invalidates that decision. The owner is
the only administrator and the merge rule permits administrators through
PRs only. Each repository enforces this policy through its own rulesets
and [owner review workflow](../.github/workflows/owner-review.yml).

Jira approval authorizes a request. GitHub approval accepts an implementation.
Neither publishes a package. A library release needs a version tag on a
merged commit, passing distribution checks and an npm trusted publisher.
The site adopts the published version through a dependency and lockfile PR.

For example, a sortable run table spans three repositories. UI renders the
headers, Core compares values and Web supplies run data and translations.
Today this requires coordinated maintainer changes. The pipeline does not
write to multiple repositories in one delivery.

## Implementation order

The owner approved this sequence on 21 December 2026. Jira is the primary
entry point for the planned demo.

| Stage | Status | Milestone |
|---|---|---|
| 1. Document the design | Complete | Describe the current workflows and planned routing. |
| 2. Connect Jira intake | Complete | Jira uses the delivery ticket and prompt builder. Intake stops before code generation. |
| 3. Support explicit targets | Complete | Select the policy and check the pinned baseline of each explicit target. |
| 4. Update the public site | Deployed | Validate historical and multi-repository records together. |
| 5. Exercise NAU-4 | Complete | The homepage PR, checks and run record were verified, and the festival was retired. |
| 6. Discover the target | Planned | Support AI-assisted repository selection for **Not sure**. |
| 7. Update Jira | Planned | Distinguish starting work, opening a PR and merging it. |
| 8. Exercise both libraries | Planned | Verify a ticket for each library, including distribution checks. |

Library releases and dependency upgrades remain separate maintainer actions.

## Further experiments

Compare elapsed time, cost and rework against manual delivery on similar
tickets. Compare the [Claude Code and Codex profiles](agent-profiles.md)
using separate approved attempts. Continuous security monitoring, automatic remediation
and response times remain production goals. The pilot has no such guarantee.

## Proposed controls and open decisions

- **Approval.** The [dry run](jira-intake.md) checks the latest transition and skips recorded rehearsals. The manual workflow binds the ticket, transition and target to a single-use claim. Automatic paid dispatch remains out of scope.
- **Routing.** The reader distinguishes an empty selection from **Not sure**.
  The proposal allows read-only inspection across repositories, then one
  writable target. Decide when to request clarification or report a mismatch.
- **Policy.** Keep control scripts and target policies in the sandbox. Review
  allowed paths, commands and checks for each target before enabling writes.
- **Reporting.** The manual path publishes the key and operational metadata. Identify
  tickets by source and key, and PRs by repository and number. Keep old
  sandbox records readable without copying Jira descriptions into the site.

## Background

The [original MVP proposal](https://github.com/pedromagalhaes/ai-delivery-sandbox/blob/5d54a89e3c4fb0e2b846a84a902ba7932e50e9ca/docs/proposal.md)
explored production infrastructure, automatic merges and other deployment
models. Those ideas are outside the current fictional demo.

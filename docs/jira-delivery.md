# Manual Jira delivery

These examples use the [NAU platform defaults](platform.md). For another installation, substitute its operator, branch, project key, status names, App and target. The target input is an exact registered name. The controller rejects unknown targets before requesting App access.

[Jira intake](jira-intake.md) remains read-only. Moving a ticket to Ready for AI
does not start a model. [Jira target delivery](../.github/workflows/jira-delivery.yml)
is a separate owner dispatch on the sandbox main branch. Use fictional data only.

Check the [stack profile](stack-profiles.md) against the target before dispatch. A missing or mismatched declaration blocks access and delivery before a claim.

## AI Requirements Analysis

Only a paid delivery with a valid approval and a reserved revision runs
analysis. A separate container receives the ticket and an empty read-only
workspace. The selected agent extracts the goal, constraints, testable
criteria and verification suggestions from natural language or legacy fields.
The runner validates the result before mounting project files.

| Decision | Effect |
|---|---|
| `ready` | Require a non-empty criterion and no questions. Start implementation with the original ticket and untrusted analysis. |
| `needs_info` | Require a reason and questions. Stop before editing. Clarify the ticket and renew approval. |
| `out_of_scope` | Require a reason. Stop before editing. |

Malformed output fails closed. Analysis cannot select another repository,
approve work or set risk. Both phases share one proxy, one request and cost
budget and a combined 15-minute timeout. Analysis consumes part of that budget.
Only the decision and bounded reasons are public, never the detailed analysis
or questions. The workflow does not post comments to Jira.

If analysis stops, look for a JSON diagnostic with phase `analysis` in
the sealed agent step. The category identifies the first failed check.
For example, `ready_missing_criteria` means the model returned no testable
criteria with its ready decision. A ticket without a separate criteria
field can still be valid. `read_prompt` and `write_prompt` indicate runner
file operations. No response text, paths or exception messages are logged
by the validator. A failure never starts implementation or retries the model.

## Verify the target revision

The controller uses the job's built-in GitHub token with `contents: read`
to look up the configured branch of a public target. Only the pin, claim,
prepare and pre-publication recheck steps receive it as `GITHUB_TOKEN`.
The claim writer stays separate. The sealed agent receives neither token.
A missing token, redirect, failed lookup, malformed ref or changed commit
stops delivery. There is no anonymous retry. HTTP 429 and HTTP 403 with
zero remaining requests are marked as rate limited. A 403 alone does
not establish the cause. Private targets remain unsupported.

## Prepare the App

1. Open [installed GitHub Apps](https://github.com/settings/installations) and
   configure `nau-delivery-agent`. Select only the sandbox and the approved
   target, initially `nau-web`. Keep the sandbox selected for the run log.
2. The access check requests read-only Contents and Pull requests on both
   repositories. The claim and run record each use a separate sandbox-only
   Contents writer. Only a publishable result requests Contents and Pull
   requests write access on the selected target. The App no longer needs
   Issues access. Do not grant administration,
   workflows or exceptions to main or tag rules. Only the update rule on
   `run-log` permits this App to write. Keep the existing App and model secrets in the
   sandbox only. Keep main protected with required checks and a human review.
3. Ensure the target has `risk:R0` through `risk:R3`. The owner can use
   `bash scripts/setup-labels.sh pedromagalhaes/nau-web` to provision them.
   For a library, apply both the [creation rule](../policy/library-release-creators.json)
   and [immutability rule](../policy/library-release-tags.json). Only repository
   administrators can create v* tags. Nobody can move or delete them under
   the active rules. Confirm the App has no exception before adding
   the library to the installation. Use the same label script with the library
   repository. No library settings are applied by the workflow.
4. In the sandbox Actions tab select **Jira target delivery** on **main**.
   Choose **access** and the target. Leave both Jira fields blank. This mode
   mints a short-lived token and reads the installation scope, branch protection
   flag, run-log branch and labels. It does not test a push, inspect bypass
   rules, read Jira, claim a ticket or call the model.

## Authorize one paid attempt

### Start validation and delivery together

After the human Jira transition, the configured operator can start a single
public Codex delivery from the controller root with Node and GitHub CLI.
Review the ticket and target first. The last argument explicitly confirms
the public scope and paid delivery. Use the exact configured USD ceiling
with two decimals. Run only from a trusted checkout matching the default branch.

```sh
node scripts/start-delivery.ts KEY-123 target-repo gpt-5.4-mini 0.25 --confirm-public-delivery
```

Keep the process running. It monitors the exact intake run every five seconds,
checks the receipt and baseline, creates the temporary authorization without
overwriting an existing one and dispatches once. The existing workflow still
checks the actor, revision, 15-minute window and single-use claim. Jira alone
cannot trigger spending. No workflow permissions change.

The command waits for delivery and removes its matching authorization on exit
from the delivery step. If interrupted or a network request fails, inspect the
run and approval variable before retrying. Never reuse a claimed approval.
Check the run record for the actual outcome even when the workflow succeeded.

### Separate manual steps

Leave the sandbox Actions variable `JIRA_DELIVERY_APPROVAL` unset for access
checks. The following steps are only for an explicitly approved paid run.

1. Review the request and its target. The configured Jira approver makes a
   fresh **To Do** to **Ready for AI** transition. Wait for the intake receipt.
   Read the numeric change ID from the receipt `jira-dry-run-NAU-4-<id>`.
2. Select the [agent profile](agent-profiles.md). Set `JIRA_DELIVERY_APPROVAL`
   to `NAU-4:<id>:nau-web:codex` for the default Codex profile or
   `NAU-4:<id>:nau-web` for explicit Claude Code with that exact ID.
   Dispatch **deliver** with the same key, ID and target. Confirm `public_demo`
   only for fictional requests whose changes may be disclosed publicly.
   Dispatch as soon as the receipt exists, even while the baseline runs.
   The access job polls GitHub every 10 seconds for up to 12 minutes using
   read-only Actions metadata. It requires a unique receipt and successful
   first intake attempt on the same controller commit, ticket transition,
   target and target commit. A skipped baseline cannot authorize delivery.
   The wait uses runner time and counts towards the original 15-minute
   approval window. It does not reserve the approval or call the model.
   Access-only dispatches do not wait. Jira alone never starts a paid run.
   The workflow checks public scope before reserving the approval. The proxy uses a
   configured per-run budget (USD 1 for NAU). Claude Code also applies its own CLI limit.
   Metering can lag an in-flight request.
3. The workflow checks the latest status transition, actor and unchanged
   timestamp. It creates `approvals/<key>-<id>.json` on the sandbox run-log
   branch without supplying an update SHA. Only HTTP 201 permits the next job.
   A failed attempt consumes that approval. Never delete or reuse the claim.
4. The workflow checks the same approval and target main SHA before the
   agent and before PR creation. Reservation and agent preparation each
   require a transition at most 15 minutes old. Only a successful reservation
   emits a receipt from the trusted access job. Publication must start its
   final authorization check within 30 minutes of reservation, including
   queue and test time. The receipt belongs to the same workflow run, target
   commit, ticket revision, transition and agent. The controller checks
   that the transition was fresh at reservation and still matches Jira,
   including the configured approver. A missing receipt fails closed.
   The separate 15-minute agent runtime and spending limits are unchanged.
   If a check fails, inspect the run and request a new transition. Re-running
   a workflow attempt cannot start delivery. Clear the variable after the run.

## Diagnosing a failed Codex phase

Check the sealed agent step for the phase, exit code and diagnostic category.
The runner inspects only the last 64 KiB of local output. Categories inferred
from CLI events are hints. An unknown category or missing log does not
permit a retry. The original failure still stops delivery.

The proxy reports each local refusal category once per run with its HTTP
status. A `budget_reservation` refusal means the remaining budget could not
cover the conservative input estimate and minimum output allowance. That
request never reached the provider. Only metered requests count towards
cost. Do not upload the agent log or request bodies for debugging.

## Boundaries and results

The sandbox supplies the scripts, policy and commands. The pinned checkout
loses its Git directory before the isolated dependency install. The agent
receives a read-only prompt and command list. Jira credentials and the App
token never enter its container. Only the proxy holds the model key.

The first policy check runs against the staged index before upload. A blocked
change records R3 without uploading its patch. Empty or invalid verdicts
stop delivery. For R3, the public run record includes `blockedPhase` (either
`preflight` before upload or `gate` after applying the patch) and `blockedRules`.
The Actions log prints the risk and the same fixed rule codes. The full
verdict, including paths and matching lines, stays on the runner.

| Code | Blocking rule under the current target policy |
| --- | --- |
| `forbidden_path` | Explicitly protected path, including a rename source |
| `unlisted_path` | Path outside the target allowlist |
| `special_file` | Symlink or submodule |
| `protected_line` | Security control added or removed |
| `external_resource` | External resource pattern on one added line |
| `external_resource_multiline` | External resource pattern across added lines |

A change can trigger several rules. Only R3 matches are recorded, once per
code in fixed order. Size and weakened-test rules currently raise R2.
Earlier records without these fields cannot identify the triggering rule.

Eligible patches cross jobs as one-day artifacts. Treat artifacts, checks,
logs, branch names and PRs as public even when a later check fails. The
risk policy does not classify confidential data. Never submit private Jira
content. A confidential deployment needs private processing and storage.
Independent jobs apply the same
artifact ID and compare the gated Git tree. Browser tests use the base
revision. Library checks include `verify:dist`.

R0 and R1 can open a review PR. R2 opens a draft only after successful checks.
R3, failed or missing checks, clarification and out-of-scope decisions open
no PR. Publication refuses an existing `ai/jira-<key>-<id>` branch. It never
force-pushes, merges, edits a GitHub issue or changes Jira. If a push succeeds
but PR creation fails, inspect the branch manually.

The site reads the public delivery record from `run-log/runs` using the Jira
key, target, PR number and operational metadata. The title, description,
criteria, questions, free-text result and prompt stay out of the record.
`out_of_scope` includes `scopeReason`. For `needs_info`, the runner records
`needsInfoReason` and derives `needsInfoPhase` from the private implementation
prompt created after a validated `ready` decision. The phase is `analysis`
before that point and `implementation` afterwards. A ready analysis does
not guarantee the change is feasible in the repository.

The Actions summary shows a suggested question from a fixed
[catalogue](../scripts/clarification.ts). It describes the selected category,
not the agent's original words. No additional model call is made. Do not infer
a specific question from an older `unspecified` result.

The agent runs the commands assigned by the stack profile. For web targets,
the pipeline runs `pnpm test:e2e` separately after the gate. This check is
mandatory for publication. R1 paths in the prompt describe candidates only.
The gate evaluates the actual diff.

### R2 review and scope

The [shared policy](../policy/policy.json) sets review thresholds. More than
five files or more than 150 added and deleted lines raises an otherwise
permitted change to R2. Size alone is no reason to refuse the request.
R2 adds no paths to the target profile. An unlisted file still blocks
the entire patch. Only passing changes can open a draft for developer review.

For example, a filter and a new table column can involve components, a page,
filter logic and adjacent tests. Check whether an existing translated label
and a local typed map satisfy the component API. Verify the complete new
column order and mobile labels while retaining the existing assertions about
unchanged behaviour. Never bypass types, tests or repository boundaries.

| Policy refusal code | Meaning |
|---|---|
| `policy_required_check` | The request requires bypassing a mandatory check. |
| `policy_test_integrity` | The request requires weakening tests. |
| `policy_repository_rule` | Another explicit repository rule forbids the change. |
| `type_contract` | Satisfying the type contract requires a prohibited edit. |
| `locale_contract` | Required translations cannot be provided within scope. |
| `component_api` | The shared component API would need an out-of-scope change. |
| `test_contract` | A protected test expectation must change to reflect the requested behaviour. |
| `policy_conflict` | No more specific refusal code applies. |

| Clarification code | Meaning |
|---|---|
| `missing_criteria` | A required outcome is missing. |
| `conflicting_criteria` | The acceptance criteria contradict each other. |
| `ambiguous_target` | The requested change could apply to several items. |
| `coverage_unclear` | The agent could not establish whether existing tests cover the change. |
| `test_change_required` | The agent identified a necessary test edit that the ticket excludes. |
| `data_source` | The source of a required value is unclear. |
| `filter_interaction` | The behaviour of combined filters or reset is unclear. |
| `empty_state` | The expected behaviour for missing data or no results is unclear. |
| `responsive_layout` | The layout on smaller screens needs clarification. |
| `localization` | The intended wording or translation is unclear. |
| `shared_component` | The required behaviour may depend on a shared component's API. |
| `scope_boundary` | A smaller permitted outcome needs to be agreed. |
| `missing_attachment` | A required detail exists only in an unavailable attachment. |
| `missing_link_detail` | A required detail exists only on a linked page. |
| `missing_layout_detail` | A required layout decision is absent from the example and criteria. |
| `missing_reference` | Another indispensable reference is unavailable, or a previous run reported the generic code. |
| `unspecified` | No more specific code is available. |

Both stages use the original description, including inline text mockups.
An empty image list does not imply a missing requirement. Optional evidence
that cannot be checked belongs in `not_verified`. If an essential detail is
missing or contradictory, stop before editing. Never fetch external references.
The public question is a fixed suggestion, not a quotation from the agent.

Both agents use `none` for inapplicable fields. Conflicting reasons invalidate
the result. Codex requires both enums from `scripts/result-schema.json`.
A missing or unusable reason on an otherwise accepted decision becomes
`unspecified`. Older records may omit the field. Neither classification
grants permission to publish a change. Infrastructure
failures before publication may leave only the approval claim and Actions logs.

## After a proposal opens

The [target review rules](proposal.md#review-and-release) require owner
approval of the App's latest commit. Check the acceptance criteria, risk
classification, diff and CI results before approving. Merging a library
change leaves the website on its pinned versions. Jira status write-back
and automatic release coordination are outside this workflow.

## Run history

The delivery App is the only permitted writer on `run-log`. A separate
ruleset prevents deletion and non-fast-forward updates. A normal commit can
still change an existing file, so keep an independent backup and check
that prior approval records are unchanged before restoring service.
Never replay a paid delivery as a recovery test.

## Manual QA validation without a model

This opt-in path opens a real pull request with one reviewed R0 text change.
It uses the same approval, baseline, reservation, risk checks, tests and PR
review as delivery. It skips model credentials, tool installation for agents,
requirements inference and the agent runner. GitHub Actions still runs.
Use only public demo content. The proposed change is defined in
[manual-qa.ts](../scripts/manual-qa.ts). Jira cannot supply a patch or path.

1. With the assisted profile and QA evidence enabled, create a Task targeting
   `nau-web` with request type `Content update`. Use the exact summary
   **Explain how to restore all runs after an empty search** and the description
   below. Leave the separate acceptance criteria field empty.

   ```text
   Update only the empty results message in Run history in English and European Portuguese.

   Acceptance criteria:
   - EN · No runs match these filters. Clear the filters to see all runs. PT · Nenhuma execução corresponde a estes filtros. Limpa os filtros para ver todas as execuções.
   - Clearing the filters restores the results without changing the controls.
   ```

2. Have the configured human approver review the wording and move the ticket
   from the initial status to the configured approval status. Run Jira intake
   in `transition` mode and check the target and transition ID.
3. Set `JIRA_DELIVERY_APPROVAL` to
   `<key>:<change_id>:nau-web:manual-qa:runs-empty-v1`. Dispatch Jira target
   delivery on the same main revision with `mode=deliver`, `agent=project`,
   `manual_qa=true`, the target, key, change ID and `public_demo=true`.
   Use the original approval window. Clear the approval variable after completion.
   The same transition cannot fund another attempt. The original strings must
   still match in both languages. A changed baseline requires a newly reviewed
   change and approval.
4. Review the two lines and required checks. Only the operator may merge.
   Leave the Jira ticket unchanged. Wait for the latest Pages deployment
   to succeed for this exact merge and checked tree.
5. Follow the [protected sync procedure](platform.md#jira-sync) with
   `delivery_run=manual-qa/<numeric-run-id>`. Preview first. Verify the two
   messages and evidence, then apply with `<key>:<numeric-run-id>-1:deployed`.
   Both dispatches require environment approval. The bot can only post the
   checklist. QA must execute it. A failed readback requires manual inspection
   before another attempt.

The controller keeps these records in `manual-qa/` on `run-log` with zero
model cost and a null model. They stay outside the AI run history. The
approved ticket and checked deployment are mandatory even for a preview.

## Restrictions before model use

Read-only intake can report `ticket_validation_only` or
`ticket_delivery_prohibited`. Delivery checks the title, description and
acceptance criteria before claiming approval or calling a model. It recognises
specific English and Portuguese phrases such as "validation only" and "sem
implementação". This check cannot interpret every restriction. Human approval
and all repository checks remain mandatory. If scope changes, update the ticket
and obtain fresh approval for the revised request.

For a scope refusal, inspect `scopePhase` (analysis or implementation) and
`scopeReason`. The agent can distinguish `policy_unlisted_test`,
`policy_baseline_test` and `policy_project_instruction` from the general
`policy_repository_rule`. These codes describe the agent's decision. Confirm
actual policy enforcement separately against the gate result. Keep free-form
ticket text and agent explanations out of public diagnostics.

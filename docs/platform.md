# Configure a delivery controller

One controller serves one GitHub account or organisation and one Jira project.
Edit [nau.platform.yml](../nau.platform.yml) in the controller. It replaces
`policy/targets.json`. Every job reads the file from the pinned controller
checkout, even when the working directory is a target. A missing, symlinked
or invalid file stops execution. The shipped file contains the NAU defaults.

## Example installation

See the [complete React example](../scripts/__tests__/fixtures/client.yml).
It pairs `example-team/delivery-engine` with `storefront` and `elements`,
uses `trunk`, maps Jira project `APP` from `Backlog` to `Approved`, allows
only Claude Code and limits the delivery model budget to USD 0.25 per run.
This is an offline test fixture. It has no connection to a real customer.

1. Copy the example to the controller root as `nau.platform.yml` and replace
   its values. Keep this file under human review. Keep credentials, the Jira
   site ID and approver identity in the existing Actions settings.
2. Configure the GitHub App and branch protections using the
   [delivery runbook](jira-delivery.md). The controller and targets must
   share the configured default branch name. Keep the protected `run-log`
   branch separate. Use the operator's GitHub login for controller reviews and
   paid dispatches, including when the account owner is an organisation.
3. Map the Jira single-select target and request type fields and multiline
   criteria field by their exact display names. Configure the
   [automation rule](jira-intake.md) in Jira to dispatch intake on the
   controller default branch. The approval author must still match the
   configured Jira approver. A transition alone cannot spend the budget.
4. Register each target as `repository-name: stack/profile`. Use the short
   repository name. The owner is supplied by the controller. The target's own
   [nau.config.yml](stack-profiles.md) must match. A target may select an
   allowed agent. Without that field it inherits the platform default.
   Manual overrides are subject to the same allowlist.
5. With the pinned Node version, validate the controller and a local checkout
   before enabling a paid run.

```sh
node scripts/platform-cli.ts validate
node scripts/profile-cli.ts storefront ../storefront
```

6. Run delivery in `access` mode, then validate the Jira transition and
   baseline. A paid delivery still requires the separate approval and
   public demo confirmation. Enter the exact target name in Actions.
   Use `APP-1:<change-id>:storefront` for the example Claude Code installation.
   Codex requires a separate `:codex` suffix when enabled.

## Workflow profiles

The [NAU controller](../nau.platform.yml) uses the Jira assisted profile.
Set both `workflow.approval.fromId` and `workflow.approval.toId` to distinct
positive decimal Jira status IDs for the project. These identify individual
statuses, not categories or transition actions. Intake, delivery and sync
check the IDs even when the displayed names differ. A missing or mismatched
ID fails closed. The connection test requires the initial status ID on both
reads. Profiles omitting both IDs retain exact name matching. The same mappings drive [delivery events](#delivery-events) and offline previews.
No profile sends comments, moves tickets, generates test plans or calls a
model when previewed. Use the pinned Node version from the controller root.

```sh
node scripts/platform-cli.ts validate
node scripts/platform-cli.ts workflow
pnpm test:delivery
```

The preview shows the configured destination as `mappedStatus`. The
`transition` and `comment` fields show what the selected profile would
request from the manual sync workflow. Review these against the actual Jira
workflow, including transition permissions. The preview cannot check them.

| Profile | Planned comments | Planned transitions |
| --- | --- | --- |
| advisory | None | None |
| assisted | Explicitly enabled events | None |
| automated | Explicitly enabled events | Mapped events only |

For example, a team that uses a single development status and no QA handoff
can replace the entire workflow section with this mapping.

```yaml
workflow:
  provider: jira
  profile: automated
  approval:
    from: Backlog
    to: Approved
    humanRequired: true
  transitions:
    started: Em curso
    pr_created: Em curso
    blocked: Backlog
  comments:
    pr_created: true
  qa:
    enabled: false
```

Only `started`, `pr_created`, `merged`, `deployed` and `blocked` are accepted
under transitions and comments. An omitted or null destination leaves the
status unchanged. Missing comments default to false. The NAU mapping leaves
merge and blocked events without a transition. It proposes Ready for QA
only after deployment. Confirm that status exists before any future rollout.
QA defaults to disabled. When enabled, `generateTestPlan` and
`includeEvidence` default to false and `language` defaults to en.
Language accepts two or three lowercase letters and an optional uppercase
region such as pt-PT. These preferences appear only on the deployed event.

Existing version 1 configurations without a workflow retain
`jira.fromStatus` and `jira.triggerStatus` and default to advisory with QA
disabled. To migrate, move both values into the approval mapping and remove
both legacy keys. Update the Jira automation rule if the names change.
Mixed formats, duplicate keys, unknown events, automatic approval and
disabled human approval are rejected. The workflow cannot override the
operator, Jira approver, freshness checks, one-time reservation, budget,
review or isolation rules. No completion event is available to close tickets.

## Delivery events

Delivery events are observations. They cannot trigger a model call, Jira
write, approval, retry, merge or deployment. Only the separate sync
workflow can apply a planned Jira action.

| Event | Evidence |
| --- | --- |
| `started` | After the single-use claim, the controller rechecked Jira and prepared the workspace and private prompt. This does not imply a billable call. |
| `pr_created` | The publisher received the expected target PR URL and number, including for drafts. |
| `blocked` | The recorded outcome was blocked, failed, needs_info or out_of_scope. The original outcome and diagnostic remain authoritative. |
| `merged` | GitHub confirms the recorded bot PR was merged into the configured default branch. Closing a PR alone is insufficient. |
| `deployed` | The latest deployment for the configured environment and branch matches the merge commit. Its latest status and the linked GitHub Actions job both confirm success. |

The controller logs the start after preparation. After publication it appends
the first two applicable events to the existing public run record in
`deliveryEvents`. Each entry contains an ID, event name, profile mode and
three planning flags. IDs use `<run>-1:<event>` because only attempt 1 is
eligible. No ticket body, status names or generated text enter these entries.
A run that stops before the report can still lack a record. In particular,
a missing record does not establish a block or a successful delivery.

Merge and deployment happen outside the delivery workflow. Inspect a
recorded Jira delivery on demand from the controller root with the pinned Node version.

```sh
node scripts/platform-cli.ts events 51543196000
```

This command uses public, unauthenticated GitHub GET requests. It reconstructs
events from the original run outcome and live evidence, including for earlier
records. It applies the current profile without appending to run-log.
It does not poll in the background. API errors stop observation.
Use the numeric delivery run ID, not the intake ID or the PR number.

Configure an optional GitHub environment for each approved target under
`workflow.deployments`. The NAU profile uses the following mapping.

```yaml
  deployments:
    nau-web: github-pages
```

An unmapped target, a later deployment of another commit, a pending or
failed status, or a missing GitHub Actions job link withholds the deployment
event and QA plan. This conservative check does not infer that a newer
commit contains a previously merged change. A successful build alone is
insufficient. A deployment is evidence of publication, not a QA decision.

## Jira sync

[Manual reconciliation](../.github/workflows/jira-sync.yml) runs after delivery,
without checking out target code or calling a model. Intake and delivery keep
their existing read access. The ticket must stay approved through publication.
Sync uses only the last confirmed event. It never replays an earlier
In Progress transition, starts a delivery, approves work or marks QA complete.

1. Use advisory to disable all posts. NAU uses assisted for manually confirmed comments. Restrict the controller's
   `jira-sync` environment to the protected default branch and require owner
   review before provisioning access. Use a separate Jira service identity
   restricted to the approved project. Allow reading the account, issue,
   history, comments and transitions. Grant comment or transition permissions
   only as needed. Exclude approval and completion transitions in Jira.
2. Bind environment secrets `JIRA_SYNC_EMAIL`, `JIRA_SYNC_TOKEN` and
   `JIRA_SYNC_ACCOUNT_ID`. Reuse the controller cloud ID and configured
   human approver ID. Never reuse the delivery identity for writes.
3. As the repository owner and configured operator, dispatch **Jira delivery
   sync** on the default branch with the exact key, original delivery run
   number and **preview**. Earlier claims lacking a matching run ID cannot
   sync. The offline workflow preview remains available without credentials.
4. To enable writes, review the profile change to assisted or automated
   separately. Preview again. Check the latest event, destination, comment
   setting and suggested text. Dispatch **apply** with the ticket key, a
   colon and the exact event ID, for example `NAU-123:456-1:deployed`.
   Preview is a plan, not a check of Jira write permissions.
5. For QA, dispatch again after the verified deployment. The checklist
   references numbered criteria in Jira, or the description when criteria
   are absent. English and Portuguese templates suggest checks for filters,
   keyboard navigation, layout and translations. They never quote the
   ticket. QA supplies the actual outcomes and assesses acceptance.

The controller verifies the original human status change against the
single-use reservation and PR branch. It accepts only subsequent mapped
status changes by the sync identity in event order. Scope changes, unrelated
history, closed unmerged PRs and mismatched evidence stop the operation.
Only a unique, local, non-final transition to the exact configured status
is eligible. Configure a direct transition from the current status in Jira.
No intermediate transition is synthesized. The last four history entries,
up to 100 visible comments and 30 criteria are supported.

A per-ticket concurrency group serializes dispatches. A bot-authored event
marker suppresses duplicate comments. The controller checks GitHub and the
issue again before sending a single request combining status and comment
where applicable. There is no automatic retry. Jira and GitHub cannot be
locked together. If a timeout or concurrent edit occurs, inspect the issue
and deployment before another dispatch. Keep bot comments visible and
intact for duplicate detection.

### Connection test

Use a new issue created by the configured approver with the exact summary
`Jira sync connection test`. Leave it at the initial status with no comments.
In Jira delivery sync, leave the run ID empty. Use `check-account` to verify
identity and read access. In assisted mode only, `test-comment` requires
the issue key followed by `:test-comment` as confirmation and the environment
review. It sends fixed text, verifies the author and suppresses duplicates.
This diagnostic never represents a delivery or modifies its approval.

### Sync failures

A failed sync exits with a single JSON diagnostic, for example
`{"stage":"comment_post","category":"permission","httpStatus":403}`.
The fields use fixed labels and a numeric HTTP status, or null when no
status is available. The diagnostic omits URLs, headers, response bodies,
ticket content, identifiers and exception messages.

An identity mismatch after HTTP 200 means the account did not match the
configured writer. A failed comment verification may follow a successful
write. Check the issue before retrying. The workflow never retries a write.

## Version 1 limits

The controller accepts a restricted YAML mapping up to 16 KiB, with
`version: 1` first, two-space indentation, plain values, full-line comments
and a bracketed list of allowed agents. All settings in the example are
required. Unknown or repeated keys, aliases and unapproved profiles fail
validation. Branch names must use one segment. Each repository uses a
reviewed Vue or React profile for web, UI or core.

The delivery budget accepts USD 0.01 to 1.00 per run. It is passed to the
proxy and runner. A request already in flight may exceed the estimate.
The separate Codex compatibility probe keeps its own USD 0.10 ceiling and is
disabled when Codex is disallowed. Cross-run ticket and monthly accounting
are not implemented. Unsupported budget fields are rejected.

The security settings are mandatory invariants. A client cannot disable
isolation, switch on automatic merge or opt out of human review. Configure
the actual required reviews and merge permissions in GitHub as well.
The engine opens proposals only. The operator cannot grant the agent new
commands, endpoints or model IDs through this file.

This release still uses the public GitHub target lookup, Node.js, pnpm and
public demo artifacts. Use fictional requests and public code only.
Private checkouts and confidential workloads require additional controls.
The NAU website, public snapshot and Pages redirect are separate from the
delivery engine. Do not enable the NAU Pages deployment for a client.

# Jira intake in GitHub Actions

The examples below use the [NAU platform defaults](platform.md). Use your configured Jira project, statuses, field names, targets and controller branch in the form and automation rule.

The [read-only workflow](../.github/workflows/jira-intake.yml) accepts a ticket key
through GitHub Actions. It reads the ticket directly from Jira Cloud REST v3,
checks the returned key and project, resolves the three custom fields by name
and converts paragraphs and lists to plain text. The normalized ticket stays
in memory. The script reports the target and criteria line count on success.
Use fictional tickets only. Dispatch inputs may be visible on GitHub.

This workflow cannot start the agent, change Jira, create a PR or append to
the public run log.

The next step is a separate [owner-authorized delivery](jira-delivery.md).
A successful baseline check does not authorize model spending.

## Verified demo

On 21 December 2026, both checks for the fictional NAU-4 homepage request passed.
The [manual preview](https://github.com/pedromagalhaes/ai-delivery-sandbox/actions/runs/50812865059)
read it in To Do. The [automatic run](https://github.com/pedromagalhaes/ai-delivery-sandbox/actions/runs/50815758694)
followed the transition to Ready for AI. Both reported `nau-web` and four criteria lines.
A later [approved rehearsal](https://github.com/pedromagalhaes/ai-delivery-sandbox/actions/runs/50822661475)
prepared the prompt. A [repeat dispatch](https://github.com/pedromagalhaes/ai-delivery-sandbox/actions/runs/50822961391)
detected the duplicate. These runs predate the target checks below.

## Form fields

The [reader](../scripts/jira.ts) matches custom fields by name. Jira field IDs
can differ between sites. Use the NAU project and a fictional ticket.

| Field | Expected value |
|---|---|
| Summary and Description | Non-empty title and description |
| Request type | Optional single selection, for example Content update |
| Acceptance criteria | Optional legacy field |
| Target repository | Single selection of `nau-web`, `nau-lib-ui`, `nau-lib-core` or `Not sure`. An empty selection is allowed. |

Free text is enough. For example, “Let me filter runs by agent and clear
that filter when I reset the others.” Preview counts explicit criteria only.
Zero is valid. [Requirements analysis](jira-delivery.md#ai-requirements-analysis)
interprets the request during an approved delivery. Jira administrators
control which fields the form itself requires.

For longer descriptions, an optional structure is:

**Context:** Visitors need a way to recover when no runs match their filters.

**Acceptance criteria:**

- Suggest clearing the filters in the empty state.
- Keep the existing reset action and layout.

Use a standalone **Acceptance criteria** or **Critérios de aceitação** heading
with an optional colon, followed by a list or one criterion per line. Start
later sections with a Jira heading or a standalone bold title. Their text
stays in the context. The reader does not retrieve images or linked pages.

The legacy field can be absent or empty. Without a criteria section, the
reader uses the legacy field. If both are filled, the criteria must match
in order. Empty or repeated sections stop intake.

The reader rejects missing required fields or ambiguous field definitions. It preserves
the requested choice even when no repository is resolved. An empty field
reports `missing target` and **Not sure** reports `discovery pending` in a dry run.

## Manual check on a new installation

1. With the workflow on main, set the Actions variable `JIRA_CLOUD_ID`
   to the site's UUID. Configure `JIRA_EMAIL` and `JIRA_API_TOKEN` as Actions
   secrets. Use a short-lived [scoped Jira API token](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/)
   with read access to issues (`read:jira-work`) and an account that can browse
   NAU. Keep credentials out of workflow inputs, tickets and logs.
2. Run **Jira intake (read only)** on main with `issue_key` set to `NAU-4`
   and `mode` set to `preview`. The ticket can stay in To Do.
3. For the sample form expect `nau-web` and four criteria lines. A 403 or
   404 warrants checking the site, scopes, issue visibility and key. If a
   field fails validation, verify the form's exact field names and types.

## Jira Automation

Keep the rule disabled until the manual check succeeds. Review who can edit
the rule before adding authentication. A fine-grained GitHub token with
Actions write can affect other workflows in the selected repository.
Limit it to this repository, use a short expiry and hide the authorization
header. Skip direct dispatch if the editors are not trusted.

For the NAU transition from To Do to Ready for AI, send a POST to
`https://api.github.com/repos/OWNER/ai-delivery-sandbox/actions/workflows/jira-intake.yml/dispatches`.
Replace OWNER with the repository owner. Set Content-Type to application/json,
Accept to application/vnd.github+json and use Bearer authentication in the
hidden Authorization header. Choose Custom data for the body.

```json
{
  "ref": "main",
  "inputs": {
    "issue_key": "{{issue.key}}",
    "mode": "transition"
  }
}
```

After the manual check passes, enable the rule and move a sample ticket from
To Do to Ready for AI. Check the [dispatch request](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
in the Jira audit log and the resulting run in Actions separately. A successful
dispatch only means GitHub accepted the request. The workflow rechecks the
current status and rejects tickets that have left Ready for AI.

If the audit log reports HTTP 401, check that the hidden Authorization value
includes the word `Bearer`, a space and the GitHub token. The Jira API token
belongs in Actions. Keep both values out of screenshots and logs.

## Test the delivery input without running the agent

Preview only validates the current ticket. Transition mode still checks the
current status. With no `JIRA_APPROVER_ID` secret it stops there, preserving
the existing Jira Automation rule. To exercise the shared intake on main:

1. Set the Actions secret `JIRA_APPROVER_ID` to the authorized reviewer's
   Atlassian account ID. Use the account that moves the ticket on the board.
2. Select a repository and make a fresh To Do to Ready for AI transition.
   The reader checks the latest Jira changelog entry, including the author
   and exact transition. The update timestamp must match the change timestamp.
   Requests older than 15 minutes or dated in the future are rejected.
3. Look for `Delivery dry run: prepared`. The [adapter](../scripts/delivery-ticket.ts)
   preserves the request, criteria, revision and target and builds the
   delivery prompt. The prompt stays in memory.
4. Repeat the transition-mode dispatch without changing Jira within the
   15-minute window. Expect `duplicate` once the first receipt is visible.
   A new To Do to Ready for AI transition has its own changelog ID.

Actions serializes runs by mode and ticket key. It uses Actions read access
to look up a one-day artifact named with the ticket key and change ID. The
file contains only the word `prepared`. A missing or delayed upload can allow
the same rehearsal again. The lookup and upload are separate operations.

This rehearsal checks the latest Jira state at read time. A dispatch contains
only a key and mode, so it cannot identify the original transition on its own.
The separate [manual delivery workflow](jira-delivery.md) requires the exact
change ID, checks the approval again and creates a single-use claim. Jira
Automation continues to call only the read-only workflow.

## Check the selected repository

The [site baseline run](https://github.com/pedromagalhaes/ai-delivery-sandbox/actions/runs/50826396445) passed for NAU-4. It did not trigger a paid delivery.

For a prepared transition, intake resolves the public GitHub `main` ref under
`pedromagalhaes` using the read-only workflow token and reports the repository and commit SHA. A failed lookup
stops the run. Preview, duplicate and unassigned requests skip target checks.

The **Check target baseline** job checks out the pipeline and the pinned
target separately, without persisted credentials or Jira secrets. It loads
the [stack profile](stack-profiles.md), verifies a clean checkout and
runs lint, formatting, type checks and unit tests with the frozen lockfile.

| Target | Additional pnpm checks |
|---|---|
| `nau-web` | `build-only` and `test:e2e` with Chromium |
| `nau-lib-ui`, `nau-lib-core` | `build` and `verify:dist` |

The site must include its Playwright configuration and tests at the pinned
commit. Target profiles inherit the shared safeguards and classify unlisted
paths as R3 (blocked). The job tests the original code only. It does not
generate a patch or validate agent permissions.

The receipt records preparation before these checks start. Confirm the
job outcome separately. If checks fail, retry the failed job or make a fresh
transition to repeat intake and resolve the latest commit.

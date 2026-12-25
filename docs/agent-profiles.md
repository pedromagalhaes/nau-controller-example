# Agent profiles

The [registry](../scripts/agent-profiles.ts) binds each agent to its CLI,
model and provider. Agent choice is independent of the [stack](stack-profiles.md).

| Profile | CLI | Model | Proxy operation |
| --- | --- | --- | --- |
| `claude-code` (opt-in) | Claude Code 2.1.352 | `claude-haiku-5-5` | Anthropic messages and token counts |
| `codex` (default) | Codex CLI 0.179.0 | `gpt-5.4-mini` | OpenAI Responses |

## Select one agent

In **Jira target delivery**, choose **project** to respect the pinned
`nau.config.yml`. Omitting `agent` selects the [platform default](platform.md), Codex with OpenAI for NAU. The platform allowlist applies to the target declaration and manual selections. The owner can override
the choice for one run with **codex** or **claude-code**. Start in **access**
mode. It checks the target, profile and GitHub App without contacting Jira
or either model provider. To opt into Claude Code for a project, use this example.

```yaml
version: 1
stack: vue
profile: web
agent: claude-code
```

The target cannot supply a model, endpoint, credential, tool list or budget.
Changes to the declaration are R3. Keep the target's configuration test in
sync if the maintainer changes its declared default.

## Paid runs

Follow the [delivery runbook](jira-delivery.md). The sandbox requires the
corresponding Actions secret and a fresh approval for one fictional ticket.

| Selected agent | Sandbox secret name | Example approval format |
| --- | --- | --- |
| Claude Code | `ANTHROPIC_API_KEY` | `NAU-4:<id>:nau-web` |
| Codex | `OPENAI_API_KEY` | `NAU-4:<id>:nau-web:codex` |

A missing OpenAI secret stops Codex before the claim. An existing Claude
approval cannot authorize Codex. Both profiles spend the same single-use
claim for a given Jira transition. There is no automatic provider fallback.
The chosen provider receives the prompt and relevant public code excerpts.

## Enforcement and verification

Both agents use the internal Docker network, a disposable workspace without
Git history, a 15-minute timeout, CPU and memory limits and a separate
provider proxy. The agent has no real API key, Jira credentials or GitHub
token. The same patch preflight, independent gate, baseline tests and
human PR review apply. Test scripts still execute project code.

Codex runs [non-interactively](https://learn.chatgpt.com/docs/non-interactive-mode)
outside the checkout with ephemeral state, a read-only native sandbox, shell
tools disabled and a [fixed configuration](../scripts/codex.toml).
A local stdio server offers list, read, replace_text, write and check.
For small edits, replace_text requires one exact, non-empty match in an existing
UTF-8 file. It preserves surrounding bytes, checks JSON syntax for JSON files
and limits both input and output to 256 KiB. The server confines writes
to src and e2e. It rejects hidden paths, symlinks and commands outside
the approved pnpm list. The proxy sends only local function definitions.
The runner validates the final JSON and reports the decision, numeric metrics
and only the applicable reason code (`scopeReason` for `out_of_scope` or
`needsInfoReason` for `needs_info`). Codex turn count remains null.

The platform sets the per-run budget. Claude Code has its own
budget flag. The Codex proxy serializes requests, estimates input from bytes,
bounds output and accounts for cached input and output using the
[model rates](https://developers.openai.com/api/docs/models/gpt-5.4-mini).
The pinned GPT-5.4 mini rates per million tokens are USD 0.75 for input,
USD 0.075 for cached input and USD 4.50 for output. Reservations assume
uncached input. The model and rates are defined together in the registry.
The proxy stops on missing final usage or upstream failure. Review the prices on
model changes. Estimates cannot guarantee the provider invoice or refund
an in-flight request. Set provider-level limits separately.

Run `pnpm test` for offline policy, accounting and tool tests. Local Docker
verification used the actual Codex CLI with simulated Responses events.
A paid provider run and live GitHub dispatch remain separate validation steps.
Deploy the site's snapshot allowlist before producing the first Codex record.

### Codex context and final response

The proxy validates the full input before reducing history. It drops encrypted
reasoning immediately before older completed tool pairs, keeping the latest
two pairs intact except for duplicate read results. For identical read or list
arguments and results it keeps the newest copy. Checks and edits reset this
deduplication. Messages, tool calls, edits and check results remain available.

The estimate uses the reduced request's UTF-8 bytes plus 4096 tokens at the
uncached input rate. After a tool exchange, working turns leave room for
another input with 16 KiB growth and 2048 output tokens. This is a planning
allowance. Every request is checked again against the actual remaining budget.
Below 1024 working tokens, the proxy requests a final response without tools.
It does the same for four identical read-only exchanges or three repetitions
of a two- or three-step cycle. It stops after that response. Existing gates
and mandatory checks still apply. Diagnostics include only counts, sizes and
fixed reason codes for these decisions.

### Codex proxy diagnostics

When a provider call fails, the proxy stops and logs the request number,
`httpStatus` and a fixed `category`. A null status means no HTTP response
was available. A 200 with `invalid_usage` means the stream did not yield
valid final usage. A 429 groups rate limits and quota issues together.
The proxy omits headers, bodies and exception messages. The agent receives
a generic 502 and subsequent requests are refused. Missing usage does not
establish that a call was free.

An HTTP 200 stream can still fail. The proxy maps `response.failed`,
`response.incomplete` and `error` to `response_failed`, `response_incomplete`
and `response_error`. Only allowlisted codes or reasons appear in `reason`.
All other values become `unknown`. Any of these events stops the run, even
if the stream also reports usage. Success requires a single
`response.completed` event with valid usage.

### Manual compatibility check

The owner can dispatch **Codex compatibility** on main with explicit confirmation.
One run makes up to six synthetic Responses requests in order. It starts with
a plain request, then tests streaming with low reasoning effort, structured
output, flat functions, namespaced functions and a proxy-built message payload.
It checks request acceptance and usage accounting. It never executes a tool,
reads Jira, checks out a target or starts a delivery.

The plain request allows 256 output tokens and the other five allow 512 each. Before sending, the check adds an input
estimate (request bytes plus 4096 tokens) and the maximum output cost to the
reported spend. It stops before exceeding the USD 0.10 estimated run budget,
on missing usage or on the first failure. No retries or workflow reruns are
allowed. A failed request may still incur charges without reporting usage.

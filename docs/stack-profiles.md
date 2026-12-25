# Stack profiles

Each target declares its framework and role in a root `nau.config.yml`. The
sandbox approves that pair in [nau.platform.yml](../nau.platform.yml). The
[profile catalog](../policy/stack-profiles.json) supplies framework paths,
build choices and risk rules. The controller does not need a target declaration.

| Current repository | Stack | Profile |
| --- | --- | --- |
| nau-web | vue | web |
| nau-lib-ui | vue | ui |
| nau-lib-core | vue | core |

## Example for a React application

```yaml
version: 1
stack: react
profile: web
```

Version 1 accepts a flat YAML subset with these three required unquoted fields,
an optional [agent](agent-profiles.md) field,
blank lines and comments, up to 1024 bytes. Unknown keys, duplicates, nested
data, custom commands, risk overrides and unsupported versions stop validation.
Stack options are `vue` and `react`. Both use the same Node.js and pnpm runner.

The target needs a regular `AGENTS.md`, `pnpm-lock.yaml`, a matching
[`.nvmrc`](../.nvmrc) and the exact `packageManager` from the
[sandbox manifest](../package.json). Declare the framework in dependencies
or peerDependencies. Keep the project's own components and tests.

## Required scripts

All profiles require `lint`, `format:check`, `type-check` and `test`.
The corresponding package scripts belong to the target. For example, a React
project may use TypeScript for type checking and its existing runner for tests.

| Profile | Additional checks | Framework-specific R1 paths |
| --- | --- | --- |
| Vue web | build-only, test:e2e | src/App.vue, src/composables/** |
| React web | build, test:e2e | src/App.tsx, src/hooks/** |
| UI library | build, verify:dist | Uses the shared component and theme paths |
| Core library | build, verify:dist | src/composables/** for Vue, src/hooks/** for React |

Web projects need a Playwright suite in `e2e/` and `playwright.config.ts`.
Browser tests run outside the agent using files restored from the pinned base.
The agent receives only the approved pnpm command names. Script presence
does not establish script safety. Review the base revision and keep test
execution separate from credentials. Changes to `nau.config.yml` are R3.

## Validate and roll out

From the sandbox root, check a local target without installing dependencies,
running its scripts, contacting Jira or invoking a model.

```sh
node scripts/profile-cli.ts nau-web ../nau-web
node scripts/profile-cli.ts nau-lib-ui ../nau-lib-ui
node scripts/profile-cli.ts nau-lib-core ../nau-lib-core
```

Publish the three target declarations before enabling the sandbox changes.
For a framework migration, coordinate the target declaration, manifest,
tests and approved pair. Any mismatch blocks new attempts. Jira intake checks
the pinned checkout before recording a dry run. Delivery repeats the check
before requesting App access or reserving an approval. Run access mode first.

React is covered by local fixtures. All current targets use Vue. An unrelated
repository still requires explicit onboarding in the repository allowlist,
Jira choices, GitHub App scope and publication controls. Adding a different
runtime requires a reviewed installer, isolated image, command allowlist
and validation adapter. Never accept executable setup from the declaration.

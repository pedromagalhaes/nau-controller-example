# Vue pilot controller

A separate installation based on the [NAU engine](https://github.com/pedromagalhaes/ai-delivery-sandbox/tree/f3f66d37c67cdcf75490e914b1b75bfdabe9eced) for the fictional [Vue storefront](https://github.com/pedromagalhaes/nau-pilot-storefront). The upstream documentation describes the full platform. This pilot adds a reviewed catalogue layout to the linked revision. Read-only intake and baseline checks run without a model. It does not publish Pages or post Jira comments.

With Node 24.15.0, check out the storefront alongside this repository and run:

```sh
node scripts/platform-cli.ts validate
node scripts/platform-cli.ts workflow
node scripts/profile-cli.ts nau-pilot-storefront ../nau-pilot-storefront
```

Use Jira intake in preview mode before any human approval. Transition mode requires a fresh approval from the configured reviewer. It checks the pinned storefront revision. Model delivery requires separate explicit approval and a ticket permitting implementation. The pilot caps each run at USD 0.25 and requires human review before merge.

## Validation scope

The separate pilot check verifies the installed profile in an offline Docker container. The full upstream regression suite also runs on pull requests. Regression tests run their command-line tools against the reference fixture. The installed platform is validated separately against the real storefront.

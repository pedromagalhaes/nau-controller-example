# Vue pilot controller

A separate installation of the [NAU engine](https://github.com/pedromagalhaes/ai-delivery-sandbox/tree/f3f66d37c67cdcf75490e914b1b75bfdabe9eced) for the fictional [Vue storefront](https://github.com/pedromagalhaes/nau-pilot-storefront). The upstream documentation describes the full platform. This pilot uses only read-only Jira intake and baseline checks. It does not publish Pages, post Jira comments or run a model.

With Node 24.15.0, check out the storefront alongside this repository and run:

```sh
node scripts/platform-cli.ts validate
node scripts/platform-cli.ts workflow
node scripts/profile-cli.ts nau-pilot-storefront ../nau-pilot-storefront
```

Use Jira intake in preview mode before any human approval. Transition mode requires a fresh approval from the configured reviewer. It checks the pinned storefront revision. Keep model credentials and delivery approvals unset.

## Validation scope

The separate pilot check verifies the installed profile in an offline Docker container. The full upstream regression suite also runs on pull requests. Regression tests run their command-line tools against the reference fixture. The installed platform is validated separately against the real storefront.

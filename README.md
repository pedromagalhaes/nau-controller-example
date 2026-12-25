# NAU example controller

A separate installation based on the [NAU engine](https://github.com/pedromagalhaes/ai-delivery-sandbox/tree/f3f66d37c67cdcf75490e914b1b75bfdabe9eced) for the fictional Fern Stationery catalogue in [Vue](https://github.com/pedromagalhaes/nau-web-example-vue) and [React](https://github.com/pedromagalhaes/nau-web-example-react). The upstream documentation describes the full platform. This pilot adds a reviewed catalogue layout to the linked revision. Read-only intake and baseline checks run without a model. It does not publish Pages or post Jira comments.

With Node 24.15.0, check out both storefronts alongside this repository and run:

```sh
node scripts/platform-cli.ts validate
node scripts/platform-cli.ts workflow
node scripts/profile-cli.ts nau-web-example-vue ../nau-web-example-vue
node scripts/profile-cli.ts nau-web-example-react ../nau-web-example-react
```

Use Jira intake in preview mode before any human approval. Transition mode requires a fresh approval from the configured reviewer. It checks the pinned storefront revision. Model delivery requires separate explicit approval and a ticket permitting implementation. The pilot caps each run at USD 0.25 and requires human review before merge.

## Validation scope

The matrix checks each pinned example in an offline Docker container. The full upstream regression suite also runs on pull requests. Regression tests run their command-line tools against the reference fixture. The installed platform is validated separately against each storefront. React edits are limited to `src/App.tsx`. Before live use, match the Jira target options to the repository names and verify GitHub App access.

# NAU example controller

The Vue and React catalogues use one [pinned engine](https://github.com/pedromagalhaes/ai-delivery-sandbox/tree/3d54138b8c09c3a93aab89f42e36778d54d216af). This installation owns the Jira and repository mappings in nau.platform.yml, the file layouts in policy/profiles and the reviewed browser scenarios in policy/browser. The engine owns execution, risk rules and publication.

## Verify an update

1. Review the engine commit and regenerate the six callers together. Pin the offline catalogue workflow to the same commit. Keep the two storefront revisions under review.
2. Run PR checks and the offline Vue and React profile checks. Require both the existing regression check and Owner approval. Never store credentials here.
3. Use Jira intake in preview mode. Transition mode verifies a fresh human approval and baseline. Neither requires a model. Jira writes are disabled.
4. Only for a separately authorised public delivery, run the pinned engine's scripts/start-delivery.ts from this clean controller checkout with --controller before the usual confirmation arguments. The maximum is USD 0.25 across all attempts on each ticket. Review each resulting PR manually.

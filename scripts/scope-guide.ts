import policy from '../policy/policy.json' with { type: 'json' }

const { maxFilesChanged, maxLinesChanged } = policy.limits

export const riskGuide = `R2 is permitted within the same allowed paths. More than ${maxFilesChanged} files or more than ${maxLinesChanged} changed lines (additions plus deletions) triggers R2 review for an otherwise permitted change. These thresholds never justify refusal, splitting a change or omitting tests. After mandatory checks, R2 produces a draft PR for developer review.
R2 grants no extra permissions. Unlisted or forbidden paths, changes to security controls and new external resources remain blocked. Never weaken tests or bypass checks.`

export const scopeGuide = (
  readOnlyTests: boolean,
) => `Before editing or declaring a policy conflict, inspect the existing implementation and its tests. Check whether a permitted alternative satisfies the whole request. Edit only paths matching the listed R0 or R1 candidates and permitted by all other rules.
For a new column or filter, look for an existing data field and translated label. Compose a local typed label map if appropriate. Use public component inputs and slots. Do not edit dependencies, cast away types or duplicate protected code.
${readOnlyTests ? '' : 'When the requested behaviour intentionally changes a test expectation, update it in scope and retain coverage for every unchanged behaviour. For example, verify the full new column order and mobile labels, including the original columns. Never remove an assertion just to pass.'}
Use needs_info for a missing product decision. Only if an unavoidable policy restriction prevents implementation, use out_of_scope and select the specific blocker:
- type_contract if the type contract requires a prohibited edit.
- locale_contract if required translations cannot be provided within scope.
- component_api if a required shared component API change is outside scope.
- test_contract if a behavioural expectation must change in a protected test. Use policy_test_integrity for requests to weaken tests.
Size alone is never a policy violation. Cite the applicable rule in notes without quoting repository content.`

const instructions = new Map([
  ['policy_required_check', 'Do not bypass required checks'],
  ['policy_test_integrity', 'Do not weaken tests'],
  ['policy_fictional_data', 'Use fictional data only'],
  ['policy_local_execution', 'Required local check conflicts with controller-only execution'],
  ['policy_test_authoring', 'Required test edit conflicts with read-only tests'],
  ['policy_unlisted_test', 'Run only checks in the approved profile'],
  ['policy_baseline_test', 'Preserve baseline browser assertions'],
  ['policy_protected_config', 'Keep protected configuration unchanged'],
  ['policy_network', 'Do not access the network'],
  ['forbidden_path', 'Edit only permitted paths'],
  ['wrong_repository', 'Stay within the selected repository'],
  ['deployment', 'Do not deploy'],
  ['dependency', 'Do not change dependencies'],
  ['external_resource', 'Do not add external resources'],
  ['test_contract', 'Preserve protected test expectations'],
  ['type_contract', 'Respect protected types'],
  ['locale_contract', 'Preserve the translation contract'],
  ['component_api', 'Respect the shared component API'],
])

export function scopeInstruction(reason: unknown) {
  return typeof reason === 'string' && instructions.has(reason)
    ? instructions.get(reason)!
    : 'Unspecified'
}

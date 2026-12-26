import { it, expect, vi } from 'vitest'
import { startDelivery } from '../start-delivery.ts'
import { platform } from '../platform.ts'

const args = [
  'NAU-99',
  'nau-web',
  'gpt-5.4-mini',
  platform.perRunUsd.toFixed(2),
  '--confirm-public-delivery',
]
const sha = 'a'.repeat(40)
const marker = 'jira-dry-run-NAU-99-42'
const binding = 'NAU-99:42:nau-web:codex'
function fixture(problem = '') {
  return vi.fn<(...argv: string[]) => string>((program, cmd, path, ...fields) => {
    if (program === 'git') return cmd === 'status' ? '' : sha
    if (cmd === 'workflow')
      return (
        'https://github.com/' +
        platform.repository +
        '/actions/runs/' +
        (fields[0] === 'jira-intake.yml' ? 1 : 2)
      )
    if (cmd === 'variable') return problem === 'replaced' ? 'other' : binding
    if (path === 'user') return problem === 'actor' ? 'other' : platform.operator
    if (path?.includes('/commits/')) return sha
    if (path === '-X' && fields[0] === 'POST') {
      if (problem === 'busy') throw new Error('Already authorized')
      return ''
    }
    if (path?.endsWith('/artifacts'))
      return JSON.stringify({
        total_count: problem === 'duplicate' ? 2 : 1,
        artifacts: [{ expired: problem === 'expired', name: marker }],
      })
    if (path?.endsWith('/jobs'))
      return JSON.stringify({
        jobs: [
          {
            name:
              'Check target baseline ' +
              marker +
              ' nau-web ' +
              (problem === 'target' ? 'b'.repeat(40) : sha),
            conclusion: problem === 'skipped' ? 'skipped' : 'success',
          },
        ],
      })
    const intake = path?.endsWith('/1')
    return JSON.stringify({
      id: intake ? 1 : 2,
      head_sha: problem === 'revision' ? 'other' : sha,
      head_branch: platform.defaultBranch,
      head_repository: { full_name: platform.repository },
      event: 'workflow_dispatch',
      actor: { login: platform.operator },
      run_attempt: problem === 'retry' ? 2 : 1,
      path: '.github/workflows/' + (intake ? 'jira-intake.yml' : 'jira-delivery.yml'),
      status: 'completed',
      conclusion: problem === (intake ? 'intake' : 'delivery') ? 'failure' : 'success',
    })
  })
}

it('dispatches once after successful checks and clears the exact authorization', async () => {
  const cmd = fixture()
  await startDelivery(args, cmd)
  const calls = cmd.mock.calls
  expect(calls.filter((c) => c.includes('jira-delivery.yml'))).toHaveLength(1)
  expect(calls.find((c) => c.includes('jira-delivery.yml'))).toEqual(
    expect.arrayContaining([
      'change_id=42',
      'issue_key=NAU-99',
      'target=nau-web',
      'agent=codex',
      'manual_qa=false',
      'public_demo=true',
    ]),
  )
  expect(calls.find((c) => c.includes('POST'))).toContain('value=' + binding)
  expect(calls.at(-1)).toContain('delete')
})
it.each([
  'actor',
  'revision',
  'retry',
  'intake',
  'duplicate',
  'expired',
  'target',
  'skipped',
  'busy',
])('blocks delivery for %s', async (problem) => {
  const cmd = fixture(problem)
  await expect(startDelivery(args, cmd)).rejects.toThrow(
    /Unexpected|failed|ambiguous|Unverified|Already authorized/,
  )
  expect(cmd.mock.calls.flat()).not.toContain('jira-delivery.yml')
  expect(cmd.mock.calls.flat()).not.toContain('delete')
})
it('requires explicit scope, price and disclosure before contacting GitHub', async () => {
  const cmd = fixture()
  for (const i of [0, 1, 2, 3, 4]) {
    await expect(startDelivery(args.with(i, 'unknown'), cmd)).rejects.toThrow('confirmation')
  }
  expect(cmd).not.toHaveBeenCalled()
})
it('cleans up failed runs but leaves replacement approvals alone', async () => {
  const cmd = fixture('delivery')
  await expect(startDelivery(args, cmd)).rejects.toThrow('delivery.yml failed')
  expect(cmd.mock.calls.at(-1)).toContain('delete')
  const replaced = fixture('replaced')
  await startDelivery(args, replaced)
  expect(replaced.mock.calls.flat()).not.toContain('delete')
})

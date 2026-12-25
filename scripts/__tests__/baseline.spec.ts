import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, expect, it, vi } from 'vitest'
import { awaitBaseline } from '../baseline.ts'
import { platform } from '../platform.ts'
import { readFileSync } from 'node:fs'

vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn<typeof delay>() }))
const request = {
  key: 'NAU-99',
  change: '123',
  target: 'nau-web',
  sha: 'a'.repeat(40),
  controller: 'b'.repeat(40),
}
const marker = 'jira-dry-run-NAU-99-123'
const receipt = {
  total_count: 1,
  artifacts: [{ name: marker, expired: false, workflow_run: { id: 1234 } }],
}
const run = {
  path: '.github/workflows/jira-intake.yml',
  event: 'workflow_dispatch',
  head_repository: { full_name: platform.repository },
  head_branch: platform.defaultBranch,
  head_sha: request.controller,
  run_attempt: 1,
  status: 'completed',
  conclusion: 'success',
}
const job = {
  name: 'Check target baseline ' + marker + ' nau-web ' + request.sha,
  conclusion: 'success',
}
function mock(...responses: unknown[]) {
  const fetcher = vi.fn<(url: string) => Promise<Response>>(async () => {
    if (!responses.length) throw new Error('Unexpected request')
    return Response.json(responses.shift())
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('waits for the exact intake attempt and pinned baseline without redispatch', async () => {
  const fetcher = mock(receipt, { ...run, status: 'in_progress', conclusion: null }, run, {
    jobs: [job],
  })
  await awaitBaseline(request, 'mock')
  expect(fetcher.mock.calls.map(([url]) => url.split('/actions/')[1])).toEqual([
    'artifacts?name=' + marker,
    'runs/1234',
    'runs/1234',
    'runs/1234/attempts/1/jobs',
  ])
})
it.each([
  { total_count: 0 },
  { ...receipt, total_count: 2 },
  { ...receipt, artifacts: [{ ...receipt.artifacts[0], expired: true }] },
])('rejects unusable receipts', async (value) => {
  mock(value)
  await expect(awaitBaseline(request, 'mock')).rejects.toThrow('receipt')
})
it.each([
  { run_attempt: 2 },
  { head_sha: request.sha },
  { head_branch: 'other' },
  { path: 'other' },
  { head_repository: null },
  { event: 'push' },
  { conclusion: 'failure' },
])('rejects failed or unrelated runs', async (value) => {
  mock(receipt, { ...run, ...value })
  await expect(awaitBaseline(request, 'mock')).rejects.toThrow(/Intake failed|Untrusted/)
})
it.each([
  [],
  [job, job],
  [{ ...job, conclusion: 'skipped' }],
  [{ ...job, name: job.name.replace(request.sha, request.controller) }],
])('requires a successful matching job', async (...jobs) => {
  mock(receipt, run, { jobs })
  await expect(awaitBaseline(request, 'mock')).rejects.toThrow('baseline')
})
it('passes the pinned identity between workflows and keeps all browser tests', () => {
  const intake = readFileSync('.github/workflows/jira-intake.yml', 'utf8')
  const delivery = readFileSync('.github/workflows/jira-delivery.yml', 'utf8')
  expect(intake).toContain(
    'Check target baseline ${{ needs.intake.outputs.marker }} ${{ needs.intake.outputs.target }} ${{ needs.intake.outputs.sha }}',
  )
  expect(delivery).toContain('DELIVERY_MODE: ${{ inputs.mode }}')
  for (const workflow of [intake, delivery])
    expect(workflow).toContain('run: pnpm test:e2e --workers=2')
})

it('stops polling when the wait window expires', async () => {
  const fetcher = mock(receipt, { ...run, status: 'queued' })
  const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
  vi.mocked(delay).mockImplementationOnce(async () => {
    clock.mockReturnValue(720000)
    return undefined
  })
  await expect(awaitBaseline(request, 'mock')).rejects.toThrow('wait expired')
  expect(fetcher).toHaveBeenCalledTimes(2)
})

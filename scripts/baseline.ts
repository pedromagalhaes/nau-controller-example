import { setTimeout as delay } from 'node:timers/promises'
import { platform } from './platform.ts'
import { validKey } from './jira.ts'

type Request = { key: string; change: string; target: string; sha: string; controller: string }

export async function awaitBaseline(request: Request, token: string) {
  const { key, change, target, sha, controller } = request
  if (!validKey(key) || !/^\d+$/.test(change) || !token) throw new Error('Invalid baseline request')
  const marker = `jira-dry-run-${key}-${change}`
  const name = `Check target baseline ${marker} ${target} ${sha}`
  async function get(path: string) {
    const response = await fetch(
      `https://api.github.com/repos/${platform.repository}/actions/${path}`,
      {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
      },
    )
    if (!response.ok) throw new Error('Baseline HTTP ' + response.status)
    return response.json()
  }
  const receipt = await get('artifacts?name=' + encodeURIComponent(marker))
  const artifact = receipt.artifacts?.[0]
  const id = artifact?.workflow_run?.id
  if (
    receipt.total_count !== 1 ||
    artifact?.name !== marker ||
    artifact.expired !== false ||
    !Number.isSafeInteger(id)
  )
    throw new Error('Missing or ambiguous intake receipt')
  console.log('Waiting for intake run', id)
  const deadline = Date.now() + 12 * 60_000
  while (Date.now() < deadline) {
    const run = await get('runs/' + id)
    if (
      run.path !== '.github/workflows/jira-intake.yml' ||
      run.event !== 'workflow_dispatch' ||
      run.head_repository?.full_name !== platform.repository ||
      run.head_branch !== platform.defaultBranch ||
      run.head_sha !== controller ||
      run.run_attempt !== 1
    )
      throw new Error('Untrusted intake revision')
    if (run.status === 'completed') {
      if (run.conclusion !== 'success') throw new Error('Intake failed')
      const result = await get(`runs/${id}/attempts/1/jobs`)
      const jobs = result.jobs.filter((job: { name: string }) => job.name === name)
      if (jobs.length !== 1 || jobs[0].conclusion !== 'success')
        throw new Error('Missing successful baseline for this revision')
      return
    }
    await delay(10000)
  }
  throw new Error('Baseline wait expired')
}

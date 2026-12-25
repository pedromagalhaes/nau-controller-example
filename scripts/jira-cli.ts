import { ticketPreflight } from './ticket-preflight.ts'
import { resolveTarget } from './targets.ts'
import { appendFileSync } from 'node:fs'
import { latestJiraChange, readJiraIssue } from './jira.ts'
import { prepareTransition } from './jira-dry-run.ts'

async function seen(marker: string) {
  const { GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env
  if (!GITHUB_REPOSITORY || !GITHUB_TOKEN) throw new Error('Missing Actions context')
  const url = new URL('https://api.github.com/repos/' + GITHUB_REPOSITORY + '/actions/artifacts')
  url.searchParams.set('name', marker)
  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + GITHUB_TOKEN },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  })
  if (!response.ok) throw new Error('Actions HTTP ' + response.status)
  const { total_count: count } = await response.json()
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid artifact count')
  return count > 0
}

const { JIRA_EMAIL, JIRA_API_TOKEN, JIRA_CLOUD_ID, JIRA_KEY, JIRA_MODE, JIRA_APPROVER_ID } =
  process.env
if (!JIRA_EMAIL || !JIRA_API_TOKEN || !JIRA_CLOUD_ID || !JIRA_KEY) {
  throw new Error('Missing Jira configuration')
}
if (JIRA_MODE !== 'preview' && JIRA_MODE !== 'transition') throw new Error('Invalid Jira mode')
const auth = 'Basic ' + Buffer.from(JIRA_EMAIL + ':' + JIRA_API_TOKEN).toString('base64')
const ticket = await readJiraIssue(JIRA_KEY, JIRA_MODE === 'transition', JIRA_CLOUD_ID, auth)
console.log('Jira issue validated (read only).')
console.log('Target:', ticket.requestedTarget ?? 'unassigned')
console.log('Explicit criteria lines:', ticket.acceptanceCriteria.length)
const restriction = ticketPreflight(ticket)
if (restriction) console.log('AI delivery blocked before spending:', restriction)
console.log('Requirements analysis pending. Preview does not call a model.')

if (JIRA_MODE === 'transition') {
  if (!JIRA_APPROVER_ID) {
    console.log('Validation only. Configure JIRA_APPROVER_ID to enable dry runs.')
  } else {
    const change = await latestJiraChange(JIRA_KEY, JIRA_CLOUD_ID, auth)
    const result = await prepareTransition(ticket, change, JIRA_APPROVER_ID, seen)
    console.log('Delivery dry run:', result.outcome)
    if (result.outcome === 'prepared') {
      if (!process.env.GITHUB_OUTPUT) throw new Error('Missing Actions output')
      const target = await resolveTarget(result.target, process.env.GITHUB_TOKEN)
      console.log('Pinned target:', target.repository, target.sha)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        [
          'marker=' + result.marker,
          'target=' + target.name,
          'repository=' + target.repository,
          'sha=' + target.sha,
          'checks=' + JSON.stringify(target.checks),
          '',
        ].join('\n'),
      )
    }
  }
}

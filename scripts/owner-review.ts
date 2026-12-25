import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { platform } from './platform.ts'

type Author = { user: { login: string } }
type Pull = Author & { head: { sha: string } }
type Review = Author & { state: string; commit_id: string }

export function approved(owner: string, pr: Pull, reviews: Review[]) {
  if (pr.user.login === owner) return true
  const decision = reviews.findLast(
    (review) =>
      review.user.login === owner &&
      ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state),
  )
  return decision?.state === 'APPROVED' && decision.commit_id === pr.head.sha
}

function pages<T>(endpoint: string): T[] {
  return JSON.parse(
    execFileSync('gh', ['api', '--paginate', '--slurp', endpoint], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    }),
  ).flat()
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repo = process.env.GITHUB_REPOSITORY
  if (repo !== platform.repository) throw new Error('Missing repository')
  const owner = platform.operator
  const api = 'repos/' + repo
  const results = new Map<string, boolean>()
  for (const pr of pages<Pull & { number: number }>(
    api + '/pulls?state=open&base=' + platform.defaultBranch + '&per_page=100',
  )) {
    const reviews =
      pr.user.login === owner
        ? []
        : pages<Review>(api + '/pulls/' + pr.number + '/reviews?per_page=100')
    const sha = pr.head.sha
    // A commit status is shared by every PR with the same head.
    results.set(sha, results.get(sha) !== false && approved(owner, pr, reviews))
  }
  for (const [sha, ok] of results) {
    const state = ok ? 'success' : 'failure'
    const message = ok
      ? 'Owner authored or approved this revision'
      : 'Owner approval required for this revision'
    execFileSync('gh', [
      'api',
      api + '/statuses/' + sha,
      '-f',
      'context=Owner approval',
      '-f',
      'state=' + state,
      '-f',
      'description=' + message,
    ])
  }
}

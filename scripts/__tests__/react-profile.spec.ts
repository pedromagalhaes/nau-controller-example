import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { targetPlan, targetPolicy } from '../targets.ts'
import { evaluate, type FileChange } from '../gate.ts'
import { deliveryReport } from '../jira-delivery.ts'

vi.mock('../platform.ts', async (original) => {
  const { parsePlatform } = await original<typeof import('../platform.ts')>()
  const { readFileSync } = await import('node:fs')
  return {
    parsePlatform,
    platform: parsePlatform(readFileSync('scripts/__tests__/fixtures/client.yml', 'utf8')),
  }
})

it('uses the approved React profile through planning, risk assessment and publication', () => {
  const plan = targetPlan('storefront')
  expect(plan.agentCommands).toContain('pnpm build')
  expect(plan.agentCommands).not.toContain('pnpm build-only')
  expect(plan.baseOnlyPaths).toEqual(['e2e', 'playwright.config.ts'])
  const policy = targetPolicy(plan.name, JSON.parse(readFileSync('policy/policy.json', 'utf8')))
  const risk = (path: string) => {
    const file: FileChange = { path, status: 'M', added: 1, deleted: 0, addedLines: ['updated'] }
    return evaluate(policy, [file]).level
  }
  expect(risk('src/App.tsx')).toBe('R1')
  expect(risk('src/hooks/useTheme.ts')).toBe('R1')
  expect(risk('src/App.vue')).toBe('R3')
  expect(risk('nau.config.yml')).toBe('R3')
  expect(risk('src/components/nau.platform.yml')).toBe('R3')
  const steps = Object.fromEntries(plan.checks.map((name) => [name, 'success']))
  const report = () => deliveryReport(plan.name, 'implement', 'R1', steps, 'success')
  expect(report().outcome).toBe('pr')
  delete steps['test:e2e']
  expect(report().outcome).toBe('failed')
})

it('routes an approved client Jira request only to the client branch and agent', async ({
  onTestFinished,
}) => {
  const { parseJiraIssue, latestJiraChange } = await import('../jira.ts')
  const { authorize, claimOnce, sandbox } = await import('../jira-delivery.ts')
  const { readConfig } = await import('../stack-profiles.ts')
  const { resolveTarget } = await import('../targets.ts')
  const { agentProfile } = await import('../agent-profiles.ts')
  const updated = '2026-12-01T10:00:00Z'
  const ticket = parseJiraIssue(
    {
      key: 'APP-1',
      names: {
        customfield_1: 'Application',
        customfield_2: 'Expected result',
        customfield_3: 'Category',
      },
      fields: {
        project: { key: 'APP' },
        status: { name: 'Approved' },
        summary: 'Update copy',
        description: 'Update localized text',
        updated,
        customfield_1: { value: 'storefront' },
        customfield_2: 'Both locales',
        customfield_3: { value: 'Content' },
      },
    },
    'APP-1',
    true,
  )
  const sha = 'a'.repeat(40)
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        startAt: 0,
        total: 1,
        values: [
          {
            id: '77',
            created: updated,
            author: { accountId: 'reviewer' },
            items: [{ fieldId: 'status', fromString: 'Backlog', toString: 'Approved' }],
          },
        ],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ ref: 'refs/heads/trunk', object: { type: 'commit', sha } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
  vi.stubGlobal('fetch', request)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const change = await latestJiraChange('APP-1', '11111111-2222-3333-4444-555555555555', 'mock')
  const delivery = authorize(
    ticket,
    change,
    'reviewer',
    'storefront',
    '77',
    'APP-1:77:storefront',
    Date.parse(updated),
  )
  expect(delivery.prompt).toContain('example-team/storefront')
  expect(delivery.prompt).toContain('.agent/result.json')
  expect(sandbox).toBe('example-team/delivery-engine')
  expect(readConfig('version: 1\nstack: react\nprofile: web').agent.name).toBe('claude-code')
  expect(() => agentProfile('codex')).toThrow('Unsupported agent')
  expect(() => targetPlan('nau-web')).toThrow('Unknown target')
  expect((await resolveTarget('storefront', 'mock')).sha).toBe(sha)
  expect(request.mock.calls[1]?.[0]).toBe(
    'https://api.github.com/repos/example-team/storefront/git/ref/heads/trunk',
  )
  await claimOnce(delivery.claim, 'mock', sha, '123')
  expect(request.mock.calls[2]?.[0]).toBe(
    'https://api.github.com/repos/example-team/delivery-engine/contents/approvals/APP-1-77.json',
  )
  await expect(claimOnce('approvals/NAU-1-77.json', 'mock', sha, '123')).rejects.toThrow(
    'Invalid claim',
  )
  expect(request).toHaveBeenCalledTimes(3)
})

import { manualQA, requireManualTicket } from './manual-qa.ts'
import { SyncFailure, syncRequest, type SyncStage } from './sync-diagnostic.ts'
import { matchesApprovalStatus, issueUrl, issueQuery, parseJiraIssue } from './jira.ts'
import { observeDelivery, verifyClaim } from './observe-delivery.ts'
import { platform } from './platform.ts'
import { targetPlan } from './targets.ts'

type Evidence = Awaited<ReturnType<typeof observeDelivery>>
type Options = {
  run: string
  key: string
  cloud: string
  authorization: string
  approver: string
  bot: string
  apply: boolean
  confirmation: string
}
type Change = {
  id: string
  author: { accountId: string }
  items: { fieldId: string; from?: string; to?: string; fromString: string; toString: string }[]
}

function approval(
  history: Change[],
  status: string,
  statusId: string | undefined,
  options: Options,
  evidence: Evidence,
) {
  const prior = evidence.events.slice(1).reverse()
  for (const change of history.slice().reverse()) {
    const item = change.items[0]
    if (!item || item.fieldId !== 'status') break
    if (
      platform.workflow.approval.toId
        ? typeof statusId !== 'string' ||
          typeof item.from !== 'string' ||
          !/^[1-9]\d{0,19}$/.test(item.from) ||
          item.to !== statusId
        : item.toString !== status
    )
      break
    if (
      change.author.accountId === options.approver &&
      matchesApprovalStatus('to', statusId, status) &&
      matchesApprovalStatus('from', item.from, item.fromString) &&
      typeof change.id === 'string'
    )
      return change.id
    if (change.author.accountId !== options.bot || change.items.length !== 1) break
    const index = prior.findIndex((plan) => plan.transition === status)
    if (index < 0) break
    prior.splice(0, index + 1)
    statusId = item.from
    status = item.fromString
  }
  throw new SyncFailure('approval', 'approval_mismatch', 'Unverified Jira revision')
}

function scenario(input: string, pt: boolean) {
  if (/filter|filtr/i.test(input))
    return pt
      ? 'Aplica filtros com e sem resultados e depois limpa-os.'
      : 'Apply filters with and without matches, then clear them.'
  if (/keyboard|teclado|focus|foco/i.test(input))
    return pt
      ? 'Usa apenas Tab, Shift+Tab e Enter. Verifica a ordem e a visibilidade do foco.'
      : 'Use only Tab, Shift+Tab and Enter. Check focus order and visibility.'
  if (/mobile|telemóvel|responsive|responsivo/i.test(input))
    return pt
      ? 'Repete a tarefa num ecrã estreito e num ecrã largo. Verifica cortes e sobreposições.'
      : 'Repeat on narrow and wide screens. Check clipping and overlap.'
  if (/translation|traduç|language|idioma|locale/i.test(input))
    return pt
      ? 'Alterna entre idiomas e confirma o texto em cada um.'
      : 'Switch languages and check the wording in each locale.'
  return pt
    ? 'Reproduz as condições indicadas no pedido.'
    : 'Reproduce the conditions described in the request.'
}

function instructions(
  evidence: Evidence,
  criteria: string[],
  description: string,
  manual: boolean,
) {
  const count = criteria.length
  const plan = evidence.events.at(-1)!
  const qa = plan.qa
  const lang = platform.workflow.qa.language.split('-')[0]
  if (lang !== 'en' && lang !== 'pt')
    throw new SyncFailure('qa_plan', 'configuration', 'Unsupported sync language')
  const pt = lang === 'pt'
  const repo = 'https://github.com/' + targetPlan(evidence.target).repository
  const lines = ['Delivery ' + plan.id]
  if (plan.event === 'blocked')
    lines.push(
      pt
        ? 'Entrega interrompida. Revê a execução antes de decidir como prosseguir.'
        : 'Delivery stopped. Review the run before deciding how to proceed.',
    )
  if (plan.event === 'pr_created')
    lines.push(pt ? 'PR aberto para revisão humana.' : 'PR opened for human review.')
  if (plan.event === 'merged')
    lines.push(
      pt ? 'PR integrado. Publicação por confirmar.' : 'PR merged. Deployment not yet confirmed.',
    )
  if (qa) {
    lines.push(
      pt
        ? 'QA · Publicação confirmada. Testes manuais pendentes.'
        : 'QA · Deployment verified. Manual testing pending.',
    )
    if (qa.generateTestPlan) {
      if (count > 30) throw new SyncFailure('qa_plan', 'configuration', 'Too many criteria')
      lines.push(
        pt
          ? 'Confirma a versão no ambiente de destino. Reproduz o cenário do pedido com dados de teste.'
          : 'Confirm the version in the target environment. Reproduce the requested scenario with test data.',
      )
      if (manual) {
        lines.push(
          pt
            ? 'Critério 1 · Em Runs, pesquisa por um valor sem resultados. Confirma a mensagem nos dois idiomas.'
            : 'Criterion 1 · In Runs, search for a value with no matches. Check the message in both languages.',
          ...manualQA.edits.map((edit) => edit.locale.toUpperCase() + ' · ' + edit.after),
          pt
            ? 'Critério 2 · Limpa os filtros e confirma que a lista volta a aparecer.'
            : 'Criterion 2 · Clear filters and verify the list returns.',
        )
      } else
        criteria.forEach((text, index) => {
          const label = pt ? 'Critério' : 'Criterion'
          lines.push(label + ' ' + (index + 1) + ' · ' + scenario(text, pt))
        })
      if (!count) lines.push(scenario(description, pt))
      lines.push(
        pt
          ? 'Compara cada resultado com o respetivo critério ou, na sua ausência, com a descrição. Regista se passou ou falhou. Pede esclarecimento se houver dúvidas.'
          : 'Compare each result against its criterion or, if absent, the description. Record pass or fail. Ask for clarification if expectations are unclear.',
      )
      lines.push(
        pt
          ? 'Testa também um caso limite e um fluxo não alterado. Em caso de falha, regista passos, resultado observado e evidência sem dados pessoais.'
          : 'Check a boundary case and an unchanged flow. For failures, record steps, actual result and evidence without personal data.',
      )
    }
  }
  if (!qa || qa.includeEvidence) {
    if (evidence.prNumber) lines.push(repo + '/pull/' + evidence.prNumber)
    if (qa && evidence.mergeSha) lines.push(repo + '/commit/' + evidence.mergeSha)
    lines.push(
      'https://github.com/' + platform.repository + '/actions/runs/' + plan.id.split('-')[0],
    )
  }
  return lines
}

type AccountOptions = Omit<Options, 'run' | 'apply'>

function jiraRequest({ key, cloud, authorization }: AccountOptions) {
  let base: URL
  try {
    base = issueUrl(key, cloud)
  } catch {
    throw new SyncFailure('configuration', 'configuration', 'Invalid Jira configuration')
  }
  return async function request(stage: SyncStage, path: string, body?: unknown) {
    return syncRequest(
      stage,
      () =>
        fetch(path === '/myself' ? new URL('../myself', base) : base.href + path, {
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
          headers: {
            Authorization: authorization,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
        }),
      body ? (path === '/comment' ? 201 : 204) : 200,
      'Jira sync',
    )
  }
}

export async function checkJiraAccount(options: AccountOptions, post: boolean) {
  const { key, bot, approver, authorization, confirmation } = options
  if (!bot.trim() || !approver.trim() || !authorization || bot === approver)
    throw new SyncFailure('configuration', 'configuration', 'Separate identity required')
  if (post && (platform.workflow.profile !== 'assisted' || confirmation !== key + ':test-comment'))
    throw new SyncFailure('trigger', 'not_authorised', 'Test not authorised')
  const request = jiraRequest(options)
  if ((await request('identity', '/myself')).accountId !== bot)
    throw new SyncFailure('identity', 'identity_mismatch', 'Unexpected Jira writer', 200)
  const demo = async (stage: 'issue_read' | 'issue_recheck') => {
    const issue = await request(stage, '?fields=project,status,summary,creator,updated')
    if (
      issue.key !== key ||
      issue.fields?.project?.key !== platform.jira.project ||
      issue.fields?.summary !== 'Jira sync connection test'
    )
      throw new SyncFailure(stage, 'issue_mismatch', 'Unexpected demo issue', 200)
    if (!matchesApprovalStatus('from', issue.fields.status?.id, issue.fields.status?.name))
      throw new SyncFailure(stage, 'status_mismatch', 'Unexpected demo issue', 200)
    if (issue.fields.creator?.accountId !== approver)
      throw new SyncFailure(stage, 'creator_mismatch', 'Unexpected demo issue', 200)
    if (!Number.isFinite(Date.parse(issue.fields.updated)))
      throw new SyncFailure(stage, 'invalid_response', 'Unexpected demo issue', 200)
    return issue.fields.updated
  }
  const version = await demo('issue_read')
  const message =
    'Jira sync connection verified. This is a test comment only. No delivery was started.'
  const verified = async (stage: 'comments_read' | 'comment_verify') => {
    const page = await request(stage, '/comment?maxResults=2')
    if (page.startAt !== 0 || !Array.isArray(page.comments) || page.total !== page.comments.length)
      throw new SyncFailure(stage, 'invalid_response', 'Incomplete comments', 200)
    if (!page.total) return false
    const comment = page.comments[0]
    if (
      page.total !== 1 ||
      comment?.author?.accountId !== bot ||
      comment?.body?.content?.[0]?.content?.[0]?.text !== message
    )
      throw new SyncFailure(stage, 'comment_mismatch', 'Unexpected demo comments', 200)
    return true
  }
  if (await verified('comments_read'))
    return { accountVerified: true, commentVerified: true, posted: false }
  if (!post) return { accountVerified: true, commentVerified: false, posted: false }
  if ((await demo('issue_recheck')) !== version)
    throw new SyncFailure('issue_recheck', 'revision_changed', 'Demo changed', 200)
  await request('comment_post', '/comment', {
    body: {
      type: 'doc',
      version: 1,
      content: [{ type: 'paragraph', content: [{ type: 'text', text: message }] }],
    },
  })
  if (!(await verified('comment_verify')))
    throw new SyncFailure('comment_verify', 'comment_mismatch', 'Comment not verified', 200)
  return { accountVerified: true, commentVerified: true, posted: true }
}

export async function syncJira(options: Options) {
  const { key, authorization, approver, bot, apply, confirmation } = options
  const manual = options.run.startsWith('manual-qa/')
  const run = manual ? options.run.slice('manual-qa/'.length) : options.run
  if (!bot.trim() || !approver.trim() || bot === approver || !authorization)
    throw new SyncFailure('configuration', 'configuration', 'Separate identity required')
  const evidence = await observeDelivery(run, manual)
  const plan = evidence.events.at(-1)!
  if (
    manual &&
    (plan.event !== 'deployed' ||
      !plan.qa ||
      !plan.comment ||
      plan.transition !== null ||
      platform.workflow.profile !== 'assisted')
  )
    throw new SyncFailure(
      'evidence',
      'evidence_mismatch',
      'Manual QA requires a verified deployment',
    )
  if (evidence.ticket !== key || (plan.event === 'pr_created' && !evidence.open))
    throw new SyncFailure('evidence', 'evidence_mismatch', 'Delivery mismatch')
  if (apply && (platform.workflow.profile === 'advisory' || confirmation !== key + ':' + plan.id))
    throw new SyncFailure('trigger', 'not_authorised', 'Sync not authorised')
  const request = jiraRequest(options)
  const readTicket = async (stage: 'issue_read' | 'issue_recheck') => {
    const issue = await request(stage, '?' + issueQuery())
    try {
      return parseJiraIssue(issue, key, false)
    } catch {
      throw new SyncFailure(stage, 'invalid_response', 'Invalid Jira issue', 200)
    }
  }
  const ticket = await readTicket('issue_read')
  if (manual) {
    try {
      requireManualTicket(ticket)
    } catch {
      throw new SyncFailure('issue_read', 'issue_mismatch', 'Manual QA scope mismatch', 200)
    }
  }
  if (ticket.targetRepository !== evidence.target)
    throw new SyncFailure('issue_read', 'issue_mismatch', 'Target mismatch', 200)
  const first = await request('history', '/changelog?maxResults=1')
  const total = first.total
  if (!Number.isSafeInteger(total) || total < 1)
    throw new SyncFailure('history', 'invalid_response', 'Missing history', 200)
  const offset = Math.max(0, total - 4)
  const page = await request('history', '/changelog?maxResults=4&startAt=' + offset)
  if (
    page.total !== total ||
    page.startAt !== offset ||
    !Array.isArray(page.values) ||
    page.values.length !== total - offset
  )
    throw new SyncFailure('history', 'invalid_response', 'Incomplete history', 200)
  const change = approval(page.values, ticket.status, ticket.statusId, options, evidence)
  if (evidence.branchChange !== null && change !== evidence.branchChange)
    throw new SyncFailure('approval', 'approval_mismatch', 'Approval mismatch')
  await verifyClaim(run, key, change)
  const lines = instructions(evidence, ticket.acceptanceCriteria, ticket.description, manual)
  const result = { event: plan.id, transition: plan.transition, comment: plan.comment, lines }
  if (!apply || (!plan.transition && !plan.comment)) return { ...result, applied: false }
  if ((await request('identity', '/myself')).accountId !== bot)
    throw new SyncFailure('identity', 'identity_mismatch', 'Unexpected Jira writer', 200)
  if (
    plan.transition &&
    plan.event !== 'deployed' &&
    plan.transition === platform.workflow.transitions.deployed
  )
    throw new SyncFailure('evidence', 'evidence_mismatch', 'Pending deployment')
  const body: { transition?: { id: string }; update?: unknown } = {}
  if (plan.transition && plan.transition !== ticket.status) {
    const { transitions } = await request('transitions_read', '/transitions')
    if (!Array.isArray(transitions) || transitions.some((t) => typeof t?.to?.name !== 'string'))
      throw new SyncFailure('transitions_read', 'invalid_response', 'Invalid transitions', 200)
    const matches = transitions.filter(
      (t: { to: { name: string } }) => t.to.name === plan.transition,
    )
    const match = matches[0]
    if (
      matches.length !== 1 ||
      typeof match.id !== 'string' ||
      !/^\d+$/.test(match.id) ||
      (platform.workflow.approval.toId !== undefined &&
        (typeof match.to.id !== 'string' ||
          !/^[1-9]\d{0,19}$/.test(match.to.id) ||
          match.to.id === platform.workflow.approval.toId)) ||
      match.isGlobal !== false ||
      match.isAvailable === false ||
      !['new', 'indeterminate'].includes(match.to.statusCategory?.key)
    )
      throw new SyncFailure(
        'transitions_read',
        'unsafe_transition',
        'Unsafe or ambiguous transition',
        200,
      )
    body.transition = { id: match.id }
  }
  const comment = {
    body: {
      type: 'doc',
      version: 1,
      content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
    },
  }
  if (plan.comment) {
    const list = await request('comments_read', '/comment?maxResults=100')
    if (
      !Array.isArray(list.comments) ||
      list.startAt !== 0 ||
      list.total !== list.comments.length ||
      list.comments.some(
        (c: { author?: { accountId?: string }; body?: { content?: unknown[] } }) =>
          !c?.author?.accountId || !Array.isArray(c.body?.content),
      )
    )
      throw new SyncFailure('comments_read', 'invalid_response', 'Incomplete comments', 200)
    if (
      list.comments.some(
        (c: { author: { accountId: string }; body: typeof comment.body }) =>
          c?.author?.accountId === bot && c.body?.content?.[0]?.content?.[0]?.text === lines[0],
      )
    )
      return { ...result, applied: false }
    body.update = { comment: [{ add: comment }] }
  }
  if (!body.transition && !plan.comment) return { ...result, applied: false }
  if (
    JSON.stringify(await observeDelivery(run, manual)) !== JSON.stringify(evidence) ||
    JSON.stringify(await readTicket('issue_recheck')) !== JSON.stringify(ticket)
  )
    throw new SyncFailure('issue_recheck', 'revision_changed', 'Delivery changed')
  if (body.transition) await request('transition_post', '/transitions', body)
  else {
    await request('comment_post', '/comment', comment)
    if (manual) {
      const page = await request('comment_verify', '/comment?maxResults=100')
      if (
        page.startAt !== 0 ||
        !Array.isArray(page.comments) ||
        page.total !== page.comments.length
      )
        throw new SyncFailure('comment_verify', 'invalid_response', 'Incomplete comments', 200)
      const posted = page.comments.filter(
        (c: { author?: { accountId?: string }; body?: typeof comment.body }) =>
          c?.author?.accountId === bot && c.body?.content?.[0]?.content?.[0]?.text === lines[0],
      )
      const content = posted[0]?.body?.content
      if (
        posted.length !== 1 ||
        !Array.isArray(content) ||
        content.length !== lines.length ||
        !lines.every(
          (line, i) => content[i]?.content?.length === 1 && content[i].content[0].text === line,
        )
      )
        throw new SyncFailure(
          'comment_verify',
          'comment_mismatch',
          'Manual QA comment not verified',
          200,
        )
    }
  }
  return { ...result, applied: true }
}

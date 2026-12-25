import assert from 'node:assert/strict'
import { test } from 'vitest'
import { approved } from '../owner-review.ts'

const pr = { user: { login: 'contributor' }, head: { sha: 'current' } }
const approval = { user: { login: 'owner' }, state: 'APPROVED', commit_id: 'current' }

test('only the owner can skip review', () => {
  assert.equal(approved('owner', { ...pr, user: approval.user }, []), true)
  assert.equal(approved('owner', pr, []), false)
  assert.equal(approved('owner', pr, [{ ...approval, user: pr.user }]), false)
})

test('the owner must approve the current revision', () => {
  assert.equal(approved('owner', pr, [approval]), true)
  assert.equal(approved('owner', pr, [{ ...approval, commit_id: 'old' }]), false)
  for (const state of ['DISMISSED', 'CHANGES_REQUESTED']) {
    assert.equal(approved('owner', pr, [approval, { ...approval, state }]), false)
  }
  assert.equal(approved('owner', pr, [approval, { ...approval, state: 'COMMENTED' }]), true)
})

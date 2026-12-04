/**
 * 토큰의 능력 — 순수 시험 (MC-4 · F-09-02)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 API-1] ⑮
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  ALL_CAPABILITIES,
  capabilityAllows,
  capabilityPreset,
  capabilitySummary,
  contextAllows,
  eventsBeyondCapabilities,
  parseCapabilities,
  READ_ONLY_CAPABILITIES,
  TOKEN_CAPABILITIES,
  webhookEventCapability,
} from './token-capabilities.ts'
import { WEBHOOK_EVENTS } from './webhook-events.ts'

test('능력은 일곱 · 기본은 전부 · 읽기 전용은 이메일 없이 읽기 셋', () => {
  assert.equal(TOKEN_CAPABILITIES.length, 7)
  assert.deepEqual([...ALL_CAPABILITIES], [...TOKEN_CAPABILITIES])
  assert.deepEqual([...READ_ONLY_CAPABILITIES], ['read_content', 'read_comments', 'read_users'])
})

test('parseCapabilities — 고정된 차례 · 겹침은 하나로 · 모르는 값 · 빈 목록 · 배열 아님 · 이메일만(사용자 읽기 없이)은 null', () => {
  assert.deepEqual(parseCapabilities(['read_comments', 'read_content', 'read_content']), ['read_content', 'read_comments'])
  assert.deepEqual(parseCapabilities(['read_user_emails', 'read_users']), ['read_users', 'read_user_emails'])
  assert.equal(parseCapabilities([]), null)
  assert.equal(parseCapabilities(['delete_everything']), null)
  assert.equal(parseCapabilities(['read_content', 'bogus']), null)
  assert.equal(parseCapabilities('read_content'), null)
  assert.equal(parseCapabilities(null), null)
  assert.equal(parseCapabilities([null]), null)
  assert.equal(parseCapabilities(['read_user_emails']), null)
  assert.equal(parseCapabilities(['read_content', 'read_user_emails']), null)
})

test('capabilityAllows · contextAllows — self 는 누구나 · 토큰이 아닌 컨텍스트는 제한이 없다', () => {
  assert.equal(capabilityAllows(['read_content'], 'read_content'), true)
  assert.equal(capabilityAllows(['read_content'], 'insert_content'), false)
  assert.equal(capabilityAllows([], 'self'), true)
  assert.equal(contextAllows({ apiToken: { capabilities: ['read_content'] } }, 'update_content'), false)
  assert.equal(contextAllows({ apiToken: { capabilities: ['read_content'] } }, 'read_content'), true)
  assert.equal(contextAllows({}, 'update_content'), true)
})

test('미리 정한 묶음 · 목록의 한 줄', () => {
  assert.equal(capabilityPreset(ALL_CAPABILITIES), 'all')
  assert.equal(capabilityPreset([...READ_ONLY_CAPABILITIES].reverse()), 'read_only')
  assert.equal(capabilityPreset(['read_content']), 'custom')
  assert.equal(capabilitySummary(ALL_CAPABILITIES), '전부')
  assert.equal(capabilitySummary(READ_ONLY_CAPABILITIES), '읽기 전용')
  assert.equal(capabilitySummary(['insert_content', 'read_content']), '읽기 · 넣기')
  assert.equal(capabilitySummary(['read_content', 'update_content', 'read_comments']), '읽기 · 고치기 · 코멘트 읽기')
})

test('★ 웹훅 이벤트의 능력 — 코멘트는 read_comments · 나머지 이벤트는 모두 read_content · test 는 없다', () => {
  for (const e of WEBHOOK_EVENTS) {
    assert.equal(webhookEventCapability(e.type), e.family === 'comment' ? 'read_comments' : 'read_content', e.type)
  }
  assert.equal(webhookEventCapability('test'), null)
  assert.deepEqual(eventsBeyondCapabilities(['page.created', 'comment.created', 'test'], ['read_content']), ['comment.created'])
  assert.deepEqual(eventsBeyondCapabilities(['page.created', 'comment.created'], ['read_comments']), ['page.created'])
  assert.deepEqual(eventsBeyondCapabilities(['page.created', 'comment.created'], ALL_CAPABILITIES), [])
})

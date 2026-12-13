/**
 * 게스트 추가 요청 문구 시험 — RQ-4 (순수)
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { GUEST_REQUEST_BUTTON, GUEST_REQUEST_HINT, GUEST_REQUEST_SENT, guestRequestFailureMessage } from './guest-request-messages.ts'

test('보낸 뒤의 말은 허락하면 초대 메일이 간다고 한다', () => {
  assert.match(GUEST_REQUEST_SENT, /초대 메일/)
  assert.equal(GUEST_REQUEST_BUTTON, '관리자에게 요청')
  assert.match(GUEST_REQUEST_HINT, /요청할 수 있습니다/)
})

test('거부 코드마다 따로 말한다 · 모르는 코드는 일반 문구', () => {
  const codes = [
    'policy_disabled',
    'not_needed',
    'already_in_workspace',
    'already_requested',
    'rate_limited',
    'invalid_message',
    'invalid_email',
    'invalid_level',
    'forbidden',
    'not_found',
  ]
  const messages = codes.map((c) => guestRequestFailureMessage(c))
  assert.equal(new Set(messages).size, codes.length, '코드마다 다른 말')
  assert.equal(guestRequestFailureMessage('unknown'), '요청을 보내지 못했습니다.')
  assert.equal(guestRequestFailureMessage(undefined), '요청을 보내지 못했습니다.')
})

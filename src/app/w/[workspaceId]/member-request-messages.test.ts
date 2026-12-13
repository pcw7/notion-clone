/**
 * 멤버 추가 요청의 문구 시험 — RQ-3 (순수)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  MEMBER_REQUEST_SENT,
  approveNotice,
  decisionFailureMessage,
  memberRequestCountLabel,
  requestFailureMessage,
} from './member-request-messages.ts'

test('서버의 거부 코드마다 다른 문구가 있고 모르는 코드는 일반 문구다', () => {
  const codes = ['already_member', 'already_invited', 'already_requested', 'rate_limited', 'policy_disabled', 'invalid_email', 'invalid_message', 'forbidden']
  const texts = codes.map(requestFailureMessage)
  assert.equal(new Set(texts).size, codes.length)
  for (const text of texts) assert.notEqual(text, requestFailureMessage('unknown'))
  assert.equal(requestFailureMessage(undefined), '요청을 보내지 못했습니다.')
})

test('보냈다는 문구는 관리자가 초대를 보내면 그 사람에게 메일이 간다는 것을 말한다', () => {
  assert.match(MEMBER_REQUEST_SENT, /관리자가 초대를 보내면 그 사람에게 메일이 갑니다/)
})

test('건수 문구', () => {
  assert.equal(memberRequestCountLabel(1), '멤버 추가 요청 1건')
  assert.equal(memberRequestCountLabel(12), '멤버 추가 요청 12건')
})

test('허락의 결과 — 초대를 보냈다 · 이미 멤버 · 이미 초대', () => {
  assert.equal(approveNotice({ invited: true, email: 'a@b.c' }), 'a@b.c 에게 초대를 보냈습니다.')
  assert.match(approveNotice({ invited: false, email: 'a@b.c', reason: 'already_member' }), /이미 멤버/)
  assert.match(approveNotice({ invited: false, email: 'a@b.c', reason: 'already_invited' }), /이미 초대가 있습니다/)
})

test('처리 실패 — 이미 처리됨과 없음은 같은 말', () => {
  assert.equal(decisionFailureMessage('decided'), decisionFailureMessage('not_found'))
  assert.notEqual(decisionFailureMessage('forbidden'), decisionFailureMessage('decided'))
  assert.equal(decisionFailureMessage(null), '처리하지 못했습니다.')
})

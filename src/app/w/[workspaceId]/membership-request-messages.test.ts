import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  MEMBERSHIP_REQUEST_PENDING,
  MEMBERSHIP_REQUEST_SENT,
  approveNotice,
  decisionFailureMessage,
  membershipRequestCountLabel,
  membershipRequestFailureMessage,
  membershipRequestPagesLabel,
} from './membership-request-messages.ts'

test('멤버 요청 — 보낸 뒤 · 대기 중 문구는 허락하면 멤버가 된다는 것을 말한다', () => {
  assert.match(MEMBERSHIP_REQUEST_SENT, /허락하면 멤버가 됩니다/)
  assert.match(MEMBERSHIP_REQUEST_PENDING, /대기 중/)
  assert.match(MEMBERSHIP_REQUEST_PENDING, /허락하면 멤버가 됩니다/)
})

test('멤버 요청 — 건수 · 받은 페이지 수', () => {
  assert.equal(membershipRequestCountLabel(2), '멤버가 되려는 게스트 2건')
  assert.equal(membershipRequestPagesLabel(0), '받은 페이지 없음')
  assert.equal(membershipRequestPagesLabel(3), '받은 페이지 3개')
})

test('멤버 요청 — 거부 코드를 말로 바꾼다(모르는 코드는 일반 문구)', () => {
  assert.match(membershipRequestFailureMessage('already_requested'), /이미 요청/)
  assert.match(membershipRequestFailureMessage('policy_disabled'), /받지 않습니다/)
  assert.match(membershipRequestFailureMessage('rate_limited'), /너무 많습니다/)
  assert.match(membershipRequestFailureMessage('invalid_message'), /500자/)
  assert.equal(membershipRequestFailureMessage('???'), '요청을 보내지 못했습니다.')
  assert.equal(membershipRequestFailureMessage(undefined), '요청을 보내지 못했습니다.')
})

test('멤버 요청 — 허락의 결과 · 처리 실패 문구', () => {
  assert.equal(approveNotice({ promoted: true, name: '민수' }), '민수 님을 멤버로 올렸습니다.')
  assert.match(approveNotice({ promoted: false, name: '민수' }), /이미 멤버/)
  assert.match(decisionFailureMessage('not_found'), /이미 처리됐거나/)
  assert.match(decisionFailureMessage('decided'), /이미 처리됐거나/)
  assert.match(decisionFailureMessage('forbidden'), /owner/)
  assert.equal(decisionFailureMessage(null), '처리하지 못했습니다.')
})

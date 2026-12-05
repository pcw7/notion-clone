import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isPasskeyCancel } from '../../../../lib/auth/passkey-client.ts'
import { dayLabel, lastUsedLabel, passkeyDoneMessage, passkeyFailureMessage, PASSKEY_LIMIT } from './passkey-messages.ts'

test('거부 코드마다 말이 있고 모르는 코드도 말이 있다', () => {
  for (const code of ['wrong_password', 'rate_limited', 'limit_reached', 'already_registered', 'invalid_label', 'verification_failed', 'not_found', 'session_required', 'unavailable']) {
    assert.notEqual(passkeyFailureMessage(code), passkeyFailureMessage('???'), code)
  }
  assert.equal(passkeyFailureMessage('limit_reached'), PASSKEY_LIMIT)
  assert.match(passkeyFailureMessage(undefined), /처리하지 못했습니다/)
})

test('해낸 뒤의 말에 이름이 들어간다', () => {
  assert.match(passkeyDoneMessage({ kind: 'added', label: '내 노트북' }), /내 노트북/)
  assert.match(passkeyDoneMessage({ kind: 'removed', label: 'A' }), /지웠습니다/)
})

test('날짜는 보는 사람의 시간대로 센다 · 마지막 사용이 없으면 "사용 안 함"', () => {
  // 2026-12-05T16:00Z 는 서울에서 12월 6일
  assert.equal(dayLabel('2026-12-05T16:00:00.000Z', 'Asia/Seoul'), '2026년 12월 6일')
  assert.equal(dayLabel('2026-12-05T16:00:00.000Z', 'UTC'), '2026년 12월 5일')
  assert.equal(dayLabel('2026-12-05T16:00:00.000Z', 'Not/AZone'), '2026년 12월 5일')
  assert.equal(dayLabel('nope', 'UTC'), '')
  assert.equal(lastUsedLabel(null, 'UTC'), '사용 안 함')
})

test('취소로 보는 것 — NotAllowedError · AbortError · 중단 코드. 그 밖은 오류', () => {
  assert.equal(isPasskeyCancel({ name: 'NotAllowedError' }), true)
  assert.equal(isPasskeyCancel({ name: 'AbortError' }), true)
  assert.equal(isPasskeyCancel({ name: 'WebAuthnError', code: 'ERROR_CEREMONY_ABORTED' }), true)
  assert.equal(isPasskeyCancel({ name: 'InvalidStateError' }), false)
  assert.equal(isPasskeyCancel(null), false)
  assert.equal(isPasskeyCancel('NotAllowedError'), false)
})

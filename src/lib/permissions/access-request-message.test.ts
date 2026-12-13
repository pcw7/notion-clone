/**
 * 접근 요청의 메시지 다듬기 (RQ-1 · F-06-15 · 순수)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  PENDING_REQUESTS_MAX,
  REQUESTS_PER_HOUR_MAX,
  REQUEST_MESSAGE_MAX,
  isRequestMessageTooLong,
  normalizeRequestMessage,
  parseRequestMessage,
} from './access-request-message.ts'

test('상수 — 500자 · 1시간 10개 · 열린 30개', () => {
  assert.equal(REQUEST_MESSAGE_MAX, 500)
  assert.equal(REQUESTS_PER_HOUR_MAX, 10)
  assert.equal(PENDING_REQUESTS_MAX, 30)
})

test('앞뒤 공백을 자르고 비면 null', () => {
  assert.equal(normalizeRequestMessage('  안녕하세요  '), '안녕하세요')
  assert.equal(normalizeRequestMessage(''), null)
  assert.equal(normalizeRequestMessage('   \n\t  \n '), null)
})

test('\\n 을 뺀 제어 문자를 지운다 — 탭 · \\r · NUL · DEL · C1', () => {
  assert.equal(normalizeRequestMessage('a\tb\u0000c\u007fd\u0085e\u009ff'), 'abcdef')
  assert.equal(normalizeRequestMessage('\u0000\u0001'), null, '제어 문자뿐이면 비었다')
  assert.equal(normalizeRequestMessage('줄\r\n바꿈'), '줄\n바꿈', '\\r\\n 은 \\n 하나')
  assert.equal(normalizeRequestMessage('줄\r바꿈'), '줄\n바꿈', '\\r 하나도 줄바꿈')
})

test('줄바꿈은 연속 셋 이상을 둘로 — 둘은 그대로', () => {
  assert.equal(normalizeRequestMessage('가\n나'), '가\n나')
  assert.equal(normalizeRequestMessage('가\n\n나'), '가\n\n나')
  assert.equal(normalizeRequestMessage('가\n\n\n나'), '가\n\n나')
  assert.equal(normalizeRequestMessage('가\n\n\n\n\n나'), '가\n\n나')
  assert.equal(normalizeRequestMessage('가\n \n \n나'), '가\n \n \n나', '공백이 낀 줄은 빈 줄이 아니다(자르지 않는다)')
})

test('HTML 처럼 보이는 글도 그대로다 — 이스케이프는 그리는 쪽이 한다', () => {
  assert.equal(normalizeRequestMessage('<script>alert(1)</script>'), '<script>alert(1)</script>')
})

test('500자는 통과 · 501자는 너무 길다 — 다듬은 뒤 코드 포인트', () => {
  assert.equal(isRequestMessageTooLong('가'.repeat(500)), false)
  assert.equal(isRequestMessageTooLong('가'.repeat(501)), true)
  assert.deepEqual(parseRequestMessage('가'.repeat(500)), { ok: true, message: '가'.repeat(500) })
  assert.deepEqual(parseRequestMessage('가'.repeat(501)), { ok: false })
})

test('이모지 하나가 한 글자 — 서로게이트 쌍 · 결합 문자열이 아니라 코드 포인트', () => {
  assert.equal([...'😀'].length, 1)
  assert.equal('😀'.length, 2, '(UTF-16 으로는 둘 — 그렇게 세면 안 된다)')
  assert.equal(isRequestMessageTooLong('😀'.repeat(500)), false)
  assert.equal(isRequestMessageTooLong('😀'.repeat(501)), true)
  assert.equal(parseRequestMessage('😀'.repeat(500)).ok, true)
})

test('길이는 다듬은 뒤로 잰다 — 공백 · 제어 문자 · 늘어난 줄바꿈은 세지 않는다', () => {
  const padded = `   ${'가'.repeat(500)}   \u0000\u0000`
  assert.deepEqual(parseRequestMessage(padded), { ok: true, message: '가'.repeat(500) })
  const wide = `${'가'.repeat(249)}\n\n\n\n\n\n${'나'.repeat(249)}`
  assert.equal(parseRequestMessage(wide).ok, true)
})

test('입력 읽기 — 없음(undefined · null)은 메시지 없음 · 문자열이 아니면 거부 · 빈 글은 null', () => {
  assert.deepEqual(parseRequestMessage(undefined), { ok: true, message: null })
  assert.deepEqual(parseRequestMessage(null), { ok: true, message: null })
  assert.deepEqual(parseRequestMessage('   '), { ok: true, message: null })
  assert.deepEqual(parseRequestMessage(42), { ok: false })
  assert.deepEqual(parseRequestMessage({ text: 'x' }), { ok: false })
  assert.deepEqual(parseRequestMessage(['x']), { ok: false })
})

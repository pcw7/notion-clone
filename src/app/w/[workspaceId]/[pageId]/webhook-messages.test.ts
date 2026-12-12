/**
 * 페이지 웹훅 칸의 글자 (4e-3 · F-11-19)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { deliveryRowLabel, lastDeliveryLabel, testErrorMessage, testResultLabel, webhookErrorMessage, webhookStateLabel } from './webhook-messages.ts'

test('★ 시험 보내기 — 결과 네 갈래 · 속도 제한은 남은 초를 말한다 (WH-2)', () => {
  assert.equal(testResultLabel('sent', 200), '보냈습니다(200)')
  assert.equal(testResultLabel('http_error', 500), '상대가 500 을 돌려줬습니다')
  assert.equal(testResultLabel('http_error', null), '상대가 오류를 돌려줬습니다')
  assert.equal(testResultLabel('blocked', null), '보낼 수 없는 주소입니다')
  assert.equal(testResultLabel('unreachable', null), '연결하지 못했습니다')
  assert.equal(testErrorMessage('too_many_tests', 12), '시험은 30초에 한 번만 보낼 수 있습니다. 12초 뒤에 다시 눌러 주세요.')
  assert.equal(testErrorMessage('too_many_tests', undefined), '시험은 30초에 한 번만 보낼 수 있습니다.')
  assert.match(testErrorMessage('webhooks_disabled', undefined), /^이 워크스페이스는 웹훅을 껐습니다/)
})

test('★ 배달 기록 한 줄 — 상태 · 시도 · 코드 · 시각 · 이벤트 수 (WH-2)', () => {
  const time = (iso: string) => `[${iso}]`
  const base = { attempts: 1, httpStatus: 200 as number | null, finishedAt: 'f' as string | null, nextAttemptAt: null as string | null, eventCount: 3 }
  assert.equal(deliveryRowLabel({ ...base, status: 'sent' }, time), '보냄 · [f] · 1번 시도 · HTTP 200 · 이벤트 3개')
  assert.equal(deliveryRowLabel({ ...base, status: 'failed', attempts: 4, httpStatus: 500 }, time), '실패 · [f] · 4번 시도 · HTTP 500 · 이벤트 3개')
  assert.equal(deliveryRowLabel({ ...base, status: 'dropped', attempts: 0, httpStatus: null }, time), '보내지 않음 · [f] · 이벤트 3개')
  assert.equal(
    deliveryRowLabel({ ...base, status: 'pending', httpStatus: null, finishedAt: null, nextAttemptAt: 'n' }, time),
    '다시 보낼 시각 [n] · 1번 시도 · 이벤트 3개',
  )
  assert.equal(deliveryRowLabel({ ...base, status: 'collecting', attempts: 0, httpStatus: null, finishedAt: null }, time), '모으는 중 · 이벤트 3개')
})

test('★ 거절 — 주소 모양은 까닭마다 · 나머지는 오류마다', () => {
  assert.equal(webhookErrorMessage('invalid_url', 'not_https'), 'https 주소만 받습니다.')
  assert.equal(webhookErrorMessage('invalid_url', 'private_host'), '내부 주소로는 보낼 수 없습니다.')
  assert.equal(webhookErrorMessage('invalid_url', '모르는 까닭'), '올바른 주소가 아닙니다.')
  assert.equal(webhookErrorMessage('too_many', undefined), '이 페이지에는 웹훅을 5개까지 걸 수 있습니다.')
  assert.match(webhookErrorMessage('webhooks_disabled', undefined), /^이 워크스페이스는 웹훅을 껐습니다/, '10n-70 — 소유자가 껐다')
  assert.equal(webhookErrorMessage(undefined, undefined), '웹훅을 바꾸지 못했습니다.')
})

test('★ 상태 · 마지막 배달', () => {
  assert.equal(webhookStateLabel(null), '켜짐')
  assert.equal(webhookStateLabel({ reason: 'manual' }), '멈춤')
  assert.equal(webhookStateLabel({ reason: 'failures' }), '멈춤 — 보내기가 계속 실패했습니다')
  const time = (iso: string) => `[${iso}]`
  assert.equal(lastDeliveryLabel(null, time), '아직 보낸 적 없음')
  assert.equal(lastDeliveryLabel({ status: 'sent', at: 't', httpStatus: 200 }, time), '보냄 · [t]')
  assert.equal(lastDeliveryLabel({ status: 'failed', at: 't', httpStatus: 500 }, time), '실패(HTTP 500) · [t]')
  assert.equal(lastDeliveryLabel({ status: 'failed', at: 't', httpStatus: null }, time), '실패 · [t]')
  assert.equal(lastDeliveryLabel({ status: 'dropped', at: 't', httpStatus: null }, time), '보내지 않음 · [t]')
})

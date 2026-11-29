/**
 * 조회 분석의 순수 부분 — 게이트의 AND · 기간 · 시간대 · 방문자 쿠키의 경로와 모양 (61번 트랙 조회 분석 VA-1 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ④ ⑦ ⑧
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { analyticsOptionsOf, blockedLayer, isTimeZoneName, VIEW_GATE_LAYERS } from './page-view.ts'
import { isPublicDocumentPath, isVisitorKey, newVisitorKey, visitorHash } from './visitor.ts'

const OPEN = { organization: true, workspace: true, account: true, page: true } as const

test('★ 게이트는 4항 AND — 하나라도 거짓이면 그 층이 막는다 · 위가 아래를 덮지 않는다', () => {
  assert.equal(blockedLayer(OPEN), null)
  for (const layer of VIEW_GATE_LAYERS) assert.equal(blockedLayer({ ...OPEN, [layer]: false }), layer)
  assert.equal(blockedLayer({ ...OPEN, workspace: false, page: false }), 'workspace', '막는 첫 층을 알린다')
})

test('기간 · 시간대 — 없으면 30일 · UTC · 1 ~ 365일 · IANA 이름만', () => {
  assert.deepEqual(analyticsOptionsOf({}), { days: 30, timeZone: 'UTC' })
  assert.deepEqual(analyticsOptionsOf({ days: '7', tz: 'Asia/Seoul' }), { days: 7, timeZone: 'Asia/Seoul' })
  assert.deepEqual(analyticsOptionsOf({ days: '365', tz: 'America/Argentina/Buenos_Aires' }), { days: 365, timeZone: 'America/Argentina/Buenos_Aires' })
  for (const days of ['0', '366', '-1', '1.5', 'abc', '0x10', '1000']) assert.equal(analyticsOptionsOf({ days }), null, days)
  for (const tz of ['Mars/Olympus', "Asia/Seoul'; --", '../etc', 'Asia/Seoul/x/y']) assert.equal(analyticsOptionsOf({ tz }), null, tz)
  assert.equal(isTimeZoneName('UTC'), true)
})

test('★ 방문자 쿠키는 공개 문서 경로에서만 — 하위 파일 · 신고 · 앱 경로는 아니다', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
  for (const path of ['/p/AbCdEfGhIjKlMnOpQrStUv', `/p/tok/${id}`, '/s/team/handbook', `/s/team/handbook/${id}`, '/p/tok/']) {
    assert.equal(isPublicDocumentPath(path), true, path)
  }
  for (const path of ['/p/tok/report', '/p/tok/report/submit', `/p/tok/blocks/${id}/file`, `/w/${id}`, '/p', '/s/team', `/p/tok/${id}/x`]) {
    assert.equal(isPublicDocumentPath(path), false, path)
  }
})

test('방문자 열쇠 — 128비트 난수(22자) · 해시는 워크스페이스마다 다른 64자 hex', () => {
  const key = newVisitorKey()
  assert.equal(isVisitorKey(key), true)
  assert.notEqual(newVisitorKey(), key)
  for (const bad of [undefined, null, '', 'short', `${key}x`, 'a b'.repeat(8)]) assert.equal(isVisitorKey(bad), false, String(bad))
  const ws = '11111111-1111-4111-8111-111111111111'
  assert.match(visitorHash(ws, key), /^[0-9a-f]{64}$/)
  assert.equal(visitorHash(ws, key), visitorHash(ws, key))
  assert.notEqual(visitorHash(ws, key), visitorHash('22222222-2222-4222-8222-222222222222', key))
})

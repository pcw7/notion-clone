/**
 * 페이지 열기 모드 — 주소 (게시 · 공유 8n-1 · F-02-20 · 순수)
 *
 *   ① 데이터베이스 화면의 주소 — 뷰 · 검색 · 달만 지닌다(빈 값은 뺀다 · 글자는 주소에 맞게)
 *   ② ★ 행을 여는 주소 — 전체 페이지면 행 화면 · 아니면 그 주소에 peek(있으면 바꾼다 — 쌓지 않는다)
 *   ③ 열기 방식의 값 — 셋만
 *   ④ 고르개의 이름(8n-2) — 셋 모두 다른 말
 *   ⑤ ★ 피크의 이전 · 다음 행(8n-3a) — 그린 순서의 이웃 · 끝에서 돌아 감지 않는다 · 순서에 없으면 둘 다 없다
 *   ⑥ ★ 이 데이터베이스의 뷰를 고르는 주소인가(IB-2a) — `?v=` 하나뿐일 때만 · 쿼리가 없으면 첫 뷰 · 다른 표 · 다른 자리(검색 · 피크 · 위젯)는 아니다
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DEFAULT_OPEN_PAGES_IN, OPEN_PAGES_IN, databaseHref, isOpenPagesIn, openPagesInLabel, peekNeighbors, pickedViewOf, rowOpenHref } from './open-pages.ts'

test('① 데이터베이스 화면의 주소', () => {
  assert.equal(databaseHref('ws', 'db', {}), '/w/ws/db/db')
  assert.equal(databaseHref('ws', 'db', { v: 'view', q: '', m: null }), '/w/ws/db/db?v=view')
  assert.equal(databaseHref('ws', 'db', { v: 'view', q: '김 하나&', m: '2026-10' }), '/w/ws/db/db?v=view&q=%EA%B9%80+%ED%95%98%EB%82%98%26&m=2026-10')
  // 전체로 연 대시보드 위젯(DB-2) — `view`
  assert.equal(databaseHref('ws', 'db', { view: 'widget', q: '김', m: null }), '/w/ws/db/db?view=widget&q=%EA%B9%80')
})

test('② ★ 행을 여는 주소 — 전체 페이지 · 피크(쌓지 않는다)', () => {
  assert.equal(rowOpenHref('ws', 'row', null), '/w/ws/row', '전체 페이지')
  assert.equal(rowOpenHref('ws', 'row', '/w/ws/db/db'), '/w/ws/db/db?peek=row')
  assert.equal(rowOpenHref('ws', 'row', '/w/ws/db/db?v=view&q=a'), '/w/ws/db/db?v=view&q=a&peek=row', '뷰 · 검색을 지닌 채')
  assert.equal(rowOpenHref('ws', 'two', '/w/ws/db/db?v=view&peek=one'), '/w/ws/db/db?v=view&peek=two', '바꿔 연다 — 쌓지 않는다')
})

test('③ 열기 방식의 값', () => {
  assert.equal(DEFAULT_OPEN_PAGES_IN, 'side_peek')
  for (const value of ['side_peek', 'center_peek', 'full_page']) assert.equal(isOpenPagesIn(value), true, value)
  for (const value of ['peek', '', null, 1]) assert.equal(isOpenPagesIn(value), false, String(value))
})

test('④ 고르개의 이름(8n-2) — 셋 모두 다른 말', () => {
  assert.equal(new Set(OPEN_PAGES_IN.map(openPagesInLabel)).size, 3)
  assert.match(openPagesInLabel('full_page'), /전체 페이지/)
})

test('⑤ ★ 피크의 이전 · 다음 행(8n-3a)', () => {
  const order = ['a', 'b', 'c']
  assert.deepEqual(peekNeighbors(order, 'b'), { prev: 'a', next: 'c' })
  assert.deepEqual(peekNeighbors(order, 'a'), { prev: null, next: 'b' }, '첫 행 — 이전이 없다(돌아 감지 않는다)')
  assert.deepEqual(peekNeighbors(order, 'c'), { prev: 'b', next: null }, '끝 행 — 다음이 없다')
  assert.deepEqual(peekNeighbors(order, 'z'), { prev: null, next: null }, '순서에 없으면 둘 다 없다')
  assert.deepEqual(peekNeighbors(['only'], 'only'), { prev: null, next: null })
})

test('⑥ ★ 이 데이터베이스의 뷰를 고르는 주소(IB-2a)', () => {
  assert.equal(pickedViewOf('/w/ws/db/db?v=view', 'ws', 'db'), 'view')
  assert.equal(pickedViewOf('/w/ws/db/db', 'ws', 'db'), null, '첫 뷰')
  const others = [
    '/w/ws/db/other?v=view',
    '/w/two/db/db?v=view',
    '/w/ws/row',
    '/w/ws/db/db/settings?v=view',
    '/w/ws/db/db?v=',
    '/w/ws/db/db?v=view&q=a',
    '/w/ws/db/db?v=view&peek=row',
    '/w/ws/db/db?view=widget',
    'https://example.com/w/ws/db/db?v=view',
  ]
  for (const href of others) assert.equal(pickedViewOf(href, 'ws', 'db'), undefined, href)
})

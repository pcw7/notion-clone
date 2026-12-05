/**
 * 관련 데이터베이스 탭 화면의 순수 규칙 (LT-2 · F-16-08 · F-16-06)
 *
 *   ① 피커는 relation 만 · 짝이 있으면 양방향 · 없으면 한쪽(회색)
 *   ② 탭 순서는 한 칸씩 · 끝에서는 옮기지 않는다
 *   ③ 상태 안내 · 거부 까닭 · 탭 바는 파생된 구조만 본다
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { moveTab, ONE_WAY_REASON, relationTabOptions, showsTabBar, tabFailureMessage, tabShownColumns, tabStateNote, TAB_SHOWN_COLUMNS } from './layout-tab-view.ts'
import type { ViewColumn } from './view-columns.ts'

test('피커 — relation 만 · 짝이 있으면 양방향 · 없으면 한쪽', () => {
  const options = relationTabOptions([
    { id: 'a', name: '할 일', type: 'relation', config: { target_data_source_id: 't', synced_property_id: 'q' } },
    { id: 'b', name: '참고', type: 'relation', config: { target_data_source_id: 't' } },
    { id: 'c', name: '수량', type: 'number', config: {} },
  ])
  assert.deepEqual(options, [
    { id: 'a', name: '할 일', twoWay: true },
    { id: 'b', name: '참고', twoWay: false },
  ])
})

test('탭 순서 — 한 칸 옮기고 끝에서는 null', () => {
  assert.deepEqual(moveTab(['a', 'b', 'c'], 'b', 'left'), ['b', 'a', 'c'])
  assert.deepEqual(moveTab(['a', 'b', 'c'], 'b', 'right'), ['a', 'c', 'b'])
  assert.equal(moveTab(['a', 'b', 'c'], 'a', 'left'), null)
  assert.equal(moveTab(['a', 'b', 'c'], 'c', 'right'), null)
  assert.equal(moveTab(['a', 'b'], 'x', 'left'), null)
})

test('LT-3 탭 표의 열 — 사람 · 파일 · 관계 · 롤업까지 4개 · 제목 · 숨김 · 수식은 뺀다', () => {
  const col = (type: string, visible = true, propertyId = type) => ({ propertyId, type, visible, name: type }) as unknown as ViewColumn
  const shown = tabShownColumns([
    col('title'),
    col('people'),
    col('files'),
    col('relation'),
    col('formula'),
    col('rollup'),
    col('select', true, 'later'),
    col('number', false, 'hidden'),
  ])
  assert.deepEqual(
    shown.map((c) => c.type),
    ['people', 'files', 'relation', 'rollup'],
  )
  assert.equal(TAB_SHOWN_COLUMNS, 4)
  assert.deepEqual(tabShownColumns([col('title'), col('number', false), col('formula'), col('button')]), [])
})

test('상태 안내 · 거부 까닭 · 탭 바', () => {
  assert.equal(tabStateNote('ok'), null)
  assert.equal(tabStateNote('config_error'), '이 탭의 관계 속성이 사라졌습니다')
  assert.equal(tabStateNote('inaccessible'), '대상 데이터베이스가 휴지통에 있습니다')
  assert.equal(tabFailureMessage('relation_not_two_way'), ONE_WAY_REASON)
  assert.match(tabFailureMessage('layout_conflict'), /새로 고쳤습니다/)
  assert.equal(showsTabBar('simple'), false)
  assert.equal(showsTabBar('tabbed'), true)
})

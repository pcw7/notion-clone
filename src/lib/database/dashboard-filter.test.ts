// 대시보드의 전체 필터 — 순수 부분 (DG-1 · 정본 §3.6 [보강 DG-1])
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  combineFilters,
  dashboardKey,
  knownBy,
  maskUnknownRules,
  mergeDashboardColumns,
  parseDashboardKey,
  translateDashboardFilter,
  unmaskRules,
  widgetHint,
  NO_OPTION_ID,
  type DashboardProperty,
} from './dashboard-filter.ts'
import type { FilterNode } from './filter.ts'

const option = (id: string, name: string) => ({ id, name, color: 'default' as const })
const a: DashboardProperty[] = [
  { propertyId: 'a-title', type: 'title', name: '할 일', options: [] },
  { propertyId: 'a-field', type: 'select', name: '분야', options: [option('a-web', '웹'), option('a-app', '앱')] },
  { propertyId: 'a-who', type: 'people', name: '담당', options: [] },
  { propertyId: 'a-formula', type: 'formula', name: '식', options: [] },
]
const b: DashboardProperty[] = [
  { propertyId: 'b-title', type: 'title', name: '이름', options: [] },
  { propertyId: 'b-field', type: 'select', name: ' 분야 ', options: [option('b-web', '웹'), option('b-ops', '운영')] },
  { propertyId: 'b-who', type: 'rich_text', name: '담당', options: [] },
]
const rule = (property_id: string, operator: string, value?: unknown): FilterNode =>
  value === undefined ? { property_id, operator } : { property_id, operator, value }
const and = (...children: FilterNode[]): FilterNode => ({ op: 'and', children })
const or = (...children: FilterNode[]): FilterNode => ({ op: 'or', children })

test('열쇠 — 만들고 읽는다 · 이름의 ":" · 제목은 이름이 없다 · 받지 않는 타입', () => {
  assert.equal(dashboardKey('title', '할 일'), 'title:')
  assert.equal(dashboardKey('select', '  분야 '), 'select:분야')
  assert.equal(dashboardKey('rich_text', '가'.normalize('NFD')), 'rich_text:가', 'NFC 로 견준다')
  assert.deepEqual(parseDashboardKey('rich_text:a:b'), { type: 'rich_text', name: 'a:b' })
  assert.deepEqual(parseDashboardKey('title:'), { type: 'title', name: '' })
  for (const bad of ['title:x', 'select:', 'formula:x', 'relation:x', 'gone:abc', 'abc']) assert.equal(parseDashboardKey(bad), null, bad)
})

test('옮기기 — 속성 id · 옵션 이름 → id · 제목은 타입으로 · 타입이 다르면 안 맞는다', () => {
  const filter = and(rule('title:', 'contains', '가'), rule('select:분야', 'is', '웹'), rule('people:담당', 'contains', { $context: 'me' }))
  assert.deepEqual(translateDashboardFilter(filter, a), {
    filter: and(rule('a-title', 'contains', '가'), rule('a-field', 'is', 'a-web'), rule('a-who', 'contains', { $context: 'me' })),
    rules: 3,
    dropped: 0,
    missing: [],
  })
  const other = translateDashboardFilter(filter, b)
  assert.deepEqual(other.filter, and(rule('b-title', 'contains', '가'), rule('b-field', 'is', 'b-web')))
  assert.deepEqual([other.rules, other.dropped, other.missing], [2, 1, ['담당']])
})

test('옮기기 — 없는 옵션은 규칙이 남고 아무 칸에도 없는 id · 대소문자는 다른 이름', () => {
  for (const value of ['없음', '웹 ', '앱']) {
    const got = translateDashboardFilter(rule('select:분야', 'is_not', value), b)
    assert.deepEqual(got.filter, rule('b-field', 'is_not', value.trim() === '웹' ? 'b-web' : NO_OPTION_ID), value)
  }
})

test('옮기기 — 중첩 묶음에서 그 규칙만 빠진다 · 모두 빠지면 필터 없음', () => {
  const nested = or(rule('people:담당', 'is_empty'), and(rule('people:담당', 'is_not_empty'), rule('select:분야', 'is_empty')))
  assert.deepEqual(translateDashboardFilter(nested, b).filter, or(and(rule('b-field', 'is_empty'))))
  const none = translateDashboardFilter(and(rule('people:담당', 'is_empty')), b)
  assert.deepEqual([none.filter, none.rules, none.dropped], [null, 0, 1])
  assert.equal(translateDashboardFilter(null, b).filter, null)
})

test('묶기 · 힌트', () => {
  const x = rule('x', 'is_empty')
  const y = rule('y', 'is_empty')
  assert.deepEqual(combineFilters(x, y), and(x, y))
  assert.equal(combineFilters(x, null), x)
  assert.equal(combineFilters(null, y), y)
  assert.equal(combineFilters(and(), y), y)
  assert.equal(widgetHint({ rules: 0, missing: [] }), null)
  assert.equal(widgetHint({ rules: 0, missing: ['담당'] }), "'담당' 속성이 없어 필터가 걸리지 않습니다")
  assert.equal(widgetHint({ rules: 1, missing: ['담당', '분야'] }), "'담당' · '분야' 조건은 걸리지 않습니다")
})

test('합친 컬럼 — 같은 이름 다른 타입은 둘 · 옵션은 이름으로 · 위젯 수', () => {
  const columns = mergeDashboardColumns([a, b, a])
  assert.deepEqual(
    columns.map((c) => [c.propertyId, c.name, c.widgets]),
    [
      ['title:', '할 일', 3],
      ['select:분야', '분야', 3],
      ['people:담당', '담당 (사람)', 2],
      ['rich_text:담당', '담당 (텍스트)', 1],
    ],
  )
  assert.deepEqual(columns[1].options.map((o) => [o.id, o.name]), [['웹', '웹'], ['앱', '앱'], ['운영', '운영']])
})

test('가리기 — 모르는 열쇠는 이름 · 값이 없는 표시 · 돌려놓기', () => {
  const columns = mergeDashboardColumns([a])
  const stored = and(rule('select:분야', 'is', '웹'), rule('select:급여', 'is', '비밀'))
  const token = (leaf: { property_id: string }) => String(leaf.property_id.length)
  const known = knownBy(columns, false)
  const masked = maskUnknownRules(stored, known, token)
  assert.deepEqual(masked, and(rule('select:분야', 'is', '웹'), rule('gone:9', 'is_not_empty')))
  assert.ok(!JSON.stringify(masked).includes('급여') && !JSON.stringify(masked).includes('비밀'))
  assert.deepEqual(unmaskRules(masked, stored, known, token), stored)
  // 표시만 지우면 그 규칙이 빠진다 · 짝이 없는 표시도
  assert.deepEqual(unmaskRules(and(rule('select:분야', 'is', '웹'), rule('gone:zz', 'is_not_empty')), stored, known, token), and(rule('select:분야', 'is', '웹')))
  // 볼 수 없는 위젯이 있으면 모르는 옵션 이름도 가린다
  assert.equal(knownBy(columns, true)({ property_id: 'select:분야', operator: 'is', value: '비밀' }), false)
  assert.equal(knownBy(columns, false)({ property_id: 'select:분야', operator: 'is', value: '비밀' }), true)
})

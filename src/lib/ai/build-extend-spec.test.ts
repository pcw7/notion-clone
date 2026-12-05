/**
 * AI 로 기존 데이터베이스에 더하기 — 정규화 (76번 트랙 BA-3 · F-10-15 · 순수 · DB 없음)
 *
 *   ① 있는 이름은 뺀다(대소문자 무시 · 이름을 바꿔 붙이지 않는다) · 제목은 뺀다 · 새것끼리 겹치면 " 2"
 *   ② 뷰의 짝(그룹 · 날짜)은 있는 것 + 새것에서 찾는다 · 없으면 표로 · 날짜가 없으면 뺀다 · 뷰 이름은 있는 뷰와도 가른다
 *   ③ 상한 — 새 속성 20 · 새 뷰 4 · 더한 뒤 총수
 *   ④ 빈 결과 · 객체가 아닌 것 · 멱등
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { EXTEND_MAX_PROPERTIES, EXTEND_MAX_VIEWS, normalizeExtendSpec, type ExistingStructure } from './build-spec.ts'

const EXISTING: ExistingStructure = {
  properties: [
    { name: '이름', type: 'title' },
    { name: '상태', type: 'select' },
    { name: '마감', type: 'date' },
  ],
  views: [{ name: '표', type: 'table' }],
}
const LIMITS = { maxTotalProperties: 500 }

const norm = (raw: unknown, existing: ExistingStructure = EXISTING, limits = LIMITS) => {
  const n = normalizeExtendSpec(raw, existing, limits)
  assert.ok(n !== null)
  return n
}

describe('normalizeExtendSpec', () => {
  test('① 있는 이름은 뺀다(대소문자 무시 · 다른 타입이어도) · 제목은 뺀다 · 이름을 바꿔 붙이지 않는다', () => {
    const { spec, dropped } = norm({
      properties: [
        { name: '상태', type: 'checkbox' },
        { name: ' 마감 ', type: 'date' },
        { name: '이름', type: 'title' },
        { name: '메모', type: 'rich_text' },
      ],
    })
    assert.deepEqual(spec.properties, [{ name: '메모', type: 'rich_text' }])
    assert.deepEqual(dropped.map((d) => [d.name, d.reason]), [['상태', 'exists'], ['마감', 'exists'], ['이름', 'title_exists']])

    const english = norm({ properties: [{ name: 'status', type: 'select' }] }, { properties: [{ name: 'Status', type: 'select' }], views: [] })
    assert.deepEqual(english.spec.properties, [])
    assert.deepEqual(english.dropped.map((d) => d.reason), ['exists'])
  })

  test('① 새것끼리 겹치면 " 2" · 수식 · 모르는 타입 · 빈 이름은 dropped · 옵션은 이름 · 색만', () => {
    const { spec, dropped } = norm({
      properties: [
        { name: '우선순위', type: 'select', options: [{ name: '높음', color: 'red' }, '낮음', { name: '높음' }] },
        { name: '우선순위', type: 'number' },
        { name: '점수', type: 'formula' },
        { name: '기묘', type: 'hologram' },
        { name: '', type: 'text' },
      ],
    })
    assert.deepEqual(spec.properties, [
      { name: '우선순위', type: 'select', options: [{ name: '높음', color: 'red' }, { name: '낮음' }] },
      { name: '우선순위 2', type: 'number' },
    ])
    assert.deepEqual(dropped.map((d) => d.reason), ['executable', 'unsupported_type', 'name_empty'])
  })

  test('① 접미사를 붙인 이름이 있는 이름과 겹치면 다음 번호로 간다', () => {
    const existing: ExistingStructure = { properties: [{ name: '이름', type: 'title' }, { name: '메모 2', type: 'rich_text' }], views: [] }
    const { spec } = norm({ properties: [{ name: '메모', type: 'rich_text' }, { name: '메모', type: 'number' }] }, existing)
    assert.deepEqual(spec.properties.map((p) => p.name), ['메모', '메모 3'])
  })

  test('② 뷰의 짝은 있는 것 + 새것에서 찾는다', () => {
    const { spec, dropped } = norm({
      properties: [{ name: '시작', type: 'date' }, { name: '단계', type: 'select' }],
      views: [
        { name: '상태별', type: 'board', groupBy: '상태' },
        { name: '단계별', type: 'board', groupBy: '단계' },
        { name: '마감 달력', type: 'calendar', dateProperty: '마감' },
        { name: '시작 일정', type: 'timeline', dateProperty: '시작' },
        { name: '엉뚱', type: 'calendar', dateProperty: '없는 이름' },
      ],
    })
    assert.deepEqual(spec.views, [
      { name: '상태별', type: 'board', groupBy: '상태' },
      { name: '단계별', type: 'board', groupBy: '단계' },
      { name: '마감 달력', type: 'calendar', dateProperty: '마감' },
      { name: '시작 일정', type: 'timeline', dateProperty: '시작' },
    ])
    assert.deepEqual(dropped.map((d) => [d.name, d.reason]), [['엉뚱', 'limit']], '다섯째는 새 뷰 상한 4 에서 빠진다')
  })

  test('② 새 뷰 상한 · 짝이 없으면 보드는 표로 · 캘린더는 뺀다 · 뷰 이름은 있는 뷰와도 가른다', () => {
    const none: ExistingStructure = { properties: [{ name: '이름', type: 'title' }], views: [{ name: '표', type: 'table' }] }
    const { spec, dropped } = norm(
      {
        views: [
          { name: '표', type: 'table' },
          { name: '표', type: 'table' },
          { name: '보드', type: 'board' },
          { name: '달력', type: 'calendar' },
          { name: '차트', type: 'chart' },
        ],
      },
      none,
    )
    assert.deepEqual(spec.views.map((v) => [v.name, v.type]), [['표 2', 'table'], ['표 3', 'table'], ['보드', 'table']])
    assert.deepEqual(dropped.map((d) => [d.name, d.reason]), [['보드', 'board_as_table'], ['달력', 'no_date'], ['차트', 'unsupported_type']])

    const many = norm({ views: Array.from({ length: 7 }, (_, i) => ({ name: `뷰${i}`, type: 'list' })) })
    assert.equal(many.spec.views.length, EXTEND_MAX_VIEWS)
    assert.equal(many.dropped.filter((d) => d.reason === 'limit').length, 3)
  })

  test('③ 새 속성 상한 20 · 더한 뒤 총수 상한', () => {
    const raw = { properties: Array.from({ length: 25 }, (_, i) => ({ name: `칸${i}`, type: 'number' })) }
    const capped = norm(raw)
    assert.equal(capped.spec.properties.length, EXTEND_MAX_PROPERTIES)
    assert.equal(capped.dropped.filter((d) => d.reason === 'limit').length, 5)

    // 총수 — 있는 3 + 새 것 ≤ 5 → 둘만
    const total = norm(raw, EXISTING, { maxTotalProperties: 5 })
    assert.deepEqual(total.spec.properties.map((p) => p.name), ['칸0', '칸1'])
    assert.equal(total.dropped.filter((d) => d.reason === 'limit').length, 23)

    // 이미 가득 찼다 — 하나도 더하지 않는다
    const full = norm(raw, EXISTING, { maxTotalProperties: 3 })
    assert.deepEqual(full.spec.properties, [])
  })

  test('④ 빈 결과 · 객체가 아닌 것은 null · 뷰를 채워 넣지 않는다', () => {
    const empty = norm({ properties: [{ name: '상태', type: 'select' }], views: [] })
    assert.deepEqual(empty.spec, { properties: [], views: [] })
    assert.equal(normalizeExtendSpec('x', EXISTING, LIMITS), null)
    assert.equal(normalizeExtendSpec(null, EXISTING, LIMITS), null)
    assert.equal(normalizeExtendSpec([], EXISTING, LIMITS), null)
    assert.deepEqual(norm({}).spec, { properties: [], views: [] })
  })

  test('④ 멱등 — 정규화한 것을 같은 구조에 다시 먹여도 같다', () => {
    const first = norm({
      properties: [{ name: '우선순위', type: 'select', options: ['높음', '낮음'] }, { name: '우선순위', type: 'date' }, { name: '상태', type: 'checkbox' }],
      views: [{ name: '표', type: 'table' }, { name: '달력', type: 'calendar', dateProperty: '우선순위 2' }, { name: '보드', type: 'board', groupBy: '우선순위' }],
    })
    const again = norm(first.spec)
    assert.deepEqual(again.spec, first.spec)
    assert.deepEqual(again.dropped, [])
  })
})

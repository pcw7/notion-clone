import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MAX_ROW_COLOR_RULES,
  paintedRowColorRules,
  paintsRowColors,
  parseRowColorInput,
  parseRowColorRule,
  pickRowColor,
  readRowColorRules,
  rowColorKey,
  rowColorOfOption,
  stableText,
  type RowColorRule,
} from './row-color-rules.ts'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const rule = (n: number, over: Partial<RowColorRule> = {}): RowColorRule => ({
  id: id(n),
  condition: { property_id: 'p1', operator: 'equals', value: 'a' },
  color: 'red_background',
  apply: 'row',
  ...over,
})

test('모양 — 맞는 것만 받고 모르는 키는 버린다', () => {
  assert.deepEqual(parseRowColorRule({ ...rule(1), extra: 1, condition: { ...rule(1).condition, x: 2 } }), rule(1))
  assert.equal(parseRowColorRule({ ...rule(1), color: 'red' }), null)
  assert.equal(parseRowColorRule({ ...rule(1), color: 'teal_background' }), null)
  assert.equal(parseRowColorRule({ ...rule(1), apply: 'cell' }), null)
  assert.equal(parseRowColorRule({ ...rule(1), id: 'x' }), null)
  assert.equal(parseRowColorRule({ ...rule(1), condition: { op: 'and', children: [] } }), null)
  assert.equal(parseRowColorRule({ ...rule(1), condition: { property_id: '', operator: 'equals' } }), null)
  assert.equal(parseRowColorRule(null), null)
  assert.deepEqual(parseRowColorRule({ ...rule(1), condition: { property_id: 'p', operator: 'is_empty' } })?.condition, { property_id: 'p', operator: 'is_empty' })
})

test('저장된 것이 깨져 있으면 그 규칙만 버리고 읽는다', () => {
  assert.deepEqual(readRowColorRules(null), [])
  assert.deepEqual(readRowColorRules({ row_colors: 'x' }), [])
  assert.deepEqual(readRowColorRules({ row_colors: [rule(1), { id: id(2) }, rule(1), 3, rule(3)] }), [rule(1), rule(3)])
})

test('쓰기 — 21개 · 모르는 색 · 같은 id 는 거부', () => {
  const many = Array.from({ length: MAX_ROW_COLOR_RULES + 1 }, (_, i) => rule(i))
  assert.equal(parseRowColorInput(many).ok, false)
  assert.equal(parseRowColorInput(many.slice(0, MAX_ROW_COLOR_RULES)).ok, true)
  assert.equal(parseRowColorInput([{ ...rule(1), color: 'black_background' }]).ok, false)
  assert.equal(parseRowColorInput([rule(1), rule(1)]).ok, false)
  assert.equal(parseRowColorInput({}).ok, false)
})

test('겹치면 위의 것 — 행 색 하나 · 칸 색은 속성마다 하나', () => {
  const rules = [
    rule(1, { color: 'blue_background', apply: 'property' }),
    rule(2, { color: 'green_background' }),
    rule(3, { color: 'pink_background' }),
    rule(4, { color: 'gray_background', apply: 'property' }),
    rule(5, { color: 'brown_background', apply: 'property', condition: { property_id: 'p2', operator: 'is_empty' } }),
  ]
  assert.deepEqual(pickRowColor(rules, () => true), { row: 'green_background', cells: { p1: 'blue_background', p2: 'brown_background' } })
  assert.deepEqual(pickRowColor(rules, (i) => i === 2 || i === 3), { row: 'pink_background', cells: { p1: 'gray_background' } })
  assert.equal(pickRowColor(rules, () => false), null)
})

test('열쇠 — 키 순서와 무관하고 속성 타입이 바뀌면 달라진다', () => {
  assert.equal(stableText({ b: 1, a: [2, { d: 3, c: undefined }] }), stableText({ a: [2, { d: 3 }], b: 1 }))
  assert.equal(rowColorKey([], () => 'title'), '')
  assert.notEqual(rowColorKey([rule(1)], () => 'select'), rowColorKey([rule(1)], () => undefined))
})

test('칠하는 뷰 — 표 · 목록 · 보드 · 캘린더 · 타임라인. 칸 규칙은 표에서만 (RC-2)', () => {
  const rules = [rule(1, { apply: 'property' }), rule(2)]
  for (const type of ['table', 'list', 'board', 'calendar', 'timeline']) assert.ok(paintsRowColors(type), type)
  for (const type of ['gallery', 'chart', 'map', 'form', 'dashboard']) {
    assert.ok(!paintsRowColors(type), type)
    assert.deepEqual(paintedRowColorRules(type, rules), [], type)
  }
  assert.deepEqual(paintedRowColorRules('table', rules), rules)
  for (const type of ['list', 'board', 'calendar', 'timeline']) assert.deepEqual(paintedRowColorRules(type, rules), [rules[1]], type)
})

test('선택지의 색이 기본 색', () => {
  assert.equal(rowColorOfOption('red'), 'red_background')
  assert.equal(rowColorOfOption('default'), 'gray_background')
})

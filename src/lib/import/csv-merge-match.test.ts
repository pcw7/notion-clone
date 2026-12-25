/**
 * CSV 합치기의 순수 규칙 — CV-2 (정본 [보강 CV-2])
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { blockedReason, checkChoices, matchColumns, measureCells, newOptionNames, readRows, sampleValues, type MergeProperty, type Target } from './csv-merge-match.ts'

const prop = (id: string, name: string, type: string, writable = 'writable'): MergeProperty => ({ id, name, type, writable })
const PROPERTIES = [prop('t', '이름', 'title'), prop('n', 'Amount', 'number'), prop('s', '분류', 'select'), prop('f', '합계', 'formula', 'readonly')]

const ids = (matches: ReturnType<typeof matchColumns>) => matches.map((m) => (m.choice.kind === 'property' ? m.choice.propertyId : m.choice.kind))

test('★ 짝 — 대소문자 · 앞뒤 빈칸 · 첫 열은 제목 · 짝이 없으면 새 속성(못 만들면 건너뛰기)', () => {
  assert.deepEqual(ids(matchColumns(['무엇', ' amount ', '분류', '비고'], PROPERTIES, true)), ['t', 'n', 's', 'new'])
  assert.deepEqual(ids(matchColumns(['무엇', 'AMOUNT', '분류', '비고'], PROPERTIES, false)), ['t', 'n', 's', 'skip'])
})

test('★ 제목 속성과 이름이 같은 열이 뒤에 있으면 그 열이 제목이다 — 첫 열은 이름으로 맞춘다', () => {
  assert.deepEqual(ids(matchColumns(['분류', 'Amount', '이름'], PROPERTIES, true)), ['s', 'n', 't'])
  assert.deepEqual(ids(matchColumns(['코드', '이름'], PROPERTIES, true)), ['new', 't'])
})

test('★ 같은 이름이 둘이면 정확히 같은 것 먼저 · 속성 하나는 한 열에만', () => {
  const two = [prop('t', '이름', 'title'), prop('a', 'memo', 'rich_text'), prop('b', 'Memo', 'rich_text')]
  assert.deepEqual(ids(matchColumns(['이름', 'Memo', 'MEMO', 'memo (2)'], two, true)), ['t', 'b', 'a', 'new'])
})

test('★ 짝이 될 수 없는 속성 — 건너뛰기와 까닭', () => {
  const list = [...PROPERTIES, prop('r', '연결', 'relation'), prop('u', '번호', 'unique_id', 'readonly'), prop('x', '첨부', 'files')]
  const matches = matchColumns(['이름', '합계', '연결', '번호', '첨부'], list, true)
  assert.deepEqual(ids(matches), ['t', 'skip', 'skip', 'skip', 'skip'])
  assert.deepEqual(matches.map((m) => m.blocked), [null, 'computed', 'relation', 'computed', 'files'])
  for (const type of ['rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'button', 'verification']) {
    assert.equal(blockedReason({ type, writable: 'readonly' }), 'computed', type)
  }
})

test('★ 고른 짝 — 한 속성에 두 열 · 지워진 속성 · 바뀐 유형 · 새 속성의 권한', () => {
  const p = (propertyId: string, type: string) => ({ kind: 'property' as const, propertyId, type })
  assert.equal(checkChoices([p('n', 'number'), p('n', 'number')], PROPERTIES, 2, true), 'invalid_value')
  assert.equal(checkChoices([p('gone', 'number')], PROPERTIES, 1, true), 'schema_changed')
  assert.equal(checkChoices([p('n', 'rich_text')], PROPERTIES, 1, true), 'schema_changed')
  assert.equal(checkChoices([p('f', 'formula')], PROPERTIES, 1, true), 'invalid_value')
  assert.equal(checkChoices([{ kind: 'new' }], PROPERTIES, 1, false), 'forbidden')
  assert.equal(checkChoices([{ kind: 'skip' }], PROPERTIES, 2, true), 'invalid_value')
  assert.equal(checkChoices([p('t', 'title'), { kind: 'skip' }], PROPERTIES, 2, false), null)
})

test('앞의 값 셋 — 빈 칸은 건너뛰고 긴 값은 줄인다', () => {
  const rows = [[''], ['a'], [' b\nc '], [], ['d'.repeat(80)], ['e']]
  assert.deepEqual(sampleValues(rows, 0), ['a', 'b c', `${'d'.repeat(60)}…`])
})

const targets: Target[] = [
  { column: 0, propertyId: 't', type: 'title' },
  { column: 1, propertyId: 'n', type: 'number' },
  { column: 2, propertyId: 's', type: 'select' },
]

test('★ 읽을 수 없는 값은 비우고 열마다 센다 — 빈 칸은 세지 않는다', () => {
  const rows = [
    ['가', '1,200', 'A'],
    ['나', '많음', '없는 것'],
    ['다', '', ''],
    ['라', 'x', 'a'],
  ]
  const read = readRows(rows, targets, () => ({ optionId: (name) => (name.toLowerCase() === 'a' ? '11111111-1111-4111-8111-111111111111' : null), personId: () => null }))
  assert.deepEqual([...read.unreadable].sort(), [[1, 2], [2, 1]])
  assert.deepEqual(read.cells.map((cells) => cells.map((c) => c.propertyId)), [['t', 'n', 's'], ['t'], ['t'], ['t', 's']])
})

test('만들 옵션 — 권한이 없으면 없다 · 겹치지 않게 · 상한까지', () => {
  const rows = [['', '', '빨강'], ['', '', '빨강'], ['', '', '파랑'], ['', '', '노랑']]
  const none = () => null
  assert.deepEqual(newOptionNames(rows, targets, none, () => true, false, 100), [])
  assert.deepEqual(newOptionNames(rows, targets, none, () => true, true, 2).map((o) => o.name), ['빨강', '파랑'])
})

test('칸의 수 — 모든 제목 칸 + 값이 든 칸(건너뛰는 열은 빼고) · 긴 글', () => {
  const rows = [['', 'x', 'y'], ['a', '', 'y']]
  assert.deepEqual(measureCells(rows, ['title', 'value', null], 10), { cells: 3, tooLong: null })
  assert.equal(measureCells([['a'.repeat(2001)]], ['title'], 10).tooLong, 2000)
  assert.equal(measureCells([['a', 'b'.repeat(11)]], ['title', 'value'], 10).tooLong, 10)
})

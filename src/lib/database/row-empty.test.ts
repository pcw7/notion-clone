/**
 * 비었을 때 숨기기의 판정 (HE-1) — 유형마다 "비었다" 의 뜻. 필터의 `is_empty` 와 같고, 셈하지 못하는 것은 비지 않았다.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { isRowPropertyEmpty, type EmptyCheckFormulas, type EmptyCheckRow } from './row-empty.ts'
import { textRun } from '../contracts/rich-text.ts'
import type { ViewColumn } from './view-columns.ts'

const row = (value?: unknown, extra: Partial<EmptyCheckRow> = {}): EmptyCheckRow => ({
  properties: value === undefined ? {} : { p: value },
  uniqueSeq: null,
  createdBy: null,
  lastEditedBy: null,
  ...extra,
})
const empty = (type: ViewColumn['type'], r: EmptyCheckRow, formulas: EmptyCheckFormulas | null = null) =>
  isRowPropertyEmpty({ propertyId: 'p', type }, r, formulas)

test('칸 값 — 칸이 없거나 빈 값이면 비었고 값이 있으면 아니다(0 은 값)', () => {
  const cases: readonly [ViewColumn['type'], unknown, unknown][] = [
    ['rich_text', { type: 'rich_text', rich_text: [] }, { type: 'rich_text', rich_text: [textRun('글')] }],
    ['number', { type: 'number', number: null }, { type: 'number', number: 0 }],
    ['select', { type: 'select', select: null }, { type: 'select', select: { id: 'o' } }],
    ['status', { type: 'status', status: null }, { type: 'status', status: { id: 'o' } }],
    ['multi_select', { type: 'multi_select', multi_select: [] }, { type: 'multi_select', multi_select: [{ id: '00000000-0000-4000-8000-000000000002' }] }],
    ['date', { type: 'date', date: null }, { type: 'date', date: { start: '2026-01-01' } }],
    ['people', { type: 'people', people: [] }, { type: 'people', people: [{ id: '00000000-0000-4000-8000-000000000001' }] }],
    ['url', { type: 'url', url: '' }, { type: 'url', url: 'https://example.com' }],
    ['email', { type: 'email', email: '' }, { type: 'email', email: 'a@example.com' }],
    ['phone_number', { type: 'phone_number', phone_number: '' }, { type: 'phone_number', phone_number: '010' }],
  ]
  for (const [type, blank, filled] of cases) {
    assert.equal(empty(type, row()), true, `${type} — 칸 없음`)
    assert.equal(empty(type, row(blank)), true, `${type} — 빈 값`)
    assert.equal(empty(type, row(filled)), false, `${type} — 값`)
  }
  assert.equal(empty('files', row()), true)
  assert.equal(empty('place', row()), true)
})

test('늘 값이 있는 것 — 체크박스 · 만든/고친 시각 · 버튼 · rollup 은 비지 않는다', () => {
  for (const type of ['checkbox', 'created_time', 'last_edited_time', 'button', 'rollup'] as const) assert.equal(empty(type, row()), false, type)
  assert.equal(empty('checkbox', row({ type: 'checkbox', checkbox: false })), false)
})

test('행에 있는 값 — 만든/고친 사람 · 고유 ID · 관계 · 검증', () => {
  assert.equal(empty('created_by', row()), true)
  assert.equal(empty('created_by', row(undefined, { createdBy: 'u' })), false)
  assert.equal(empty('last_edited_by', row(undefined, { lastEditedBy: 'u' })), false)
  assert.equal(empty('unique_id', row()), true)
  assert.equal(empty('unique_id', row(undefined, { uniqueSeq: 1 })), false)
  assert.equal(empty('relation', row()), true)
  assert.equal(empty('relation', row({ type: 'relation', relation: [], count: 0 })), true)
  assert.equal(empty('relation', row({ type: 'relation', relation: [], count: 2 })), false, '볼 수 없는 연결만 있어도 비지 않았다')
  assert.equal(empty('verification', row()), true)
})

test('수식 — 셈한 값으로. 셈하지 못하면(계획 없음 · 식 오류) 비지 않았다', () => {
  const of = (value: EmptyCheckFormulas['values'][string], error: string | null = null): EmptyCheckFormulas => ({ values: { p: value }, errors: { p: error } })
  assert.equal(empty('formula', row()), false)
  assert.equal(empty('formula', row(), of(null, '오류')), false)
  assert.equal(empty('formula', row(), of(null)), true)
  assert.equal(empty('formula', row(), of({ type: 'text', value: '' })), true)
  assert.equal(empty('formula', row(), of({ type: 'number', value: 0 })), false)
  assert.equal(empty('formula', row(), of({ type: 'boolean', value: false })), false)
})

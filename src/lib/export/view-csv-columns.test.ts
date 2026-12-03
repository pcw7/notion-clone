/**
 * 뷰 CSV 의 열 고르기 · 파일 이름 — F-04-26 (VE-1)
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import type { ViewColumn } from '../database/view-columns.ts'
import { isExportableViewType, viewCsvColumns, viewCsvFileName } from './view-csv-columns.ts'

const col = (propertyId: string, type: string, visible = true, name = propertyId): ViewColumn =>
  ({ propertyId, name, type, visible, orderKey: propertyId, width: null, wrap: false, options: [] }) as unknown as ViewColumn

describe('열 고르기', () => {
  test('숨긴 프로퍼티는 빠지고 뷰의 차례가 그대로다', () => {
    const columns = viewCsvColumns([col('t', 'title'), col('c', 'number'), col('a', 'select', false), col('b', 'date')])
    assert.deepEqual(columns.map((c) => c.propertyId), ['t', 'c', 'b'])
  })

  test('제목 열은 뷰가 숨겼거나 뒤에 뒀어도 늘 첫째다', () => {
    assert.deepEqual(viewCsvColumns([col('a', 'number'), col('t', 'title', false), col('b', 'date')]).map((c) => c.propertyId), ['t', 'a', 'b'])
    assert.deepEqual(viewCsvColumns([col('a', 'number'), col('b', 'date'), col('t', 'title')]).map((c) => c.propertyId), ['t', 'a', 'b'])
  })

  test('버튼 열은 값이 없어 빠진다 · 옵션은 따라온다', () => {
    const select = { ...col('s', 'select'), options: [{ id: 'o1', name: '할 일' }] } as unknown as ViewColumn
    const columns = viewCsvColumns([col('t', 'title'), col('btn', 'button'), select])
    assert.deepEqual(columns.map((c) => c.propertyId), ['t', 's'])
    assert.deepEqual(columns[1]?.options, [{ id: 'o1', name: '할 일' }])
  })

  test('제목 열이 아예 없으면 있는 열만(던지지 않는다)', () => {
    assert.deepEqual(viewCsvColumns([col('a', 'number')]).map((c) => c.propertyId), ['a'])
    assert.deepEqual(viewCsvColumns([]), [])
  })
})

describe('내보낼 수 있는 뷰', () => {
  test('폼 · 차트 · 대시보드는 아니고 나머지는 그렇다', () => {
    for (const type of ['form', 'chart', 'dashboard']) assert.equal(isExportableViewType(type), false, type)
    for (const type of ['table', 'board', 'list', 'gallery', 'calendar', 'timeline', 'map']) assert.equal(isExportableViewType(type), true, type)
  })
})

describe('파일 이름', () => {
  test('`<데이터베이스> — <뷰>.csv` · 이모지와 운영체제가 못 받는 글자는 빠진다', () => {
    assert.equal(viewCsvFileName('할 일', '이번 주'), '할 일 — 이번 주.csv')
    assert.equal(viewCsvFileName('📋 할 일', 'a/b:c'), '할 일 — a_b_c.csv')
  })

  test('빈 이름은 "제목 없음"', () => {
    assert.equal(viewCsvFileName('', '  '), '제목 없음 — 제목 없음.csv')
  })
})

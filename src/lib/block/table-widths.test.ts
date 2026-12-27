/**
 * 심플 테이블의 열 폭 — 저장 모양 · 정규화 · 열 명령과 함께 움직임 (TW-1 · F-01-18 · DOM · DB 없음)
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 모양 정화 — 배열이 아니면 · 모두 null 이면 키를 뺀다 · 범위(32~1200) 밖 · 숫자가 아닌 칸은 null · 소수는 반올림
 *   ② ★ 열 수에 맞추기 — 길면 자르고 모자라면 null · 모두 null 이 되면 키를 뺀다(동시 편집이 열 수를 바꿨다)
 *   ③ ★ 열 넣기 · 지우기 — 넣은 열은 null · 나머지는 자기 열을 따라간다 · 지운 열의 칸은 빠진다
 *   ④ 그리기 값 — 폭이 있으면 고정 배치 · 합 · null 은 기본 폭
 *   ⑤ 속성 정화(`sanitizeBlockAttrs`) — 표의 `column_widths` 는 모양만 고친다 · 다른 타입은 건드리지 않는다
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { sanitizeBlockAttrs } from './props.ts'
import {
  cleanColumnWidths,
  COLUMN_WIDTHS_KEY,
  insertColumnSlot,
  removeColumnSlot,
  reshapeColumnProps,
  columnWidthsStyle,
  DEFAULT_COLUMN_WIDTH_PX,
  fitColumnWidths,
  MAX_COLUMN_WIDTH_PX,
  MIN_COLUMN_WIDTH_PX,
  sameColumnList as sameColumnWidths,
  withColumnList,
  type ColumnReshape,
} from './table.ts'

/** 열을 넣고 · 지운 뒤의 폭 — 편집 명령이 부르는 것과 같은 함수로(키가 없거나 비면 null). */
const reshaped = (raw: unknown, columns: number, reshape: ColumnReshape): unknown =>
  reshapeColumnProps(raw === undefined ? {} : { [COLUMN_WIDTHS_KEY]: raw }, columns, reshape)[COLUMN_WIDTHS_KEY] ?? null
const columnWidthsAfterInsert = (raw: unknown, at: number, columns: number) => reshaped(raw, columns, insertColumnSlot(at))
const columnWidthsAfterRemove = (raw: unknown, index: number, columns: number) => reshaped(raw, columns, removeColumnSlot(index))
const withColumnWidths = (props: Record<string, unknown>, widths: (number | null)[] | null) => withColumnList(props, COLUMN_WIDTHS_KEY, widths)

describe('① 모양 정화', () => {
  test('★ 배열이 아니거나 모두 null 이면 null(키를 뺀다)', () => {
    for (const raw of [undefined, null, 5, 'x', {}, [], [null, null], ['a', NaN, Infinity], [1, 5000]]) {
      assert.equal(cleanColumnWidths(raw), null, JSON.stringify(raw))
    }
  })

  test('★ 범위 밖 · 숫자가 아닌 칸은 null · 경계는 안 · 소수는 반올림', () => {
    assert.deepEqual(cleanColumnWidths([MIN_COLUMN_WIDTH_PX - 1, MIN_COLUMN_WIDTH_PX, MAX_COLUMN_WIDTH_PX, MAX_COLUMN_WIDTH_PX + 1]), [null, 32, 1200, null])
    assert.deepEqual(cleanColumnWidths([200.4, 200.6, '300', null, true]), [200, 201, null, null, null])
  })
})

describe('② 열 수에 맞추기', () => {
  test('★ 길면 자르고 모자라면 null 로 채운다', () => {
    assert.deepEqual(fitColumnWidths([100, 200, 300], 2), [100, 200])
    assert.deepEqual(fitColumnWidths([100], 3), [100, null, null])
    assert.deepEqual(fitColumnWidths([100, 200], 2), [100, 200])
  })

  test('★ 자른 뒤 모두 null 이면 null(키를 뺀다)', () => {
    assert.equal(fitColumnWidths([null, null, 300], 2), null)
    assert.equal(fitColumnWidths(undefined, 3), null)
  })

  test('같은 배열인지 본다', () => {
    assert.ok(sameColumnWidths([100, null], [100, null]))
    assert.ok(!sameColumnWidths([100], [100, null]))
    assert.ok(!sameColumnWidths('x', [100]))
  })
})

describe('③ 열 넣기 · 지우기', () => {
  test('★ 넣기 — 넣은 열은 null · 뒤의 폭은 자기 열을 따라간다', () => {
    assert.deepEqual(columnWidthsAfterInsert([100, null, 300], 0, 3), [null, 100, null, 300])
    assert.deepEqual(columnWidthsAfterInsert([100, null, 300], 1, 3), [100, null, null, 300])
    assert.deepEqual(columnWidthsAfterInsert([100, null, 300], 3, 3), [100, null, 300, null])
    assert.equal(columnWidthsAfterInsert(undefined, 1, 3), null, '폭이 없는 표는 그대로')
  })

  test('★ 지우기 — 그 칸이 빠진다 · 남은 것이 모두 null 이면 null', () => {
    assert.deepEqual(columnWidthsAfterRemove([100, null, 300], 1, 3), [100, 300])
    assert.deepEqual(columnWidthsAfterRemove([100, null, 300], 0, 3), [null, 300])
    assert.equal(columnWidthsAfterRemove([100, null, null], 0, 3), null)
    assert.equal(columnWidthsAfterRemove(undefined, 0, 3), null)
  })

  test('폭이 모자란 배열도 열 수에 맞춘 뒤에 움직인다', () => {
    assert.deepEqual(columnWidthsAfterInsert([100], 1, 3), [100, null, null, null])
    assert.deepEqual(columnWidthsAfterRemove([null, 100], 0, 3), [100, null])
  })

  test('withColumnWidths — 쓰면 새 객체 · null 이면 키를 뺀다 · 다른 키는 그대로', () => {
    const props = { has_column_header: true }
    const on = withColumnWidths(props, [100, null])
    assert.deepEqual(on, { has_column_header: true, [COLUMN_WIDTHS_KEY]: [100, null] })
    assert.deepEqual(props, { has_column_header: true }, '원본은 그대로')
    assert.deepEqual(withColumnWidths(on, null), { has_column_header: true })
  })
})

describe('④ 그리기 값', () => {
  test('★ 폭이 없으면 null(자동 배치) · 있으면 고정 배치 · null 은 기본 폭 · 합이 표 폭', () => {
    assert.equal(columnWidthsStyle(null), null)
    const style = columnWidthsStyle([200, null, 50])!
    assert.deepEqual(style.px, [200, DEFAULT_COLUMN_WIDTH_PX, 50])
    assert.equal(style.total, 200 + DEFAULT_COLUMN_WIDTH_PX + 50)
    assert.equal(style.table, `table-layout: fixed; width: ${style.total}px`)
    assert.deepEqual(style.cols, ['width: 200px', `width: ${DEFAULT_COLUMN_WIDTH_PX}px`, 'width: 50px'])
  })
})

describe('⑤ 속성 정화', () => {
  test('★ 표 — 멀쩡한 폭은 같은 객체 · 배열이 아니면 · 모두 null 이면 키를 지운다', () => {
    const props = { [COLUMN_WIDTHS_KEY]: [100, null] }
    const same = sanitizeBlockAttrs('table', props, {})
    assert.equal(same.changed, false)
    assert.equal(same.props, props)
    assert.deepEqual(sanitizeBlockAttrs('table', { [COLUMN_WIDTHS_KEY]: 'x', has_row_header: true }, {}).props, { has_row_header: true })
    assert.deepEqual(sanitizeBlockAttrs('table', { [COLUMN_WIDTHS_KEY]: [null, null] }, {}).props, {})
  })

  test('★ 표 — 범위 밖 · 숫자가 아닌 칸은 null 로 · 소수는 반올림', () => {
    const r = sanitizeBlockAttrs('table', { [COLUMN_WIDTHS_KEY]: [10, 150.4, 'x', 99999] }, {})
    assert.equal(r.changed, true)
    assert.deepEqual(r.props, { [COLUMN_WIDTHS_KEY]: [null, 150, null, null] })
  })

  test('다른 타입의 같은 이름 키는 건드리지 않는다', () => {
    const props = { [COLUMN_WIDTHS_KEY]: 'x' }
    assert.equal(sanitizeBlockAttrs('paragraph', props, {}).props[COLUMN_WIDTHS_KEY], 'x')
  })
})

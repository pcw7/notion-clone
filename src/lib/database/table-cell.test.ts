/**
 * 표의 칸 하나 (HC-11) — 종류 · List 에서 접기 · 빈 칸 · 읽기 전용
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import type { RowJson } from './http.ts'
import type { TableVariant } from './list-layout.ts'
import { describeTableCell } from './table-cell.ts'
import type { ViewColumn } from './view-columns.ts'

const row = (properties: Record<string, unknown> = {}, uniqueSeq: number | null = null): RowJson =>
  ({ id: 'r', title: 'r', properties, uniqueSeq }) as unknown as RowJson
const column = (type: string, extra: Record<string, unknown> = {}): ViewColumn =>
  ({ propertyId: 'p', name: '속성', type, options: [], ...extra }) as unknown as ViewColumn

const read = (col: ViewColumn, r: RowJson, variant: TableVariant = 'table', isSelected = false, extra: { values?: unknown; errors?: Record<string, string>; rollups?: unknown } = {}) =>
  describeTableCell({
    row: r,
    column: col,
    variant,
    isSelected,
    formulas: extra.errors === undefined ? null : ({ errors: extra.errors } as never),
    formulaValues: (extra.values ?? null) as never,
    rollups: { columns: {}, values: (extra.rollups ?? {}) as never },
  })

describe('표의 칸', () => {
  test('셀 — 값을 읽는다 · 빈 체크 상자는 빈 칸이 아니다', () => {
    const filled = read(column('number'), row({ p: { type: 'number', number: 3 } }))
    assert.equal(filled.cell.kind, 'cell')
    assert.equal(filled.empty, false)
    assert.equal(filled.readOnlyCell, false)
    assert.equal(read(column('number'), row()).empty, true)
    assert.equal(read(column('checkbox'), row()).empty, false)
  })

  test('List 의 빈 칸은 접고 선택하면 선다 · 표는 접지 않는다', () => {
    assert.equal(read(column('number'), row(), 'list').collapsed, true)
    assert.equal(read(column('number'), row(), 'list', true).collapsed, false)
    assert.equal(read(column('number'), row(), 'table').collapsed, false)
  })

  test('관계 · 고유 ID · 버튼 · 자동 메타', () => {
    const relation = read(column('relation'), row(), 'list')
    assert.equal(relation.cell.kind, 'relation')
    assert.equal(relation.empty, true)
    const id = read(column('unique_id', { uniqueId: { prefix: 'AB' } }), row({}, 7))
    assert.equal(id.cell.kind, 'unique_id')
    assert.equal(id.cell.value, 'AB-7')
    assert.equal(id.readOnlyCell, true)
    for (const [type, kind] of [['button', 'button'], ['created_time', 'auto_meta']] as const) {
      const made = read(column(type), row(), 'list')
      assert.equal(made.cell.kind, kind)
      assert.equal(made.collapsed, false)
      assert.equal(made.empty, false)
      assert.equal(made.readOnlyCell, true)
    }
  })

  test('수식 — 값도 이유도 없을 때만 빈 칸 · rollup 은 따로 받은 값', () => {
    const none = read(column('formula'), row(), 'list')
    assert.equal(none.cell.kind, 'formula')
    assert.equal(none.empty, true)
    assert.equal(none.collapsed, true)
    const broken = read(column('formula'), row(), 'list', false, { errors: { p: '지워진 속성' } })
    assert.equal(broken.empty, false)
    assert.equal(broken.collapsed, false)
    const rollup = read(column('rollup'), row(), 'table')
    assert.equal(rollup.cell.kind, 'rollup')
    assert.equal(rollup.empty, true)
    assert.equal(rollup.readOnlyCell, true)
  })
})

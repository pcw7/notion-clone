/**
 * 표의 칸 하나가 무엇이고 어떻게 서는가(HC-11 — `database-table.tsx` 의 그리기에서 옮겼다 · DOM 을 모르는 모듈)
 */

import { readCell } from './cell-format.ts'
import type { FormulaEvaluator, formulaValuesByRow } from './formula-plan.ts'
import type { RowJson } from './http.ts'
import { isCollapsed, isRelationCollapsed, isRollupCollapsed, type TableVariant } from './list-layout.ts'
import { isAutoMetaType, isEmptyValue, readRelationValue } from './property-types.ts'
import { rollupIsEmpty, type RollupPage } from './rollup-functions.ts'
import { formatUniqueId } from './unique-id-format.ts'
import { toVerificationCell } from './verification-cell.ts'
import { isCellColumn, type AutoMetaColumn, type ViewColumn } from './view-columns.ts'

export function describeTableCell(input: {
  readonly row: RowJson
  readonly column: ViewColumn
  readonly variant: TableVariant
  readonly isSelected: boolean
  readonly formulas: FormulaEvaluator | null
  readonly formulaValues: ReturnType<typeof formulaValuesByRow>
  readonly rollups: RollupPage
}) {
  const { row, column, variant, isSelected, formulas, formulaValues, rollups } = input
  const isList = variant === 'list'
  // 칸은 다섯 중 하나다 — 셀(값이 EAV 에 있다) · relation(값이 엣지이고 여기에는 캐시의 id 가 있다) ·
  // 고유 ID(값이 행에 있다 — 번호 · 접두사는 컬럼의 것) · rollup(값이 **어디에도 없다** — 읽을 때 계산해 따로 받는다) ·
  // 수식(값이 어디에도 없다 — 그 행의 칸으로 여기서 계산한다 · 식이 읽히지 않으면 컬럼 전체가 이유를 든다).
  // ★ 셀 값은 **셀 컬럼**에만 있다. relation 의 값을 셀의 규칙(`readCell`)에 넘기면 조용히 틀린 값이 된다(불변식 C2).
  const cell = isCellColumn(column)
    ? ({ kind: 'cell', column, value: readCell(column.type, row.properties[column.propertyId]) } as const)
    : column.type === 'relation'
      ? ({ kind: 'relation', column, value: readRelationValue(row.properties[column.propertyId]) } as const)
      : column.type === 'unique_id'
        ? ({ kind: 'unique_id', column, value: formatUniqueId(column.uniqueId.prefix, row.uniqueSeq) } as const)
        : isAutoMetaType(column.type)
          ? ({ kind: 'auto_meta', column: column as AutoMetaColumn } as const)
        : column.type === 'button'
          ? ({ kind: 'button', column } as const)
          : column.type === 'verification'
          ? ({ kind: 'verification', column, value: toVerificationCell(row.properties[column.propertyId], new Date()) } as const)
          : column.type === 'formula'
          ? ({
              kind: 'formula',
              column,
              value: formulaValues?.get(row.id)?.[column.propertyId] ?? null,
              error: formulas?.errors[column.propertyId] ?? null,
            } as const)
          : ({ kind: 'rollup', column, value: rollups.values[row.id]?.[column.propertyId] } as const)
  // List: 빈 칸은 접는다. 선택 · 편집 중이면 비어 있어도 선다(`list-layout.ts`).
  const collapsed =
    cell.kind === 'cell'
      ? isCollapsed(variant, cell.column.type, cell.value, isSelected)
      : cell.kind === 'relation'
        ? isRelationCollapsed(variant, cell.value, isSelected)
        : cell.kind === 'unique_id'
          ? isList && !isSelected && cell.value === ''
          : cell.kind === 'auto_meta'
            ? false
          : cell.kind === 'button'
            ? false
            : cell.kind === 'verification'
            ? isList && !isSelected && cell.value === null
            : cell.kind === 'formula'
            ? isList && !isSelected && cell.value === null && cell.error === null
            : isRollupCollapsed(variant, cell.value, isSelected)
  const empty =
    cell.kind === 'cell'
      ? isEmptyValue(cell.value) && cell.column.type !== 'checkbox'
      : cell.kind === 'relation'
        ? cell.value.count === 0
        : cell.kind === 'unique_id'
          ? cell.value === ''
          : cell.kind === 'auto_meta'
            ? false
          : cell.kind === 'button'
            ? false
            : cell.kind === 'verification'
            ? cell.value === null
            : cell.kind === 'formula'
            ? cell.value === null && cell.error === null
            : rollupIsEmpty(cell.value)
  const readOnlyCell = cell.kind === 'rollup' || cell.kind === 'unique_id' || cell.kind === 'formula' || cell.kind === 'button' || cell.kind === 'auto_meta'
  return { cell, collapsed, empty, readOnlyCell }
}

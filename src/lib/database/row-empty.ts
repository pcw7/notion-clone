/**
 * 행 페이지의 "비었을 때 숨기기" 판정 (HE-1 · F-16-03 · 정본 §3.6 [보강 HE-1])
 *
 * 필터의 `is_empty` 와 같은 뜻이다 — 칸 값은 `isEmptyValue` 그대로. 행 페이지(`row-page.ts`)와 공개 행(`public-database.ts`)이 같은 함수를 쓴다.
 * 서버에서만 부른다(화면은 서버가 정한 목록을 받는다).
 *
 *   · 늘 값이 있는 것 — 체크박스 · 만든/고친 시각 · 버튼 — 은 비지 않는다
 *   · 셈하는 값(수식)은 셈한 것이 있으면 그것으로, 없으면(수식 오류 · 계획이 없다) 비지 않았다 — 틀리게 숨기지 않는다
 *   · rollup 은 행 페이지에 서지 않는다(`listColumns('record', …)`) — 비지 않았다
 */

import { readCell } from './cell-format.ts'
import { formulaCell } from './formula-plan.ts'
import { isAutoMetaTimeType, isEmptyValue, readRelationValue } from './property-types.ts'
import { readVerification } from './verification-cell.ts'
import type { FormulaValue } from '../formula/formula.ts'
import type { ViewColumn } from './view-columns.ts'

export type EmptyCheckRow = {
  readonly properties: Readonly<Record<string, unknown>>
  readonly uniqueSeq: number | null
  readonly createdBy: string | null
  readonly lastEditedBy: string | null
}

/** 이 행의 수식 값 · 컬럼별 식 오류 — 서버가 셈했을 때만. */
export type EmptyCheckFormulas = {
  readonly values: Readonly<Record<string, FormulaValue>>
  readonly errors: Readonly<Record<string, string | null>>
}

export function isRowPropertyEmpty(
  column: { readonly propertyId: string; readonly type: ViewColumn['type'] },
  row: EmptyCheckRow,
  formulas: EmptyCheckFormulas | null = null,
): boolean {
  const { propertyId, type } = column
  if (type === 'formula') {
    if (formulas === null || formulas.errors[propertyId] != null || !(propertyId in formulas.values)) return false
    const cell = formulaCell(formulas.values[propertyId])
    return cell === null || isEmptyValue(cell)
  }
  if (type === 'relation') return readRelationValue(row.properties[propertyId]).count === 0
  if (type === 'rollup' || type === 'button' || isAutoMetaTimeType(type)) return false
  if (type === 'created_by') return row.createdBy === null
  if (type === 'last_edited_by') return row.lastEditedBy === null
  if (type === 'unique_id') return row.uniqueSeq === null
  if (type === 'verification') return readVerification(row.properties[propertyId]) === null
  return isEmptyValue(readCell(type, row.properties[propertyId]))
}

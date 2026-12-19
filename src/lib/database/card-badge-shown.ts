/**
 * 카드에 속성 배지가 서는가 — `CardBadges` 의 "그릴 것이 있다" 판정을 순수 함수로 (CC-1 · F-04-06)
 *
 * 캘린더는 카드의 높이를 **그리기 전에** 알아야 한다(줄마다 가장 높은 카드로 줄 높이를 정한다). 그래서 "이 카드의 이 컬럼이 배지로
 * 서는가"를 그리는 쪽(`CardBadges`)과 세는 쪽이 같은 함수로 정한다 — 둘이 어긋나면 빈 줄이 서거나 줄이 모자란다.
 *
 * 규칙은 `CardBadges` 머리말 그대로다 — 값이 빈 것은 서지 않는다 · 체크박스는 켜진 것만 · rollup 은 그릴 값이 있을 때만 · 수식은 빈 값 ·
 * 거짓 · 식 오류가 아닐 때만 · 검증 · 만든/고친 시각과 사람은 서지 않는다 · 버튼은 부르는 쪽이 세울 때만.
 * 값은 있는데 그릴 것이 없는 둘도 서지 않는다 — 지운 선택지만 남은 칸, 휴지통의 행만 가리키는 관계(칩이 하나도 서지 않아 빈 줄이 된다).
 */

import { readCell } from './cell-format.ts'
import { formatUniqueId } from './unique-id-format.ts'
import { formulaBadgeCell } from './formula-plan.ts'
import { isAutoMetaType, isEmptyValue, optionIdOf, readRelationValue } from './property-types.ts'
import { showsRollupBadge, type RollupPage } from './rollup-functions.ts'
import type { FormulaValue } from '../formula/formula.ts'
import type { ViewColumn } from './view-columns.ts'

export type BadgeRow = {
  readonly id: string
  readonly properties: Readonly<Record<string, unknown>>
  readonly uniqueSeq: number | null
}

export type BadgeContext = {
  /** 연결된 행의 제목 맵(제목 · `null` 볼 수 없다 · 키 없음 휴지통이거나 아직 모른다) — 없으면 수만 본다. */
  readonly relationLabels?: Readonly<Record<string, string | null>>
  readonly rollups?: RollupPage
  readonly formulaValues?: Readonly<Record<string, FormulaValue>>
  readonly formulaErrors?: Readonly<Record<string, string | null>>
  /** 버튼 칸을 세우는가(`CardBadges` 의 `button` prop 이 있는가). */
  readonly hasButton?: boolean
}

/** 이 카드의 이 컬럼이 배지로 서는가. */
export function badgeShown(row: BadgeRow, column: ViewColumn, context: BadgeContext = {}): boolean {
  if (column.type === 'relation') {
    const related = readRelationValue(row.properties[column.propertyId])
    const labels = context.relationLabels
    if (labels === undefined) return related.count > 0
    // `RelationChips` 가 아무것도 그리지 않는 조건의 반대 — 이름을 알거나 볼 수 없다고 아는 것이 하나라도 있다 · 실려 오지 않은 나머지가 있다
    return related.count > related.relation.length || related.relation.some((ref) => labels[ref.id] !== undefined)
  }
  if (column.type === 'button') return context.hasButton === true
  if (column.type === 'rollup') {
    return showsRollupBadge(context.rollups?.columns[column.propertyId], context.rollups?.values[row.id]?.[column.propertyId])
  }
  if (column.type === 'formula') {
    const value = context.formulaValues?.[column.propertyId]
    // 계산한 값을 못 받았다(계획이 없다) — 서지 않는다
    return value !== undefined && formulaBadgeCell(value, context.formulaErrors?.[column.propertyId] ?? null) !== null
  }
  if (column.type === 'unique_id') return formatUniqueId(column.uniqueId.prefix, row.uniqueSeq) !== ''
  if (column.type === 'verification') return false
  if (isAutoMetaType(column.type)) return false
  const value = readCell(column.type, row.properties[column.propertyId])
  if (value.type === 'checkbox') return value.checkbox
  if (isEmptyValue(value)) return false
  // 지운 선택지(목록에 없는 id)는 칩이 서지 않는다(`CellDisplay`)
  if (value.type === 'select' || value.type === 'status') return column.options.some((o) => o.id === optionIdOf(value))
  if (value.type === 'multi_select') return value.multi_select.some((ref) => column.options.some((o) => o.id === ref.id))
  return true
}

/** 카드에 설 배지의 컬럼들 — 뷰의 순서 그대로. */
export function shownBadgeColumns(row: BadgeRow, columns: readonly ViewColumn[], context: BadgeContext = {}): ViewColumn[] {
  return columns.filter((column) => badgeShown(row, column, context))
}

// 규칙 목록(그룹 없는 AND) → 저장할 필터 — 검사가 짧게 쓴다(HC-12). 화면은 `toFilterTree` 를 바로 부른다.
import { draftGroup, draftRule, toFilterTree, type FilterRule } from '../database/filter-draft.ts'
import type { FilterableType, FilterNode } from '../database/filter.ts'
import type { OperatorCatalogEntry } from '../database/operator-catalog.ts'

export function toFilter(
  rules: readonly FilterRule[],
  types: ReadonlyMap<string, FilterableType>,
  catalog: readonly OperatorCatalogEntry[],
): FilterNode | null {
  return toFilterTree(draftGroup('and', rules.map(draftRule)), types, catalog)
}

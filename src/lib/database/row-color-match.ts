/**
 * 조건부 색의 판정에서 앱과 공개 화면이 함께 쓰는 부분 (RC-1 · RC-2 · 정본 §3.6 [보강 RC-1])
 *
 * SQL 조각만 만든다 — 어느 행을 읽는가(권한 · 공개 조건)는 부르는 쪽의 것이다. 앱은 `row-colors.ts`, 공개 화면은 `publish/public-database.ts`
 * (세션이 없어 앱의 행 질의를 쓰지 않는다).
 *
 * ⚠ 필터는 지워진 속성 · 모르는 연산자를 "거르지 않는다"(술어 null)로 읽지만 여기서는 **"맞지 않는다"** 다 — 뒤집히면 표 전체가 칠해진다.
 * 지금 속성 타입과 어긋난 옛 규칙(선택지 id 를 숫자로 …)은 묻기 전에 뺀다 — 질의가 던지지 않게.
 */

import { compileFilter, validateFilter, type FilterContext, type ParamBag, type PropertyTypes } from './filter.ts'
import { pickRowColor, type RowColorCell, type RowColorRule } from './row-color-rules.ts'

/** 지금 속성 타입에 맞는 규칙만 — 지워진 속성 · 타입이 바뀌어 어긋난 것은 남겨 두고 묻지 않는다. */
export function usableRules(rules: readonly RowColorRule[], types: PropertyTypes): RowColorRule[] {
  return rules.filter((rule) => validateFilter(rule.condition, types).length === 0)
}

/** 규칙마다 `맞는가` 열 하나(`r0` · `r1` …) — 행 질의의 SELECT 에 붙인다(`p` = page · `b` = block). `rules` 는 `usableRules` 를 지난 것이어야 한다. */
export function rowColorColumns(rules: readonly RowColorRule[], types: PropertyTypes, params: ParamBag, context: FilterContext): string[] {
  return rules.map((rule, i) => `(${compileFilter(rule.condition, types, params, context) ?? 'FALSE'}) IS TRUE AS r${i}`)
}

/** `rowColorColumns` 를 붙여 읽은 행 하나의 색 — 맞은 규칙이 없으면 null. */
export function rowColorFrom(rules: readonly RowColorRule[], row: Readonly<Record<string, unknown>>): RowColorCell | null {
  return pickRowColor(rules, (i) => row[`r${i}`] === true)
}

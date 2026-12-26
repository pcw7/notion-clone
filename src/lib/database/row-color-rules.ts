/**
 * 조건부 색의 규칙 — 모양 · 검증 · 읽기 · 겹칠 때 (RC-1 · F-03-16 · F-04-02 · F-04-04 · 정본 §3.6 [보강 RC-1])
 *
 * 저장은 `view.configuration.row_colors` 한 키(배열 · **차례가 우선순위**)다. 서버(판정 · 저장)와 화면(설정 패널)이 같이 쓰는 순수 모듈 —
 * DB · DOM 을 모른다.
 */

import type { FilterLeaf } from './filter.ts'
import type { OptionColor } from './property-types.ts'

/** 배경 9색 — 편집기의 블록 색 값(`editor.css`)을 그대로 쓴다. */
export const ROW_COLOR_VALUES = [
  'gray_background',
  'brown_background',
  'orange_background',
  'yellow_background',
  'green_background',
  'blue_background',
  'purple_background',
  'pink_background',
  'red_background',
] as const
export type RowColor = (typeof ROW_COLOR_VALUES)[number]

export const MAX_ROW_COLOR_RULES = 20
/** 색을 한 번에 물을 수 있는 행 수 — 화면이 이 크기로 나눠 묻는다. */
export const MAX_ROW_COLOR_IDS = 200

export type RowColorRule = {
  readonly id: string
  readonly condition: FilterLeaf
  readonly color: RowColor
  /** `row` 는 행 전체 · `property` 는 조건의 속성 칸 하나(표에서만 칠한다). */
  readonly apply: 'row' | 'property'
}

/** 행 하나의 색 — 행 색 하나 · 칸 색은 속성마다 하나. */
export type RowColorCell = { readonly row?: RowColor; readonly cells?: Readonly<Record<string, RowColor>> }
export type RowColors = Readonly<Record<string, RowColorCell>>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isRowColor(value: unknown): value is RowColor {
  return (ROW_COLOR_VALUES as readonly unknown[]).includes(value)
}

/** 조건부 색을 칠하는 뷰(RC-2) — 설정 단추 · 첫 값 · 라우트 · 공개 화면이 함께 본다. 갤러리 · 차트 · 지도 · 폼 · 대시보드는 칠하지 않는다. */
export const ROW_COLOR_VIEW_TYPES = ['table', 'list', 'board', 'calendar', 'timeline'] as const

export function paintsRowColors(viewType: string): boolean {
  return (ROW_COLOR_VIEW_TYPES as readonly string[]).includes(viewType)
}

/**
 * 그 뷰에서 실제로 칠하는 규칙. "이 속성 칸"(`property`)은 표에서만이다 — 저장돼 있어도(표였다가 뷰 종류를 바꿨다) 다른 뷰에서는 칠하지 않는다.
 * 저장값은 건드리지 않는다.
 */
export function paintedRowColorRules(viewType: string, rules: readonly RowColorRule[]): readonly RowColorRule[] {
  if (!paintsRowColors(viewType)) return []
  return viewType === 'table' ? rules : rules.filter((rule) => rule.apply === 'row')
}

/** 선택지의 색이 기본 색이 된다 — 선택지의 `default` 는 배경 색이 없어 회색으로. */
export function rowColorOfOption(color: OptionColor): RowColor {
  return color === 'default' ? 'gray_background' : `${color}_background`
}

/** 규칙 하나를 읽는다 — 모양이 틀리면 null. 모르는 키는 버린다. */
export function parseRowColorRule(value: unknown): RowColorRule | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const rule = value as Record<string, unknown>
  if (typeof rule.id !== 'string' || !UUID.test(rule.id)) return null
  if (!isRowColor(rule.color)) return null
  if (rule.apply !== 'row' && rule.apply !== 'property') return null
  const condition = rule.condition as Record<string, unknown> | null | undefined
  if (typeof condition !== 'object' || condition === null || Array.isArray(condition) || 'op' in condition) return null
  if (typeof condition.property_id !== 'string' || condition.property_id === '') return null
  if (typeof condition.operator !== 'string' || condition.operator === '') return null
  return {
    id: rule.id,
    condition: {
      property_id: condition.property_id,
      operator: condition.operator,
      ...(condition.value === undefined ? {} : { value: condition.value }),
    },
    color: rule.color,
    apply: rule.apply,
  }
}

/** 저장된 것을 읽는다 — 깨진 규칙만 버린다(던지지 않는다). */
export function readRowColorRules(configuration: unknown): RowColorRule[] {
  const stored = (configuration as { row_colors?: unknown } | null | undefined)?.row_colors
  if (!Array.isArray(stored)) return []
  const seen = new Set<string>()
  const rules: RowColorRule[] = []
  for (const item of stored) {
    const rule = parseRowColorRule(item)
    if (rule === null || seen.has(rule.id)) continue
    seen.add(rule.id)
    rules.push(rule)
    if (rules.length === MAX_ROW_COLOR_RULES) break
  }
  return rules
}

export type RowColorIssue = { readonly path: string; readonly message: string }

/** 쓰기의 모양 검증 — 조건의 내용(속성 · 연산자 · 값)은 부르는 쪽이 `validateFilter` 로 본다. */
export function parseRowColorInput(
  input: unknown,
): { readonly ok: true; readonly rules: RowColorRule[] } | { readonly ok: false; readonly issues: RowColorIssue[] } {
  const fail = (path: string, message: string) => ({ ok: false as const, issues: [{ path, message }] })
  if (!Array.isArray(input)) return fail('rowColors', '배열이어야 합니다')
  if (input.length > MAX_ROW_COLOR_RULES) return fail('rowColors', `색 규칙은 ${MAX_ROW_COLOR_RULES}개까지입니다`)
  const rules: RowColorRule[] = []
  const seen = new Set<string>()
  for (const [i, item] of input.entries()) {
    const rule = parseRowColorRule(item)
    if (rule === null) return fail(`rowColors[${i}]`, '색 규칙의 모양이 틀렸습니다')
    if (seen.has(rule.id)) return fail(`rowColors[${i}].id`, '같은 id 의 규칙이 둘입니다')
    seen.add(rule.id)
    rules.push(rule)
  }
  return { ok: true, rules }
}

/** 키 순서와 무관한 글 — jsonb 는 키를 다시 늘어놓는다. */
export function stableText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableText).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableText(v)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/**
 * 칠하는 방식이 달라졌는가를 가르는 열쇠 — 규칙과 **그 속성의 지금 타입**(지우기 · 타입 바꾸기가 색을 바꾼다). 규칙이 없으면 빈 글이다
 * (화면은 아무것도 묻지 않는다).
 */
export function rowColorKey(rules: readonly RowColorRule[], typeOf: (propertyId: string) => string | undefined): string {
  if (rules.length === 0) return ''
  return stableText(rules.map((rule) => [rule, typeOf(rule.condition.property_id) ?? null]))
}

/** 맞은 규칙들에서 색을 고른다 — 위에 있는 것이 이긴다(행 색 하나 · 칸 색은 속성마다 하나). 맞은 것이 없으면 null. */
export function pickRowColor(rules: readonly RowColorRule[], matched: (index: number) => boolean): RowColorCell | null {
  let row: RowColor | undefined
  const cells: Record<string, RowColor> = {}
  rules.forEach((rule, index) => {
    if (!matched(index)) return
    if (rule.apply === 'row') row ??= rule.color
    else cells[rule.condition.property_id] ??= rule.color
  })
  const hasCells = Object.keys(cells).length > 0
  if (row === undefined && !hasCells) return null
  return { ...(row === undefined ? {} : { row }), ...(hasCells ? { cells } : {}) }
}

/**
 * 대시보드의 전체 필터 — 순수 부분 (DG-1 · F-13-11)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강 DG-1]
 *
 * 저장 모양은 보통의 `FilterNode` 이되 `property_id` 자리에 **속성 열쇠** `<타입>:<이름>` 을, 선택 · 다중 선택 · 상태의 값 자리에 **옵션
 * 이름**을 적는다(표마다 id 가 다르다). 여기서 열쇠를 만들고 읽으며, 위젯 하나의 속성 id · 옵션 id 로 옮기고, 패널에 줄 합친 컬럼을 만들고,
 * 보는 사람이 모르는 열쇠의 규칙을 가린다. DB · 서버 모듈을 가져오지 않는다.
 */

import { isGroup, isStatusGroupOperator, withoutRules, type FilterLeaf, type FilterNode } from './filter.ts'
import { TYPE_LABEL } from './property-type-label.ts'
import type { SelectOption } from './property-types.ts'
import type { NumberFormat } from './number-format.ts'

/** 전체 필터가 받는 타입 — 관계 · 롤업 · 수식 · 파일 · 검증 · 고유 ID 는 받지 않는다. */
export const DASHBOARD_FILTER_TYPES = [
  'title',
  'rich_text',
  'number',
  'select',
  'multi_select',
  'status',
  'date',
  'people',
  'checkbox',
  'url',
  'email',
  'phone_number',
  'created_time',
  'last_edited_time',
  'created_by',
  'last_edited_by',
] as const

export type DashboardFilterType = (typeof DASHBOARD_FILTER_TYPES)[number]

const ACCEPTED: ReadonlySet<string> = new Set(DASHBOARD_FILTER_TYPES)

export function isDashboardFilterType(type: string): type is DashboardFilterType {
  return ACCEPTED.has(type)
}

/** 견줄 때의 이름 — 앞뒤 공백을 빼고 NFC. 대소문자 · 비슷한 이름은 맞추지 않는다. */
const normalize = (name: string): string => name.trim().normalize('NFC')

/** 속성 열쇠. 제목은 표마다 이름이 달라도 하나뿐이라 이름 없이 `title:` 이다. */
export function dashboardKey(type: DashboardFilterType, name: string): string {
  return type === 'title' ? 'title:' : `${type}:${normalize(name)}`
}

/** 열쇠 → (타입, 이름). 첫 `:` 에서 가른다(이름에 `:` 이 들 수 있다). 모양이 아니면 null. */
export function parseDashboardKey(key: string): { readonly type: DashboardFilterType; readonly name: string } | null {
  const at = key.indexOf(':')
  if (at < 0) return null
  const type = key.slice(0, at)
  const name = key.slice(at + 1)
  if (!isDashboardFilterType(type)) return null
  if ((type === 'title') !== (name === '')) return null
  return { type, name }
}

/** 위젯의 표가 가진 속성 하나 — `ViewColumn` 이 그대로 들어맞는다. */
export type DashboardProperty = {
  readonly propertyId: string
  readonly type: string
  readonly name: string
  readonly options: readonly SelectOption[]
  readonly numberFormat?: NumberFormat
}

/** 그 이름의 옵션이 없는 표에서 값 자리에 서는 id — 어떤 칸에도 없다("이다" 는 0행 · "이 아니다" 는 모든 행). */
export const NO_OPTION_ID = '00000000-0000-0000-0000-000000000000'

const OPTION_TYPES: ReadonlySet<string> = new Set(['select', 'multi_select', 'status'])

/** 값이 옵션 이름인 규칙인가 — 상태 그룹 연산자의 값은 그룹이라 아니다. */
export function takesOptionName(type: string, operator: string): boolean {
  return OPTION_TYPES.has(type) && !(type === 'status' && isStatusGroupOperator(operator))
}

const leavesOf = (node: FilterNode | null): FilterLeaf[] =>
  node === null ? [] : isGroup(node) ? node.children.flatMap(leavesOf) : [node]

function mapLeaves(node: FilterNode, map: (leaf: FilterLeaf) => FilterLeaf): FilterNode {
  return isGroup(node) ? { op: node.op, children: node.children.map((child) => mapLeaves(child, map)) } : map(node)
}

export type Translated = {
  /** 이 표의 속성 id · 옵션 id 로 옮긴 필터 — 남는 규칙이 없으면 null. */
  readonly filter: FilterNode | null
  /** 걸린 규칙 수. */
  readonly rules: number
  /** 이 표에 그 속성이 없어 뺀 규칙 수. */
  readonly dropped: number
  /** 뺀 규칙의 속성 이름(중복 없이 · 열쇠가 아닌 것은 이름이 없다). **부르는 쪽이 가려진 필터를 줘야 남의 이름이 새지 않는다.** */
  readonly missing: readonly string[]
}

/** 대시보드의 필터를 위젯 하나의 표로 옮긴다 — 그 표에 없는 속성의 규칙은 뺀다(묶음에서도 그 규칙만). */
export function translateDashboardFilter(filter: FilterNode | null, properties: readonly DashboardProperty[]): Translated {
  const byKey = new Map<string, DashboardProperty>()
  for (const property of properties) {
    if (!isDashboardFilterType(property.type)) continue
    const key = dashboardKey(property.type, property.name)
    if (!byKey.has(key)) byKey.set(key, property)
  }
  const missing = new Set<string>()
  const { filter: kept, removed } = withoutRules(filter, (leaf) => {
    if (byKey.has(leaf.property_id)) return false
    const parsed = parseDashboardKey(leaf.property_id)
    if (parsed !== null && parsed.type !== 'title') missing.add(parsed.name)
    return true
  })
  const translated =
    kept === null
      ? null
      : mapLeaves(kept, (leaf) => {
          const property = byKey.get(leaf.property_id)!
          if (!takesOptionName(property.type, leaf.operator) || typeof leaf.value !== 'string') {
            return { ...leaf, property_id: property.propertyId }
          }
          const wanted = normalize(leaf.value)
          const option = property.options.find((o) => normalize(o.name) === wanted)
          return { ...leaf, property_id: property.propertyId, value: option?.id ?? NO_OPTION_ID }
        })
  return { filter: translated, rules: leavesOf(translated).length, dropped: removed, missing: [...missing] }
}

/** 위젯 자신의 필터와 옮긴 전체 필터를 "그리고" 로 묶는다. */
export function combineFilters(own: FilterNode | null, extra: FilterNode | null): FilterNode | null {
  if (extra === null) return own
  if (own === null || (isGroup(own) && own.children.length === 0)) return extra
  return { op: 'and', children: [own, extra] }
}

/** 위젯 머리의 힌트 — 빠진 속성 이름이 없으면 null. */
export function widgetHint(translated: Pick<Translated, 'rules' | 'missing'>): string | null {
  if (translated.missing.length === 0) return null
  const names = translated.missing.map((name) => `'${name}'`).join(' · ')
  return translated.rules === 0 ? `${names} 속성이 없어 필터가 걸리지 않습니다` : `${names} 조건은 걸리지 않습니다`
}

/** 패널이 받는 합친 컬럼 — `propertyId` 는 열쇠 · 옵션의 `id` 는 이름. */
export type MergedColumn = {
  readonly propertyId: string
  readonly name: string
  readonly type: DashboardFilterType
  readonly options: readonly SelectOption[]
  readonly numberFormat?: NumberFormat
  /** 이 속성을 가진 위젯 수. */
  readonly widgets: number
}

/** 위젯들의 속성을 (이름 · 타입)으로 합친다. 같은 이름에 타입이 다르면 둘이고 이름 뒤에 타입을 적는다. */
export function mergeDashboardColumns(widgets: readonly (readonly DashboardProperty[])[]): MergedColumn[] {
  const merged = new Map<string, MergedColumn & { options: SelectOption[] }>()
  for (const properties of widgets) {
    const seen = new Set<string>()
    for (const property of properties) {
      if (!isDashboardFilterType(property.type)) continue
      const key = dashboardKey(property.type, property.name)
      let column = merged.get(key)
      if (column === undefined) {
        column = {
          propertyId: key,
          name: normalize(property.name),
          type: property.type,
          options: [],
          widgets: 0,
          ...(property.numberFormat === undefined ? {} : { numberFormat: property.numberFormat }),
        }
        merged.set(key, column)
      }
      if (seen.has(key)) continue
      seen.add(key)
      merged.set(key, (column = { ...column, widgets: column.widgets + 1 }))
      for (const option of property.options) {
        const name = normalize(option.name)
        if (!column.options.some((o) => o.id === name)) column.options.push({ ...option, id: name, name })
      }
    }
  }
  const columns = [...merged.values()]
  return columns.map((column) =>
    columns.some((other) => other !== column && other.name === column.name)
      ? { ...column, name: `${column.name} (${TYPE_LABEL[column.type]})` }
      : column,
  )
}

// ── 가리기 — 보는 사람의 위젯에 없는 열쇠 ──────────────────────────────

/** 가려진 규칙의 속성 자리 머리. */
export const HIDDEN_KEY_PREFIX = 'gone:'

/** 가려진 규칙을 가리키는 표시 — 부르는 쪽이 짓는다(추측해 맞춰 볼 수 없게 서버의 키로). */
export type LeafToken = (leaf: FilterLeaf) => string

/** 보는 사람에게 보여 줘도 되는 규칙인가. */
export type LeafKnown = (leaf: FilterLeaf) => boolean

/**
 * 보는 사람의 컬럼으로 규칙을 가린다 — 열쇠가 컬럼에 없으면 모른다. `strictOptions`(볼 수 없는 위젯이 있다)면 컬럼에 없는 옵션 이름을 든
 * 규칙도 모른다(볼 수 없는 표의 옵션 이름일 수 있다).
 */
export function knownBy(columns: readonly MergedColumn[], strictOptions: boolean): LeafKnown {
  const byKey = new Map(columns.map((column) => [column.propertyId, column]))
  return (leaf) => {
    const column = byKey.get(leaf.property_id)
    if (column === undefined) return false
    if (!strictOptions || !takesOptionName(column.type, leaf.operator) || typeof leaf.value !== 'string') return true
    const wanted = normalize(leaf.value)
    return column.options.some((option) => option.id === wanted)
  }
}

/**
 * 모르는 규칙을 속성 이름 · 값이 없는 표시로 바꾼다 — 볼 수 없는 표의 속성 이름이 응답에 실리지 않고, 화면은 "지워진 속성" 으로 보이며 지울 수
 * 있다. 저장할 때 `unmaskRules` 가 표시를 원래 규칙으로 돌린다.
 */
export function maskUnknownRules(filter: FilterNode | null, known: LeafKnown, token: LeafToken): FilterNode | null {
  if (filter === null) return null
  return mapLeaves(filter, (leaf) => (known(leaf) ? leaf : { property_id: `${HIDDEN_KEY_PREFIX}${token(leaf)}`, operator: 'is_not_empty' }))
}

/** 화면이 보낸 필터(검증 전)의 표시를 저장돼 있던 규칙으로 돌린다. 짝이 없는 표시는 뺀다. */
export function unmaskRules(input: unknown, stored: FilterNode | null, known: LeafKnown, token: LeafToken): unknown {
  const hidden = new Map(
    leavesOf(stored)
      .filter((leaf) => !known(leaf))
      .map((leaf) => [`${HIDDEN_KEY_PREFIX}${token(leaf)}`, leaf]),
  )
  const walk = (node: unknown, depth: number): unknown => {
    // 지나치게 깊은 것은 그대로 둔다 — 검증이 거부한다
    if (typeof node !== 'object' || node === null || Array.isArray(node) || depth > 10) return node
    const obj = node as { op?: unknown; children?: unknown; property_id?: unknown }
    if ('op' in obj) {
      if (!Array.isArray(obj.children)) return node
      return { ...obj, children: obj.children.map((child) => walk(child, depth + 1)).filter((child) => child !== undefined) }
    }
    if (typeof obj.property_id === 'string' && obj.property_id.startsWith(HIDDEN_KEY_PREFIX)) return hidden.get(obj.property_id)
    return node
  }
  return walk(input, 1) ?? { op: 'and', children: [] }
}

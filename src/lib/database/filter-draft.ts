/**
 * 필터 · 정렬 패널의 초안 — W8-b (F-04-09 · F-04-10 의 UI 몫)
 *
 * 정본: 04-database-views.md F-04-09 · F-04-10 / 03-database-core.md F-03-17
 *       마스터 문서 §5.2 W8-b: *"단일 레벨 AND 필터, 다중 정렬"*
 *
 * 저장 모양(`FilterNode` 트리 · `SortKey[]`)과 패널이 다루는 모양(규칙의 평평한
 * 목록) 사이를 오간다. DOM 을 모른다 — 규칙 전부가 `node --test` 로 돈다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 패널은 필터 트리를 그대로 편집한다 — FG-1 (그리고 · 또는 · 필터 그룹)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 저장 모양이 트리(`FilterGroup { op, children }`)이므로 초안도 트리다 — 그룹(`op` +
 * 항목 목록)이고 항목은 규칙 또는 하위 그룹이다. **어떤 저장 트리든 그대로 읽고 그대로
 * 돌려준다**(OR 도 중첩도 뜻이 바뀌지 않는다). 편집할 수 없는 것은 쓰기 검증을 못 넘는
 * 트리뿐이다 — 그룹 깊이가 `MAX_FILTER_DEPTH`(루트 그룹이 layer 1 · 그룹만 센다 · C-15)를
 * 넘거나 한 그룹의 항목이 `MAX_FILTER_GROUP_ITEMS` 를 넘는 것(읽기 경로는 검증이 없어
 * 그런 트리가 이미 저장돼 있을 수 있다). 그것은 지우기만 허용한다.
 *
 * 저장할 트리로 바꿀 때: 덜 찬 규칙 · 빈 그룹은 뺀다. 항목이 하나뿐인 하위 그룹은 그대로
 * 둔다(사용자가 만든 모양을 바꾸지 않는다). 루트가 비면 "필터 없음"(`null`).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 덜 찬 규칙은 보내지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 속성만 고르고 값을 아직 안 넣은 규칙은 서버가 거부한다(`validateFilter`: "값이
 * 필요합니다"). 패널에는 남기되 저장할 트리에서는 뺀다 — 타이핑 중인 규칙 하나
 * 때문에 나머지 규칙까지 저장되지 않으면 안 된다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 지워진 속성을 가리키는 규칙 · 정렬은 저장 전에 뺀다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 읽기 경로(컴파일러)는 그런 규칙을 **조용히 무시**한다(F-03-17: 0건으로 만들면 데이터
 * 소실로 오인된다). 쓰기 경로는 거부한다(없는 속성으로 규칙을 새로 만들 이유가 없다).
 * 패널이 그대로 다시 보내면 **다른 규칙을 고친 저장까지 거부된다.** F-04-10: *"정렬
 * 프로퍼티 삭제 → 해당 sort 엔트리 제거."*
 */

import {
  MAX_FILTER_DEPTH,
  MAX_FILTER_GROUP_ITEMS,
  MAX_SORT_KEYS,
  isGroup,
  isMeNode,
  isStatusGroupOperator,
  type FilterGroup,
  type FilterLeaf,
  type FilterNode,
  type FilterableType,
  type SortKey,
} from './filter.ts'
import { LEFT_USER, formatDate } from './cell-format.ts'
import { formatNumber, type NumberFormat } from './number-format.ts'
import { formatDateAs, type DateFormat, type TimeFormat } from './date-format.ts'
import type { OperatorCatalogEntry } from './operator-catalog.ts'
import { STATUS_GROUP_LABEL, isStatusGroupKind, type SelectOption } from './property-types.ts'

export type FilterRule = FilterLeaf

/** 패널이 규칙과 칩을 그릴 때 알아야 하는 컬럼 모양. */
export type RuleColumn = {
  readonly propertyId: string
  readonly name: string
  readonly type: FilterableType
  readonly options: readonly SelectOption[]
  /** 숫자 속성의 표시 형식(NF-1) — 칩의 값 · 퍼센트의 입력칸. */
  readonly numberFormat?: NumberFormat
  /** 그 뷰의 날짜 표시 형식(DF-2) — 칩의 날짜 값. */
  readonly dateFormat?: DateFormat
  readonly timeFormat?: TimeFormat
}

// ── 초안 트리 (FG-1) ──────────────────────────────────────────────────

/** 초안의 규칙 한 줄. `key` 는 화면의 안정 키다(인덱스를 키로 쓰면 지울 때 값 입력칸의 초안이 옆 줄로 옮겨 간다). */
export type DraftRule = { readonly key: number; readonly rule: FilterRule }
/** 초안의 그룹 — `op` 는 이 그룹의 모든 항목을 묶는다(노션처럼 그룹 하나에 "그리고" 와 "또는" 이 섞이지 않는다). */
export type DraftGroup = { readonly key: number; readonly op: FilterGroup['op']; readonly items: readonly DraftItem[] }
export type DraftItem = DraftRule | DraftGroup

export function isDraftGroup(item: DraftItem): item is DraftGroup {
  return 'items' in item
}

let draftSeq = 0
const nextKey = (): number => (draftSeq += 1)

export const draftRule = (rule: FilterRule): DraftRule => ({ key: nextKey(), rule })
export const draftGroup = (op: FilterGroup['op'] = 'and', items: readonly DraftItem[] = []): DraftGroup => ({ key: nextKey(), op, items })

export type ReadDraft =
  | { readonly editable: true; readonly root: DraftGroup }
  | { readonly editable: false }

/** 저장 트리의 층수 — **그룹만** 센다(루트 그룹 = 1 · 규칙은 층이 아니다 · 결정표 13 · 04 630행 · `validateFilter` 와 같다). */
function treeDepth(node: FilterNode): number {
  return isGroup(node) ? 1 + node.children.reduce((max, child) => Math.max(max, treeDepth(child)), 0) : 0
}

function hasOversizedGroup(node: FilterNode): boolean {
  return isGroup(node) && (node.children.length > MAX_FILTER_GROUP_ITEMS || node.children.some(hasOversizedGroup))
}

function draftOf(node: FilterNode): DraftItem {
  return isGroup(node) ? draftGroup(node.op, node.children.map(draftOf)) : draftRule(node)
}

/**
 * 저장된 필터를 초안 트리로 읽는다. 없으면 빈 AND 그룹 · 규칙 하나뿐이면 그 규칙을 든 AND 그룹이다(저장은 그룹 모양으로 돌아간다).
 * 쓰기 검증을 못 넘는 트리(깊이 · 항목 상한 — 머리말)만 편집 불가다.
 */
export function readDraft(filter: FilterNode | null): ReadDraft {
  if (filter === null) return { editable: true, root: draftGroup('and') }
  if (treeDepth(filter) > MAX_FILTER_DEPTH || hasOversizedGroup(filter)) return { editable: false }
  return { editable: true, root: isGroup(filter) ? (draftOf(filter) as DraftGroup) : draftGroup('and', [draftRule(filter)]) }
}

/** 저장된 필터의 모든 규칙(깊이 상관없이 · 차례대로) — 칩의 수 · 사람 · 행 이름을 물을 때 쓴다. */
export function filterLeaves(filter: FilterNode | null | undefined): FilterLeaf[] {
  if (filter === null || filter === undefined) return []
  return isGroup(filter) ? filter.children.flatMap(filterLeaves) : [filter]
}

/**
 * 칩에 쓰는 줄들 — 루트가 AND 면 위의 항목마다 한 줄(평평한 AND 는 예전과 같다) · 루트가 OR(둘 이상)이면 "… 또는 …" 한 줄이다.
 * 하위 그룹은 괄호로 묶어 한 덩어리로 말한다. `leaf` 가 규칙 하나를 말로 바꾼다(`describeRule`).
 */
export function describeFilterChips(filter: FilterNode | null, leaf: (rule: FilterRule) => string): string[] {
  if (filter === null) return []
  const say = (node: FilterNode): string =>
    isGroup(node) ? `(${node.children.map(say).join(node.op === 'or' ? ' 또는 ' : ' 그리고 ')})` : leaf(node)
  if (!isGroup(filter)) return [leaf(filter)]
  if (filter.op === 'or' && filter.children.length > 1) return [filter.children.map(say).join(' 또는 ')]
  return filter.children.map(say)
}

/** 이 깊이(루트 = 1)의 그룹에 하위 그룹을 둘 수 있나 — 하위 그룹의 층(깊이 + 1)이 `MAX_FILTER_DEPTH` 안이어야 한다(규칙은 층이 아니다). */
export function canAddGroup(depth: number): boolean {
  return depth + 1 <= MAX_FILTER_DEPTH
}

const mapGroup = (root: DraftGroup, key: number, edit: (group: DraftGroup) => DraftGroup): DraftGroup =>
  root.key === key
    ? edit(root)
    : { ...root, items: root.items.map((item) => (isDraftGroup(item) ? mapGroup(item, key, edit) : item)) }

/** 그룹 `groupKey` 의 끝에 항목을 더한다. 항목 상한이면 그대로다. */
export function addItem(root: DraftGroup, groupKey: number, item: DraftItem): DraftGroup {
  return mapGroup(root, groupKey, (g) => (g.items.length >= MAX_FILTER_GROUP_ITEMS ? g : { ...g, items: [...g.items, item] }))
}

/** 그룹 `groupKey`(깊이 `depth`)에 빈 하위 그룹을 더한다. 깊이 상한이면 그대로다. */
export function addSubGroup(root: DraftGroup, groupKey: number, depth: number): DraftGroup {
  return canAddGroup(depth) ? addItem(root, groupKey, draftGroup('and')) : root
}

/** 그룹의 `and`/`or` 를 바꾼다 — 그 그룹 전체의 `op` 가 바뀐다. */
export function setGroupOp(root: DraftGroup, groupKey: number, op: FilterGroup['op']): DraftGroup {
  return mapGroup(root, groupKey, (g) => (g.op === op ? g : { ...g, op }))
}

/** 규칙(또는 그룹) 하나를 뺀다 — 루트는 못 뺀다. */
export function removeItem(root: DraftGroup, key: number): DraftGroup {
  return {
    ...root,
    items: root.items.filter((item) => item.key !== key).map((item) => (isDraftGroup(item) ? removeItem(item, key) : item)),
  }
}

/** 규칙 하나의 내용을 바꾼다(키는 그대로). */
export function replaceRule(root: DraftGroup, key: number, rule: FilterRule): DraftGroup {
  return {
    ...root,
    items: root.items.map((item) =>
      isDraftGroup(item) ? replaceRule(item, key, rule) : item.key === key ? { key, rule } : item,
    ),
  }
}

export function operatorsOf(
  catalog: readonly OperatorCatalogEntry[],
  type: FilterableType,
): OperatorCatalogEntry[] {
  return catalog.filter((entry) => entry.propertyType === type)
}

function entryOf(
  catalog: readonly OperatorCatalogEntry[],
  type: FilterableType,
  operator: string,
): OperatorCatalogEntry | undefined {
  return catalog.find((entry) => entry.propertyType === type && entry.operator === operator)
}

/** 저장해도 되는 규칙인가 — 속성이 살아 있고, 그 타입의 연산자이고, 값이 필요하면 값이 있다. */
export function isComplete(
  rule: FilterRule,
  type: FilterableType | undefined,
  catalog: readonly OperatorCatalogEntry[],
): boolean {
  if (type === undefined) return false
  const entry = entryOf(catalog, type, rule.operator)
  if (entry === undefined) return false
  if (entry.arity === 0) return true
  return rule.value !== undefined && rule.value !== null && rule.value !== ''
}

/**
 * 규칙 목록 → 저장할 필터. 덜 찬 규칙과 지워진 속성의 규칙을 뺀다(머리말).
 *
 * @param types 살아 있는 속성의 `id → type`. 여기 없는 속성은 지워진 것이다.
 * @returns 남는 규칙이 없으면 `null` — "필터 없음"으로 저장한다.
 */
export function toFilter(
  rules: readonly FilterRule[],
  types: ReadonlyMap<string, FilterableType>,
  catalog: readonly OperatorCatalogEntry[],
): FilterNode | null {
  return toFilterTree(draftGroup('and', rules.map(draftRule)), types, catalog)
}

/** 규칙 하나 → 저장할 규칙. 덜 찬 · 지워진 속성이면 `null`. */
function leafOf(
  rule: FilterRule,
  types: ReadonlyMap<string, FilterableType>,
  catalog: readonly OperatorCatalogEntry[],
): FilterLeaf | null {
  const type = types.get(rule.property_id)
  if (!isComplete(rule, type, catalog)) return null
  // 값이 필요 없는 연산자(`is_empty`)에는 값을 싣지 않는다. 연산자를 바꾸기 전의
  // 값이 남아 있으면 저장된 AST 가 뜻과 다른 것을 들고 있게 된다.
  const arity = entryOf(catalog, type as FilterableType, rule.operator)?.arity
  return arity === 0
    ? { property_id: rule.property_id, operator: rule.operator }
    : { property_id: rule.property_id, operator: rule.operator, value: rule.value }
}

/**
 * 초안 트리 → 저장할 필터(FG-1). 덜 찬 규칙 · 지워진 속성의 규칙 · 비는 그룹을 뺀다(머리말). 항목이 하나뿐인 하위 그룹은 그대로 둔다.
 * 규칙을 하나도 못 건지면 `null`. 깊이는 `MAX_FILTER_DEPTH` 를 넘지 않는다 — 규칙을 가질 수 없는 깊이의 그룹은 빠진다(패널이 그런
 * 그룹을 만들지 않으므로 방어다).
 */
export function toFilterTree(
  root: DraftGroup,
  types: ReadonlyMap<string, FilterableType>,
  catalog: readonly OperatorCatalogEntry[],
): FilterGroup | null {
  const build = (group: DraftGroup, depth: number): FilterGroup | null => {
    const children: FilterNode[] = []
    for (const item of group.items) {
      if (isDraftGroup(item)) {
        if (!canAddGroup(depth)) continue
        const sub = build(item, depth + 1)
        if (sub !== null) children.push(sub)
      } else {
        const leaf = leafOf(item.rule, types, catalog)
        if (leaf !== null) children.push(leaf)
      }
    }
    return children.length === 0 ? null : { op: group.op, children }
  }
  return build(root, 1)
}

/**
 * 속성을 새로 고른 규칙. 연산자는 그 타입의 첫 연산자, 값은 비운다.
 *
 * 이전 값을 끌고 가지 않는다 — 숫자 규칙의 값이 옵션 id 로 남는 식의 뒤섞임이 생긴다.
 * 체크박스만 `true` 로 시작한다: 값의 선택지가 둘뿐이라 비워 두면 "완성되지 않은
 * 규칙"이 되어 아무 일도 안 일어나는 것처럼 보인다.
 */
export function ruleFor(
  propertyId: string,
  type: FilterableType,
  catalog: readonly OperatorCatalogEntry[],
): FilterRule {
  const first = operatorsOf(catalog, type)[0]
  return {
    property_id: propertyId,
    operator: first?.operator ?? '',
    ...(type === 'checkbox' ? { value: true } : type === 'verification' ? { value: 'verified' } : {}),
  }
}

/** 연산자를 바꾼다. 값이 필요 없는 연산자면 값을 버린다. */
export function withOperator(
  rule: FilterRule,
  operator: string,
  type: FilterableType,
  catalog: readonly OperatorCatalogEntry[],
): FilterRule {
  const entry = entryOf(catalog, type, operator)
  if (entry?.arity === 0) return { property_id: rule.property_id, operator }
  // status 의 옵션 ↔ 그룹(10n-23) — 값의 종류가 바뀌면 버린다(옵션 id 가 그룹 자리에 남으면 저장이 거부된다)
  if (type === 'status' && isStatusGroupOperator(rule.operator) !== isStatusGroupOperator(operator)) {
    return { property_id: rule.property_id, operator }
  }
  return { ...rule, operator }
}

/** 사람 id → 이름(활동 중인 사람만 — 없으면 떠난 사람이다 · 6g-2b). */
export type PeopleNameMap = Readonly<Record<string, string>>

/**
 * 행 id → 제목(10n-45 · 정본 [보강 10n-45] ②) — `loadRelationLabels` 의 답 그대로: 문자열은 볼 수 있는 행(빈 문자열은 제목 없음) ·
 * `null` 은 살아 있지만 볼 수 없는 행 · 키가 없으면 휴지통이거나 없는 행.
 */
export type RowTitleMap = Readonly<Record<string, string | null>>

/** relation 필터 값(행 id)의 이름 — 칩과 값 고르개의 단추가 같은 말을 쓴다. 지워진 행의 규칙도 남는다(지운 옵션과 같은 태도 · F-03-17). */
export function rowTitleLabel(id: unknown, titles: RowTitleMap): string {
  if (typeof id !== 'string' || !Object.hasOwn(titles, id)) return '지워진 행'
  const title = titles[id]
  return title === null || title === undefined ? '볼 수 없는 행' : title === '' ? '제목 없음' : title
}

/**
 * 칩에 쓰는 한 줄 요약. `상태 · 같음 · 진행 중`. 사람 값은 이름으로(`names` — 없으면 "떠난 사용자" · 정본 §3.5 [보강] 사람 속성 ⑩).
 * relation 의 값은 행의 제목으로(`titles` · 10n-45).
 */
export function describeRule(
  rule: FilterRule,
  column: RuleColumn | undefined,
  catalog: readonly OperatorCatalogEntry[],
  names: PeopleNameMap = {},
  titles: RowTitleMap = {},
): string {
  // F-03-17: 지워진 속성의 규칙은 "비활성 표시하고 무시". 조용히 사라지게 두지 않는다.
  if (column === undefined) return '지워진 속성 (무시됨)'
  const entry = entryOf(catalog, column.type, rule.operator)
  const op = entry?.label ?? rule.operator
  if (entry?.arity === 0) return `${column.name} · ${op}`
  if (rule.value === undefined || rule.value === null || rule.value === '') return `${column.name} · ${op} · …`
  if (column.type === 'relation') return `${column.name} · ${op} · ${rowTitleLabel(rule.value, titles)}`
  return `${column.name} · ${op} · ${valueLabel(rule.value, rule.operator, column, names)}`
}

function valueLabel(value: unknown, operator: string, column: RuleColumn, names: PeopleNameMap): string {
  // status 의 그룹 단위(10n-23) — 값은 그룹이다
  if (column.type === 'status' && isStatusGroupOperator(operator)) return isStatusGroupKind(value) ? STATUS_GROUP_LABEL[value] : String(value)
  switch (column.type) {
    case 'select':
    case 'multi_select':
    case 'status':
      // F-03-17: *"필터가 참조하던 select 옵션 삭제 → 규칙은 남고 매칭 0건. UI 에 '삭제된 옵션' 배지."*
      return column.options.find((o) => o.id === value)?.name ?? '지워진 옵션'
    case 'checkbox':
      return value === true || value === 'true' ? '체크됨' : '체크 안 됨'
    case 'verification':
      return value === 'verified' ? '검증됨' : value === 'expired' ? '만료' : value === 'unverified' ? '검증 안 됨' : String(value)
    case 'date':
    case 'created_time':
    case 'last_edited_time':
      // 뷰가 고른 날짜 형식(DF-2). 상대 표기는 `short` 로 — 칩에는 상대 필터("오늘")가 따로 있어, 붙박은 날을 "오늘" 이라 적으면 내일 다른 뜻이 된다
      return typeof value !== 'string'
        ? String(value)
        : column.dateFormat === undefined && column.timeFormat === undefined
          ? formatDate({ start: value })
          : formatDateAs({ start: value }, { date: column.dateFormat === 'relative' ? 'short' : column.dateFormat, time: column.timeFormat })
    case 'people':
    case 'created_by':
    case 'last_edited_by':
      // "나"(6g-2c) — 보는 사람마다 다르다
      if (isMeNode(value)) return '나'
      // 떠난 사람의 규칙은 남는다 — 그 사람이 든 행만 맞는다(지운 옵션과 같은 태도)
      return typeof value === 'string' && Object.hasOwn(names, value) ? names[value]! : LEFT_USER
    default:
      return column.type === 'number' && typeof value === 'number' ? formatNumber(value, column.numberFormat) : String(value)
  }
}

/** 사람 값을 받는 필터 타입 — 사람 + 만든 · 마지막 편집 사람(PT-3). */
function isPeopleFilterType(type: FilterableType | undefined): boolean {
  return type === 'people' || type === 'created_by' || type === 'last_edited_by'
}

/** 필터 규칙들에 든 사람 id — 사람 속성의 값이 있는 규칙만(칩 · 패널이 이름을 물을 것). */
export function filterPeopleIds(rules: readonly FilterRule[], types: ReadonlyMap<string, FilterableType>): string[] {
  const ids = rules.flatMap((rule) =>
    isPeopleFilterType(types.get(rule.property_id)) && typeof rule.value === 'string' && rule.value !== '' ? [rule.value] : [],
  )
  return [...new Set(ids)]
}

/** 필터 규칙들에 든 행 id — relation 속성의 값이 있는 규칙만(칩 · 패널이 제목을 물을 것 · 10n-45). */
export function filterRowIds(rules: readonly FilterRule[], types: ReadonlyMap<string, FilterableType>): string[] {
  const ids = rules.flatMap((rule) =>
    types.get(rule.property_id) === 'relation' && typeof rule.value === 'string' && rule.value !== '' ? [rule.value] : [],
  )
  return [...new Set(ids)]
}

// ── 정렬 ──────────────────────────────────────────────────────────────

/** 지워진 속성을 가리키는 정렬 키를 뺀다(머리말 · F-04-10). */
export function liveSorts(sorts: readonly SortKey[], types: ReadonlyMap<string, FilterableType>): SortKey[] {
  return sorts.filter((sort) => types.has(sort.property_id))
}

/**
 * 정렬 키를 더한다. 이미 있으면 그대로, 상한(`MAX_SORT_KEYS`)이면 그대로다.
 *
 * 같은 속성을 두 번 넣지 않는다 — 두 번째 키는 아무 일도 하지 않고, 서버도 거부한다
 * (`validateSorts`: "이미 정렬 키로 쓰였습니다").
 */
export function addSort(sorts: readonly SortKey[], propertyId: string): SortKey[] {
  if (sorts.length >= MAX_SORT_KEYS || sorts.some((s) => s.property_id === propertyId)) return [...sorts]
  return [...sorts, { property_id: propertyId, direction: 'asc' }]
}

/** 우선순위를 한 칸 옮긴다. 배열의 순서가 곧 우선순위다(F-04-10). */
export function moveSort(sorts: readonly SortKey[], index: number, delta: -1 | 1): SortKey[] {
  const target = index + delta
  if (index < 0 || index >= sorts.length || target < 0 || target >= sorts.length) return [...sorts]
  const next = [...sorts]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

// `sortFirst`(머리 메뉴의 "오름차순/내림차순") 는 표가 처음 화면에서 쓰므로 가벼운 파일로 떼었다(BD-5) — 여기서 다시 내보낸다.
export { sortFirst } from './sort-first.ts'

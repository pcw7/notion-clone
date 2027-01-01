/**
 * 필터 · 정렬 컴파일러 — W8-b (F-03-17 · F-04-09 · F-04-10)
 *
 * 정본: 00-canonical-data-model.md §3.6 (`view.filter` 는 FilterNode 트리) ·
 *       §3.5 DB 상수(`MAX_FILTER_DEPTH=3`, `MAX_FILTER_GROUP_ITEMS=100`) · 판결 C-15
 *       03-database-core.md F-03-17 (연산자 전수표 · 컴파일 규칙)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 사용자 입력이 SQL 문법에 닿지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-03-17: *"`filter_ast` 는 사용자 입력이다. **절대 문자열 연결로 SQL 을 만들지
 * 말고** 파라미터 바인딩 + 화이트리스트 연산자 매핑으로만 컴파일하라."*
 *
 * 이 파일이 SQL 문자열에 끼워 넣는 것은 **두 종류뿐**이다:
 *   ① `OPERATORS` 맵의 리터럴 조각 (이 파일에 적힌 상수)
 *   ② `$1`, `$2` … 플레이스홀더 번호
 *
 * `property_id` 도, 값도, 연산자 이름도 **문자열로 들어가지 않는다.** property_id
 * 는 nanoid 라 안전해 보이지만 예외를 하나 두면 그 예외가 기준이 된다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 카탈로그는 DB 에, SQL 은 여기에 — 둘의 일치는 테스트가 강제한다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 마이그레이션 0015 의 `filter_operator` 표는 `(타입, 연산자)` 쌍과 UI 메타데이터를
 * 담고 **SQL 을 담지 않는다**(그 머리말에 근거가 있다). SQL 조각은 아래
 * `OPERATORS` 맵이고, 두 곳이 어긋나지 않게 하는 것은 `filter.db.test.ts` 다 —
 * `level_capability`(DB) ↔ `levels.ts`(TS) 를 `levels.db.test.ts` 가 맞추는 것과
 * 같은 패턴이고 이 저장소에 선례가 있다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * EAV 에서 "같지 않음"은 NOT EXISTS 다 — 이게 이 파일의 가장 미묘한 지점
 * ──────────────────────────────────────────────────────────────────────
 *
 * 셀이 **없는** 행은 `does_not_equal 5` 에 걸려야 한다(빈 칸은 5가 아니다).
 * `EXISTS(… <> 5)` 로 쓰면 셀이 없는 행이 **빠진다** — 사용자는 "분명히 5가
 * 아닌데 안 나오는" 행을 보게 된다.
 *
 * 그래서 부정 연산자(`does_not_*`)는 전부 `NOT EXISTS(… 긍정 조건 …)` 로 컴파일한다.
 * 테스트가 "셀이 없는 행이 걸리는가"를 명시적으로 확인한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 수식은 `derived_value` 의 사이드카를 본다 (2j-2 · 정본 D1)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 수식의 값은 칸이 아니다 — 캐시(`derived_value`)에 칸과 같은 다섯 축의 사이드카로 있다(정본 [보강] `derived_value` ①). 타입 맵은 수식을
 * `formula:<결과 타입>` 으로 싣고(`readPropertyTypes`), 여기서 그것을 **결과 타입의 칸 타입**으로 풀어(수 → 숫자 · 글 → 텍스트 · 참거짓 →
 * 체크박스 · 날짜 → 날짜 — `filterTypeOf`) 그 연산자를 쓰되 표만 `derived_value` 로 바꾼다. 표 이름도 이 파일의 상수다. 캐시를 채우는 것은
 * 부르는 쪽의 일이다 — 거르기 직전에 `refreshDerivedValues`(읽기는 READ ONLY 다).
 */

import {
  AUTO_META_COLUMN,
  AUTO_META_TYPES,
  MVP_PROPERTY_TYPES,
  isAutoMetaPersonType,
  isAutoMetaTimeType,
  isAutoMetaType,
  isMvpPropertyType,
  isStatusGroupKind,
  type AutoMetaType,
  type MvpPropertyType,
} from './property-types.ts'
import type { ValidationIssue } from '../contracts/rich-text.ts'
import { todayIn } from './date-group.ts'
import { relativeRange, type RelativeDateOperator } from './relative-date.ts'

/**
 * 거를 수 있는 타입 — 셀 타입 + 고유 ID(2a-1) + relation(10n-44).
 *
 * 고유 ID 는 셀이 아니지만 값이 **행에 저장돼 있다**(`page.unique_seq`) — 사이드카 대신 그 열을 바로 본다(아래
 * `UNIQUE_ID_COLUMN`). relation 은 칸이 아니라 엣지다 — 사이드카 대신 `relation_edge` 를 본다(비어 있음 · 비어 있지 않음 · 정본 [보강]
 * `relation_edge` — [보강 10n-44]). relation 으로는 **정렬하지 않는다**(값이 집합이다 — `validateSorts` 가 거부하고 `compileSorts` 가 건너뛴다).
 * rollup 은 여기 없다: 저장된 값이 없다(정본 D1).
 */
export type FilterableType = MvpPropertyType | AutoMetaType | 'unique_id' | 'relation' | 'verification'

/** 시험용 — 거를 수 있는 타입 전부. 검사가 이 목록으로 연산자 카탈로그와 DB 가 어긋나지 않는지 본다. */
export const FILTERABLE_TYPES: readonly FilterableType[] = [...MVP_PROPERTY_TYPES, ...AUTO_META_TYPES, 'unique_id', 'relation', 'verification']

/** 수식의 결과 타입 → 거를 때 쓰는 칸 타입(2j-2). 연산자 · 축 · 캐스트가 그 칸 타입의 것이다. */
const FORMULA_FILTER_TYPE: Readonly<Record<string, FilterableType>> = Object.freeze({
  number: 'number',
  text: 'rich_text',
  boolean: 'checkbox',
  date: 'date',
})

/** 수식의 결과 타입으로 거를 때의 칸 타입 — 서버(`filterTypeOf`)와 화면(`filterColumnOf` · 2j-3)이 같은 표를 본다. 모르는 타입이면 null. */
export function formulaFilterType(resultType: string): FilterableType | null {
  return FORMULA_FILTER_TYPE[resultType] ?? null
}

/** 타입 맵에 수식을 싣는 모양 — `formula:<결과 타입>`(`readPropertyTypes`). */
export function formulaTypeKey(resultType: string): string {
  return `formula:${resultType}`
}

/** 거를 때 값을 읽는 표 — 칸(`page_property_value`) 또는 수식 캐시(`derived_value`). 이 파일의 상수만 SQL 에 들어간다. */
const SOURCE_TABLE = Object.freeze({ cell: 'page_property_value', derived: 'derived_value' })

/**
 * 타입 맵의 값 → 거를 수 있다면 그 칸 타입과 값을 읽는 표. 셀 타입 · 고유 ID 는 그대로, 수식은 결과 타입의 칸 타입과 캐시. 아니면 null
 * (relation · rollup · 결과 타입을 모르는 수식 — 걸러지지 않고 건너뛴다).
 */
export function filterTypeOf(rawType: string | undefined): { readonly type: FilterableType; readonly table: keyof typeof SOURCE_TABLE } | null {
  if (rawType === undefined) return null
  if (isFilterableType(rawType)) return { type: rawType, table: 'cell' }
  if (rawType.startsWith('formula:')) {
    const type = formulaFilterType(rawType.slice('formula:'.length))
    return type === null ? null : { type, table: 'derived' }
  }
  return null
}

/** 필터 · 정렬이 읽는 속성 id(중복 없이) — 거르기 전에 수식 캐시를 채울 대상을 고른다(2j-2). */
export function propertyIdsIn(filter: FilterNode | null | undefined, sorts: readonly SortKey[] = []): string[] {
  const ids = new Set<string>()
  const walk = (node: FilterNode) => {
    if (isGroup(node)) node.children.forEach(walk)
    else if (typeof node.property_id === 'string') ids.add(node.property_id)
  }
  if (filter !== null && filter !== undefined) walk(filter)
  for (const s of sorts) ids.add(s.property_id)
  return [...ids]
}

/**
 * 행 자신의 시각(API-4 · 09 F-09-16 — 노션의 `timestamp` 필터 · 정렬) — 그 타입의 속성이 없어도 만든 · 고친 시각으로 거르고 정렬한다.
 * 타입 맵에 이 열쇠를 자동 메타 시각으로 얹으면(`withRowTimestamps`) 컴파일러가 속성과 같은 길로 block 의 열을 본다(자동 메타는 속성 id 를
 * 묶지 않는다). 속성 id(nanoid 21자 · 정본 C-4)와 겹칠 수 없는 모양이다.
 */
export const ROW_TIMESTAMP_KEYS = Object.freeze({ created_time: '@created_time', last_edited_time: '@last_edited_time' } as const)

/** 타입 맵에 행 자신의 시각 열쇠를 더한다 — 행 질의(`queryRows`)가 쓴다. 뷰의 저장 경로(`validateFilter`)는 이 열쇠를 모른다. */
export function withRowTimestamps(types: PropertyTypes): PropertyTypes {
  const out = new Map(types)
  out.set(ROW_TIMESTAMP_KEYS.created_time, 'created_time')
  out.set(ROW_TIMESTAMP_KEYS.last_edited_time, 'last_edited_time')
  return out
}

export function isFilterableType(t: unknown): t is FilterableType {
  return isMvpPropertyType(t) || isAutoMetaType(t) || t === 'unique_id' || t === 'relation' || t === 'verification'
}

/**
 * 자동 메타(PT-3)가 읽는 값 — 칸이 없다. 그 행 페이지 블록의 열을 상관 서브쿼리로 읽는다(`block b` 별칭에 기대지 않는다 — 바깥 질의가
 * `page p` 만 갖는 곳도 있다). 열 이름은 화이트리스트(`AUTO_META_COLUMN`)에서만 온다.
 */
function autoMetaValue(type: AutoMetaType): string {
  return `(SELECT fb.${AUTO_META_COLUMN[type]} FROM block fb WHERE fb.id = p.id)`
}

/** 고유 ID 가 보는 열과 캐스트. `::numeric` 인 이유: 숫자 축과 같은 바인딩(`Number(value)`)이 NaN · 소수를 주어도 질의가 죽지 않는다. */
const UNIQUE_ID_COLUMN = 'p.unique_seq'
const UNIQUE_ID_CAST = '::numeric'

/** 정본 §3.5 DB 상수. 루트 그룹을 layer 1 로 세고 **그룹만** 센다 <C-15 · 결정표 13>(규칙은 층이 아니다). */
export const MAX_FILTER_DEPTH = 3
export const MAX_FILTER_GROUP_ITEMS = 100
/** F-04-10 다중 정렬. 상한이 없으면 정렬 키마다 상관 서브쿼리가 붙는다. */
export const MAX_SORT_KEYS = 3

// ── AST 계약 ──────────────────────────────────────────────────────────

export type FilterLeaf = {
  readonly property_id: string
  readonly operator: string
  /** `is_empty` · `is_not_empty` 는 값이 없다(카탈로그의 `arity = 0`). */
  readonly value?: unknown
}

export type FilterGroup = {
  readonly op: 'and' | 'or'
  readonly children: readonly FilterNode[]
}

export type FilterNode = FilterGroup | FilterLeaf

export function isGroup(node: FilterNode): node is FilterGroup {
  return 'op' in node
}

// ── 평가 컨텍스트 (6g-2c · R-1 · 정본 VW1 · §3.5 [보강] 사람 속성 ⑪ · [보강 R-1]) ────────────

/**
 * 필터를 SQL 로 바꿀 때 묶는 것 — "나" 와 "오늘"(`current_page` 는 같은 자리에 선다 · 16 R3). **컴파일러는 이것을 반드시 받는다** —
 * 빠뜨린 길은 타입이 막는다. `me` 는 세션이 있으면 그 사람, 없으면(공개 화면 — 익명) `null`. `today` 는 보는 사람의 오늘(`YYYY-MM-DD` —
 * 시간대 쿠키 · `readViewerToday`) · 보는 사람이 없으면 UTC 의 오늘 — 상대 날짜 규칙(R-1)이 여기서 범위를 편다.
 */
export type FilterContext = {
  readonly me: string | null
  readonly today: string
  /** 보는 사람의 주 시작(LR-1 — "이번 주" 필터) — 없으면 월요일(지금까지의 규칙). */
  readonly weekStart?: 'monday' | 'sunday'
  /** 검증의 만료를 가르는 "지금"(VF-2b) — 없으면 컴파일할 때의 시각. 테스트가 고정한다. */
  readonly now?: Date
  /**
   * "이 뷰가 놓인 행"(LT-1 · 16 R3) — 관련 데이터베이스 탭의 뷰를 어느 행 페이지에서 읽는가. **없으면 `current_page` 조건은 아무것도 맞지 않는다**
   * (닫힌 쪽 — 모든 행을 보여 주지 않는다). 탭 뷰의 질의만 준다(`layout-tab.ts`).
   */
  readonly currentPage?: string | null
}

/** 보는 사람이 없는 길(공개 화면 · 자동화의 조건) — "나" 는 아무도 아니고 오늘은 UTC 의 것이다(보는 사람마다 달라지지 않는다). */
export function noViewer(today: string = todayIn('UTC')): FilterContext {
  return { me: null, today }
}

/** 사람 값의 컨텍스트 노드 — "보는 사람". 16 R3 의 `{ "$context": "current_page" }` 와 같은 모양이다. */
export const ME_NODE = Object.freeze({ $context: 'me' }) as { readonly $context: 'me' }

export function isMeNode(value: unknown): value is typeof ME_NODE {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && (value as { $context?: unknown }).$context === 'me' &&
    Object.keys(value).length === 1
}

/**
 * "이 뷰가 놓인 행"의 컨텍스트 노드(LT-1 · 16 R3) — relation 의 포함 값 자리에만 선다. **`owner_kind='layout_tab'` 뷰의 필터에서만** 받는다
 * (`validateFilter` 의 `allowCurrentPage` — 보통 DB 뷰 · 대시보드 위젯 · 공개 API 는 거부한다). `me` 와 같은 바인딩 길이다(`FilterContext`).
 */
export const CURRENT_PAGE_NODE = Object.freeze({ $context: 'current_page' }) as { readonly $context: 'current_page' }

export function isCurrentPageNode(value: unknown): value is typeof CURRENT_PAGE_NODE {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && (value as { $context?: unknown }).$context === 'current_page' &&
    Object.keys(value).length === 1
}

/** 아무도 아닌 사람 — 칸에는 활동 중인 사람 id 만 들어가므로(사람 속성 ②) 이 id 는 어떤 칸에도 없다. */
const NOBODY = '00000000-0000-0000-0000-000000000000'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * `drop` 이 참인 규칙을 뺀다 — 타입을 바꾼 속성의 규칙은 지운다(2c-1 · 정본 [보강] 프로퍼티 타입 바꾸기 ⑤). 빈 묶음은 접고, 남는 것이 없으면
 * null(필터 없음). `removed` 는 뺀 규칙 수다 — 명령이 "필터 N개를 지웠다"고 말한다. 타입 바꾸기가 선택 ↔ 상태에서 새 타입에 없는 연산자의
 * 규칙만 뺄 때도 쓴다(10n-24).
 */
export function withoutRules(node: FilterNode | null, drop: (leaf: FilterLeaf) => boolean): { filter: FilterNode | null; removed: number } {
  if (node === null) return { filter: null, removed: 0 }
  if (!isGroup(node)) return drop(node) ? { filter: null, removed: 1 } : { filter: node, removed: 0 }
  let removed = 0
  const children: FilterNode[] = []
  for (const child of node.children) {
    const kept = withoutRules(child, drop)
    removed += kept.removed
    if (kept.filter !== null) children.push(kept.filter)
  }
  if (removed === 0) return { filter: node, removed: 0 }
  return { filter: children.length === 0 ? null : { op: node.op, children }, removed }
}

export type SortKey = {
  readonly property_id: string
  readonly direction: 'asc' | 'desc'
}

// ── 사이드카 축 ───────────────────────────────────────────────────────
//
// 타입마다 어느 사이드카 컬럼을 보는가. `property-types.ts` 의 `deriveSidecars()`
// 와 **반드시 같은 축**이어야 한다 — 파생은 num 에 쓰는데 필터는 text 를 보면
// 그 타입의 필터가 언제나 0건이다.

type Axis = 'num' | 'text' | 'date' | 'bool'

const AXIS: Readonly<Record<MvpPropertyType, Axis>> = Object.freeze({
  title: 'text',
  rich_text: 'text',
  number: 'num',
  // ★ select 의 사이드카는 **옵션 id** 다(`property-types.ts` 머리말).
  //   그래서 `equals` 는 id 비교이고 이름 비교가 아니다 — 옵션 이름을 바꿔도
  //   필터가 따라오는 이유가 그것이다.
  select: 'text',
  // status 도 옵션 id 다 — select 와 한 규칙(`property-types.ts` `OPTION_TYPES`).
  status: 'text',
  checkbox: 'bool',
  date: 'date',
  // 사람(6g-1) — 사이드카는 사람 id 를 공백으로 이은 것(정본 §3.5 [보강] 사람 속성 ③). 비었는지만 이 축으로 묻고, 포함은 값으로 묻는다
  people: 'text',
  // 다중 선택(PT-1) — 사이드카는 옵션 id 를 공백으로 이은 것. 비었는지만 이 축으로 묻고, 포함은 값으로 묻는다
  multi_select: 'text',
  // URL · 이메일 · 전화(PT-2) — 사이드카는 적힌 글 그대로. 글과 같은 연산자
  url: 'text',
  email: 'text',
  phone_number: 'text',
  // 파일과 미디어(PT-4) — 사이드카는 파일 id 를 공백으로 이은 것. 비었는지만 묻는다
  files: 'text',
  // 장소(MP-1) — 사이드카는 이름. 글과 같은 연산자이고 포함 · 포함하지 않음만 주소도 본다(`PLACE_OPERATORS`)
  place: 'text',
})

const COLUMN: Readonly<Record<Axis, string>> = Object.freeze({
  num: 'v.num_value',
  text: 'v.text_value',
  date: 'v.date_start',
  bool: 'v.bool_value',
})

/** 사이드카 컬럼의 캐스트. 바인딩된 값이 `text` 로 들어오므로 축에 맞춰 준다. */
const CAST: Readonly<Record<Axis, string>> = Object.freeze({
  num: '::numeric',
  text: '::text',
  date: '::timestamptz',
  bool: '::boolean',
})

// ── 연산자 화이트리스트 ───────────────────────────────────────────────
//
// 값은 **SQL 조각 생성기**다. `col` 은 사이드카 컬럼 이름(이 파일의 상수),
// `param` 은 `$n` 플레이스홀더(번호만). 둘 다 사용자 입력이 아니다.
//
// `negate: true` 면 `NOT EXISTS` 로 감싼다 — 셀이 없는 행이 걸려야 하기 때문이다
// (머리말 참조).

type OperatorSpec = {
  /** 값이 필요한가. 카탈로그의 `arity` 와 같아야 한다(테스트가 확인). */
  readonly arity: 0 | 1
  /** `NOT EXISTS` 로 감싸는가. */
  readonly negate?: true
  /**
   * `EXISTS` 안쪽의 추가 술어. `arity = 0` 이면 `param` 이 없다.
   *
   * ⚠ 반환 문자열에 들어갈 수 있는 것은 `col`·`param`·리터럴뿐이다.
   */
  readonly predicate: (col: string, param: string, cast: string) => string
  /**
   * 상대 날짜(R-1) — 값이 없고, 컴파일이 보는 사람의 오늘에서 편 범위를 `param` 자리에 넣는다(`$a::timestamptz AND $b::timestamptz`).
   */
  readonly relative?: true
  /**
   * 값이 LIKE 패턴에 들어간다 — 바인딩할 때 `escapeLike` 로 `%` · `_` · `\` 를 글자로 만든다. 없으면 `contains '%'` 가 모든 행에,
   * `contains '_'` 가 아무 글자 하나에 맞는다(사용자가 친 글자가 와일드카드가 된다 — 뷰 검색(2e)을 짜다 찾았다).
   */
  readonly like?: true
}

/**
 * LIKE 의 와일드카드를 글자로 만든다 — `%` · `_` · 그리고 이스케이프 문자 자신(`\`). LIKE 의 기본 이스케이프 문자가 `\` 다.
 *
 * 안 하면 `100%` 를 찾을 때 `%` 가 "아무 글자"가 되어 전부가 나오고, `_` 는 아무 한 글자와 맞는다. 값은 파라미터로
 * 바인딩하므로 주입은 아니다 — **결과가 틀리는** 문제다. 필터의 글 비교 · 관계형 후보 검색(`relation.ts`)이 같이 쓴다.
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (ch) => '\\' + ch)
}

/**
 * 글이 같은가 — 앞 400글자로 좁힌 뒤 전체를 견준다(CE-1). `ix_ppv_text` 가 `left(lower(text_value), 400)` 이라 앞의 조건이 있어야 값으로
 * 찾는다(0210 — 글 전체를 담던 인덱스는 긴 글의 저장을 거부했다). 뒤의 조건이 답을 정한다: 앞 400글자만 같은 두 글은 다르다.
 */
const sameText = (c: string, p: string): string => `(left(lower(${c}), 400) = left(lower(${p}), 400) AND lower(${c}) = lower(${p}))`

/**
 * 텍스트 축의 연산자 전부. `title` · `rich_text` 가 공유한다.
 *
 * ⚠ **`select` 은 이것을 물려받지 않는다.** 처음에 연산자를 *축*에 달았더니
 *   select 이 `starts_with`·`contains` 까지 갖게 됐고, 테스트가 잡았다.
 *   select 의 `text_value` 는 **옵션 id** 이므로 접두사·부분 문자열 비교가
 *   무의미하다 — `starts_with 'opt'` 는 id 모양을 맞추는 것이지 사용자가 뜻한
 *   것이 아니다. F-03-17 전수표도 select 에 4개만 준다.
 *
 * 그래서 **연산자는 타입에 달리고, 축은 컬럼·캐스트만 정한다.**
 */
const TEXT_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
    // `lower()` 를 양쪽에 건다 — 대소문자를 가리지 않는다.
    // LIKE 에 들어가는 값은 `like` — 바인딩할 때 와일드카드를 글자로 만든다(`escapeLike`).
    contains: { arity: 1, like: true, predicate: (c, p) => `lower(${c}) LIKE '%' || lower(${p}) || '%'` },
    does_not_contain: {
      arity: 1,
      negate: true,
      like: true,
      predicate: (c, p) => `lower(${c}) LIKE '%' || lower(${p}) || '%'`,
    },
    equals: { arity: 1, predicate: sameText },
    does_not_equal: { arity: 1, negate: true, predicate: sameText },
    starts_with: { arity: 1, like: true, predicate: (c, p) => `lower(${c}) LIKE lower(${p}) || '%'` },
    ends_with: { arity: 1, like: true, predicate: (c, p) => `lower(${c}) LIKE '%' || lower(${p})` },
    is_empty: { arity: 0, negate: true, predicate: (c) => `${c} IS NOT NULL` },
    is_not_empty: { arity: 0, predicate: (c) => `${c} IS NOT NULL` },
})

const NUMBER_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
    equals: { arity: 1, predicate: (c, p, k) => `${c} = ${p}${k}` },
    does_not_equal: { arity: 1, negate: true, predicate: (c, p, k) => `${c} = ${p}${k}` },
    greater_than: { arity: 1, predicate: (c, p, k) => `${c} > ${p}${k}` },
    greater_than_or_equal_to: { arity: 1, predicate: (c, p, k) => `${c} >= ${p}${k}` },
    less_than: { arity: 1, predicate: (c, p, k) => `${c} < ${p}${k}` },
    less_than_or_equal_to: { arity: 1, predicate: (c, p, k) => `${c} <= ${p}${k}` },
    is_empty: { arity: 0, negate: true, predicate: (c) => `${c} IS NOT NULL` },
    is_not_empty: { arity: 0, predicate: (c) => `${c} IS NOT NULL` },
})

const CHECKBOX_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
    // ★ `is_empty` 가 **없다**. checkbox 에는 null 상태가 없다(F-03-17 전수표). 술어는 여기 없고 "체크된 칸이 있는가" 하나로 묻는다(`compileFilter` · FX-40)
    equals: { arity: 1, predicate: () => 'TRUE' },
    does_not_equal: { arity: 1, predicate: () => 'TRUE' },
})

/**
 * 날짜의 연산자 — 비교는 **하루 단위**다. `equals '2026-03-01'` 이 09:30 에 시작하는 일정을 놓치면 안 된다(사용자가 고른 것은 날짜이고 시각이
 * 아니다). "그 하루"를 어디서 읽는지만 둘로 갈린다:
 *
 * @param day   사이드카 컬럼 → 견줄 하루
 * @param bound 바인딩한 값 → 견줄 하루
 */
function dateOperators(day: (col: string) => string, bound: (param: string) => string): Readonly<Record<string, OperatorSpec>> {
  const compare = (sign: string): OperatorSpec => ({ arity: 1, predicate: (c, p) => `${day(c)} ${sign} ${bound(p)}` })
  /** 상대 날짜의 술어 — `range` 는 컴파일이 넣는 두 끝(`relativeBounds`). */
  const relative: OperatorSpec = { arity: 0, relative: true, predicate: (c, range) => `${day(c)} BETWEEN ${range}` }
  return Object.freeze({
    equals: compare('='),
    before: compare('<'),
    after: compare('>'),
    on_or_before: compare('<='),
    on_or_after: compare('>='),
    is_empty: { arity: 0, negate: true, predicate: (c) => `${c} IS NOT NULL` },
    is_not_empty: { arity: 0, predicate: (c) => `${c} IS NOT NULL` },
    // 상대 날짜(R-1 · 정본 [보강 R-1]) — 보는 사람의 오늘에서 편 범위(`relative-date.ts`) · 양 끝 포함 · 위와 같은 하루 단위
    past_week: relative,
    past_month: relative,
    past_year: relative,
    this_week: relative,
    next_week: relative,
    next_month: relative,
    next_year: relative,
  })
}

/**
 * 칸 · 수식 캐시의 하루는 **값에 적힌 달력 날짜**다(DE-1 · 정본 [보강 DE-1] — `group-bucket.ts` 와 같은 규칙). 사이드카(`date_start`)는 순간이라
 * UTC 세션에서 `2026-10-15T01:00+09:00` 이 14일이 된다. 칸의 값은 `date` · 수식의 값은 `value` 아래에 있다. 사이드카가 없으면(읽지 못한 값)
 * 적힌 글을 캐스트하지 않는다. 견주는 값에 시각 · 오프셋이 있어도 `::date` 는 적힌 날짜를 읽는다.
 */
const calendarDay = (p: string) => `${p}::date`
const CELL_DATE_OPERATORS = dateOperators(
  (c) => `CASE WHEN ${c} IS NOT NULL THEN left(coalesce(v.value -> 'date', v.value -> 'value') ->> 'start', 10)::date END`,
  calendarDay,
)

/** 만든 · 고친 시각(PT-3)은 적힌 날짜가 없는 순간이다 — 세션의 하루 그대로. */
const instantDay = (p: string) => `date_trunc('day', ${p}::timestamptz)`
const INSTANT_DATE_OPERATORS = dateOperators((c) => `date_trunc('day', ${c})`, instantDay)

/**
 * ★ select 은 텍스트 축을 쓰지만 연산자는 **4개뿐**이다(F-03-17 전수표).
 *
 * `text_value` 가 옵션 id 라서 부분 문자열·접두사 비교가 뜻을 갖지 않는다.
 * 텍스트 연산자 중 `equals` 계열만 재사용한다 — id 동등 비교는 정확히 맞는 의미다.
 */
const SELECT_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
  equals: TEXT_OPERATORS.equals,
  does_not_equal: TEXT_OPERATORS.does_not_equal,
  is_empty: TEXT_OPERATORS.is_empty,
  is_not_empty: TEXT_OPERATORS.is_not_empty,
})

/** status 의 그룹 단위 연산자(10n-23) — 값은 옵션 id 가 아니라 그룹(`todo` · `in_progress` · `complete`)이다. */
export const STATUS_GROUP_OPERATORS: readonly string[] = Object.freeze(['group_is', 'group_is_not'])

export function isStatusGroupOperator(operator: unknown): boolean {
  return typeof operator === 'string' && STATUS_GROUP_OPERATORS.includes(operator)
}

/**
 * 셀의 옵션이 **지금** 그 그룹에 드는가(정본 §3.5 status 절 [보강 10n-23]). 옵션 id 집합으로 펴서 저장하지 않으므로 옵션을 옮기거나
 * 그 그룹에 새 옵션을 만들면 필터가 따라온다. `kind::text` 로 견준다 — 읽기 경로는 검증하지 않으므로(머리말) 모르는 값이 와도 ENUM
 * 캐스트의 예외 대신 0행이다. `v.property_id` 는 `compileFilter` 의 `EXISTS` 가 묶은 그 속성이다(그 속성의 옵션만 본다).
 */
const inStatusGroup = (c: string, p: string) =>
  `${c} IN (SELECT o.id::text FROM select_option o JOIN status_group g ON g.id = o.group_id
            WHERE o.property_id = v.property_id AND g.kind::text = ${p})`

/** status — select 의 넷 + 그룹 단위 둘(10n-23 · 마이그레이션 0110). */
const STATUS_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
  ...SELECT_OPERATORS,
  group_is: { arity: 1, predicate: inStatusGroup },
  // 빈 셀도 "그 그룹이 아니다" — `does_not_equal` 과 같은 `NOT EXISTS`
  group_is_not: { arity: 1, negate: true, predicate: inStatusGroup },
})

/**
 * 고유 ID 는 숫자의 비교 여섯이다 — 비어 있음 · 비어 있지 않음이 없다(정본 §3.5 [보강] 고유 ID ⑧: ID 프로퍼티가 살아 있는 동안
 * 목록의 모든 행이 번호를 가진다). 셀이 없으므로 `negate` 는 `NOT EXISTS` 가 아니라 `IS NOT TRUE` 로 접는다(`compileFilter`).
 */
const UNIQUE_ID_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
  equals: NUMBER_OPERATORS.equals,
  does_not_equal: NUMBER_OPERATORS.does_not_equal,
  greater_than: NUMBER_OPERATORS.greater_than,
  greater_than_or_equal_to: NUMBER_OPERATORS.greater_than_or_equal_to,
  less_than: NUMBER_OPERATORS.less_than,
  less_than_or_equal_to: NUMBER_OPERATORS.less_than_or_equal_to,
})

/**
 * 사람(6g-1 · 정본 §3.5 [보강] 사람 속성 ④) — 포함은 **값의 jsonb 포함 연산**으로 묻는다(사이드카의 부분 문자열로 묻지 않는다 — id 하나가
 * 다른 id 의 일부일 수는 없지만, 값이 정본이다). 값은 사람 id 하나다. 비어 있음은 사이드카 축(비면 NULL)이다.
 */
const PEOPLE_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
  contains: { arity: 1, predicate: (_c, p) => `v.value -> 'people' @> jsonb_build_array(jsonb_build_object('id', ${p}::text))` },
  // 셀이 없는 행도 "포함하지 않음" 이다 — `negate` 는 `NOT EXISTS`(텍스트의 does_not_contain 과 같다)
  does_not_contain: {
    arity: 1,
    negate: true,
    predicate: (_c, p) => `v.value -> 'people' @> jsonb_build_array(jsonb_build_object('id', ${p}::text))`,
  },
  is_empty: TEXT_OPERATORS.is_empty,
  is_not_empty: TEXT_OPERATORS.is_not_empty,
})

/**
 * 만든 · 마지막 편집 사람(PT-3 · 정본 [보강 PT-1] ⑦) — 사람의 연산자(포함 · 포함하지 않음 · 비어 있음). 칸이 없고 값이 block 의 열 하나라
 * `negate` 는 `NOT EXISTS` 가 아니라 `IS NOT TRUE` 로 접는다(`compileFilter`) — 만든 사람이 없는 행(익명 폼)도 "포함하지 않음" 에 걸린다.
 */
const AUTO_PERSON_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
  contains: { arity: 1, predicate: (c, p) => `${c}::text = ${p}::text` },
  does_not_contain: { arity: 1, negate: true, predicate: (c, p) => `${c}::text = ${p}::text` },
  is_empty: { arity: 0, negate: true, predicate: (c) => `${c} IS NOT NULL` },
  is_not_empty: { arity: 0, predicate: (c) => `${c} IS NOT NULL` },
})

/**
 * 다중 선택(PT-1 · 정본 §3.5 [보강 PT-1] ③) — 사람과 같은 모양: 포함은 값의 jsonb 포함 연산, 값은 옵션 id 하나. 옵션 이름을 바꿔도 따라온다.
 * 포함하지 않음은 `NOT EXISTS` — 칸이 없는 행도 맞는다.
 */
const MULTI_SELECT_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
  contains: { arity: 1, predicate: (_c, p) => `v.value -> 'multi_select' @> jsonb_build_array(jsonb_build_object('id', ${p}::text))` },
  does_not_contain: {
    arity: 1,
    negate: true,
    predicate: (_c, p) => `v.value -> 'multi_select' @> jsonb_build_array(jsonb_build_object('id', ${p}::text))`,
  },
  is_empty: TEXT_OPERATORS.is_empty,
  is_not_empty: TEXT_OPERATORS.is_not_empty,
})

/**
 * 장소(MP-1 · 정본 [보강 MP-1] ④) — 글의 여덟 연산자를 이름(사이드카)에 건다. 포함 · 포함하지 않음은 주소(값의 `place.address`)도 본다
 * (노션 — 이름 · 주소 문자열 기준). 주소가 빈 글이면 맞지 않는다.
 */
const PLACE_CONTAINS = (c: string, p: string) =>
  `(lower(${c}) LIKE '%' || lower(${p}) || '%' OR lower(v.value -> 'place' ->> 'address') LIKE '%' || lower(${p}) || '%')`
const PLACE_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
  ...TEXT_OPERATORS,
  contains: { arity: 1, like: true, predicate: PLACE_CONTAINS },
  does_not_contain: { arity: 1, negate: true, like: true, predicate: PLACE_CONTAINS },
})

/** 파일과 미디어(PT-4 · 정본 [보강 PT-1] ⑧) — 비었음 · 비지 않음뿐이다(글과 같은 SQL 조각). */
const FILES_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
  is_empty: TEXT_OPERATORS.is_empty,
  is_not_empty: TEXT_OPERATORS.is_not_empty,
})

/**
 * relation(10n-44) — 이어진 행이 있는가. 칸이 아니라 엣지를 본다(`compileFilter` 의 따로 된 길 — 여기 `predicate` 는 쓰지 않는다). 살아 있는 ·
 * 템플릿이 아닌 대상 행만 센다 — 칸이 보여 주는 것(칩 · "볼 수 없는 연결 N개")과 같다. 휴지통의 행만 이어진 칸은 비어 있다.
 * 포함 · 포함하지 않음(10n-45)은 값이 대상 행 id 하나다 — 같은 길에 "그 행으로" 를 더한다. 포함하지 않음은 아무것도 이어지지 않은 칸도 맞는다.
 */
const RELATION_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
  is_empty: { arity: 0, negate: true, predicate: () => 'TRUE' },
  is_not_empty: { arity: 0, predicate: () => 'TRUE' },
  contains: { arity: 1, predicate: () => 'TRUE' },
  does_not_contain: { arity: 1, negate: true, predicate: () => 'TRUE' },
})

/** 검증(VF-2b · 정본 [보강 VF-1] ⑥)의 값 — 검증됨 · 만료 · 검증 안 됨. 만료는 저장하지 않고 읽을 때 "지금"과 견줘 정한다. */
export const VERIFICATION_FILTER_VALUES: readonly string[] = Object.freeze(['verified', 'expired', 'unverified'])

export function isVerificationFilterValue(value: unknown): value is 'verified' | 'expired' | 'unverified' {
  return typeof value === 'string' && VERIFICATION_FILTER_VALUES.includes(value)
}

/**
 * 검증 — 같음 · 같지 않음. 술어는 `compileFilter` 의 따로 된 길이 만든다(값에 따라 EXISTS 의 안쪽이 다르다 — 여기 `predicate` 는 쓰지 않는다).
 * 검증 안 됨은 "검증된 칸이 없다"이므로 칸이 없는 행도 맞는다.
 */
const VERIFICATION_OPERATORS: Readonly<Record<string, OperatorSpec>> = Object.freeze({
  is: { arity: 1, predicate: () => 'TRUE' },
  is_not: { arity: 1, negate: true, predicate: () => 'TRUE' },
})

/** 타입별 연산자. **축이 아니라 타입에 달린다**(select 이 텍스트와 다르기 때문). */
const BY_TYPE: Readonly<Record<FilterableType, Readonly<Record<string, OperatorSpec>>>> =
  Object.freeze({
    title: TEXT_OPERATORS,
    rich_text: TEXT_OPERATORS,
    number: NUMBER_OPERATORS,
    select: SELECT_OPERATORS,
    status: STATUS_OPERATORS,
    checkbox: CHECKBOX_OPERATORS,
    date: CELL_DATE_OPERATORS,
    unique_id: UNIQUE_ID_OPERATORS,
    people: PEOPLE_OPERATORS,
    multi_select: MULTI_SELECT_OPERATORS,
    files: FILES_OPERATORS,
    place: PLACE_OPERATORS,
    url: TEXT_OPERATORS,
    email: TEXT_OPERATORS,
    phone_number: TEXT_OPERATORS,
    // 만든 · 고친 시각과 사람(PT-3) — 시각은 날짜의 연산자(상대 날짜 포함) · 사람은 사람의 연산자
    created_time: INSTANT_DATE_OPERATORS,
    last_edited_time: INSTANT_DATE_OPERATORS,
    created_by: AUTO_PERSON_OPERATORS,
    last_edited_by: AUTO_PERSON_OPERATORS,
    relation: RELATION_OPERATORS,
    verification: VERIFICATION_OPERATORS,
  })

/** 이 타입이 노출하는 연산자 목록. 카탈로그와 같아야 한다(테스트가 확인). */
export function operatorsFor(type: FilterableType): string[] {
  return Object.keys(BY_TYPE[type])
}

/** 시험용 — 연산자의 값 개수. 검사가 DB 카탈로그의 `arity` 와 견준다. */
export function operatorArity(type: FilterableType, operator: string): 0 | 1 | null {
  return BY_TYPE[type][operator]?.arity ?? null
}

// ── 검증 ─────────────────────────────────────────────────────────────

export type PropertyTypes = ReadonlyMap<string, string>

/**
 * AST 를 검증한다. **쓰기 경로에서만** 깊이를 본다.
 *
 * 정본 §3.5: *"필터 깊이 검증은 **쓰기 경로에만** 건다. 읽기 경로에 걸면 나중에
 * 상한을 낮출 때 기존 뷰가 통째로 열리지 않는다."*
 *
 * @param types `property_id → property.type`. **살아있는 프로퍼티만** 담겨야 한다.
 */
export function validateFilter(
  node: unknown,
  types: PropertyTypes,
  path = 'filter',
  depth = 1,
  options: { readonly allowCurrentPage?: boolean } = {},
): ValidationIssue[] {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    return [{ path, message: '객체여야 합니다' }]
  }
  const obj = node as Record<string, unknown>

  if ('op' in obj) {
    if (obj.op !== 'and' && obj.op !== 'or') {
      return [{ path: `${path}.op`, message: "'and' 또는 'or' 여야 합니다" }]
    }
    // 층은 **그룹만** 센다 — 루트 그룹 = 1 · 그 안의 그룹 = 2 · 그 안의 그룹 = 3 · 4층 그룹은 거부. 규칙(잎)은 어느 그룹 안에 있든 층을 늘리지
    // 않는다(루트가 규칙 하나인 필터도 된다). 정본 결정표 13 · C-15 + 04-database-views.md 630행의 "그룹 안의 그룹 안의 그룹"(헬프센터 3 layers).
    if (depth > MAX_FILTER_DEPTH) {
      return [{ path, message: `필터 그룹 깊이가 상한(${MAX_FILTER_DEPTH})을 넘습니다` }]
    }
    if (!Array.isArray(obj.children)) {
      return [{ path: `${path}.children`, message: '배열이어야 합니다' }]
    }
    if (obj.children.length > MAX_FILTER_GROUP_ITEMS) {
      return [
        { path: `${path}.children`, message: `항목이 ${MAX_FILTER_GROUP_ITEMS}개를 넘습니다` },
      ]
    }
    return obj.children.flatMap((child, i) =>
      validateFilter(child, types, `${path}.children[${i}]`, depth + 1, options),
    )
  }

  // ── 리프 ──
  if (typeof obj.property_id !== 'string') {
    return [{ path: `${path}.property_id`, message: '문자열이어야 합니다' }]
  }
  const rawType = types.get(obj.property_id)
  if (rawType === undefined) {
    // F-03-17 엣지 케이스: *"필터가 참조하던 프로퍼티 삭제 → 규칙이 무효 상태.
    // 결과 0건으로 두면 **데이터 소실로 오인된다** → 규칙을 비활성 표시하고
    // 무시하는 편이 안전."* 읽기 경로는 그렇게 한다(`compileFilter` 가 건너뛴다).
    // 쓰기 경로에서는 거부한다 — 없는 프로퍼티로 규칙을 **새로 만들** 이유가 없다.
    return [{ path: `${path}.property_id`, message: '없는 프로퍼티입니다' }]
  }
  // 수식은 결과 타입의 칸 타입 연산자를 쓴다(2j-2 · `filterTypeOf`)
  const resolved = filterTypeOf(rawType)
  if (resolved === null) {
    return [{ path: `${path}.property_id`, message: `필터할 수 없는 타입입니다: ${rawType}` }]
  }

  const spec = BY_TYPE[resolved.type][String(obj.operator)]
  if (spec === undefined) {
    return [
      {
        path: `${path}.operator`,
        message: `${rawType} 에 없는 연산자입니다: ${String(obj.operator)}`,
      },
    ]
  }
  if (spec.arity === 1 && (obj.value === undefined || obj.value === null)) {
    return [{ path: `${path}.value`, message: '값이 필요합니다' }]
  }
  // status 의 그룹 단위(10n-23) — 값은 그룹이다(옵션 id 가 아니다)
  if (resolved.type === 'status' && isStatusGroupOperator(obj.operator) && !isStatusGroupKind(obj.value)) {
    return [{ path: `${path}.value`, message: "'todo' · 'in_progress' · 'complete' 중 하나여야 합니다" }]
  }
  // 사람(6g-1 · 6g-2c) — 값은 사람 id 하나 또는 "나"(컨텍스트 노드)
  if ((resolved.type === 'people' || isAutoMetaPersonType(resolved.type)) && spec.arity === 1 && !isMeNode(obj.value) && !(typeof obj.value === 'string' && UUID_RE.test(obj.value))) {
    return [{ path: `${path}.value`, message: '사람 id 또는 { "$context": "me" } 여야 합니다' }]
  }
  // 다중 선택(PT-1) — 값은 옵션 id 하나
  if (resolved.type === 'multi_select' && spec.arity === 1 && !(typeof obj.value === 'string' && UUID_RE.test(obj.value))) {
    return [{ path: `${path}.value`, message: '옵션 id(uuid) 여야 합니다' }]
  }
  // relation 의 포함(10n-45) — 값은 대상 표의 행 id 하나(그 표의 행인지는 묻지 않는다 — 아니면 맞는 칸이 없을 뿐이다)
  // 탭 뷰(LT-1)는 "이 뷰가 놓인 행"(`current_page`)도 받는다 — 포함에만(포함하지 않음은 자동 조건이 아니다)
  const currentPage = options.allowCurrentPage === true && obj.operator === 'contains' && isCurrentPageNode(obj.value)
  if (resolved.type === 'relation' && spec.arity === 1 && !currentPage && !(typeof obj.value === 'string' && UUID_RE.test(obj.value))) {
    return [{ path: `${path}.value`, message: '행 id(uuid) 여야 합니다' }]
  }
  // 검증(VF-2b) — 값은 세 상태 중 하나
  if (resolved.type === 'verification' && !isVerificationFilterValue(obj.value)) {
    return [{ path: `${path}.value`, message: "'verified' · 'expired' · 'unverified' 중 하나여야 합니다" }]
  }
  return []
}

export function validateSorts(sorts: unknown, types: PropertyTypes): ValidationIssue[] {
  if (!Array.isArray(sorts)) return [{ path: 'sorts', message: '배열이어야 합니다' }]
  if (sorts.length > MAX_SORT_KEYS) {
    return [{ path: 'sorts', message: `정렬 키가 ${MAX_SORT_KEYS}개를 넘습니다` }]
  }
  const issues: ValidationIssue[] = []
  const seen = new Set<string>()
  for (const [i, raw] of sorts.entries()) {
    const key = raw as Record<string, unknown>
    if (typeof key?.property_id !== 'string' || !types.has(key.property_id)) {
      issues.push({ path: `sorts[${i}].property_id`, message: '없는 프로퍼티입니다' })
      continue
    }
    if (key.direction !== 'asc' && key.direction !== 'desc') {
      issues.push({ path: `sorts[${i}].direction`, message: "'asc' 또는 'desc' 여야 합니다" })
    }
    // 사람(6g-1)은 정렬 키가 아니다(정본 §3.5 [보강] 사람 속성 ⑤) — 사이드카는 사람 id 라 그 순서는 뜻이 없다
    // 만든 · 고친 사람(PT-3)도 같다 — 사람 id 의 순서는 뜻이 없다
    if (types.get(key.property_id) === 'people' || isAutoMetaPersonType(types.get(key.property_id))) {
      issues.push({ path: `sorts[${i}].property_id`, message: '사람으로는 정렬할 수 없습니다' })
    }
    // relation(10n-44)도 — 거를 수는 있지만 값이 집합이라 순서가 없다
    if (types.get(key.property_id) === 'relation') {
      issues.push({ path: `sorts[${i}].property_id`, message: '관계형 속성으로는 정렬할 수 없습니다' })
    }
    // 파일과 미디어(PT-4)도 — 파일 id 의 순서는 뜻이 없다
    if (types.get(key.property_id) === 'files') {
      issues.push({ path: `sorts[${i}].property_id`, message: '파일과 미디어로는 정렬할 수 없습니다' })
    }
    // 다중 선택(PT-1)은 정렬한다 — 칸의 값 가운데 옵션 순서가 가장 앞인 것으로(compileSorts)
    // 같은 프로퍼티로 두 번 정렬하면 두 번째 키가 아무 일도 하지 않는다.
    // 조용히 무시하면 사용자는 자기 설정이 먹은 줄 안다.
    if (seen.has(key.property_id)) {
      issues.push({ path: `sorts[${i}].property_id`, message: '이미 정렬 키로 쓰였습니다' })
    }
    seen.add(key.property_id)
  }
  return issues
}

// ── 컴파일 ────────────────────────────────────────────────────────────

/**
 * 파라미터를 모으는 그릇.
 *
 * `$n` 번호를 발급하고 값을 순서대로 쌓는다. 호출자가 시작 번호를 주므로
 * 바깥 질의의 파라미터와 겹치지 않는다.
 */
export class ParamBag {
  readonly values: unknown[] = []
  private next: number

  constructor(startAt: number) {
    this.next = startAt
  }

  /** 값을 담고 `$n` 을 돌려준다. */
  bind(value: unknown): string {
    this.values.push(value)
    const n = this.next
    this.next += 1
    return `$${n}`
  }
}

/** 사이드카 값으로 바인딩할 모양으로 바꾼다. 고유 ID 는 번호다(숫자 축과 같다). */
function bindValue(type: FilterableType, value: unknown): unknown {
  if (type === 'unique_id') return typeof value === 'number' ? value : Number(value)
  if (type === 'verification') return String(value)
  // 만든 · 고친 시각(PT-3)은 날짜와 같고 사람은 id 글이다
  if (isAutoMetaTimeType(type)) return value instanceof Date ? value.toISOString() : String(value)
  if (isAutoMetaPersonType(type)) return String(value)
  // relation 의 포함(10n-45) — 행 id. 읽기 경로는 검사를 다시 하지 않으므로 uuid 가 아니면 아무 행도 아닌 id 로 묶는다(뷰를 깨지 않는다)
  if (type === 'relation') return typeof value === 'string' && UUID_RE.test(value) ? value : NOBODY
  switch (AXIS[type]) {
    case 'num':
      return typeof value === 'number' ? value : Number(value)
    case 'bool':
      return value === true || value === 'true'
    case 'date':
      // 문자열 그대로 넘기고 `::timestamptz` 가 해석한다. `Date` 객체면 ISO 로.
      return value instanceof Date ? value.toISOString() : String(value)
    case 'text':
      // select 는 옵션 id, 나머지는 평문. 둘 다 문자열이다.
      return String(value)
  }
}

/**
 * FilterNode 를 SQL 술어로 컴파일한다.
 *
 * 바깥 질의에 `page p` 별칭이 있다고 전제한다 — 상관 서브쿼리가 `p.id` 를 본다.
 *
 * @returns 술어 문자열. 걸릴 것이 없으면 `null`(호출자가 `WHERE` 에서 뺀다).
 */
export function compileFilter(
  node: FilterNode | null | undefined,
  types: PropertyTypes,
  params: ParamBag,
  context: FilterContext,
): string | null {
  if (node === null || node === undefined) return null

  if (isGroup(node)) {
    const parts = node.children
      .map((child) => compileFilter(child, types, params, context))
      .filter((s): s is string => s !== null)
    if (parts.length === 0) return null
    // 한 항목이면 괄호를 씌우지 않는다 — 읽기 어려운 SQL 이 디버깅을 어렵게 한다.
    if (parts.length === 1) return parts[0]
    return `(${parts.join(node.op === 'and' ? ' AND ' : ' OR ')})`
  }

  // ★ F-03-17: 지워진 프로퍼티를 참조하는 규칙은 **무시한다.** 결과 0건으로
  //   만들면 사용자가 데이터 소실로 오인한다.
  const resolved = filterTypeOf(types.get(node.property_id))
  if (resolved === null) return null
  const rawType = resolved.type

  const spec = BY_TYPE[rawType][node.operator]
  // 모르는 연산자도 무시한다. 여기서 던지면 카탈로그를 줄이는 날 기존 뷰가
  // 통째로 열리지 않는다(정본: 읽기 경로에 검증을 걸지 않는 이유와 같다).
  if (spec === undefined) return null

  // relation(10n-44) — 칸이 아니라 엣지를 본다. 살아 있는 · 템플릿이 아닌 대상 행이 하나라도 이어져 있는가(칸이 보여 주는 것과 같다).
  // 포함(10n-45)은 그 행 하나로 — 휴지통의 행이면 칸이 보여 주지 않으므로 포함도 아니다.
  if (rawType === 'relation') {
    const prop = params.bind(node.property_id)
    // "이 뷰가 놓인 행"(LT-1) — 행이 없으면 아무 행도 아닌 id 로 묶는다(닫힌 쪽 · 모든 행을 보여 주지 않는다)
    const wanted = isCurrentPageNode(node.value) ? (context.currentPage ?? NOBODY) : node.value
    const which = spec.arity === 1 ? `\n            AND e.to_page_id = ${params.bind(bindValue(rawType, wanted))}::uuid` : ''
    const linked = `EXISTS (SELECT 1 FROM relation_edge e
          JOIN page tp ON tp.id = e.to_page_id JOIN block tb ON tb.id = tp.id
          WHERE e.from_page_id = p.id AND e.property_id = ${prop}${which}
            AND tb.lifecycle = 'live' AND tp.is_template = false)`
    return spec.negate ? `NOT ${linked}` : linked
  }

  // 검증(VF-2b) — 칸의 JSON 을 "지금"과 견준다. 만료는 저장하지 않으므로(①) 여기서 정한다. 모르는 값은 건너뛴다(읽기 경로).
  if (rawType === 'verification') {
    if (!isVerificationFilterValue(node.value)) return null
    const verified = `v.value->>'state' = 'verified'`
    let inner = verified
    // 지금은 만료를 가를 때만 묶는다 — 안 쓰는 `$n` 은 Postgres 가 타입을 못 정해 질의가 죽는다
    if (node.value !== 'unverified') {
      const nowParam = params.bind((context.now ?? new Date()).toISOString())
      const expiresAt = `(v.value->>'expires_at')::timestamptz`
      inner =
        node.value === 'verified'
          ? `${verified} AND (v.value->>'expires_at' IS NULL OR ${expiresAt} > ${nowParam}::timestamptz)`
          : `${verified} AND v.value->>'expires_at' IS NOT NULL AND ${expiresAt} <= ${nowParam}::timestamptz`
    }
    const exists = `EXISTS (SELECT 1 FROM page_property_value v
          WHERE v.page_id = p.id AND v.property_id = ${params.bind(node.property_id)} AND ${inner})`
    // 검증 안 됨 = 검증된 칸이 없다. 같지 않음은 그 반대
    return (node.value === 'unverified') !== (node.operator === 'is_not') ? `NOT ${exists}` : exists
  }

  // 고유 ID — 값이 행에 있다. 셀이 없으니 EXISTS 로 감싸지 않고, 부정은 `IS NOT TRUE` 다(번호가 없는 행 — 템플릿뿐이지만 — 도
  // "5 가 아니다"에 걸린다. 셀 타입의 `NOT EXISTS` 와 같은 뜻).
  if (rawType === 'unique_id') {
    const inner = spec.predicate(UNIQUE_ID_COLUMN, params.bind(bindValue(rawType, node.value)), UNIQUE_ID_CAST)
    return spec.negate ? `(${inner}) IS NOT TRUE` : inner
  }

  // 만든 · 고친 시각과 사람(PT-3) — 칸이 없다. 행 페이지 블록의 열을 바로 본다. 사람은 "나" 도 받는다(사람 칸과 같다)
  if (isAutoMetaType(rawType)) {
    const time = isAutoMetaTimeType(rawType)
    const raw = !time && isMeNode(node.value) ? (context.me ?? NOBODY) : node.value
    const valueParam = spec.relative
      ? relativeBounds(rawType, node.operator as RelativeDateOperator, context.today, params, context.weekStart)
      : spec.arity === 1
        ? params.bind(bindValue(rawType, raw))
        : ''
    const inner = spec.predicate(autoMetaValue(rawType), valueParam, time ? '::timestamptz' : '')
    return spec.negate ? `(${inner}) IS NOT TRUE` : inner
  }

  const axis = AXIS[rawType]
  const propParam = params.bind(node.property_id)
  // 체크박스(FX-40) — 한 번도 안 누른 행은 칸이 없고, 그것도 "체크 안 됨" 이다(F-03-03 — 미설정 = false · 그룹 · 합계와 같다). 그래서 값 `false` 를
  // 찾지 않고 늘 체크된 칸이 있는가를 묻는다
  if (axis === 'bool') {
    const checked = `EXISTS (SELECT 1 FROM ${SOURCE_TABLE[resolved.table]} v
          WHERE v.page_id = p.id AND v.property_id = ${propParam} AND v.bool_value = true)`
    return (node.operator === 'equals') === bindValue(rawType, node.value) ? checked : `NOT ${checked}`
  }
  // "나"(6g-2c) — 지금 보는 사람으로 묶는다. 보는 사람이 없으면 아무도 아니다(포함은 0행 · 포함하지 않음은 모든 행)
  const raw = rawType === 'people' && isMeNode(node.value) ? (context.me ?? NOBODY) : node.value
  const value = spec.arity === 1 ? bindValue(rawType, raw) : undefined
  const valueParam = spec.relative
    ? relativeBounds(rawType, node.operator as RelativeDateOperator, context.today, params, context.weekStart)
    : spec.arity === 1
      ? params.bind(spec.like ? escapeLike(String(value)) : value)
      : ''
  const inner = spec.predicate(COLUMN[axis], valueParam, CAST[axis])

  // 칸이면 `page_property_value`, 수식이면 그 캐시(`derived_value` — 같은 사이드카 축 · 2j-2)
  const exists = `EXISTS (SELECT 1 FROM ${SOURCE_TABLE[resolved.table]} v
          WHERE v.page_id = p.id AND v.property_id = ${propParam} AND ${inner})`

  return spec.negate ? `NOT ${exists}` : exists
}

/** 상대 날짜의 범위를 묶는다 — 하루끼리 비교하므로 양 끝 날짜를 그대로. */
function relativeBounds(type: FilterableType, operator: RelativeDateOperator, today: string, params: ParamBag, weekStart?: 'monday' | 'sunday'): string {
  const { from, to } = relativeRange(operator, today, weekStart)
  // 하루의 모양은 위의 두 연산자 묶음과 같다 — 칸은 달력 날짜 · 만든 · 고친 시각은 순간의 하루
  const bound = isAutoMetaTimeType(type) ? instantDay : calendarDay
  return `${bound(params.bind(from))} AND ${bound(params.bind(to))}`
}

export type CompiledSort = {
  /** `ORDER BY` 에 그대로 넣는 조각들. 마지막에 안정 정렬 타이브레이커가 붙는다. */
  readonly orderBy: string
  /**
   * 커서 비교에 쓰는 정렬 식들. `orderBy` 와 같은 순서다.
   *
   * `cast` 를 함께 들고 다니는 이유: 커서 파라미터가 `IS NOT NULL` 에서 처음
   * 쓰이면 Postgres 가 타입을 추론할 수 없어 **`could not determine data type of
   * parameter` 로 질의가 죽는다.** 실제로 그렇게 실패했다 — 비교 상대가 되는
   * 사이드카 컬럼의 타입을 여기서 알려 줘야 한다.
   */
  readonly keys: readonly {
    readonly expr: string
    readonly direction: 'asc' | 'desc'
    readonly cast: string
  }[]
}

/**
 * 정렬 키를 `ORDER BY` 로 컴파일한다.
 *
 * EAV 라 정렬 값이 다른 표에 있다. 상관 스칼라 서브쿼리로 꺼낸다 —
 * `page_property_value` 의 PK 가 `(page_id, property_id)` 이므로 인덱스 한 번이다.
 *
 * **`NULLS LAST` 로 고정한다.** 빈 칸이 먼저 오면 "정렬했는데 빈 행이 위에
 * 쌓이는" 표가 된다. 내림차순에서도 NULL 을 뒤로 보낸다 — 방향이 바뀌어도
 * "빈 칸은 맨 아래"가 유지되는 편이 예측 가능하다.
 *
 * 마지막에 **`b.order_key` 를 항상 덧붙인다.** F-03-17: *"정렬 키 동률 → 안정
 * 정렬 보장을 위해 마지막 키로 order_idx 또는 page.id 를 항상 덧붙인다."*
 * 없으면 같은 값을 가진 행들의 순서가 질의마다 달라지고, keyset 커서가 행을
 * 건너뛰거나 중복시킨다.
 */
export function compileSorts(
  sorts: readonly SortKey[],
  types: PropertyTypes,
  params: ParamBag,
  now: Date = new Date(),
): CompiledSort {
  const keys: { expr: string; direction: 'asc' | 'desc'; cast: string }[] = []

  for (const sort of sorts) {
    const resolved = filterTypeOf(types.get(sort.property_id))
    if (resolved === null) continue // 지워진 프로퍼티 · 거를 수 없는 타입
    const rawType = resolved.type
    // relation(10n-44)은 거를 수만 있다 — 정렬 키는 건너뛴다(저장 경로는 `validateSorts` 가 막는다)
    if (rawType === 'relation' || rawType === 'files') continue // 파일과 미디어(PT-4)도 거를 수만 있다
    // 고유 ID — 행의 열을 그대로 정렬한다(서브쿼리가 없다).
    if (rawType === 'unique_id') {
      keys.push({ expr: UNIQUE_ID_COLUMN, direction: sort.direction, cast: UNIQUE_ID_CAST })
      continue
    }
    // 만든 · 고친 시각(PT-3) — block 의 열. 커서가 마이크로초를 잃지 않게 UTC 글로 정렬한다(사람은 정렬하지 않는다 — 저장 경로가 막는다)
    if (isAutoMetaTimeType(rawType)) {
      keys.push({
        expr: `(SELECT to_char(fb.${AUTO_META_COLUMN[rawType]} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') COLLATE "C" FROM block fb WHERE fb.id = p.id)`,
        direction: sort.direction,
        cast: '::text',
      })
      continue
    }
    if (isAutoMetaPersonType(rawType)) continue
    // 검증(VF-2b) — 검증됨(0) < 만료(1) < 없음(NULL · 맨 뒤), 같은 줄 안은 만료 시각 순(무기한은 검증됨의 맨 뒤). 한 글자 키라 커서가 그대로 돈다.
    if (rawType === 'verification') {
      const prop = params.bind(sort.property_id)
      const nowParam = params.bind(now.toISOString())
      const at = `(sv.value->>'expires_at')::timestamptz`
      const stamp = `to_char(${at} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`
      keys.push({
        expr: `(SELECT CASE WHEN sv.value->>'state' IS DISTINCT FROM 'verified' THEN NULL
                    WHEN sv.value->>'expires_at' IS NULL THEN '0~'
                    WHEN ${at} <= ${nowParam}::timestamptz THEN '1' || ${stamp}
                    ELSE '0' || ${stamp} END COLLATE "C"
                  FROM page_property_value sv WHERE sv.page_id = p.id AND sv.property_id = ${prop})`,
        direction: sort.direction,
        cast: '::text',
      })
      continue
    }
    // select · status(10n-46) — 사이드카는 옵션 id 라 그 순서는 뜻이 없다. 옵션의 순서(`order_idx` · 이진 순서)로 잇는다. status 는 범주
    // (할 일 → 진행 중 → 완료)가 먼저 — 커서가 키 하나를 비교하므로 범주의 순번 한 글자와 order_idx 를 이은 글자다. 지운 옵션 · 빈 칸은 NULL(맨 뒤).
    if (rawType === 'select' || rawType === 'status') {
      const param = params.bind(sort.property_id)
      const status = rawType === 'status'
      const key = status
        ? `(CASE g.kind WHEN 'todo' THEN '1' WHEN 'in_progress' THEN '2' WHEN 'complete' THEN '3' ELSE '4' END || o.order_idx)`
        : 'o.order_idx'
      keys.push({
        expr: `(SELECT ${key} COLLATE "C" FROM ${SOURCE_TABLE[resolved.table]} sv
                  JOIN select_option o ON o.property_id = sv.property_id AND o.id::text = sv.text_value${status ? '\n                  LEFT JOIN status_group g ON g.id = o.group_id' : ''}
                WHERE sv.page_id = p.id AND sv.property_id = ${param})`,
        direction: sort.direction,
        cast: '::text',
      })
      continue
    }
    // 다중 선택(PT-1 · [보강 PT-1] ③) — 칸의 옵션 가운데 순서(`order_idx`)가 가장 앞인 것으로. 지운 옵션 · 빈 칸은 NULL(맨 뒤 — 내림차순도)
    if (rawType === 'multi_select') {
      const param = params.bind(sort.property_id)
      keys.push({
        expr: `(SELECT min(o.order_idx COLLATE "C") FROM page_property_value sv
                  CROSS JOIN LATERAL jsonb_array_elements(sv.value -> 'multi_select') e(x)
                  JOIN select_option o ON o.property_id = sv.property_id AND o.id::text = e.x ->> 'id'
                WHERE sv.page_id = p.id AND sv.property_id = ${param})`,
        direction: sort.direction,
        cast: '::text',
      })
      continue
    }
    const column = COLUMN[AXIS[rawType]].replace('v.', 'sv.')
    const param = params.bind(sort.property_id)
    const stored = `(SELECT ${column} FROM ${SOURCE_TABLE[resolved.table]} sv
                WHERE sv.page_id = p.id AND sv.property_id = ${param})`
    keys.push({
      // 체크박스의 빈 칸은 "체크 안 됨" 이다(FX-40) — NULL 로 두면 체크한 행보다 뒤로 간다
      expr: AXIS[rawType] === 'bool' ? `COALESCE(${stored}, false)` : stored,
      direction: sort.direction,
      cast: CAST[AXIS[rawType]],
    })
  }

  const parts = keys.map((k) => `${k.expr} ${k.direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`)
  // 타이브레이커. `COLLATE "C"` 는 fractional index 가 이진 순서를 전제하기
  // 때문이다(마이그레이션 0008 과 같은 이유).
  parts.push('b.order_key COLLATE "C" ASC')

  return { orderBy: parts.join(', '), keys }
}

/**
 * 묶지 않는 뷰(표 · 목록 · 갤러리)의 수동 순서 키 — 정본 §3.6 [보강 10n-59]. 보드의 "값 없음" 열(`''`)과 섞이지 않는 글자다(옵션 id 는
 * uuid · checkbox · status 범주 · 값 없음 어느 것도 될 수 없다).
 */
export const UNGROUPED_ORDER_KEY = '*'

/**
 * 살아 있는 정렬이 없는 뷰의 순서 — 자리 있는 행(`row_position.order_idx` · 이진 순서) → 자리 없는 행(트리 순서). 정렬 키 하나로 싣으므로
 * 커서(`compileCursor`)가 그대로 돈다(자리 없는 행은 NULL — NULLS LAST 의 맨 뒤 · 그 안은 타이브레이커 `order_key`). `viewParam` 은 뷰 id 의
 * 파라미터. 바깥 질의에 `page p` · `block b` 가 있다고 전제한다.
 */
export function compileManualOrder(viewParam: string): CompiledSort {
  const expr = `(SELECT rp.order_idx FROM row_position rp
                  WHERE rp.view_id = ${viewParam}::uuid AND rp.group_key = '${UNGROUPED_ORDER_KEY}' AND rp.row_id = p.id) COLLATE "C"`
  return {
    orderBy: `${expr} ASC NULLS LAST, b.order_key COLLATE "C" ASC`,
    keys: [{ expr, direction: 'asc', cast: '::text' }],
  }
}

/**
 * keyset 커서 술어.
 *
 * OFFSET 을 쓰지 않는 이유는 정본의 페이지네이션 규칙이다 — 뒤 페이지로 갈수록
 * 느려지고, 순회 중 행이 삽입되면 **항목을 건너뛴다.**
 *
 * 생성 형태(정렬 키 2개 + 타이브레이커):
 *
 *   (k1 이 c1 보다 뒤)
 *   OR (k1 = c1 AND k2 가 c2 보다 뒤)
 *   OR (k1 = c1 AND k2 = c2 AND order_key > ck)
 *
 * **NULL 때문에 `=` 를 쓸 수 없다.** `NULL = NULL` 은 NULL 이라 같은 값(둘 다 빈
 * 칸)인 행이 조건에서 빠지고, 그러면 빈 칸 행들이 **두 번째 페이지에서 통째로
 * 사라진다.** `IS NOT DISTINCT FROM` 이 그 문제를 없앤다.
 *
 * "뒤"의 정의도 NULLS LAST 를 따라야 한다:
 *   · 커서 값이 NULL 이면 그 키로는 더 뒤가 없다(NULL 이 마지막이므로) → false
 *   · 커서 값이 있으면 `k IS NULL`(= 맨 뒤) 이거나 `k <방향> c`
 */
export function compileCursor(
  compiled: CompiledSort,
  cursorValues: readonly unknown[],
  params: ParamBag,
): string | null {
  if (cursorValues.length !== compiled.keys.length + 1) return null

  const bound = cursorValues.map((v) => params.bind(v))
  const clauses: string[] = []

  // 파라미터에 캐스트를 붙인다. 없으면 `IS NOT NULL` 에서 처음 쓰인 파라미터의
  // 타입을 Postgres 가 정하지 못해 질의가 죽는다(`CompiledSort.keys.cast` 주석).
  const typed = compiled.keys.map((k, j) => `${bound[j]}${k.cast}`)

  for (const [i, key] of compiled.keys.entries()) {
    const equals = compiled.keys
      .slice(0, i)
      .map((k, j) => `${k.expr} IS NOT DISTINCT FROM ${typed[j]}`)
    const op = key.direction === 'asc' ? '>' : '<'
    // 커서 값이 NULL 이면 전체가 false 가 된다 — NULLS LAST 에서 NULL 보다 뒤는 없다.
    const after = `(${typed[i]} IS NOT NULL AND (${key.expr} IS NULL OR ${key.expr} ${op} ${typed[i]}))`
    clauses.push([...equals, after].join(' AND '))
  }

  // 모든 정렬 키가 같으면 타이브레이커로 나아간다.
  const tieEquals = compiled.keys.map((k, j) => `${k.expr} IS NOT DISTINCT FROM ${typed[j]}`)
  const last = bound[bound.length - 1]
  clauses.push(
    [...tieEquals, `b.order_key COLLATE "C" > ${last}::text COLLATE "C"`].join(' AND '),
  )

  return `(${clauses.map((c) => `(${c})`).join(' OR ')})`
}

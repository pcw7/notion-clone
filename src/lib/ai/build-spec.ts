/**
 * AI 로 데이터베이스 만들기 — 구조 제안의 꼴 · 정규화 · JSON 뽑기 (76번 트랙 BA-1 · F-10-15 · 순수 함수 — DB 도 공급자도 모른다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BA-1] ③
 *
 * LLM 이 낸 것은 **검증하지 않은 글**이다 — 그대로 DDL 로 흘리지 않는다. 이 파일의 `normalizeBuildSpec` 이 **진실 하나**다: 제안(`proposeBuild`)이 저장하기
 * 전에도, 적용(`applyBuild`)이 화면이 고쳐 보낸 `spec` 을 받아 만들기 전에도 같은 함수를 지난다(클라이언트를 믿지 않는다).
 *
 * 규칙(판결 BA-1 ③):
 *   · 꼴 `{ name, icon?, properties: [{ name, type, options? }], views: [{ name, type, groupBy?, dateProperty? }] }`
 *   · 프로퍼티 타입은 `MVP_PROPERTY_TYPES` 만 — 제목은 정확히 하나(없으면 "이름" · 둘 이상이면 첫 것만). 그 밖(수식 · 롤업 · 관계 · 버튼 · 고유 ID · 자동 · 모르는
 *     것)은 **빼고 `dropped` 에 싣는다** — 전체를 거부하지 않는다. **선언적인 것만 만든다**(실행 로직은 사람이 승인 — F-10-15)
 *   · 선택 · 다중 선택의 옵션은 이름(과 허용 색)만 · 상태는 기존 기본 옵션 그대로(주어진 옵션은 무시)
 *   · 뷰 타입은 표 · 보드 · 리스트 · 갤러리 · 캘린더 · 타임라인. 보드의 그룹은 선택 · 상태 속성(없으면 첫 것 · 그것도 없으면 표로) · 캘린더 · 타임라인의 날짜는 날짜
 *     속성(지정한 이름이 아니면 첫 날짜 속성 · 날짜 속성이 없으면 그 뷰를 뺀다)
 *   · 상한: 프로퍼티 30(제목 포함) · 뷰 6 · 옵션 50 · 이름 100자 · 데이터베이스 이름 200자 · 프롬프트 2000자
 *   · 이름은 공백을 접고 · 빈 이름은 빼고 · **같은 이름(대소문자 무시)은 " 2" · " 3" 을 붙여 가른다**
 *   · 뷰가 하나도 없으면 표 하나
 *
 * 정규화는 **멱등**이다(`normalizeBuildSpec(spec).spec` 을 다시 먹여도 같다) — 적용이 제안이 저장한 꼴을 다시 지나도 변하지 않는다.
 */

import { isSingleEmoji } from '../contracts/emoji.ts'
import { isOptionColor, MVP_PROPERTY_TYPES, type MvpPropertyType, type OptionColor } from '../database/property-types.ts'

// ── 상한 ──────────────────────────────────────────────────────────────

export const BUILD_MAX_PROPERTIES = 30
export const BUILD_MAX_VIEWS = 6
export const BUILD_MAX_OPTIONS = 50
export const BUILD_MAX_NAME = 100
export const BUILD_MAX_DATABASE_NAME = 200
export const BUILD_MAX_PROMPT = 2000

export const BUILD_DEFAULT_DATABASE_NAME = '새 데이터베이스'
export const BUILD_DEFAULT_TITLE_NAME = '이름'

/** 이 조각이 만드는 뷰 타입(차트 · 지도 · 대시보드 · 폼은 범위 밖). */
export const BUILD_VIEW_TYPES = ['table', 'board', 'list', 'gallery', 'calendar', 'timeline'] as const
export type BuildViewType = (typeof BUILD_VIEW_TYPES)[number]

const VIEW_DEFAULT_NAME: Readonly<Record<BuildViewType, string>> = {
  table: '표',
  board: '보드',
  list: '리스트',
  gallery: '갤러리',
  calendar: '캘린더',
  timeline: '타임라인',
}

// ── 꼴 ────────────────────────────────────────────────────────────────

export type BuildOption = { readonly name: string; readonly color?: OptionColor }

export type BuildProperty = {
  readonly name: string
  readonly type: MvpPropertyType
  /** 선택 · 다중 선택만. */
  readonly options?: readonly BuildOption[]
}

export type BuildView = {
  readonly name: string
  readonly type: BuildViewType
  /** 보드만 — 선택 · 상태 속성의 **이름**. */
  readonly groupBy?: string
  /** 캘린더 · 타임라인만 — 날짜 속성의 **이름**. */
  readonly dateProperty?: string
}

/** 정규화한 구조 제안. 첫 프로퍼티는 늘 제목이다(정확히 하나). */
export type BuildSpec = {
  readonly name: string
  readonly icon?: string
  readonly properties: readonly BuildProperty[]
  readonly views: readonly BuildView[]
}

export type DroppedReason =
  /** 실행되는 속성(수식 · 롤업 · 관계 · 버튼 · 고유 ID · 자동) — 사람이 승인한다. */
  | 'executable'
  | 'unsupported_type'
  | 'duplicate_title'
  | 'name_empty'
  | 'limit'
  /** 보드의 그룹으로 삼을 선택 · 상태 속성이 없어 표로 만들었다. */
  | 'board_as_table'
  /** 캘린더 · 타임라인에 쓸 날짜 속성이 없어 뺐다. */
  | 'no_date'
  /** (더하기 BA-3) 이미 그 이름의 속성이 있어 뺐다 — 있는 것은 고치지 않는다 · 이름을 바꿔 붙이지도 않는다. */
  | 'exists'
  /** (더하기 BA-3) 제목 속성은 이미 있다. */
  | 'title_exists'

export type DroppedItem = {
  readonly kind: 'property' | 'view'
  /** 제안에 쓰인 이름(없으면 빈 글). */
  readonly name: string
  /** 제안에 쓰인 타입(모르면 빈 글). */
  readonly type: string
  readonly reason: DroppedReason
  /** 화면에 그대로 보이는 한 줄. */
  readonly message: string
}

const MESSAGE: Readonly<Record<DroppedReason, string>> = {
  executable: '수식 · 롤업 · 관계 · 버튼처럼 실행되는 속성은 AI 가 만들지 않습니다. 필요하면 만든 뒤에 직접 더하세요.',
  unsupported_type: '지원하지 않는 속성 종류라 뺐습니다.',
  duplicate_title: '제목 속성은 하나뿐이라 뺐습니다.',
  name_empty: '이름이 없어 뺐습니다.',
  limit: '한 번에 만들 수 있는 수를 넘어 뺐습니다.',
  board_as_table: '보드의 그룹으로 삼을 선택 · 상태 속성이 없어 표로 만들었습니다.',
  no_date: '쓸 날짜 속성이 없어 뺐습니다.',
  exists: '같은 이름의 속성이 이미 있어 뺐습니다. 있는 속성은 고치지 않습니다.',
  title_exists: '제목 속성은 이미 있어 뺐습니다.',
}

/** 실행되는 속성 — 만들지 않는 까닭이 "사람이 승인한다" 인 것들. */
const EXECUTABLE_TYPES: ReadonlySet<string> = new Set([
  'formula',
  'rollup',
  'relation',
  'button',
  'unique_id',
  'verification',
  'created_time',
  'created_by',
  'last_edited_time',
  'last_edited_by',
])

const PROPERTY_TYPES: ReadonlySet<string> = new Set(MVP_PROPERTY_TYPES)

// ── 도우미 ────────────────────────────────────────────────────────────

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 공백을 접고 앞뒤를 자른다. 글이 아니면 빈 글. */
function clean(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
}

/** 상한 안으로 자른다(코드 포인트 단위 — 이모지를 반으로 가르지 않는다). */
function clip(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : chars.slice(0, max).join('').trim()
}

const lower = (s: string): string => s.toLowerCase()

/** 같은 이름(대소문자 무시)을 " 2" · " 3" 으로 가른다. `taken` 은 소문자 이름 집합 — 쓴 이름을 거기에 넣는다. */
function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(lower(name))) {
    taken.add(lower(name))
    return name
  }
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`
    const candidate = `${clip(name, BUILD_MAX_NAME - suffix.length)}${suffix}`
    if (!taken.has(lower(candidate))) {
      taken.add(lower(candidate))
      return candidate
    }
  }
}

function normalizeOptions(raw: unknown): BuildOption[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: BuildOption[] = []
  for (const item of raw) {
    const name = clip(clean(isObject(item) ? item.name : item), BUILD_MAX_NAME)
    if (name === '' || seen.has(lower(name))) continue
    seen.add(lower(name))
    const color = isObject(item) && isOptionColor(item.color) ? item.color : undefined
    out.push(color === undefined ? { name } : { name, color })
    if (out.length >= BUILD_MAX_OPTIONS) break
  }
  return out
}

// ── 정규화 ────────────────────────────────────────────────────────────

export type NormalizedBuild = { readonly spec: BuildSpec; readonly dropped: readonly DroppedItem[] }

/**
 * 검증하지 않은 값(LLM 의 JSON · 화면이 고쳐 보낸 JSON)을 만들 수 있는 구조로 다듬는다. 객체가 아니면 null — 그 밖에는 **늘 쓸 수 있는 꼴**을 낸다(이름이
 * 없으면 기본 이름 · 제목이 없으면 "이름" · 뷰가 없으면 표). 만들 수 없어 뺀 것은 `dropped` 에 싣는다.
 */
export function normalizeBuildSpec(raw: unknown): NormalizedBuild | null {
  if (!isObject(raw)) return null
  const dropped: DroppedItem[] = []
  const drop = (kind: DroppedItem['kind'], name: string, type: string, reason: DroppedReason) =>
    dropped.push({ kind, name, type, reason, message: MESSAGE[reason] })

  const name = clip(clean(raw.name), BUILD_MAX_DATABASE_NAME) || BUILD_DEFAULT_DATABASE_NAME
  const icon = typeof raw.icon === 'string' && isSingleEmoji(raw.icon.trim()) ? raw.icon.trim() : undefined

  // ── 프로퍼티 ──
  const rawProps = Array.isArray(raw.properties) ? raw.properties : []
  type Kept = { name: string; asked: string; type: MvpPropertyType; options?: BuildOption[] }
  const kept: Kept[] = []
  let title: Kept | null = null
  for (const item of rawProps) {
    if (!isObject(item)) continue
    const asked = clip(clean(item.name), BUILD_MAX_NAME)
    const type = clean(item.type).toLowerCase().replace(/[\s-]+/g, '_')
    if (type === 'title') {
      if (title !== null) drop('property', asked, type, 'duplicate_title')
      else title = { name: asked === '' ? BUILD_DEFAULT_TITLE_NAME : asked, asked, type: 'title' }
      continue
    }
    if (asked === '') {
      drop('property', '', type, 'name_empty')
      continue
    }
    if (!PROPERTY_TYPES.has(type)) {
      drop('property', asked, type, EXECUTABLE_TYPES.has(type) ? 'executable' : 'unsupported_type')
      continue
    }
    const entry: Kept = { name: asked, asked, type: type as MvpPropertyType }
    if (type === 'select' || type === 'multi_select') entry.options = normalizeOptions(item.options)
    kept.push(entry)
  }
  const first: Kept = title ?? { name: BUILD_DEFAULT_TITLE_NAME, asked: BUILD_DEFAULT_TITLE_NAME, type: 'title' }
  const ordered: Kept[] = [first]
  for (const k of kept) {
    if (ordered.length >= BUILD_MAX_PROPERTIES) {
      drop('property', k.asked, k.type, 'limit')
      continue
    }
    ordered.push(k)
  }
  // 이름 가르기 — 제목이 먼저 이름을 가진다. 뷰가 "제안에 쓰인 이름" 으로 찾을 수 있게 처음 쓴 이름 → 확정 이름을 적어 둔다
  const taken = new Set<string>()
  const finalByAsked = new Map<string, string>()
  const properties: BuildProperty[] = ordered.map((k) => {
    const finalName = uniqueName(k.name, taken)
    if (!finalByAsked.has(lower(k.asked))) finalByAsked.set(lower(k.asked), finalName)
    if (!finalByAsked.has(lower(finalName))) finalByAsked.set(lower(finalName), finalName)
    return k.options === undefined ? { name: finalName, type: k.type } : { name: finalName, type: k.type, options: k.options }
  })
  const findProp = (asked: string, types: readonly string[]): BuildProperty | undefined => {
    const hit = finalByAsked.get(lower(asked))
    const prop = properties.find((p) => p.name === hit)
    return prop !== undefined && types.includes(prop.type) ? prop : undefined
  }
  const firstOf = (types: readonly string[]): BuildProperty | undefined => properties.find((p) => types.includes(p.type))

  // ── 뷰 ──
  const rawViews = Array.isArray(raw.views) ? raw.views : []
  const viewTaken = new Set<string>()
  const views: BuildView[] = []
  for (const item of rawViews) {
    if (!isObject(item)) continue
    const type = clean(item.type).toLowerCase()
    const asked = clip(clean(item.name), BUILD_MAX_NAME)
    if (!(BUILD_VIEW_TYPES as readonly string[]).includes(type)) {
      drop('view', asked, type, 'unsupported_type')
      continue
    }
    if (views.length >= BUILD_MAX_VIEWS) {
      drop('view', asked, type, 'limit')
      continue
    }
    let viewType = type as BuildViewType
    let groupBy: string | undefined
    let dateProperty: string | undefined
    if (viewType === 'board') {
      const group = findProp(clean(item.groupBy), ['select', 'status']) ?? firstOf(['select', 'status'])
      if (group === undefined) {
        drop('view', asked, type, 'board_as_table')
        viewType = 'table'
      } else groupBy = group.name
    } else if (viewType === 'calendar' || viewType === 'timeline') {
      const date = findProp(clean(item.dateProperty), ['date']) ?? firstOf(['date'])
      if (date === undefined) {
        drop('view', asked, type, 'no_date')
        continue
      }
      dateProperty = date.name
    }
    const viewName = uniqueName(asked === '' ? VIEW_DEFAULT_NAME[viewType] : asked, viewTaken)
    views.push({
      name: viewName,
      type: viewType,
      ...(groupBy === undefined ? {} : { groupBy }),
      ...(dateProperty === undefined ? {} : { dateProperty }),
    })
  }
  if (views.length === 0) views.push({ name: uniqueName(VIEW_DEFAULT_NAME.table, viewTaken), type: 'table' })

  return { spec: { name, ...(icon === undefined ? {} : { icon }), properties, views }, dropped }
}

// ── 더하기(BA-3) ──────────────────────────────────────────────────────

/** 한 번에 더할 새 속성 · 새 뷰의 상한(BA-3 판결 ④). */
export const EXTEND_MAX_PROPERTIES = 20
export const EXTEND_MAX_VIEWS = 4

/** 더하기의 꼴 — 이름 · 아이콘 · 제목이 없다. 있는 것은 담지 않는다(추가만). */
export type ExtendSpec = {
  readonly properties: readonly BuildProperty[]
  readonly views: readonly BuildView[]
}

/** 지금 데이터베이스의 구조 — 이름 · 타입뿐이다(행 내용은 아니다). 정규화가 이름 겹침 · 짝 찾기에 쓴다. */
export type ExistingStructure = {
  readonly properties: readonly { readonly name: string; readonly type: string }[]
  readonly views: readonly { readonly name: string; readonly type: string }[]
}

export type NormalizedExtend = { readonly spec: ExtendSpec; readonly dropped: readonly DroppedItem[] }

/**
 * 더하기 제안을 **지금의 구조**에 맞춰 다듬는다(순수). 규칙은 `normalizeBuildSpec` 과 같되:
 *   · 제목은 뺀다(`title_exists`) · 있는 이름(대소문자 무시)과 같은 속성은 뺀다(`exists` — 이름을 바꿔 붙이지 않는다 · 있는 것을 고치지 않는다)
 *   · 뷰의 `groupBy` · `dateProperty` 는 **있는 것 + 새것** 중에서 찾는다
 *   · 새 속성 20 · 새 뷰 4 · 더한 뒤 총수는 `maxTotalProperties` 를 넘지 않는다(넘치는 것은 `limit`)
 *   · 뷰가 없어도 표를 채워 넣지 않는다 — 더할 것이 하나도 없으면 호출한 쪽이 `nothing_to_add` 로 본다
 * 객체가 아니면 null. **멱등**이다 — 같은 구조에 다시 먹여도 같다(적용이 제안이 저장한 꼴을 지금 구조로 다시 지난다).
 */
export function normalizeExtendSpec(raw: unknown, existing: ExistingStructure, limits: { readonly maxTotalProperties: number }): NormalizedExtend | null {
  if (!isObject(raw)) return null
  const dropped: DroppedItem[] = []
  const drop = (kind: DroppedItem['kind'], name: string, type: string, reason: DroppedReason) =>
    dropped.push({ kind, name, type, reason, message: MESSAGE[reason] })

  const taken = new Set(existing.properties.map((p) => lower(p.name)))
  const rawProps = Array.isArray(raw.properties) ? raw.properties : []
  type Kept = { asked: string; type: MvpPropertyType; options?: BuildOption[] }
  const kept: Kept[] = []
  for (const item of rawProps) {
    if (!isObject(item)) continue
    const asked = clip(clean(item.name), BUILD_MAX_NAME)
    const type = clean(item.type).toLowerCase().replace(/[\s-]+/g, '_')
    if (type === 'title') {
      drop('property', asked, type, 'title_exists')
      continue
    }
    if (asked === '') {
      drop('property', '', type, 'name_empty')
      continue
    }
    if (!PROPERTY_TYPES.has(type)) {
      drop('property', asked, type, EXECUTABLE_TYPES.has(type) ? 'executable' : 'unsupported_type')
      continue
    }
    if (taken.has(lower(asked))) {
      drop('property', asked, type, 'exists')
      continue
    }
    if (kept.length >= EXTEND_MAX_PROPERTIES || existing.properties.length + kept.length >= limits.maxTotalProperties) {
      drop('property', asked, type, 'limit')
      continue
    }
    const entry: Kept = { asked, type: type as MvpPropertyType }
    if (type === 'select' || type === 'multi_select') entry.options = normalizeOptions(item.options)
    kept.push(entry)
  }
  // 새 속성끼리 같은 이름은 " 2" 로 가른다(있는 이름과 겹치는 것은 위에서 뺐다 — 접미사가 있는 이름과 겹칠 때만 여기서 피한다)
  const finalByAsked = new Map<string, string>()
  const properties: BuildProperty[] = kept.map((k) => {
    const finalName = uniqueName(k.asked, taken)
    if (!finalByAsked.has(lower(k.asked))) finalByAsked.set(lower(k.asked), finalName)
    return k.options === undefined ? { name: finalName, type: k.type } : { name: finalName, type: k.type, options: k.options }
  })
  // 짝 찾기 — 있는 것 + 새것(새 속성의 처음 이름 → 확정 이름)
  const pool: { readonly name: string; readonly type: string }[] = [...existing.properties, ...properties]
  const findProp = (asked: string, types: readonly string[]): string | undefined => {
    const wanted = lower(asked)
    const hit = pool.find((p) => lower(p.name) === wanted) ?? pool.find((p) => p.name === finalByAsked.get(wanted))
    return hit !== undefined && types.includes(hit.type) ? hit.name : undefined
  }
  const firstOf = (types: readonly string[]): string | undefined => pool.find((p) => types.includes(p.type))?.name

  const rawViews = Array.isArray(raw.views) ? raw.views : []
  const viewTaken = new Set(existing.views.map((v) => lower(v.name)))
  const views: BuildView[] = []
  for (const item of rawViews) {
    if (!isObject(item)) continue
    const type = clean(item.type).toLowerCase()
    const asked = clip(clean(item.name), BUILD_MAX_NAME)
    if (!(BUILD_VIEW_TYPES as readonly string[]).includes(type)) {
      drop('view', asked, type, 'unsupported_type')
      continue
    }
    if (views.length >= EXTEND_MAX_VIEWS) {
      drop('view', asked, type, 'limit')
      continue
    }
    let viewType = type as BuildViewType
    let groupBy: string | undefined
    let dateProperty: string | undefined
    if (viewType === 'board') {
      const group = findProp(clean(item.groupBy), ['select', 'status']) ?? firstOf(['select', 'status'])
      if (group === undefined) {
        drop('view', asked, type, 'board_as_table')
        viewType = 'table'
      } else groupBy = group
    } else if (viewType === 'calendar' || viewType === 'timeline') {
      const date = findProp(clean(item.dateProperty), ['date']) ?? firstOf(['date'])
      if (date === undefined) {
        drop('view', asked, type, 'no_date')
        continue
      }
      dateProperty = date
    }
    const viewName = uniqueName(asked === '' ? VIEW_DEFAULT_NAME[viewType] : asked, viewTaken)
    views.push({
      name: viewName,
      type: viewType,
      ...(groupBy === undefined ? {} : { groupBy }),
      ...(dateProperty === undefined ? {} : { dateProperty }),
    })
  }
  return { spec: { properties, views }, dropped }
}

// ── JSON 뽑기 ─────────────────────────────────────────────────────────

/** `start` 에서 시작하는 `{ … }` 하나의 끝(포함)을 찾는다 — 글자열 안의 중괄호 · 이스케이프를 건너뛴다. 닫히지 않으면 -1. */
function matchingBrace(text: string, start: number): number {
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]!
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  return -1
}

/**
 * 모델의 답에서 **첫 JSON 객체**를 뽑는다 — ```json 울타리 · 앞뒤 설명 글을 허용한다. 객체를 뽑지 못하면 null(깨진 글 · 닫히지 않은 중괄호 ·
 * 객체가 아닌 JSON).
 */
export function extractJsonObject(text: string): unknown {
  for (let at = text.indexOf('{'); at !== -1; at = text.indexOf('{', at + 1)) {
    const end = matchingBrace(text, at)
    if (end === -1) continue
    try {
      const parsed: unknown = JSON.parse(text.slice(at, end + 1))
      if (isObject(parsed)) return parsed
    } catch {
      // 이 중괄호는 JSON 이 아니다 — 다음 것에서 다시
    }
  }
  return null
}

/**
 * 휴지통 목록의 거르기 · 쪽 넘김 · 원래 자리 — 순수 판정 (TF-1 · F-11-05 · 정본 §3.4 [보강 TF-1])
 *
 * 서버(`trash.ts` · `GET …/trash`)와 화면(`trash-list.tsx`)이 함께 쓴다 — 서버 모듈을 끌고 오지 않는다(화면 번들).
 */

/** 한 번에 받는 줄 수. */
export const TRASH_PAGE_SIZE = 50
/** 제목 검색어의 길이 상한 — 넘는 만큼은 잘린다. */
export const TRASH_QUERY_MAX = 200
/** 사람 거르기의 "나". */
export const TRASH_ME = 'me'

export type TrashFilters = {
  /** 제목에 든 글(비면 거르지 않는다). */
  readonly q: string
  /** 지운 사람 — `'me'` · 사람 id · null. */
  readonly by: string | null
  /** 마지막 편집자(지우기 전의) — 같은 모양. */
  readonly editor: string | null
  /** 위치 — `'private'`(내 개인 페이지) · `'workspace'`(워크스페이스 페이지) · 그 안을 볼 페이지의 id · null. */
  readonly in: string | null
  /** teamspace id · null. */
  readonly teamspace: string | null
}

export const NO_TRASH_FILTERS: TrashFilters = { q: '', by: null, editor: null, in: null, teamspace: null }

export const isTrashFiltered = (f: TrashFilters): boolean => f.q.trim() !== '' || f.by !== null || f.editor !== null || f.in !== null || f.teamspace !== null

/** 쪽의 끝 — 마지막 줄의 `(trashed_at, id)`. `at` 은 DB 가 적은 그대로의 글(마이크로초 — `Date` 로 옮기면 같은 시각의 줄이 겹치거나 빠진다). */
export type TrashCursor = { readonly at: string; readonly id: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STAMP = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01]) ([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?[+-]\d\d(:\d\d){0,2}$/

export const encodeTrashCursor = (cursor: TrashCursor): string => `${cursor.at}|${cursor.id}`

export function decodeTrashCursor(raw: string): TrashCursor | null {
  const [at, id, ...rest] = raw.split('|')
  if (rest.length > 0 || at === undefined || id === undefined || !STAMP.test(at) || !UUID.test(id)) return null
  // 달력에 없는 날(2월 30일)은 DB 가 던진다 — 여기서 막는다
  const day = new Date(`${at.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== at.slice(0, 10)) return null
  return { at, id }
}

/** `ILIKE` 의 글자 그대로 — `%` · `_` · `\` 는 뜻을 잃는다. */
export const likePattern = (q: string): string => `%${q.replace(/[\\%_]/g, '\\$&')}%`

export type TrashRequest = { readonly filters: TrashFilters; readonly cursor: TrashCursor | null }

const KEYS = ['q', 'by', 'editor', 'in', 'teamspace', 'cursor']

/** 주소의 매개변수를 읽는다 — 모르는 이름 · 되풀이 · 모양이 아닌 값은 null(400). 빈 값은 "거르지 않는다". */
export function parseTrashParams(params: URLSearchParams): TrashRequest | null {
  for (const key of params.keys()) {
    if (!KEYS.includes(key) || params.getAll(key).length > 1) return null
  }
  const read = (key: string): string | null => params.get(key) || null
  const by = read('by')
  const editor = read('editor')
  const within = read('in')
  const teamspace = read('teamspace')
  const raw = read('cursor')
  const person = (value: string | null) => value === null || value === TRASH_ME || UUID.test(value)
  if (!person(by) || !person(editor)) return null
  if (within !== null && within !== 'private' && within !== 'workspace' && !UUID.test(within)) return null
  if (teamspace !== null && !UUID.test(teamspace)) return null
  const cursor = raw === null ? null : decodeTrashCursor(raw)
  if (raw !== null && cursor === null) return null
  return { filters: { q: (params.get('q') ?? '').trim().slice(0, TRASH_QUERY_MAX), by, editor, in: within, teamspace }, cursor }
}

/** 화면 → 주소. 거르지 않는 것은 싣지 않는다. */
export function trashSearchParams(filters: TrashFilters, cursor: string | null = null): string {
  const params = new URLSearchParams()
  const q = filters.q.trim().slice(0, TRASH_QUERY_MAX)
  if (q !== '') params.set('q', q)
  for (const key of ['by', 'editor', 'in', 'teamspace'] as const) {
    const value = filters[key]
    if (value !== null) params.set(key, value)
  }
  if (cursor !== null) params.set('cursor', cursor)
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

// ── 원래 자리 ──────────────────────────────────────────────────────────

/** 조상 하나 — 페이지 · 데이터베이스가 아닌 블록(열 · 토글)도 경로에 선다. */
export type PlaceBlock = {
  readonly id: string
  readonly type: string
  readonly title: string
  readonly lifecycle: string
  /** 이 사람이 볼 수 있는가. */
  readonly visible: boolean
}

/** 맨 위 블록이 어느 구역인가 — `private_other` · 멤버가 아닌 teamspace 는 사이드바처럼 "공유됨"이다. */
export type PlaceRoot = { readonly parentType: string; readonly teamspaceName: string | null; readonly owner: 'none' | 'me' | 'other' }

const UNTITLED = '제목 없음'

/**
 * 원래 자리의 글 — 상위가 있으면 마지막 두 단(`상위 › 부모`), 없으면 구역 이름. **부모를 볼 수 없으면(또는 영구 삭제됐으면) null** —
 * 자리를 싣지 않는다. 할아버지를 볼 수 없으면 부모만.
 */
export function trashPlace(ancestors: readonly PlaceBlock[], root: PlaceRoot | null): string | null {
  const pages = ancestors.filter((a) => a.type === 'page' || a.type === 'database')
  if (pages.length === 0) {
    if (root === null) return null
    if (root.parentType === 'teamspace') return root.teamspaceName ?? '공유됨'
    if (root.parentType !== 'workspace') return null
    return root.owner === 'none' ? '워크스페이스 페이지' : root.owner === 'me' ? '개인 페이지' : '공유됨'
  }
  const shows = (a: PlaceBlock) => a.visible && a.lifecycle !== 'purged'
  const parent = pages[pages.length - 1]!
  if (!shows(parent)) return null
  const grand = pages.length > 1 ? pages[pages.length - 2]! : null
  return [grand !== null && shows(grand) ? grand : null, parent]
    .filter((a): a is PlaceBlock => a !== null)
    .map((a) => `${a.title || UNTITLED}${a.lifecycle === 'trashed' ? ' (휴지통)' : ''}`)
    .join(' › ')
}

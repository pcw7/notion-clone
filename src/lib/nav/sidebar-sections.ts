/**
 * 사이드바 구역 — 접기 · 숨기기 · 차례를 쿠키 하나에 (SS-1 · F-02-03 · F-07-16 · 정본 [보강 SS-1])
 *
 * 서버(레이아웃)와 브라우저가 함께 읽는다 — DOM · next/headers 가 없다. 서버가 처음부터 맞게 그려야 새로 고칠 때 튀지 않으므로
 * `localStorage` 가 아니라 쿠키다(SW-1 과 같다). 기기마다 하나이고 워크스페이스를 가르지 않는다.
 *
 * 값: 구역마다 한 글자를 차례대로 적고, 그 뒤에 접힘 `c` · 숨김 `h` · 마지막 수정순 `e`(SS-2 — `recent` 에는 없다)를 붙인다
 * (예: `wfchtspr` — 워크스페이스를 맨 위로 · 즐겨찾기는 접고 숨김). 기본과 같으면 쿠키를 지운다.
 */

/** 구역의 이름표 — 적힌 차례가 기본 차례다. */
export const SECTION_KEYS = ['favorites', 'teamspaces', 'shared', 'private', 'workspace', 'recent'] as const
export type SectionKey = (typeof SECTION_KEYS)[number]

export type SectionPrefs = {
  /** 여섯 구역 모두 — 한 번씩. */
  readonly order: readonly SectionKey[]
  readonly collapsed: readonly SectionKey[]
  readonly hidden: readonly SectionKey[]
  /** 맨 위 줄을 마지막 수정순으로 보는 구역(SS-2) — `recent` 는 늘 연 차례라 들지 않는다. */
  readonly edited: readonly SectionKey[]
}

export const DEFAULT_SECTION_PREFS: SectionPrefs = { order: SECTION_KEYS, collapsed: [], hidden: [], edited: [] }

/** 마지막 수정순 구역에서 줄 차례를 바꾸려 할 때의 말(SS-2). */
export const SORTED_ORDER_NOTICE = '마지막 수정순으로 보는 구역입니다'

export const SIDEBAR_SECTIONS_COOKIE = 'nc_sbs'
const MAX_AGE = 60 * 60 * 24 * 365
/** 이보다 긴 값은 우리가 쓴 것이 아니다. */
const MAX_LENGTH = 64

const LETTERS: Readonly<Record<SectionKey, string>> = { favorites: 'f', teamspaces: 't', shared: 's', private: 'p', workspace: 'w', recent: 'r' }

/** 화면이 부르는 이름 · 목적격 조사("즐겨찾기를 위로 옮겼습니다"). */
export const SECTION_LABELS: Readonly<Record<SectionKey, { readonly name: string; readonly object: '을' | '를' }>> = {
  favorites: { name: '즐겨찾기', object: '를' },
  teamspaces: { name: 'Teamspaces', object: '를' },
  shared: { name: '공유됨', object: '을' },
  private: { name: '개인 페이지', object: '를' },
  workspace: { name: '워크스페이스 페이지', object: '를' },
  recent: { name: '최근', object: '을' },
}

/** 그 구역들만 기본 차례로. */
const canonical = (keys: ReadonlySet<SectionKey>): SectionKey[] => SECTION_KEYS.filter((key) => keys.has(key))

/** 쿠키의 값을 읽는다 — 모르는 글자(그 뒤의 표시 포함) · 두 번째로 나온 구역은 버리고, 빠진 구역은 기본 자리에 넣는다. */
export function readSectionPrefs(raw: string | undefined | null): SectionPrefs {
  if (typeof raw !== 'string' || raw === '' || raw.length > MAX_LENGTH) return DEFAULT_SECTION_PREFS
  const order: SectionKey[] = []
  const collapsed = new Set<SectionKey>()
  const hidden = new Set<SectionKey>()
  const edited = new Set<SectionKey>()
  let current: SectionKey | null = null
  for (const letter of raw) {
    if (letter === 'c' || letter === 'h') {
      if (current !== null) (letter === 'c' ? collapsed : hidden).add(current)
      continue
    }
    if (letter === 'e') {
      if (current !== null && current !== 'recent') edited.add(current)
      continue
    }
    const key: SectionKey | undefined = SECTION_KEYS.find((k) => LETTERS[k] === letter)
    current = key === undefined || order.includes(key) ? null : key
    if (current !== null) order.push(current)
  }
  // 빠진 구역 — 기본 차례에서 앞선 것 중 가장 가까운 것 바로 뒤(없으면 맨 앞)
  SECTION_KEYS.forEach((key, index) => {
    if (order.includes(key)) return
    const before = SECTION_KEYS.slice(0, index).reverse().find((k) => order.includes(k))
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, key)
  })
  return { order, collapsed: canonical(collapsed), hidden: canonical(hidden), edited: canonical(edited) }
}

function encode(prefs: SectionPrefs): string {
  const flag = (on: readonly SectionKey[], key: SectionKey, letter: string): string => (on.includes(key) ? letter : '')
  return prefs.order.map((key) => `${LETTERS[key]}${flag(prefs.collapsed, key, 'c')}${flag(prefs.hidden, key, 'h')}${flag(prefs.edited, key, 'e')}`).join('')
}

/** 쿠키에 적을 값 — 기본과 같으면 null(지운다). */
export function sectionPrefsValue(prefs: SectionPrefs): string | null {
  const value = encode(prefs)
  return value === encode(DEFAULT_SECTION_PREFS) ? null : value
}

/** 브라우저가 쓰는 쿠키 한 줄(`HttpOnly` 가 아니다 — 화면이 쓴다). */
export function sidebarSectionsCookie(prefs: SectionPrefs): string {
  const value = sectionPrefsValue(prefs)
  return `${SIDEBAR_SECTIONS_COOKIE}=${value ?? ''}; path=/; max-age=${value === null ? 0 : MAX_AGE}; SameSite=Lax`
}

/** 접거나(`collapsed`) 숨기거나(`hidden`) 마지막 수정순으로(`edited`) — 바뀔 것이 없으면 같은 객체. */
export function setSectionFlag(prefs: SectionPrefs, flag: 'collapsed' | 'hidden' | 'edited', key: SectionKey, on: boolean): SectionPrefs {
  if (prefs[flag].includes(key) === on || (flag === 'edited' && key === 'recent')) return prefs
  const next = new Set(prefs[flag])
  if (on) next.add(key)
  else next.delete(key)
  return { ...prefs, [flag]: canonical(next) }
}

/** 그 방향의 가장 가까운 **보이는** 이웃 — `drawn` 에 없거나 숨긴 구역은 건너뛴다. 없으면 null(맨 위 · 맨 아래). */
export function sectionNeighbor(prefs: SectionPrefs, key: SectionKey, direction: -1 | 1, drawn: ReadonlySet<SectionKey>): SectionKey | null {
  for (let i = prefs.order.indexOf(key) + direction; i >= 0 && i < prefs.order.length; i += direction) {
    const other = prefs.order[i]!
    if (drawn.has(other) && !prefs.hidden.includes(other)) return other
  }
  return null
}

/** 보이는 이웃과 자리를 바꾼다 — 이웃이 없으면 같은 객체. */
export function moveSection(prefs: SectionPrefs, key: SectionKey, direction: -1 | 1, drawn: ReadonlySet<SectionKey>): SectionPrefs {
  const other = sectionNeighbor(prefs, key, direction, drawn)
  if (other === null) return prefs
  return { ...prefs, order: prefs.order.map((k) => (k === key ? other : k === other ? key : k)) }
}

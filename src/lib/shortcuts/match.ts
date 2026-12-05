/**
 * 전역 단축키 판정 — 키 이벤트가 레지스트리의 전역 키인가 (70번 트랙 KS-3 · F-12-01 · 순수 · DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.1 끝 [보강 KS-3]
 *
 * 전역 키를 듣는 파일은 모두 `matchesShortcut(e, '<id>')` 하나로 묻는다 — 한글 조합 검사 · Shift · Alt 정확 일치 · `code` 우선이 여기 한 곳이다.
 * 이 파일은 **첫 JS 에 든다** — 레지스트리 표(설명 · 절 · 편집기 키 52 항목)를 끌어오지 않도록 전역 키만의 작은 표(`GLOBAL_KEYS`)를 따로 둔다.
 * 레지스트리의 `global` 항목과 이 표가 같은지는 `registry.test.ts` 가 막는다(키 · id 양방향).
 *
 * 규칙
 *   · 한글 조합 중(`isComposing` · keyCode 229)이면 늘 거짓.
 *   · Shift · Alt 는 정확히 일치(표기에 없으면 눌려 있지 않아야 한다).
 *   · Mod — `mac` 을 알려 주면 맥은 meta · 그 밖은 ctrl 만. 알리지 않으면 `ctrl || meta`(편집기의 `Mod-` 바인딩과 같다 — 이 판정이 전에 쓰던 것).
 *   · 글쇠는 `code`(물리 키) 먼저 · 아니면 `key`(Shift 로 `key` 가 바뀌는 `/` · 한글 배열의 `ㅏ` 는 `code` 가 받는다).
 */

/** 전역 키 — 레지스트리 `source: 'global'` 항목의 `keys`(표기도 같다). */
export const GLOBAL_KEYS = {
  'open-search': ['Mod-k', 'Mod-p'],
  'open-shortcuts': ['Mod-Shift-/'],
  'toggle-theme': ['Mod-Shift-L'],
  'toggle-sidebar': ['Mod-\\'],
  'suggestion-mode': ['Mod-Alt-Shift-S'],
  'nav-back': ['Mod-['],
  'nav-forward': ['Mod-]'],
  'nav-up': ['Mod-Shift-U'],
  'copy-link': ['Mod-L'],
  'workspace-switch': ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => `Mod-Shift-${d}`),
  'ai-chat': ['Mod-Shift-J'],
} as const satisfies Record<string, readonly string[]>

export type GlobalShortcutId = keyof typeof GLOBAL_KEYS

/** 키 이벤트에서 읽는 것만 — `KeyboardEvent` 가 그대로 맞는다. */
export type ShortcutKeyEvent = {
  /** 없어도 된다(`code` 만으로 읽는 호출자 — 스위처). */
  readonly key?: string
  readonly code: string
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly isComposing?: boolean
  readonly keyCode?: number
}

/** 기호 글쇠의 물리 키 이름. */
const SYMBOL_CODE: Readonly<Record<string, string>> = { '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', '/': 'Slash' }

function keyMatches(e: ShortcutKeyEvent, key: string): boolean {
  const typed = e.key ?? ''
  if (/^[a-zA-Z]$/.test(key)) return e.code === `Key${key.toUpperCase()}` || typed.toLowerCase() === key.toLowerCase()
  if (/^[0-9]$/.test(key)) return e.code === `Digit${key}` || typed === key
  const code = SYMBOL_CODE[key]
  // 미국 배열에서 Shift+/ 의 `key` 는 `?` — `code` 가 받지만 `code` 가 다른 배열을 위해 `?` 도 받는다
  return (code !== undefined && e.code === code) || typed === key || (key === '/' && typed === '?')
}

function oneKeyMatches(e: ShortcutKeyEvent, spec: string, mac: boolean | undefined): boolean {
  const parts = spec.split('-')
  const key = parts[parts.length - 1]!
  const mods = parts.slice(0, -1)
  const mod = mods.includes('Mod')
  const modDown = mac === undefined ? e.ctrlKey || e.metaKey : mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (mod ? !modDown : e.ctrlKey || e.metaKey) return false
  if (e.shiftKey !== mods.includes('Shift') || e.altKey !== mods.includes('Alt')) return false
  return keyMatches(e, key)
}

/** 이 이벤트와 맞는 표기(`Mod-k` 꼴) — 맞는 것이 없으면 null. 한 id 가 여러 키를 덮을 때(`workspace-switch` · `open-search`) 어느 것인지 알려 준다. */
export function matchedShortcutKey(e: ShortcutKeyEvent, id: GlobalShortcutId, mac?: boolean): string | null {
  if (e.isComposing === true || e.keyCode === 229) return null
  for (const spec of GLOBAL_KEYS[id]) if (oneKeyMatches(e, spec, mac)) return spec
  return null
}

/** 이 키 이벤트가 그 전역 단축키인가 — 한글 조합 중이면 늘 거짓. `defaultPrevented` 는 보지 않는다(보는 쪽이 따로 거른다). */
export function matchesShortcut(e: ShortcutKeyEvent, id: GlobalShortcutId, mac?: boolean): boolean {
  return matchedShortcutKey(e, id, mac) !== null
}

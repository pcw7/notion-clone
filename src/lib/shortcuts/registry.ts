/**
 * 단축키 레지스트리 — 사람이 읽는 단축키 정의를 한 곳에 (70번 트랙 KS-1 · F-12-01 · 순수 · DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.1 끝 [보강 KS-1]
 *
 * 이 표는 **표시와 일치 검사의 진실**이다 — 바인딩 코드를 옮긴 것이 아니다(편집기의 바인딩은 `editor/keymap.ts` · 전역 키는 각 파일의 `keydown`).
 * 둘이 어긋나면 `registry.test.ts` 가 막는다.
 *
 *   · `source: 'keymap'` — `createEditorKeymap` 이 실제로 묶는 키. 키맵의 모든 키가 이 표에 있고, 이 표의 keymap 키가 모두 키맵에 있다.
 *   · `source: 'global'` — 듣는 파일이 `matchesShortcut(e, '<id>')`(`match.ts` — 첫 JS 의 작은 표 `GLOBAL_KEYS`)로 판정한다(KS-3). 시험이 소스를 읽어 모든 전역 항목이
 *     그렇게 판정되고, 넘기는 id 가 모두 이 표에 있고, `GLOBAL_KEYS` 가 이 표와 같고, keydown 을 듣는 파일이 Mod 키를 직접 비교하지 않음을 막는다.
 *   · `source: 'display'` — 도움말에만 적는 것(마크다운 입력 규칙 · 브라우저가 하는 일 따위). 검사하지 않는다.
 *
 * 같은 범위(`scope`) 안에서 같은 키가 둘이면 시험이 실패한다 — 범위가 다르면 같은 키가 다른 일을 해도 된다(`Mod-k` 는 전역에서 팔레트 · 편집기에서 링크).
 *
 * 키 표기는 `Mod-Shift-L` 꼴 — `Mod` 는 맥의 ⌘ · 그 밖의 Ctrl. 키맵과 맞출 때는 `normalizeKeys` 로 접어 비교한다(대소문자 · 수식어 차례).
 */

export type ShortcutScope = 'editor' | 'block-selection' | 'table' | 'code' | 'global' | 'database' | 'comment'
export type ShortcutSource = 'keymap' | 'global' | 'display'

/** 도움말의 절(묶음) — 이 차례로 그린다. */
export const SHORTCUT_GROUPS = [
  { id: 'general', label: '일반' },
  { id: 'navigation', label: '이동' },
  { id: 'text', label: '글자 꾸미기' },
  { id: 'blocks', label: '블록' },
  { id: 'selection', label: '블록 고르기' },
  { id: 'table', label: '표 · 코드' },
  { id: 'ai', label: 'AI' },
] as const
export type ShortcutGroupId = (typeof SHORTCUT_GROUPS)[number]['id']

export type Shortcut = {
  readonly id: string
  /** 실제 바인딩들 — 하나의 항목이 여러 키를 덮을 수 있다(`Mod-Alt-0` ~ `Mod-Alt-8`). */
  readonly keys: readonly string[]
  /** 화면에 적는 모양 — 없으면 첫 키. 여러 키를 한 줄로 줄일 때(`Mod-Alt-0~8`)만 쓴다. */
  readonly display?: string
  /** 맥에서 수식어 **자체가 다를 때**의 모양(NS-1 — 떨어진 블록은 `Alt+Shift` · 맥은 `⌘⇧`). 글자만 다른 것은 `formatShortcutKeys` 가 한다. */
  readonly macDisplay?: string
  readonly scope: ShortcutScope
  readonly group: ShortcutGroupId
  readonly label: string
  readonly source: ShortcutSource
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8'] as const

export const SHORTCUTS = [
  // ── 일반(전역) ───────────────────────────────────────────────────────
  { id: 'open-search', keys: ['Mod-k', 'Mod-p'], display: 'Mod-K', scope: 'global', group: 'general', label: '검색 · 커맨드 팔레트 열기', source: 'global' },
  { id: 'open-shortcuts', keys: ['Mod-Shift-/'], scope: 'global', group: 'general', label: '키보드 단축키 보기', source: 'global' },
  { id: 'toggle-theme', keys: ['Mod-Shift-L'], scope: 'global', group: 'general', label: '밝게 · 어둡게 바꾸기', source: 'global' },
  { id: 'toggle-sidebar', keys: ['Mod-\\'], scope: 'global', group: 'general', label: '사이드바 접기 · 펴기', source: 'global' },
  { id: 'suggestion-mode', keys: ['Mod-Alt-Shift-S'], scope: 'global', group: 'general', label: '제안 모드 켜고 끄기', source: 'global' },

  // ── 이동(전역) ───────────────────────────────────────────────────────
  { id: 'nav-back', keys: ['Mod-['], scope: 'global', group: 'navigation', label: '뒤로', source: 'global' },
  { id: 'nav-forward', keys: ['Mod-]'], scope: 'global', group: 'navigation', label: '앞으로', source: 'global' },
  { id: 'nav-up', keys: ['Mod-Shift-U'], scope: 'global', group: 'navigation', label: '상위 페이지로', source: 'global' },
  { id: 'copy-link', keys: ['Mod-L'], scope: 'global', group: 'navigation', label: '이 페이지의 링크 복사', source: 'global' },
  { id: 'workspace-switch', keys: [...DIGITS.slice(1), '9'].map((d) => `Mod-Shift-${d}`), display: 'Mod-Shift-1~9', scope: 'global', group: 'navigation', label: '워크스페이스 옮기기(목록의 n 번째)', source: 'global' },

  // ── AI ───────────────────────────────────────────────────────────────
  { id: 'ai-chat', keys: ['Mod-Shift-J'], scope: 'global', group: 'ai', label: 'AI 채팅 열기', source: 'global' },
  { id: 'ai-edit', keys: ['Mod-j'], scope: 'editor', group: 'ai', label: '고른 글을 AI 로 고치기', source: 'keymap' },
  { id: 'ai-ask', keys: ['Space'], display: 'Space', scope: 'editor', group: 'ai', label: '빈 줄에서 AI 에게 묻기 · 고른 이미지 크게 보기', source: 'keymap' },

  // ── 글자 꾸미기 ──────────────────────────────────────────────────────
  { id: 'bold', keys: ['Mod-b'], display: 'Mod-B', scope: 'editor', group: 'text', label: '굵게', source: 'keymap' },
  { id: 'italic', keys: ['Mod-i'], display: 'Mod-I', scope: 'editor', group: 'text', label: '기울임', source: 'keymap' },
  { id: 'underline', keys: ['Mod-u'], display: 'Mod-U', scope: 'editor', group: 'text', label: '밑줄', source: 'keymap' },
  { id: 'strikethrough', keys: ['Mod-Shift-s'], display: 'Mod-Shift-S', scope: 'editor', group: 'text', label: '취소선', source: 'keymap' },
  { id: 'code', keys: ['Mod-e'], display: 'Mod-E', scope: 'editor', group: 'text', label: '인라인 코드', source: 'keymap' },
  { id: 'link', keys: ['Mod-k'], display: 'Mod-K', scope: 'editor', group: 'text', label: '링크 넣기(글을 고른 채)', source: 'keymap' },
  { id: 'link-edit', keys: ['Alt-Enter'], display: 'Alt-Enter', scope: 'editor', group: 'text', label: '링크 고치기(캐럿이 링크 안에서)', source: 'keymap' },
  { id: 'inline-equation', keys: ['Mod-Shift-e'], display: 'Mod-Shift-E', scope: 'editor', group: 'text', label: '인라인 수식', source: 'keymap' },
  { id: 'reapply-color', keys: ['Mod-Shift-h'], display: 'Mod-Shift-H', scope: 'editor', group: 'text', label: '마지막으로 쓴 색 다시 칠하기', source: 'keymap' },
  { id: 'undo', keys: ['Mod-z'], display: 'Mod-Z', scope: 'editor', group: 'text', label: '되돌리기', source: 'keymap' },
  { id: 'redo', keys: ['Mod-Shift-z', 'Mod-y'], display: 'Mod-Shift-Z', scope: 'editor', group: 'text', label: '다시 하기', source: 'keymap' },

  // ── 블록 ─────────────────────────────────────────────────────────────
  { id: 'split-block', keys: ['Enter'], scope: 'editor', group: 'blocks', label: '블록 나누기(새 줄)', source: 'keymap' },
  { id: 'soft-break', keys: ['Shift-Enter'], scope: 'editor', group: 'blocks', label: '블록 안에서 줄 바꾸기', source: 'keymap' },
  { id: 'merge-backward', keys: ['Backspace'], scope: 'editor', group: 'blocks', label: '앞 블록과 합치기(줄 맨 앞에서)', source: 'keymap' },
  { id: 'merge-forward', keys: ['Delete'], scope: 'editor', group: 'blocks', label: '뒤 블록과 합치기(줄 맨 끝에서)', source: 'keymap' },
  { id: 'indent', keys: ['Tab'], scope: 'editor', group: 'blocks', label: '들여쓰기', source: 'keymap' },
  { id: 'outdent', keys: ['Shift-Tab'], scope: 'editor', group: 'blocks', label: '내어쓰기', source: 'keymap' },
  { id: 'turn-into', keys: DIGITS.map((d) => `Mod-Alt-${d}`), display: 'Mod-Alt-숫자', scope: 'editor', group: 'blocks', label: '블록 바꾸기(0 글 · 1~3 제목 · 4 할 일 · 5 글머리 · 6 번호 · 7 토글 · 8 코드)', source: 'keymap' },
  { id: 'move-blocks-up', keys: ['Mod-Shift-ArrowUp'], scope: 'editor', group: 'blocks', label: '블록을 위로 옮기기', source: 'keymap' },
  { id: 'move-blocks-down', keys: ['Mod-Shift-ArrowDown'], scope: 'editor', group: 'blocks', label: '블록을 아래로 옮기기', source: 'keymap' },
  { id: 'duplicate', keys: ['Mod-d'], display: 'Mod-D', scope: 'editor', group: 'blocks', label: '블록 복제', source: 'keymap' },
  { id: 'toggle-all', keys: ['Mod-Alt-t'], display: 'Mod-Alt-T', scope: 'editor', group: 'blocks', label: '이 페이지의 토글을 모두 열기 · 닫기(하나라도 닫혀 있으면 모두 연다)', source: 'keymap' },
  { id: 'block-menu', keys: ['Mod-/'], scope: 'editor', group: 'blocks', label: '블록 메뉴 열기', source: 'keymap' },
  { id: 'comment', keys: ['Mod-Shift-m'], display: 'Mod-Shift-M', scope: 'editor', group: 'blocks', label: '고른 글 · 블록에 코멘트', source: 'keymap' },
  // 코멘트 입력칸(CF-1 — 편집기의 키맵이 아니라 `comment-field.tsx` 가 묶는다)
  { id: 'comment-send', keys: ['Mod-Enter'], display: 'Mod-Enter', scope: 'comment', group: 'blocks', label: '코멘트 입력칸 — 보내기', source: 'display' },
  { id: 'select-block', keys: ['Escape'], display: 'Esc', scope: 'editor', group: 'blocks', label: '지금 블록 고르기', source: 'keymap' },
  { id: 'select-all-blocks', keys: ['Mod-a'], display: 'Mod-A', scope: 'editor', group: 'blocks', label: '모든 블록 고르기', source: 'keymap' },

  // ── 블록 고르기(캐럿이 없는 상태) ────────────────────────────────────
  { id: 'selection-edit', keys: ['Enter'], scope: 'block-selection', group: 'selection', label: '고른 블록 편집하기', source: 'keymap' },
  { id: 'selection-exit', keys: ['Escape'], display: 'Esc', scope: 'block-selection', group: 'selection', label: '고르기 끝내기', source: 'keymap' },
  { id: 'selection-up', keys: ['ArrowUp'], display: '↑', scope: 'block-selection', group: 'selection', label: '위 블록으로 고르기', source: 'keymap' },
  { id: 'selection-down', keys: ['ArrowDown'], display: '↓', scope: 'block-selection', group: 'selection', label: '아래 블록으로 고르기', source: 'keymap' },
  { id: 'selection-extend-up', keys: ['Shift-ArrowUp'], display: 'Shift-↑', scope: 'block-selection', group: 'selection', label: '위로 넓혀 고르기', source: 'keymap' },
  { id: 'selection-extend-down', keys: ['Shift-ArrowDown'], display: 'Shift-↓', scope: 'block-selection', group: 'selection', label: '아래로 넓혀 고르기', source: 'keymap' },
  { id: 'selection-delete', keys: ['Backspace', 'Delete'], display: 'Del', scope: 'block-selection', group: 'selection', label: '고른 블록 지우기', source: 'keymap' },
  // 누르기다(NS-1 · `block-selection-plugin.ts` 의 `isPickClick`)
  { id: 'selection-pick', keys: ['Alt-Shift-클릭'], macDisplay: 'Mod-Shift-클릭', scope: 'block-selection', group: 'selection', label: '떨어진 블록 더 고르기 · 빼기', source: 'display' },

  // ── 표 · 코드 ────────────────────────────────────────────────────────
  { id: 'table-next-cell', keys: ['Tab'], scope: 'table', group: 'table', label: '다음 칸으로(끝 칸이면 행 더하기)', source: 'keymap' },
  { id: 'table-prev-cell', keys: ['Shift-Tab'], scope: 'table', group: 'table', label: '앞 칸으로', source: 'keymap' },
  { id: 'table-cell-break', keys: ['Shift-Enter'], scope: 'table', group: 'table', label: '칸 안에서 줄 바꾸기', source: 'keymap' },
  { id: 'table-fill-down', keys: ['Mod-d'], display: 'Mod-D', scope: 'table', group: 'table', label: '고른 칸을 첫 행의 값으로 아래로 채우기', source: 'keymap' },
  { id: 'table-fill-right', keys: ['Mod-r'], display: 'Mod-R', scope: 'table', group: 'table', label: '고른 칸을 첫 열의 값으로 오른쪽으로 채우기', source: 'keymap' },
  // 데이터베이스 표의 행 고르기(MR-1) — 칸을 고른 채. 편집기의 표(위)와 범위가 다르다
  { id: 'database-select-row', keys: ['Shift-Space'], scope: 'database', group: 'table', label: '데이터베이스 표 — 고른 칸의 행 고르기 · 풀기', source: 'display' },
  { id: 'database-clear-rows', keys: ['Escape'], display: 'Esc', scope: 'database', group: 'table', label: '데이터베이스 표 — 고른 행 모두 풀기', source: 'display' },
  { id: 'database-fill-down', keys: ['Mod-d'], display: 'Mod-D', scope: 'database', group: 'table', label: '데이터베이스 표 — 고른 칸 범위를 첫 행의 값으로 아래로 채우기', source: 'display' },
  { id: 'code-indent', keys: ['Tab'], scope: 'code', group: 'table', label: '코드 들여쓰기(탭 글자)', source: 'keymap' },
  { id: 'code-outdent', keys: ['Shift-Tab'], scope: 'code', group: 'table', label: '코드 내어쓰기', source: 'keymap' },
  { id: 'code-exit', keys: ['Mod-Enter'], display: 'Mod-Enter', scope: 'code', group: 'table', label: '코드 블록에서 나가기', source: 'keymap' },
] as const satisfies readonly Shortcut[]

export type ShortcutId = (typeof SHORTCUTS)[number]['id']

const BY_ID: ReadonlyMap<string, Shortcut> = new Map(SHORTCUTS.map((s) => [s.id, s]))

export function shortcutById(id: ShortcutId): Shortcut {
  const found = BY_ID.get(id)
  if (found === undefined) throw new Error(`알 수 없는 단축키 id: ${id}`)
  return found
}

/** 화면에 적을 키(`Mod-Shift-L` 꼴) — `display` 가 있으면 그것, 없으면 첫 키. 블록 메뉴 · 서식 툴바의 `shortcut` 문자열도 이것이다. */
export function shortcutDisplay(id: ShortcutId): string {
  const s = shortcutById(id)
  return s.display ?? s.keys[0]!
}

/** 키를 수식어 · 글쇠로 가른다 — 마지막 조각이 글쇠다(`Mod--` 처럼 글쇠가 `-` 인 표기는 쓰지 않는다). */
export function splitKeys(keys: string): { readonly mod: boolean; readonly shift: boolean; readonly alt: boolean; readonly key: string } {
  const parts = keys.split('-')
  const key = parts[parts.length - 1]!
  const mods = parts.slice(0, -1)
  return { mod: mods.includes('Mod'), shift: mods.includes('Shift'), alt: mods.includes('Alt'), key }
}

/** 키맵(`Mod-d`)과 레지스트리(`Mod-D`)를 같은 모양으로 — 수식어는 Mod · Alt · Shift 차례 · 한 글자 글쇠는 소문자. */
export function normalizeKeys(keys: string): string {
  const { mod, shift, alt, key } = splitKeys(keys)
  const k = key.length === 1 ? key.toLowerCase() : key
  return [mod ? 'Mod' : null, alt ? 'Alt' : null, shift ? 'Shift' : null, k].filter((p): p is string => p !== null).join('-')
}

const MAC_GLYPH: Readonly<Record<string, string>> = { Mod: '⌘', Shift: '⇧', Alt: '⌥', Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', Backspace: '⌫', Delete: 'Del' }
const WIN_NAME: Readonly<Record<string, string>> = { Mod: 'Ctrl', Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓' }

/**
 * 키를 기기에 맞는 글로 — 맥은 `⌘⇧L`(붙여 쓴다), 그 밖은 `Ctrl+Shift+L`. 한 글자는 대문자로 적는다.
 * `Mod-Alt-숫자` · `Mod-Shift-1~9` 처럼 줄여 쓴 표시도 그대로 지나간다(마지막 조각이 글쇠가 아니어도 된다).
 */
export function formatShortcutKeys(keys: string, mac: boolean): string {
  const parts = keys.split('-').map((part) => {
    const named = (mac ? MAC_GLYPH : WIN_NAME)[part]
    if (named !== undefined) return named
    return part.length === 1 ? part.toUpperCase() : part
  })
  return mac ? parts.join('') : parts.join('+')
}

/** 한 항목을 기기에 맞는 글로 — 팔레트 줄 · 도움말이 쓴다. */
export function formatShortcut(id: ShortcutId, mac: boolean): string {
  return formatEntry(shortcutById(id), mac)
}

export function formatEntry(s: Shortcut, mac: boolean): string {
  return formatShortcutKeys((mac ? s.macDisplay : undefined) ?? s.display ?? s.keys[0]!, mac)
}

/** 도움말의 절마다 — 차례대로. 항목이 없는 절은 뺀다. */
export function shortcutSections(): { readonly group: (typeof SHORTCUT_GROUPS)[number]; readonly items: readonly Shortcut[] }[] {
  return SHORTCUT_GROUPS.map((group) => ({ group, items: SHORTCUTS.filter((s) => s.group === group.id) })).filter((s) => s.items.length > 0)
}

/** 설명 · 키 글로 거른다(도움말의 검색 칸) — 공백 · 대소문자는 보지 않는다. 비면 모두. */
export function filterShortcuts(items: readonly Shortcut[], query: string, mac: boolean): Shortcut[] {
  const q = query.replace(/\s+/g, '').toLowerCase()
  if (q === '') return [...items]
  return items.filter((s) => {
    const hay = `${s.label}${formatEntry(s, mac)}${formatEntry(s, !mac)}`
    return hay.replace(/\s+/g, '').toLowerCase().includes(q)
  })
}

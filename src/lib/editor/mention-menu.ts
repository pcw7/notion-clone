/**
 * `@` 멘션 메뉴 — F-07-08 (코멘트 5b조각)
 *
 * 슬래시 메뉴(`slash-menu.ts`)와 같은 뼈대다 — 트리거 조건 · 종료 조건이 이 파일의 요점이고, 후보 조회 · 팝업 · 키 조작은
 * 화면(`body-editor.tsx`)이 한다. 이 파일은 DOM 도 네트워크도 모른다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 트리거 — `@` 앞이 줄 시작 또는 공백일 때만
 * ──────────────────────────────────────────────────────────────────────
 *
 * 07 F-07-08 엣지 표: *"`@` 뒤에 공백 → 팝업 닫힘. **이메일 주소 입력을 방해하면 안 됨**"*. `a@b.com` 을 칠 때 `@` 앞에
 * 글자가 있으므로 열리지 않는다. 슬래시 메뉴가 `https://` 를 막는 것과 같은 한 줄이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 후보가 0건이어도 닫지 않는다 — 슬래시 메뉴와 다른 점
 * ──────────────────────────────────────────────────────────────────────
 *
 * 같은 엣지 표: *"후보 0건 → '새 페이지 만들기'만 남김. **팝업을 닫아버리면 안 됨**"*. 후보는 서버에 물어 늦게 오므로
 * 이 플러그인은 후보를 모른다 — 닫는 조건은 공백 · Esc · 캐럿이 벗어남 · 쿼리가 너무 길어짐뿐이다.
 *
 * **붙여넣기로 들어온 `@` 는 열지 않는다**(같은 표: "키 입력에만 반응"). 방금 바뀐 것이 글자 하나(`@`)일 때만 연다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * `[[` · `+` — 페이지 링크 (WL-1 · 정본 §3.4 [보강 WL-1])
 * ──────────────────────────────────────────────────────────────────────
 *
 * 01 F-01-03: 인라인 페이지 링크 트리거는 `@` · `[[` · `+` 세 가지다. 플러그인은 하나이고 상태의 `trigger` 가 가른다.
 * `[[` 는 앞이 무엇이든 열고 빈칸을 품으며, `]]` 를 치면 닫으면서 `closed` 를 한 번 알린다. `+` 는 `@` 와 같은 자리에서만 열고
 * 빈칸 · 글자가 아닌 첫 글자(`+1` · `++`)에서 닫는다. 셋 다 인라인 코드 안에서는 열지 않는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 넣는 것은 id 뿐이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 멘션 노드에 이름 · 제목을 싣지 않는다(정본 §3.9 `link_edge` 절 · `contracts/rich-text.ts` 멘션 절). 그리는 쪽이
 * 권한으로 거른 맵에서 읽는다(`node-views.ts` `mentionLabel`). 역인덱스는 여기서 쓰지 않는다 — 프로젝터가 쓴다(L1).
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'

import { browserTimeZone, dateMentionAttr, readChipReminder, type ChipReminder } from './date-mention.ts'
import { containerAt, findContainerById } from './pm-blocks.ts'
import { isPlainTextNode, MENTION_NODE } from './schema.ts'
import { excludedAt } from './synced-block.ts'

export type MentionTrigger = '@' | '[[' | '+'

export type MentionMenuState = {
  readonly active: boolean
  readonly trigger: MentionTrigger
  /** 트리거의 첫 글자의 위치. 넣을 때 여기부터 캐럿까지를 바꾼다. */
  readonly from: number
  /** 트리거 뒤에 입력된 문자열(`[[` 는 닫는 `]` 하나를 뺀 것). */
  readonly query: string
  /** `]]` 를 쳐서 닫히면 다음에 문서가 바뀔 때까지 있다 — `from`~`to` 가 `[[제목]]` 전체다. */
  readonly closed?: { readonly from: number; readonly to: number; readonly title: string }
}

/** 이보다 긴 쿼리는 멘션이 아니라 그냥 글이다 — 닫는다. */
export const MAX_MENTION_QUERY = 40
/** `[[` 는 빈칸을 품는 제목을 치므로 더 길다(WL-1). */
export const MAX_WIKI_QUERY = 60

const INACTIVE: MentionMenuState = { active: false, trigger: '@', from: -1, query: '' }

export const mentionMenuKey = new PluginKey<MentionMenuState>('mentionMenu')

/** 명시적으로 닫는다(Esc, 넣은 뒤). */
export function closeMentionMenu(tr: Transaction): Transaction {
  return tr.setMeta(mentionMenuKey, { close: true })
}

/** 트리거 글자가 줄 시작 · 공백 뒤에 있는가(코드 블록 밖에서) — `:` 자동완성(`emoji-menu.ts` · 7c-3b)도 같은 규칙이다. */
export function isTriggerPosition(state: EditorState, atPos: number): boolean {
  const $at = state.doc.resolve(atPos)
  // 코드 블록(평문 본문) 안의 `@` 는 글자다 — 멘션을 담을 수 없다(8a-1).
  if (!$at.parent.isTextblock || isPlainTextNode($at.parent)) return false
  if ($at.parentOffset === 0) return true
  const before = $at.parent.textBetween($at.parentOffset - 1, $at.parentOffset)
  return /\s/.test(before)
}

/** 이 트랜잭션이 넣은 글자가 정확히 한 글자인가 — 붙여넣기(여러 글자)와 키 입력을 가른다. `:` 자동완성도 쓴다. */
export function insertedExactlyOneChar(tr: Transaction): boolean {
  let inserted = 0
  for (const step of tr.steps) {
    const json = step.toJSON() as { stepType?: string; slice?: { content?: { text?: string }[] } }
    if (json.stepType !== 'replace') return false
    for (const node of json.slice?.content ?? []) inserted += node.text?.length ?? 1
  }
  return inserted === 1
}

function computeState(prev: MentionMenuState, tr: Transaction, next: EditorState): MentionMenuState {
  const meta = tr.getMeta(mentionMenuKey) as { close?: boolean } | undefined
  if (meta?.close) return INACTIVE

  // `]]` 의 자리는 **다음에 문서를 바꾸는 트랜잭션까지** 남긴다 — 덧붙은 트랜잭션 · 메타 트랜잭션이 덮으면 화면이 못 본다(`:` 와 같다)
  if (prev.closed !== undefined && (tr.getMeta('appendedTransaction') !== undefined || !tr.docChanged)) {
    const { from, to, title } = prev.closed
    return { ...INACTIVE, closed: { from: tr.mapping.map(from), to: tr.mapping.map(to), title } }
  }

  const { $from, empty } = next.selection
  if (!empty || !$from.parent.isTextblock || isPlainTextNode($from.parent)) return INACTIVE

  if (prev.active) return followMenu(prev, tr, next)

  if (!tr.docChanged || !insertedExactlyOneChar(tr)) return INACTIVE
  const head = next.selection.head
  if (head < 1) return INACTIVE
  const typed = next.doc.textBetween(head - 1, head)
  let trigger: MentionTrigger
  if (typed === '@' || typed === '+') {
    if (!isTriggerPosition(next, head - 1)) return INACTIVE
    trigger = typed
  } else if (typed === '[' && $from.parentOffset >= 2 && next.doc.textBetween(head - 2, head) === '[[') {
    trigger = '[['
  } else return INACTIVE

  const from = head - trigger.length
  const code = next.schema.marks.code
  if (code !== undefined && next.doc.rangeHasMark(from, head, code)) return INACTIVE
  return { active: true, trigger, from, query: '' }
}

/** 열려 있는 메뉴가 이 트랜잭션 뒤에도 서 있는가. */
function followMenu(prev: MentionMenuState, tr: Transaction, next: EditorState): MentionMenuState {
  const { $from, head } = next.selection
  const { trigger } = prev
  const from = tr.mapping.map(prev.from)
  const start = from + trigger.length
  if (head < start) return INACTIVE
  if (next.doc.resolve(from).parent !== $from.parent) return INACTIVE
  if (next.doc.textBetween(from, start) !== trigger) return INACTIVE

  if (trigger === '[[') {
    // 줄바꿈 · 원자(다른 칩)가 끼면 제목이 아니다
    const raw = next.doc.textBetween(start, head, '\n', '\n')
    if (raw.includes('\n')) return INACTIVE
    if (raw.endsWith(']]')) {
      const title = raw.slice(0, -2)
      return tr.docChanged && insertedExactlyOneChar(tr) ? { ...INACTIVE, closed: { from, to: head, title } } : INACTIVE
    }
    const query = raw.endsWith(']') ? raw.slice(0, -1) : raw
    return query.length > MAX_WIKI_QUERY ? INACTIVE : { active: true, trigger, from, query }
  }

  const query = next.doc.textBetween(start, head)
  if (/\s/.test(query) || query.length > MAX_MENTION_QUERY) return INACTIVE
  // `+1` · `++` · `+-` · `+82` 는 글이다
  if (trigger === '+' && query !== '' && !/^\p{L}/u.test(query)) return INACTIVE
  return { active: true, trigger, from, query }
}

/** 페이지 제목이 친 글과 꼭 같은가 — 앞뒤 빈칸 · 대소문자는 보지 않는다(`]]` 로 닫아 넣기). */
export function samePageTitle(typed: string, label: string): boolean {
  const wanted = typed.trim().toLowerCase()
  return wanted !== '' && label.trim().toLowerCase() === wanted
}

/** 이 자리에 하위 페이지를 만들 수 있는가 — 슬래시 메뉴의 "하위 페이지" 와 같은 배제 규칙(`excludedAt`). */
export function canCreateSubPageAt(state: EditorState): boolean {
  return !excludedAt(state.selection.$from).has('page')
}

/** 친 `트리거 + 글` 의 자리 — 문서 위치가 아니라 블록 id 로 든다. 원격 변경은 문서를 통째로 바꿔 위치가 맞지 않는다. */
export type TypedMention = { readonly blockId: string; readonly offset: number; readonly text: string }

export function typedMentionAt(state: EditorState): TypedMention | null {
  const menu = mentionMenuState(state)
  if (!menu.active) return null
  const blockId = containerAt(state.doc.resolve(menu.from))?.id
  if (blockId === undefined || blockId === null) return null
  return { blockId, offset: state.doc.resolve(menu.from).parentOffset, text: state.doc.textBetween(menu.from, state.selection.head) }
}

/** 지금 문서에서 그 글을 다시 찾는다 — 제자리에 없으면 그 블록 안에서 찾는다. 없으면 null. */
export function findTypedMention(doc: PmNode, typed: TypedMention): { from: number; to: number } | null {
  const block = findContainerById(doc, typed.blockId)
  if (block === null) return null
  let exact: number | null = null
  let other: number | null = null
  block.node.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const start = block.pos + 1 + pos + 1
    // 원자도 한 칸을 차지해야 글의 자리와 문서의 자리가 맞는다
    const text = node.textBetween(0, node.content.size, undefined, '￼')
    if (text.startsWith(typed.text, typed.offset)) exact ??= start + typed.offset
    const found = text.indexOf(typed.text)
    if (found >= 0) other ??= start + found
    return false
  })
  const from = exact ?? other
  return from === null ? null : { from, to: from + typed.text.length }
}

export function mentionMenuPlugin(): Plugin<MentionMenuState> {
  return new Plugin<MentionMenuState>({
    key: mentionMenuKey,
    state: {
      init: () => INACTIVE,
      apply: (tr, value, _old, next) => computeState(value, tr, next),
    },
  })
}

export function mentionMenuState(state: EditorState): MentionMenuState {
  return mentionMenuKey.getState(state) ?? INACTIVE
}

// ── 넣기 ──────────────────────────────────────────────────────────────

/** 사람 · 페이지(id 만) 또는 날짜(RM-1 — `start` 는 `YYYY-MM-DD`). 날짜는 값 자체가 내용이라 `plainText` 도 함께 넣는다. */
export type MentionPick =
  | { readonly kind: 'user' | 'page' | 'group'; readonly id: string }
  | { readonly kind: 'date'; readonly start: string; readonly reminder?: ChipReminder }

/**
 * `@쿼리` 를 멘션 노드로 바꾼다 — 한 트랜잭션이다(Cmd+Z 한 번에 돌아온다).
 *
 * 07 F-07-08 시나리오 3: *"트리거 문자와 입력한 검색어가 **모두 삭제되고** 그 자리에 mention 노드가 삽입된다."*
 * 뒤에 공백 하나를 붙인다 — 원자 바로 뒤에서 이어 치면 글자가 원자에 붙어 보인다.
 */
export function insertMention(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  pick: MentionPick,
): boolean {
  const menu = mentionMenuState(state)
  if (!menu.active) return false
  const tr = mentionChipTransaction(state, menu.from, state.selection.head, pick)
  if (tr === null) return false
  dispatch?.(closeMentionMenu(tr))
  return true
}

/** 날짜 칩의 pick — `remind` 면 리마인더(RM-2 · 리드 0 · 지금 브라우저의 타임존). `@` 메뉴와 `/날짜` · `/리마인더`(SA-1)가 함께 쓴다. */
export function dateMentionPick(start: string, remind: boolean): MentionPick {
  return { kind: 'date', start, ...(remind ? { reminder: { lead_minutes: 0, time_zone: browserTimeZone() } } : {}) }
}

/** `from`~`to` 의 글을 멘션 칩 + 뒤 공백으로 바꾸는 트랜잭션 — 캐럿은 그 뒤. 넣을 수 없는 스키마면 null. */
export function mentionChipTransaction(state: EditorState, from: number, to: number, pick: MentionPick): Transaction | null {
  const attrs =
    pick.kind === 'date'
      ? { mention: dateMentionAttr(pick.start), plainText: pick.start, reminder: readChipReminder(pick.reminder, pick.start) }
      : {
          mention:
            pick.kind === 'user'
              ? { type: 'user', user: { id: pick.id } }
              : pick.kind === 'group'
                ? { type: 'group', group: { id: pick.id } }
                : { type: 'page', page: { id: pick.id } },
          plainText: '',
        }
  const node = state.schema.nodes[MENTION_NODE]?.create(attrs)
  if (node === undefined) return null
  return state.tr.replaceWith(from, to, [node, state.schema.text(' ')])
}

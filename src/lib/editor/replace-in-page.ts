/**
 * 페이지 안 바꾸기 — 찾은 자리를 편집기 거래로 바꾼다 (FR-1 · F-07-05)
 *
 * 정본: 00-canonical-data-model.md §3.9 [보강 FR-1]
 *
 * 서버를 묻지 않는다 — 손으로 고치는 것과 같은 편집기 거래라 협업 · 오프라인 · 되돌리기는 지금의 편집 길이 맡는다. 찾기 막대와 함께 늦게
 * 받는 조각이다 — 첫 JS 에서 부르지 않는다.
 *
 *   · 새 글자는 매칭 **첫 글자의 서식**을 물려받는다(제안 mark 는 아니다 · 코드 블록은 서식이 없다)
 *   · 제안 mark 가 걸린 글자와 겹치는 매칭은 바꾸지 않는다(남의 제안을 말없이 바꾸지 않는다)
 *   · 모두 바꾸기는 **뒤에서부터** · 한 블록의 것은 하나씩 나눠 보낸다(`applyReplaceAll`) · 바꾼 자리는 다시 찾지 않는다(한 번 훑는다)
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { yUndoPluginKey } from 'y-prosemirror'

import { MAX_FIND_QUERY, findMatches, findStateOf, setFindQuery, stepFind, type FindMatch } from './find-in-page.ts'
import { isSuggestionMark, suggestingAuthor } from './suggestion-mode.ts'

/** 모두 바꾸기의 상한 — 넘으면 하나도 바꾸지 않는다. */
export const MAX_REPLACE_ALL = 10_000
/**
 * 모두 바꾸기 한 번이 보낼 크기의 어림 상한 — 협업 서버는 update 하나가 1MiB 를 넘으면 거부하고 그 편집을 버린다(`MAX_DOC_UPDATE_BYTES`).
 * 자리마다 새 글의 바이트 + `REPLACE_OVERHEAD_BYTES`(지움 · 새 항목 · 서식)로 어림한다.
 */
export const MAX_REPLACE_BYTES = 900 * 1024
export const REPLACE_OVERHEAD_BYTES = 60
/** 한 블록의 매칭을 나눠 보내는 거래 수의 상한 — 넘는 블록은 앞쪽의 남은 것이 마지막 거래에 함께 든다. */
export const MAX_REPLACE_ROUNDS = 50

/** 바꿀 말을 다듬는다 — 줄바꿈 · 원자의 자리표시는 넣지 않고, 검색어와 같은 길이까지. 빈 말은 지우기다. */
export function normalizeReplacement(raw: string): string {
  return raw.replace(/[\r\n￼]/g, '').slice(0, MAX_FIND_QUERY)
}

/** 매칭이 제안 mark 가 걸린 글자와 겹치는가(넣은 · 지운 · 서식 제안 모두). */
export function touchesSuggestion(doc: PmNode, match: FindMatch): boolean {
  let found = false
  doc.nodesBetween(match.from, match.to, (node) => {
    if (node.isInline && node.marks.some(isSuggestionMark)) found = true
    return !found
  })
  return found
}

function replaceMatch(tr: Transaction, match: FindMatch, text: string): void {
  if (text === '') {
    tr.delete(match.from, match.to)
    return
  }
  const marks = (tr.doc.nodeAt(match.from)?.marks ?? []).filter((m) => !isSuggestionMark(m))
  tr.replaceWith(match.from, match.to, tr.doc.type.schema.text(text, marks))
}

export type ReplaceCurrent =
  | { readonly kind: 'none' }
  /** 지금 매칭이 제안에 걸려 있다 — 거래는 다음 매칭으로 넘기기만 한다. */
  | { readonly kind: 'suggestion'; readonly tr: Transaction }
  | { readonly kind: 'replaced'; readonly tr: Transaction }

/** 지금 매칭 하나를 바꾸고 **바꾼 글 뒤의** 첫 매칭으로 — 바꿀 말이 검색어를 품어도 같은 자리를 다시 바꾸지 않는다. */
export function replaceCurrent(state: EditorState, replacement: string): ReplaceCurrent {
  const found = findStateOf(state)
  const match = found.matches[found.current]
  if (match === undefined || suggestingAuthor(state) !== null) return { kind: 'none' }
  if (touchesSuggestion(state.doc, match)) return { kind: 'suggestion', tr: stepFind(state.tr, 1) }
  const text = normalizeReplacement(replacement)
  const tr = state.tr
  replaceMatch(tr, match, text)
  return { kind: 'replaced', tr: setFindQuery(tr, found.query, match.from + text.length, found.caseSensitive) }
}

export type ReplaceAllPlan =
  | { readonly kind: 'none' }
  | { readonly kind: 'too_many' }
  | { readonly kind: 'too_large' }
  /** `targets` 는 문서 순서의 바꿀 자리(제안에 걸린 것은 뺐다 — 비었을 수 있다). */
  | { readonly kind: 'ready'; readonly targets: readonly FindMatch[]; readonly text: string; readonly skipped: number }

/** 문서 전체에서 바꿀 자리를 고른다 — 찾기의 표시 상한(1000)과 무관하게 센다. */
export function planReplaceAll(state: EditorState, replacement: string): ReplaceAllPlan {
  const { query, caseSensitive } = findStateOf(state)
  if (query === '' || suggestingAuthor(state) !== null) return { kind: 'none' }
  const all = findMatches(state.doc, query, caseSensitive, MAX_REPLACE_ALL + 1)
  if (all.length === 0) return { kind: 'none' }
  if (all.length > MAX_REPLACE_ALL) return { kind: 'too_many' }
  const targets = all.filter((m) => !touchesSuggestion(state.doc, m))
  const text = normalizeReplacement(replacement)
  if (targets.length * (new TextEncoder().encode(text).length + REPLACE_OVERHEAD_BYTES) > MAX_REPLACE_BYTES) return { kind: 'too_large' }
  return { kind: 'ready', targets, text, skipped: all.length - targets.length }
}

/** 편집기(`EditorView`) — 보낸 거래가 곧 `state` 에 든다. */
export type EditTarget = { readonly state: EditorState; dispatch(tr: Transaction): void }

/**
 * 고른 자리를 모두 바꾼다 — 바꾼 수. **한 블록의 매칭은 거래를 나눠 하나씩** 보낸다(거래 하나가 블록마다 뒤에서부터 하나 — 가장 많은 블록의
 * 매칭 수만큼 · 상한 `MAX_REPLACE_ROUNDS`). y-prosemirror 는 거래 하나가 한 글에 낸 여러 변경을 처음 ~ 끝 **한 구간**의 지움 · 넣음으로 쓴다 — 함께
 * 보내면 매칭 사이의 글자까지 새것이 되어, 거기 달린 코멘트가 떨어지고 남이 치던 자리가 밀린다. 되돌리기는 부르는 쪽이 한 걸음으로 묶는다
 * (`asOneUndoStep`). 한 번에 도는 동기 코드라 그 사이에 남의 편집이 끼지 않는다.
 */
export function applyReplaceAll(view: EditTarget, plan: { readonly targets: readonly FindMatch[]; readonly text: string }): number {
  const { targets, text } = plan
  const start = view.state.doc
  const was = targets.map((m) => start.textBetween(m.from, m.to))
  /** 거래마다 바꿀 `targets` 의 번호 — 뒤에서부터. */
  const rounds: number[][] = []
  let nth = 0
  let block = -1
  for (let i = targets.length - 1; i >= 0; i -= 1) {
    const at = start.resolve(targets[i]!.from).start()
    nth = at === block ? Math.min(nth + 1, MAX_REPLACE_ROUNDS - 1) : 0
    block = at
    ;(rounds[nth] ??= []).push(i)
  }

  const done = new Uint8Array(targets.length)
  let count = 0
  for (const round of rounds) {
    const { tr } = view.state
    // 앞의 거래들이 이 자리보다 앞에서 바꾼 만큼 밀렸다
    let ahead = count
    let at = targets.length
    const now: number[] = []
    for (const i of round) {
      while (at > i) {
        at -= 1
        ahead -= done[at]!
      }
      const size = was[i]!.length
      const from = targets[i]!.from + ahead * (text.length - size)
      // 밀린 셈이 어긋났으면(보내는 사이 다른 것이 문서를 고쳤다) 엉뚱한 글자를 바꾸지 않는다
      if (tr.doc.textBetween(from, from + size) !== was[i]) continue
      replaceMatch(tr, { from, to: from + size }, text)
      now.push(i)
    }
    if (now.length === 0) continue
    view.dispatch(tr)
    for (const i of now) done[i] = 1
    count += now.length
  }
  return count
}

/** `run` 이 보낸 것을 되돌리기 한 걸음으로 — 앞뒤의 타이핑과 떼고, 여러 거래가 오래 걸려도 나뉘지 않는다. */
export function asOneUndoStep(state: EditorState, run: () => void): void {
  const manager = (yUndoPluginKey.getState(state) as { undoManager?: { captureTimeout: number; stopCapturing: () => void } } | undefined)?.undoManager
  if (manager === undefined) return run()
  const { captureTimeout } = manager
  manager.stopCapturing()
  manager.captureTimeout = Infinity
  try {
    run()
  } finally {
    manager.captureTimeout = captureTimeout
    manager.stopCapturing()
  }
}

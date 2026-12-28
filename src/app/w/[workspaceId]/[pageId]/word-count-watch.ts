/**
 * 단어 수 · 글자 수 (CN-1 · 정본 §3.4 [보강 CN-1]) — 페이지 메뉴를 열 때에야 받고 셈한다(타자마다 셈하지 않는다). 자리는 `page-menu.tsx` 의 `PageMenuWordCount`.
 *
 *   - **다음 그림 뒤에** — 메뉴가 먼저 뜨고 셈한다(블록이 1만 개여도 여는 것이 늦지 않다).
 *   - **열려 있는 동안** — 0.5초마다 문서 · 선택이 같은 것인지만 견주고, 달라졌을 때(동료의 편집)만 다시 센다.
 *   - **고른 부분** — 열 때 글자가 골라져 있었으면 그 줄을 더 둔다. 메뉴의 글을 눌러 화면의 선택이 풀려도 남는다.
 */

import type { EditorView } from '@tiptap/pm/view'

import { countPieces, docPieces, formatCount } from '@/lib/editor/word-count'
import { BODY_VIEW_EVENT, type BodyViewRequest } from './word-count-events'

const RECOUNT_MS = 500

/** 보일 두 줄 — 빈 글은 셈하는 동안의 자리다. `selected` 가 null 이면 그 줄이 없다. */
export type CountLines = { readonly selected: string | null; readonly total: string }

function bodyView(pageId: string): EditorView | undefined {
  const detail: BodyViewRequest = { pageId }
  window.dispatchEvent(new CustomEvent(BODY_VIEW_EVENT, { detail }))
  return detail.view
}

/**
 * 글자를 골라 둔 채 열었는가. 편집기의 선택은 포커스가 떠나도 남는다 — "···" 를 누르면 화면의 선택은 접혀도 자리는 본문 안에 남고, 제목 칸
 * 같은 다른 곳에 갔다 왔으면 본문 밖이다(그때의 옛 선택은 세지 않는다). 표의 여러 칸은 편집기의 선택만 본다.
 */
function selectionShown(view: EditorView): boolean {
  const { selection } = view.state
  if (selection.empty) return false
  return selection.ranges.length > 1 || view.dom.contains(window.getSelection()?.anchorNode ?? null)
}

function linesOf(view: EditorView, withSelection: boolean): CountLines {
  const { doc, selection } = view.state
  // 멘션 칩의 이름 — 앞의 아이콘 · 뒤의 검증 표시는 요소라 빠지고 바로 아래의 글만 남는다
  const mentionText = (pos: number): string => {
    let text = ''
    for (const child of view.nodeDOM(pos)?.childNodes ?? []) if (child.nodeType === Node.TEXT_NODE) text += child.textContent
    return text
  }
  const total = formatCount(countPieces(docPieces(doc, 0, doc.content.size, mentionText)))
  if (!withSelection || selection.empty) return { selected: null, total }
  const picked = countPieces(selection.ranges.flatMap((r) => docPieces(doc, r.$from.pos, r.$to.pos, mentionText)))
  // 글이 없는 선택(그림 하나 …)은 줄을 두지 않는다
  return { selected: picked.chars > 0 ? `고른 부분: ${formatCount(picked)}` : null, total }
}

/** 메뉴가 열려 있는 동안 세어 `show` 에 준다 — 돌려주는 함수를 부르면 멈춘다. */
export function watchWordCount(pageId: string, show: (lines: CountLines) => void): () => void {
  let withSelection: boolean | undefined
  let seen: { doc: unknown; selection: unknown } | null = null
  const recount = (): void => {
    const view = bodyView(pageId)
    if (view === undefined) return
    withSelection ??= selectionShown(view)
    const { doc, selection } = view.state
    if (seen !== null && seen.doc === doc && (!withSelection || seen.selection === selection)) return
    seen = { doc, selection }
    show(linesOf(view, withSelection))
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let interval: ReturnType<typeof setInterval> | undefined
  const frame = requestAnimationFrame(() => {
    const view = bodyView(pageId)
    if (view !== undefined) withSelection = selectionShown(view)
    // 고른 부분의 줄 자리도 먼저 잡는다
    if (withSelection === true) show({ selected: '', total: '' })
    timer = setTimeout(() => {
      recount()
      interval = setInterval(recount, RECOUNT_MS)
    }, 0)
  })
  return () => {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    clearInterval(interval)
  }
}

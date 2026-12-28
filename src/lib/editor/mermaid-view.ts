/**
 * 코드 블록 노드 뷰의 Mermaid 부분 — 보기 고르기와 그림 (MM-1) · `code-view.ts` 가 언어가 Mermaid 일 때만 늦게 받는다
 *
 *   div.blk-code-block[data-code-view=split|preview|code][data-code-caret]
 *     pre.blk-code          ← 코드 보기 · 나눠 보기 · (미리보기면 그림이 있는 동안 화면에서만 감춘다 — CSS · 캐럿이 들어와 있으면 드러낸다)
 *     div.mermaid-figure    ← 그림(`mermaid-figure.ts`)
 *     div.blk-code-bar      ← 언어 옆에 보기 고르기(select)
 *
 * 읽기 전용에서 고른 보기는 문서에 쓰지 않는다 — 노드 뷰가 다시 만들어져도 남게 편집기 · 블록마다 들고 있는다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import { setCodeFormatCommand } from './code-block.ts'
import { createMermaidFigure } from './mermaid-figure.ts'
import { codeViewOf, CODE_VIEWS, type CodeView } from './mermaid-result.ts'
import { selectBlockAt } from './synced-block-view.ts'

const localViews = new WeakMap<EditorView, Map<string, CodeView>>()

export type MermaidView = {
  update(node: PmNode): void
  destroy(): void
}

export function mountMermaidView(
  dom: HTMLElement,
  bar: HTMLElement,
  view: EditorView,
  getPos: () => number | undefined,
  blockId: () => string,
  initial: PmNode,
): MermaidView {
  let node = initial
  const figure = createMermaidFigure()
  figure.element.contentEditable = 'false'
  bar.before(figure.element)

  const select = document.createElement('select')
  select.className = 'blk-code-view'
  select.dataset.testid = 'code-view-select'
  select.setAttribute('aria-label', '보기')
  // 다른 버튼처럼 — 편집 중에는 탭 순서에 두지 않고, 읽기 전용에서만 선다(`code-view.ts` 머리말)
  select.dataset.readonlyTab = ''
  select.tabIndex = view.editable ? -1 : 0
  for (const [value, label] of CODE_VIEWS) select.add(new Option(label, value))
  // 언어 버튼(과 읽기 전용의 언어 글자) 바로 뒤
  bar.children[1]?.after(select)

  const render = (): void => {
    const id = blockId()
    const local = view.editable ? undefined : localViews.get(view)?.get(id)
    const current = local ?? codeViewOf(node.attrs.format)
    if (dom.dataset.codeView !== current) dom.dataset.codeView = current
    if (select.value !== current) select.value = current
    figure.update(node.textContent)
  }

  const choose = (next: CodeView): void => {
    const id = blockId()
    if (id === '') return
    if (view.editable) {
      localViews.get(view)?.delete(id)
      setCodeFormatCommand(id, { code_view: next })(view.state, view.dispatch.bind(view))
    } else {
      const map = localViews.get(view) ?? new Map<string, CodeView>()
      localViews.set(view, map.set(id, next))
    }
    render()
    // 캐럿이 코드에 있던 채로 미리보기를 골랐다 — 감춘다. 이어서 치거나 캐럿을 옮기면 다시 드러난다
    dom.removeAttribute('data-code-caret')
  }

  select.addEventListener('change', () => choose(select.value as CodeView))
  // 미리보기의 그림 — 누르면 블록을 고른다(코드를 고치려면 보기를 바꾼다) · 두 번 누르면 나눠 보기
  figure.element.addEventListener('mousedown', (event) => event.preventDefault())
  figure.element.addEventListener('click', () => {
    if (!view.editable || dom.dataset.codeView !== 'preview') return
    if (selectBlockAt(view, getPos)) view.focus()
  })
  figure.element.addEventListener('dblclick', () => {
    if (dom.dataset.codeView === 'preview') choose('split')
  })

  // 미리보기에서 캐럿이 코드에 들어오면(오른쪽 화살표 …) 코드를 드러낸다 — 보이지 않는 글을 고치게 두지 않는다
  const syncCaret = (): void => {
    const pos = getPos()
    const { selection } = view.state
    const inside = pos !== undefined && selection instanceof TextSelection && selection.from > pos && selection.to < pos + node.nodeSize
    dom.toggleAttribute('data-code-caret', inside && view.hasFocus())
  }
  // 편집기가 이 선택을 제 상태에 옮긴 뒤에 읽는다 — 듣는 차례는 편집기가 앞이라는 보장이 없다(갱신마다 다시 단다)
  let frame = 0
  const onSelectionChange = (): void => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(syncCaret)
  }
  document.addEventListener('selectionchange', onSelectionChange)

  render()
  syncCaret()

  return {
    update(updated) {
      const typed = updated.textContent !== node.textContent
      node = updated
      render()
      if (typed) syncCaret()
    },
    destroy() {
      document.removeEventListener('selectionchange', onSelectionChange)
      cancelAnimationFrame(frame)
      dom.removeAttribute('data-code-caret')
      figure.destroy()
      select.remove()
      delete dom.dataset.codeView
    },
  }
}

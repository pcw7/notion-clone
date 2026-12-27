/**
 * 빈 토글 안내 — 자식 없는 토글 · 토글 제목 아래의 옅은 한 줄 (TG-1 · F-01-13)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 TG-1]
 *
 * **데코레이션 위젯**이다 — 문서 · 복사 · 내보내기 · 게시 화면에 나오지 않는다. 읽기 전용 · 접힌 토글에서는 CSS 가 숨긴다(`editor.css`
 * `.blk-toggle-empty` — 접힘은 화살표의 `aria-expanded` 를 따른다). 그래서 이 플러그인은 문서만 본다.
 *
 * 글자마다 문서 전체를 훑지 않는다 — 노드는 불변이라 바뀌지 않은 하위 트리는 같은 객체다. 하위 트리마다 빈 토글의 자리를 기억해 두고
 * (`WeakMap`), 바뀐 블록만 다시 셈한다. 위젯 집합은 자리를 옮겨 쓰고 셈과 어긋날 때만 새로 만든다 — 협업 바인딩이 문서를 통째로 갈아 끼우는
 * 트랜잭션에도 그대로 선다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type Command } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { closeHistory } from '@tiptap/pm/history'

import { blockIdOf } from './attr-read.ts'
import { newBlockId } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'
import { isToggleContent } from './toggle-all.ts'

export const EMPTY_TOGGLE_TEXT = '빈 토글입니다. 눌러서 내용을 넣으세요.'

export const emptyTogglePluginKey = new PluginKey<DecorationSet>('emptyToggle')

/** 노드 시작 자리에서 잰 위젯 자리(내용 노드 바로 뒤). */
export type EmptyToggle = { readonly offset: number; readonly blockId: string }

const NONE: readonly EmptyToggle[] = []
const cache = new WeakMap<PmNode, readonly EmptyToggle[]>()

/** 컨테이너(또는 그룹) 안의 빈 토글들 — 노드 객체마다 한 번만 셈한다. */
export function emptyTogglesIn(node: PmNode): readonly EmptyToggle[] {
  const known = cache.get(node)
  if (known !== undefined) return known
  let found = NONE
  const name = node.type.name
  if (name === 'blockContainer' && node.childCount === 1) {
    const content = node.child(0)
    const blockId = blockIdOf(node)
    if (blockId !== '' && isToggleContent(content)) found = [{ offset: 1 + content.nodeSize, blockId }]
  } else if (name === 'blockContainer' || name === 'blockGroup' || name === 'doc') {
    const out: EmptyToggle[] = []
    node.forEach((child, offset) => {
      const childName = child.type.name
      if (childName !== 'blockContainer' && childName !== 'blockGroup') return
      for (const t of emptyTogglesIn(child)) out.push({ offset: 1 + offset + t.offset, blockId: t.blockId })
    })
    if (out.length > 0) found = out
  }
  cache.set(node, found)
  return found
}

/**
 * 편집기의 맨 위 노드 안의 빈 토글들 — 문서 자리(0 = 맨 위 노드의 첫 자식 앞). 맨 위 노드가 늘 `doc` 는 아니다: 동기화 블록 사본의 중첩
 * 편집기는 `blockGroup` 이 맨 위다. 그래서 이름을 보지 않고 여는 자리 하나를 뺀다.
 */
export function emptyTogglesOf(root: PmNode): readonly EmptyToggle[] {
  return emptyTogglesIn(root).map((t) => ({ offset: t.offset - 1, blockId: t.blockId }))
}

/** 빈 토글에 빈 문단 자식 하나를 넣고 캐럿을 그 안에 둔다(되돌리기 한 번). 비어 있지 않으면 false. */
export function fillEmptyToggleCommand(blockId: string, newId: () => string = newBlockId): Command {
  return (state, dispatch) => {
    const info = findContainerById(state.doc, blockId)
    if (info === null || info.node.childCount !== 1 || !isToggleContent(info.node.child(0))) return false
    if (dispatch) {
      const id = newId()
      const at = info.pos + 1 + info.node.child(0).nodeSize
      const group = blockSchema.nodes.blockGroup.create(
        null,
        blockSchema.nodes.blockContainer.create({ blockId: id }, blockSchema.nodes.paragraph.create({ props: {}, format: {} })),
      )
      const tr = state.tr.insert(at, group)
      // 그룹 여는 자리 · 컨테이너 여는 자리 · 문단 여는 자리
      tr.setSelection(TextSelection.create(tr.doc, at + 3))
      dispatch(closeHistory(tr).scrollIntoView())
    }
    return true
  }
}

function hintButton(view: EditorView, blockId: string): HTMLElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'blk-toggle-empty'
  button.contentEditable = 'false'
  // 탭 자리를 만들지 않는다 — 키보드는 제목 줄의 Enter · Tab 이 같은 일을 한다. 화면 읽기 프로그램에는 단추다.
  button.tabIndex = -1
  button.textContent = EMPTY_TOGGLE_TEXT
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', () => {
    if (!view.editable) return
    fillEmptyToggleCommand(blockId)(view.state, view.dispatch.bind(view))
    view.focus()
  })
  return button
}

function decorate(doc: PmNode): DecorationSet {
  return DecorationSet.create(
    doc,
    emptyTogglesOf(doc).map(({ offset, blockId }) =>
      Decoration.widget(offset, (view) => hintButton(view, blockId), {
        key: `empty-toggle:${blockId}`,
        stopEvent: () => true,
        ignoreSelection: true,
        blockId,
      }),
    ),
  )
}

/**
 * 옮겨 온 위젯이 지금 문서의 빈 토글과 같은가. 같으면 집합을 새로 만들지 않는다 — 만드는 값은 문서 크기에 비례한다(블록 5,000개에서
 * 글자마다 1ms 남짓). 옮기는 값은 바뀐 곳만큼이다. 협업 바인딩의 통째 갈아 끼우기처럼 위젯이 떨어져 나가면 어긋나므로 새로 만든다.
 */
function stillRight(set: DecorationSet, doc: PmNode): boolean {
  const wanted = emptyTogglesOf(doc)
  const have = set.find()
  if (have.length !== wanted.length) return false
  const at = new Set(have.map((d) => `${d.from}:${(d.spec as { blockId: string }).blockId}`))
  return wanted.every((t) => at.has(`${t.offset}:${t.blockId}`))
}

export function emptyTogglePlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: emptyTogglePluginKey,
    state: {
      init: (_, state) => decorate(state.doc),
      apply: (tr, old) => {
        if (!tr.docChanged) return old
        const moved = old.map(tr.mapping, tr.doc)
        return stillRight(moved, tr.doc) ? moved : decorate(tr.doc)
      },
    },
    props: {
      decorations(state) {
        return emptyTogglePluginKey.getState(state)
      },
    },
  })
}

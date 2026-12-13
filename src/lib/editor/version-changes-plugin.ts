/**
 * 버전 미리보기의 "바뀐 곳" 표시 — 블록 컨테이너의 node decoration (87번 트랙 VH-2 · F-11-01)
 *
 * 표시할 블록 id 를 플러그인 상태에 두고, 컨테이너(`blockContainer`)에 `data-version-change="added|changed"` 를 단다. 문서를 고치지
 * 않는다(읽기 전용 미리보기 · DOM 을 직접 만지지 않는다). 켜고 끄기 · id 바꾸기는 `setVersionChanges` 메타 트랜잭션 하나다.
 */

import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

import { blockIdOf } from './attr-read.ts'

export type VersionChangeMarks = { readonly added: readonly string[]; readonly changed: readonly string[] }

type PluginState = { readonly marks: VersionChangeMarks | null; readonly set: DecorationSet }

export const versionChangesKey = new PluginKey<PluginState>('versionChanges')

function build(state: EditorState, marks: VersionChangeMarks | null): DecorationSet {
  if (marks === null) return DecorationSet.empty
  const kind = new Map<string, 'added' | 'changed'>()
  for (const id of marks.changed) kind.set(id, 'changed')
  for (const id of marks.added) kind.set(id, 'added')
  if (kind.size === 0) return DecorationSet.empty
  const out: Decoration[] = []
  state.doc.descendants((node, pos) => {
    if (node.type.name !== 'blockContainer') return true
    const which = kind.get(blockIdOf(node))
    if (which !== undefined) out.push(Decoration.node(pos, pos + node.nodeSize, { 'data-version-change': which }))
    return true
  })
  return DecorationSet.create(state.doc, out)
}

export function versionChangesPlugin(): Plugin<PluginState> {
  return new Plugin<PluginState>({
    key: versionChangesKey,
    state: {
      init: () => ({ marks: null, set: DecorationSet.empty }),
      apply(tr: Transaction, value, _old, next) {
        const meta = tr.getMeta(versionChangesKey) as { marks: VersionChangeMarks | null } | undefined
        if (meta !== undefined) return { marks: meta.marks, set: build(next, meta.marks) }
        return tr.docChanged ? { marks: value.marks, set: build(next, value.marks) } : value
      },
    },
    props: {
      decorations: (state) => versionChangesKey.getState(state)?.set ?? DecorationSet.empty,
    },
  })
}

/** 표시할 블록을 바꾼다 — `null` 이면 지운다. */
export function setVersionChanges(tr: Transaction, marks: VersionChangeMarks | null): Transaction {
  return tr.setMeta(versionChangesKey, { marks })
}

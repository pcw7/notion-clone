/**
 * 제목에서 본문 첫머리로 (HT-1 · 정본 [보강 HT-1]) — `body-tail.ts` 의 짝.
 *
 * `create`(Enter): 첫 블록이 **빈 문단**이면 거기에 캐럿, 아니면 맨 앞에 새 문단(노션과 같다). 아니면(↓) 첫 글자 앞에 캐럿만.
 * 제안 모드에서는 만들지 않는다 — BE-1 과 같은 까닭.
 */

import { Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'

import { newBlockId } from './pm-adapter.ts'
import { blockTypeOf, describeContainer, isBlankLeaf } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'
import { suggestingAuthor } from './suggestion-mode.ts'

export function caretAtHead(state: EditorState, create: boolean, newId: string = newBlockId()): Transaction {
  const { doc, tr } = state
  const first = doc.firstChild?.firstChild
  if (!first || !create || suggestingAuthor(state) !== null) return tr.setSelection(Selection.atStart(doc))
  const info = describeContainer(first, 1)
  if (blockTypeOf(info.contentNode) === 'paragraph' && isBlankLeaf(info)) return tr.setSelection(TextSelection.create(doc, info.contentPos + 1))
  // 맨 앞(문서 → 블록 묶음 안의 첫 자리)에 넣는다 — 블록 상자 · 문단 · 글자 안으로 셋
  const paragraph = blockSchema.nodes.paragraph.create({ props: {}, format: {} })
  tr.insert(1, blockSchema.nodes.blockContainer.create({ blockId: newId }, paragraph))
  return tr.setSelection(TextSelection.create(tr.doc, 3))
}

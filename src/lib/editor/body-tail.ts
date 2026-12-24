/**
 * 본문 아래 빈 자리를 누르면 이어 쓴다 (BE-1 · F-01-09 둘레 · 정본 [보강 BE-1])
 *
 * 마지막 블록이 **빈 문단**이면 거기에 캐럿, 아니면 그 뒤에 새 문단을 만든다(노션과 같다). 마지막이 이미지 · 구분선 · 표여도 이어 쓸 길이 생긴다.
 *
 * 제안 모드에서는 블록을 만들지 않는다 — 누른 것만으로 남의 문서에 제안이 남으면 안 된다. 마지막 글자 뒤에 캐럿만 둔다.
 */

import { Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'

import { insertParagraphAfter } from './commands.ts'
import { blockTypeOf, describeContainer, isBlankLeaf } from './pm-blocks.ts'
import { suggestingAuthor } from './suggestion-mode.ts'

export function caretAtTail(state: EditorState, newId?: string): Transaction {
  const { doc, tr } = state
  const group = doc.firstChild
  const last = group?.lastChild
  if (!group || !last || suggestingAuthor(state) !== null) return tr.setSelection(Selection.atEnd(doc))
  const info = describeContainer(last, 1 + group.content.size - last.nodeSize)
  if (blockTypeOf(info.contentNode) === 'paragraph' && isBlankLeaf(info)) return tr.setSelection(TextSelection.create(doc, info.contentPos + 1))
  insertParagraphAfter(tr, info.id, newId)
  return tr
}

/**
 * 페이지 링크 블록을 넣고 바꾸는 트랜잭션 — LB-1 (정본 §3.4 [보강 LB-1] · DOM 없음)
 *
 * 블록은 **대상을 고른 뒤에만** 선다 — `/페이지 링크` 는 창만 열고, 고르지 않고 닫으면 문서는 그대로다(빈 블록이 남지 않는다).
 */

import type { EditorState, Transaction } from '@tiptap/pm/state'

import { LINK_PAGE_KEY, LINK_TO_PAGE_TYPE, linkedPageIdOf } from '../block/link-to-page-block.ts'
import { insertParagraphAfter } from './commands.ts'
import { newBlockId } from './pm-adapter.ts'
import { findContainerById, isBlankLeaf } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'

/**
 * `blockId` 의 줄이 빈 문단이면 그 자리를(같은 id), 아니면 그 뒤에 링크 블록을 넣고 뒤에 빈 문단 · 캐럿(텍스트를 담지 않는 블록의 모양).
 * 그 블록이 사라졌으면 null. 넣은 블록의 id.
 */
export function insertLinkToPage(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  blockId: string,
  pageId: string,
  newId: () => string = newBlockId,
): string | null {
  const at = findContainerById(state.doc, blockId)
  if (at === null) return null
  const blank = isBlankLeaf(at) && at.contentNode.type.name === 'paragraph'
  const id = blank ? blockId : newId()
  const container = blockSchema.nodes.blockContainer!.create({ blockId: id }, [
    blockSchema.nodes[LINK_TO_PAGE_TYPE]!.create({ props: { [LINK_PAGE_KEY]: pageId }, format: {} }),
  ])
  const tr = state.tr
  if (blank) tr.replaceWith(at.pos, at.pos + at.node.nodeSize, container)
  else tr.insert(at.pos + at.node.nodeSize, container)
  insertParagraphAfter(tr, id, newId())
  dispatch?.(tr.scrollIntoView())
  return id
}

/** "페이지 바꾸기" — 링크 블록의 대상만 바꾼다. 링크 블록이 아니거나 같은 대상이면 false. */
export function setLinkedPage(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, blockId: string, pageId: string): boolean {
  const at = findContainerById(state.doc, blockId)
  if (at === null || at.contentNode.type.name !== LINK_TO_PAGE_TYPE || linkedPageIdOf(at.contentNode.attrs.props) === pageId) return false
  const attrs = at.contentNode.attrs
  dispatch?.(state.tr.setNodeMarkup(at.contentPos, undefined, { ...attrs, props: { ...(attrs.props as Record<string, unknown>), [LINK_PAGE_KEY]: pageId } }))
  return true
}

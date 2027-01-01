/**
 * 블록 통째에 다는 코멘트의 순수 규칙(KM-1 · F-05-07 · 정본 §3.9 [보강 KM-1] · DOM · DB 없음)
 *
 * 앵커 없이 블록 하나를 가리키는 스레드다(`discussion.anchor` 가 NULL). 여기서 정하는 것은 둘 — 블록을 부르는 글 · 단축키가 무엇을 여는가.
 * 쓸 때에야 필요해 **지연 로드**된다(말풍선의 셈은 첫 JS 에 있는 `highlight.ts`).
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import { NodeSelection, type EditorState } from '@tiptap/pm/state'

import type { BlockType } from '../block/types.ts'
import { blockIdOf } from '../editor/attr-read.ts'
import { isBlockSelection } from '../editor/block-selection.ts'
import { blockTypeOf, containerAt, findContainerById } from '../editor/pm-blocks.ts'
import { blockTypeLabel } from '../editor/slash-menu.ts'

/** 블록을 부를 때 쓰는 앞부분의 길이. */
const LABEL_CHARS = 40

/** 본문 타입 목록 밖의 이름 — 그 밖은 `/` 메뉴의 이름표다. */
const OTHER_LABELS: Partial<Record<BlockType, string>> = {
  page: '페이지',
  database: '데이터베이스',
  table: '표',
  column_list: '열',
  column: '열',
  ai_block: 'AI 블록',
  synced_block: '동기화 블록',
  unsupported: '블록',
}

/** 블록의 내용 노드를 부르는 글 — 글이 있으면 따옴표 안의 앞부분 · 없으면 종류 이름. 표는 칸의 글을 이어 붙이지 않고 `표`다. */
export function blockNodeLabel(content: PmNode): string {
  const type = blockTypeOf(content)
  const text = type === 'table' || type === 'column_list' || type === 'column' ? '' : content.textContent.replace(/\s+/g, ' ').trim()
  if (text !== '') return `“${text.length > LABEL_CHARS ? `${text.slice(0, LABEL_CHARS)}…` : text}”`
  return OTHER_LABELS[type] ?? blockTypeLabel(type as Parameters<typeof blockTypeLabel>[0])
}

/** 그 블록을 부르는 글 — 문서에 없으면 null. */
export function blockLabelIn(doc: PmNode, blockId: string): string | null {
  const info = findContainerById(doc, blockId)
  return info === null ? null : blockNodeLabel(info.contentNode)
}

export type CommentShortcutTarget = { readonly kind: 'text' } | { readonly kind: 'block'; readonly blockId: string }

/**
 * `Mod+Shift+M` 이 여는 것 — 글을 골랐으면 글자 코멘트 · 캐럿만 있거나 블록 하나를 골랐으면 그 블록. 여러 블록(블록 선택 · 블록을 넘는 글 선택)이면 null.
 */
export function commentShortcutTarget(state: EditorState): CommentShortcutTarget | null {
  const sel = state.selection
  if (isBlockSelection(sel)) return sel.rootPositions.length === 1 ? { kind: 'block', blockId: sel.blockIds[0]! } : null
  const container = containerAt(sel.$from)
  if (sel instanceof NodeSelection && sel.node.isBlock) {
    // 내용 노드를 골랐으면 감싼 컨테이너 · 컨테이너를 골랐으면 그 노드
    const id = sel.node.type.name === 'blockContainer' ? blockIdOf(sel.node) : (container?.id ?? '')
    return id === '' ? null : { kind: 'block', blockId: id }
  }
  if (container === null) return null
  if (sel.empty) return { kind: 'block', blockId: container.id }
  return containerAt(sel.$to)?.id === container.id ? { kind: 'text' } : null
}

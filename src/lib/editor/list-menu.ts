/**
 * 블록 메뉴의 "목록 모양" · "시작 번호" — LN-1 (정본 §3.4 [보강 LN-1])
 *
 * 블록 메뉴와 함께 지연 로드된다(`block-menu.tsx` 만 부른다). 어느 항목에서 열어도 **목록의 머리**에 적는다 — 하위 목록에는 번지지 않는다.
 */

import type { Command, EditorState } from '@tiptap/pm/state'

import { listFormatOf, listStartOf, withListKeys, type ListFormat } from '../block/list-marker.ts'
import { attrRecord } from './attr-read.ts'
import { isBlockSelection } from './block-selection.ts'
import type { MenuItem } from './block-menu.ts'
import { listItemsOf, type ListItemInfo } from './list-marker-plugin.ts'
import { separateUndoStep } from './code-block.ts'

/** 고른 블록이 모두 번호 목록 항목일 때 그 목록들의 머리 — 아니면 null(항목이 서지 않는다). */
function selectedHeads(state: EditorState): ListItemInfo[] | null {
  const sel = state.selection
  if (!isBlockSelection(sel) || sel.blockIds.length === 0) return null
  const items = listItemsOf(state.doc)
  const heads = new Map<string, ListItemInfo>()
  for (const id of sel.blockIds) {
    const item = items.get(id)
    if (item === undefined) return null
    heads.set(item.head, items.get(item.head)!)
  }
  return [...heads.values()]
}

const LABELS: readonly (readonly [ListFormat | null, string])[] = [
  [null, '자동'],
  ['numbers', '1. 2. 3.'],
  ['letters', 'a. b. c.'],
  ['roman', 'i. ii. iii.'],
]

export function listMenuItem(state: EditorState): MenuItem | null {
  const heads = selectedHeads(state)
  if (heads === null) return null
  const first = attrRecord(heads[0]!.node, 'props')
  const same = (format: ListFormat | null): boolean => heads.every((h) => listFormatOf(attrRecord(h.node, 'props')) === format)
  const headIds = heads.map((h) => h.id)
  return {
    id: 'list_marker',
    label: '목록 모양',
    enabled: true,
    children: [
      ...LABELS.map(([format, label]): MenuItem => ({
        id: `list_format:${format ?? 'auto'}`,
        label,
        enabled: true,
        checked: same(format),
        action: { kind: 'list_format', headIds, format },
      })),
      { id: 'list_start', label: '시작 번호…', enabled: true, action: { kind: 'list_start', headIds, value: listStartOf(first) ?? 1 } },
    ],
  }
}

function writeHeads(headIds: readonly string[], change: (props: Readonly<Record<string, unknown>>) => Record<string, unknown>): Command {
  return (state, dispatch) => {
    const items = listItemsOf(state.doc)
    const tr = state.tr
    for (const id of headIds) {
      const item = items.get(id)
      if (item === undefined) continue
      const props = attrRecord(item.node, 'props')
      const next = change(props)
      if (listFormatOf(next) === listFormatOf(props) && listStartOf(next) === listStartOf(props)) continue
      tr.setNodeMarkup(item.pos, undefined, { ...item.node.attrs, props: next })
    }
    if (dispatch && tr.docChanged) {
      separateUndoStep(state)
      dispatch(tr)
      separateUndoStep(state)
    }
    return true
  }
}

export const setListFormatCommand = (headIds: readonly string[], format: ListFormat | null): Command =>
  writeHeads(headIds, (props) => withListKeys(props, format, listStartOf(props)))

export const setListStartCommand = (headIds: readonly string[], start: number): Command =>
  writeHeads(headIds, (props) => withListKeys(props, listFormatOf(props), start))

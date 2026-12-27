/**
 * 심플 테이블의 행 · 열 색 그리기 (TB-2 · F-01-18 · F-01-21 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md [보강 TB-2]
 *
 * 칸마다 `Decoration.node` 로 `data-cell-bg` · `data-cell-text` 를 준다(`<col>` · `<tr>` 이 아니라 칸 — 겹침 규칙이 `cellColorOf` 하나다).
 * `data-color` 는 쓰지 않는다(온 문서에 거는 색 규칙에 물든다). 색이 있는 표가 없으면 장식이 없고, 글을 칠 때는 **바뀐 표만** 다시 센다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

import { cellColorOf, COLUMN_COLORS_KEY, fitColumnColors, ROW_COLOR_KEY, tableColorOf } from '../block/table.ts'
import { TABLE_NODE } from './schema.ts'

const propsOf = (node: PmNode): Record<string, unknown> => (node.attrs.props ?? {}) as Record<string, unknown>

/** 표 노드(`contentPos`) 하나의 칸 장식 — 색이 없으면 빈 배열. */
function cellDecorations(table: PmNode, contentPos: number): Decoration[] {
  const columns = fitColumnColors(propsOf(table)[COLUMN_COLORS_KEY], table.firstChild?.childCount ?? 0)
  const out: Decoration[] = []
  table.forEach((row, rowOffset) => {
    const rowColor = tableColorOf(propsOf(row)[ROW_COLOR_KEY])
    if (rowColor === null && columns === null) return
    row.forEach((cell, cellOffset, c) => {
      const { text, background } = cellColorOf(rowColor, columns?.[c])
      if (text === null && background === null) return
      const from = contentPos + 1 + rowOffset + 1 + cellOffset
      const attrs: Record<string, string> = {}
      if (text !== null) attrs['data-cell-text'] = text
      if (background !== null) attrs['data-cell-bg'] = background
      out.push(Decoration.node(from, from + cell.nodeSize, attrs))
    })
  })
  return out
}

/** 문서의 `from`~`to` 에 걸친 표들 — 그 자리를 품은 표도. */
function collectTables(doc: PmNode, from: number, to: number, into: Map<number, PmNode>): void {
  doc.nodesBetween(Math.max(0, from), Math.min(doc.content.size, to), (node, pos) => {
    if (node.type.name === TABLE_NODE) {
      into.set(pos, node)
      return false
    }
    return !node.isTextblock
  })
}

/** 트랜잭션이 건드린 표만 다시 센다 — 나머지 장식은 자리만 옮긴다. */
function update(set: DecorationSet, tr: Transaction): DecorationSet {
  const tables = new Map<number, PmNode>()
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1)
    map.forEach((_oldStart, _oldEnd, start, end) => {
      const from = rest.map(start, -1)
      const to = rest.map(end, 1)
      // 글 한 덩이 안의 편집은 칸의 자리 · 색을 바꾸지 않는다 — 장식은 자리만 옮기면 된다(셀에 글을 칠 때마다 표를 다시 세지 않는다).
      const $from = tr.doc.resolve(from)
      if ($from.parent.isTextblock && $from.sameParent(tr.doc.resolve(to))) return
      collectTables(tr.doc, from, to, tables)
    })
  })
  let next = set.map(tr.mapping, tr.doc)
  for (const [pos, table] of tables) {
    const old = next.find(pos, pos + table.nodeSize)
    if (old.length > 0) next = next.remove(old)
    const added = cellDecorations(table, pos)
    if (added.length > 0) next = next.add(tr.doc, added)
  }
  return next
}

export const tableColorsKey = new PluginKey<DecorationSet>('table-colors')

export function tableColorsPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: tableColorsKey,
    state: {
      init: (_config, state) => {
        const tables = new Map<number, PmNode>()
        collectTables(state.doc, 0, state.doc.content.size, tables)
        return DecorationSet.create(state.doc, [...tables].flatMap(([pos, table]) => cellDecorations(table, pos)))
      },
      apply: (tr, set) => (tr.docChanged ? update(set, tr) : set),
    },
    props: {
      decorations(state) {
        return tableColorsKey.getState(state)
      },
    },
  })
}

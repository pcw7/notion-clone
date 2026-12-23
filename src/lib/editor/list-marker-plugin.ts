/**
 * 번호 목록의 번호 · 모양을 편집기에 그린다 — LN-1 (정본 §3.4 [보강 LN-1])
 *
 * 번호 자체는 CSS 카운터다(항목마다 글자를 달지 않는다 — 1,000항목 맨 앞에 넣어도 고치는 곳이 늘지 않는다). 여기서 다는 것은
 * **데코레이션**뿐이다(DOM 에 직접 달면 ProseMirror 가 지운다 — `collapse-plugin.ts`).
 *
 *   · 목록 머리의 번호가 카운터가 저절로 셀 값과 다르면(끊긴 목록의 1 · 시작 번호) `counter-set`
 *   · 숫자가 아닌 모양의 항목에 `data-list-format` · 중첩 글머리 기호에 `data-bullet`
 *
 * 글자만 친 트랜잭션은 위치만 옮긴다(`map`). 그 밖에는 다시 계산한다.
 *
 * **머리 물려받기** — 내 편집으로 머리가 지워지거나 · 목록 밖으로 옮겨지거나 · 타입이 바뀌거나 · 앞에 새 항목이 끼면 새 머리가 두 키를
 * 물려받는다(같은 되돌리기 한 번). 목록이 가운데에서 쪼개지면 뒤 조각은 모양만. **남의 편집 · 되돌리기에는 하지 않는다** — 두 사람의
 * 화면이 서로 고쳐 쓰며 돌면 안 된다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import { isHistoryTransaction } from '@tiptap/pm/history'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { ReplaceStep, AddMarkStep, RemoveMarkStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

import {
  NUMBERED_TYPE,
  listFormatOf,
  listMarkers,
  listStartOf,
  withListKeys,
  type ListFormat,
  type ListMarker,
} from '../block/list-marker.ts'
import { attrRecord, blockIdOf } from './attr-read.ts'

export const listMarkerPluginKey = new PluginKey<DecorationSet>('listMarker')

const BULLET_TYPE = 'bulleted_list_item'

export type ListItemInfo = {
  readonly id: string
  /** 부모 컨테이너의 블록 id(맨 위는 ''). */
  readonly parent: string
  /** 형제 안의 자리. */
  readonly index: number
  /** 이 목록 머리의 블록 id. */
  readonly head: string
  readonly marker: ListMarker
  /** 내용 노드 앞의 위치. */
  readonly pos: number
  readonly node: PmNode
}

type Visit = (container: PmNode, content: PmNode, contentPos: number, info: { parent: string; index: number; marker: ListMarker | null; bulletDepth: number; natural: number | null }) => void

/** 블록 트리를 형제 묶음마다 돈다 — 표지 · 글머리 깊이 · CSS 카운터가 저절로 셀 값(`natural`)을 함께 준다. */
function walk(doc: PmNode, visit: Visit): void {
  const group = (node: PmNode, pos: number, parent: string, format: ListFormat | null, bullets: number): void => {
    const containers: PmNode[] = []
    const offsets: number[] = []
    node.forEach((child, offset) => {
      if (child.type.name !== 'blockContainer') return
      containers.push(child)
      offsets.push(offset)
    })
    const markers = listMarkers(containers, (c) => c.child(0).type.name, (c) => attrRecord(c.child(0), 'props'), format)
    let counter = 0
    containers.forEach((container, index) => {
      const containerPos = pos + 1 + offsets[index]!
      const content = container.child(0)
      const marker = markers[index] ?? null
      const bullet = content.type.name === BULLET_TYPE
      let natural: number | null = null
      if (marker !== null) {
        natural = counter + 1
        counter = marker.number
      }
      visit(container, content, containerPos + 1, { parent, index, marker, bulletDepth: bullet ? bullets : 0, natural })
      if (container.childCount > 1) {
        group(container.child(1), containerPos + 1 + content.nodeSize, blockIdOf(container), marker?.format ?? null, bullet ? bullets + 1 : 0)
      }
    })
  }
  doc.forEach((root, offset) => group(root, offset, '', null, 0))
}

/** 번호 항목의 id → 그 자리 · 표지. */
export function listItemsOf(doc: PmNode): Map<string, ListItemInfo> {
  const out = new Map<string, ListItemInfo>()
  /** 부모 → 지금 도는 목록의 머리. */
  const heads = new Map<string, string>()
  walk(doc, (container, content, pos, { parent, index, marker }) => {
    if (marker === null) return
    const id = blockIdOf(container)
    if (marker.head) heads.set(parent, id)
    out.set(id, { id, parent, index, head: heads.get(parent) ?? id, marker, pos, node: content })
  })
  return out
}

export function decorateListMarkers(doc: PmNode): DecorationSet {
  const decorations: Decoration[] = []
  walk(doc, (_container, content, pos, { marker, bulletDepth, natural }) => {
    const attrs: Record<string, string> = {}
    if (marker !== null) {
      if (marker.format !== 'numbers') attrs['data-list-format'] = marker.format
      if (marker.head && natural !== marker.number) attrs.style = `counter-set: blk-number ${marker.number}`
    }
    if (bulletDepth % 3 !== 0) attrs['data-bullet'] = String(bulletDepth % 3)
    if (Object.keys(attrs).length > 0) decorations.push(Decoration.node(pos, pos + content.nodeSize, attrs))
  })
  return DecorationSet.create(doc, decorations)
}

/** 글 안의 글자 · 서식만 바꾼 트랜잭션인가 — 블록의 구조 · 속성은 그대로다. */
function isTextOnly(tr: Transaction): boolean {
  return tr.steps.every((step, i) => {
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return true
    if (!(step instanceof ReplaceStep)) return false
    const before = tr.docs[i]!
    const $from = before.resolve(step.from)
    if (!$from.parent.inlineContent || !$from.sameParent(before.resolve(step.to))) return false
    const { content } = step.slice
    for (let c = 0; c < content.childCount; c += 1) if (!content.child(c).isInline) return false
    return true
  })
}

const hasKeys = (info: ListItemInfo): boolean => {
  const props = attrRecord(info.node, 'props')
  return listFormatOf(props) !== null || listStartOf(props) !== null
}

/** 블록 id → 그 형제 묶음의 id 와 그 안의 자리. */
type Places = Map<string, { readonly siblings: readonly string[]; readonly index: number }>

function places(doc: PmNode): Places {
  const out: Places = new Map()
  const groups = new Map<string, string[]>()
  walk(doc, (container, _content, _pos, { parent }) => {
    const id = blockIdOf(container)
    let siblings = groups.get(parent)
    if (siblings === undefined) groups.set(parent, (siblings = []))
    out.set(id, { siblings, index: siblings.length })
    siblings.push(id)
  })
  return out
}

/** `id` 앞의 형제 가운데 `other` 문서에도 있는 가장 가까운 것. */
function survivingPrevious(at: Places, other: Places, id: string): string | undefined {
  const { siblings, index } = at.get(id)!
  for (let i = index - 1; i >= 0; i -= 1) if (other.has(siblings[i]!)) return siblings[i]
  return undefined
}

/** 두 키를 든 번호 항목이 하나라도 있는가 — 없는 문서(대부분)는 표를 만들지 않고 끝낸다. */
function anyListKeys(doc: PmNode): boolean {
  let found = false
  doc.descendants((node) => {
    if (node.type.name === NUMBERED_TYPE) {
      const props = attrRecord(node, 'props')
      if (listFormatOf(props) !== null || listStartOf(props) !== null) found = true
    }
    // 글 블록의 안(글자)은 보지 않는다
    return !found && !node.inlineContent
  })
  return found
}

/** 내 편집 한 번에서 새 머리가 물려받을 것 — 고칠 것이 없으면 null(머리말). */
export function inheritListKeys(oldDoc: PmNode, tr: Transaction): Transaction | null {
  if (!anyListKeys(oldDoc)) return null
  const before = listItemsOf(oldDoc)
  const runs = new Map<string, ListItemInfo[]>()
  for (const info of before.values()) {
    const run = runs.get(info.head)
    if (run) run.push(info)
    else runs.set(info.head, [info])
  }
  const keyed = [...runs].filter(([head]) => hasKeys(before.get(head)!))
  if (keyed.length === 0) return null

  const after = listItemsOf(tr.doc)
  const oldPlaces = places(oldDoc)
  const newPlaces = places(tr.doc)
  let changed = false
  const write = (target: ListItemInfo, format: ListFormat | null, start: number | null): void => {
    const node = tr.doc.nodeAt(target.pos)!
    const props = attrRecord(node, 'props')
    const next = withListKeys(props, format, start)
    if (listFormatOf(next) === listFormatOf(props) && listStartOf(next) === listStartOf(props)) return
    tr.setNodeMarkup(target.pos, undefined, { ...node.attrs, props: next })
    changed = true
  }

  for (const [headId, members] of keyed) {
    const head = before.get(headId)!
    const props = attrRecord(head.node, 'props')
    const format = listFormatOf(props)
    const start = listStartOf(props)
    const here = members.flatMap((m) => {
      const now = after.get(m.id)
      return now !== undefined && now.parent === head.parent ? [now] : []
    })
    if (here.length === 0) continue
    // 머리가 제자리에 있는가 — 남은 항목들 앞이고, 바로 앞의 "원래 있던" 형제가 같다(옮긴 것과 가운데를 쪼갠 것을 가른다)
    const self = here.find((m) => m.id === headId)
    const stayed =
      self !== undefined &&
      here.every((m) => m.index >= self.index) &&
      survivingPrevious(oldPlaces, newPlaces, headId) === survivingPrevious(newPlaces, oldPlaces, headId)
    const anchor = stayed ? self : (here.find((m) => m.id !== headId) ?? self!)
    const continued = after.get(anchor.head)!
    if (continued.id !== headId) {
      const was = before.get(continued.id)
      // 앞의 다른 목록에 합쳐졌다 — 그 목록의 것을 따른다
      const merged = was !== undefined && was.parent === head.parent && was.index < head.index
      // 새로 들어온 항목이 자기 값을 들고 있으면(붙여넣은 목록의 시작 번호) 그것을 둔다. 같은 목록의 항목은 머리의 것이 이긴다
      if (!merged && (members.some((m) => m.id === continued.id) || !hasKeys(continued))) write(continued, format, start)
    }
    if (format === null) continue
    for (const member of here) {
      if (member.id === headId || member.id === continued.id || member.head !== member.id || member.index <= anchor.index) continue
      write(member, format, null)
    }
  }
  return changed ? tr : null
}

export function listMarkerPlugin(isRemoteChange?: (tr: Transaction) => boolean): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: listMarkerPluginKey,
    state: {
      init: (_config, state) => decorateListMarkers(state.doc),
      apply: (tr, value) => (!tr.docChanged ? value : isTextOnly(tr) ? value.map(tr.mapping, tr.doc) : decorateListMarkers(tr.doc)),
    },
    appendTransaction: (transactions, oldState, newState) => {
      const changed = transactions.filter((t) => t.docChanged)
      if (changed.length === 0 || changed.some((t) => isRemoteChange?.(t) === true || isHistoryTransaction(t))) return null
      if (changed.every(isTextOnly)) return null
      return inheritListKeys(oldState.doc, newState.tr)
    },
    props: { decorations: (state) => listMarkerPluginKey.getState(state) },
  })
}

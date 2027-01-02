/**
 * 레이아웃 편집의 초안 — 목록 넷 사이의 옮기기 (LE-1 · F-16-01 · F-16-02 · F-16-04 · 정본 §3.6 [보강 LE-1])
 *
 * DOM 을 모른다. 위 · 아래 · 고정 · 내리기 단추와 끌어 놓기가 **같은 함수**를 탄다 — 규칙이 두 곳에 있으면 어긋난다.
 *
 *   · 제목 아래 고정은 `MAX_PINNED_PROPERTIES` 까지 — 차 있으면 다른 목록에서 못 들어온다(목록 안의 차례 바꾸기는 된다)
 *   · 상세 패널에는 `canPlaceInPanel` 이 아닌 것을 못 놓는다(M4)
 *   · 속성 묶음 표지는 본문 안에서만 움직인다
 *   · 속성 묶음 목록은 스키마 순서다 — 다른 목록에서 오면 어디에 놓아도 스키마 자리로. 그 목록 안의 차례를 **끌어서** 바꾸는 것은 아무 일도
 *     하지 않는다(`dropInDraft`). 위 · 아래 단추는 바꾼다 — 적용하면 스키마 순서가 된다(8f-2)
 *   · 다른 목록으로 옮기면 "항상 보이기"가 된다
 */

import { GROUP_MODULE, canPlaceInPanel } from './layout-modules.ts'
import { MAX_PINNED_PROPERTIES } from './limits.ts'
import type { ViewColumn } from './view-columns.ts'

/** 속성 묶음 안의 표시 상태(HE-1). */
export type Display = 'always' | 'empty' | 'never'
export type DraftItem = { readonly id: string; readonly name: string; readonly type: ViewColumn['type']; readonly display: Display }
/** 본문 줄의 한 자리 — 속성이거나 속성 묶음. */
export type DraftEntry = DraftItem | 'group'
export type ListName = 'pinned' | 'main' | 'panel' | 'group'
export type DraftLists = Readonly<Record<ListName, readonly DraftEntry[]>>

export type DraftRefusal = 'pin_full' | 'panel_forbidden' | 'group_marker' | 'missing'
export type DraftMove = { readonly ok: true; readonly lists: DraftLists } | { readonly ok: false; readonly reason: DraftRefusal }

export const idOfEntry = (entry: DraftEntry): string => (entry === 'group' ? GROUP_MODULE : entry.id)

const LIST_NAMES: readonly ListName[] = ['pinned', 'main', 'panel', 'group']

/**
 * `id`(속성 id · 표지는 `GROUP_MODULE`)를 `to` 목록의 `index` 자리 **앞**에 놓는다 — `index` 는 옮기기 전의 목록에서 센다(없으면 끝).
 * `schema` 는 속성 id → 스키마 순서. 바뀌는 것이 없으면 받은 객체를 그대로 돌려준다.
 */
export function moveInDraft(
  lists: DraftLists,
  move: { readonly id: string; readonly to: ListName; readonly index?: number },
  schema: ReadonlyMap<string, number>,
): DraftMove {
  const from = LIST_NAMES.find((name) => lists[name].some((e) => idOfEntry(e) === move.id))
  if (from === undefined) return { ok: false, reason: 'missing' }
  const at = lists[from].findIndex((e) => idOfEntry(e) === move.id)
  const entry = lists[from][at]!
  const to = move.to
  const same = from === to

  if (entry === 'group') {
    if (to !== 'main') return { ok: false, reason: 'group_marker' }
  } else if (!same) {
    if (to === 'pinned' && lists.pinned.length >= MAX_PINNED_PROPERTIES) return { ok: false, reason: 'pin_full' }
    if (to === 'panel' && !canPlaceInPanel(entry.type)) return { ok: false, reason: 'panel_forbidden' }
  }

  const moved: DraftEntry = entry === 'group' || same ? entry : { ...entry, display: 'always' }
  const target = lists[to].filter((e) => idOfEntry(e) !== move.id)
  let position: number
  if (to === 'group' && !same) {
    const order = schema.get(move.id) ?? 0
    const found = target.findIndex((e) => e !== 'group' && (schema.get(e.id) ?? 0) > order)
    position = found === -1 ? target.length : found
  } else {
    const wanted = move.index ?? lists[to].length
    // 같은 목록에서 빼면 뒤의 자리가 하나씩 당겨진다
    position = Math.max(0, Math.min(target.length, same && wanted > at ? wanted - 1 : wanted))
  }
  if (same && position === at) return { ok: true, lists }
  target.splice(position, 0, moved)
  const source = same ? {} : { [from]: lists[from].filter((e) => idOfEntry(e) !== move.id) }
  return { ok: true, lists: { ...lists, ...source, [to]: target } }
}

/** 끌어 놓기 — `moveInDraft` 와 같되, 속성 묶음 안에서 놓으면 바뀌지 않는다(그 목록은 스키마 순서다). */
export function dropInDraft(lists: DraftLists, move: Parameters<typeof moveInDraft>[1], schema: ReadonlyMap<string, number>): DraftMove {
  if (move.to === 'group' && lists.group.some((e) => idOfEntry(e) === move.id)) return { ok: true, lists }
  return moveInDraft(lists, move, schema)
}

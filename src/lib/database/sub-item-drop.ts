/**
 * 하위 항목 트리의 행 끌기 규칙 — RD-1 (F-04-01 *"행 드래그 재정렬"* · F-03-18 하위 항목 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.6 `row_position` [보강 10n-59] · [보강 RD-1]
 *
 * 화면은 하위 항목 트리를 **평평한 목록**으로 그린다(펼친 행 바로 뒤에 자식이 깊이를 달고 · 2b-2). 여기는 그 목록(차례 · 깊이)과 포인터의
 * y 만 받아 ① 놓을 자리(`SubItemDrop` — 새 부모 · 그 부모 밑에서 "이 행 앞에") ② 끄는 동안의 표시 ③ 키로 한 칸 ④ 화면을 먼저 그 모양으로
 * 고친 목록을 정한다. 규칙은 사이드바 트리(`block/tree-drop.ts`)와 같다 — 줄의 위 25% 는 앞 · 아래 25% 는 뒤 · 가운데는 안(마지막 자식).
 *
 * **형제의 차례는 뷰 전체 순서의 부분이다**([보강 10n-59] — 트리가 따로 순서를 두지 않는다). 그래서 "S 뒤" 는 S 다음 형제의 앞이고, 다음
 * 형제가 없으면 **맨 뒤(null)** 다 — 전체 순서의 끝에 놓으면 그 부모의 어느 형제보다도 뒤라 그 묶음의 끝이 된다. 최상위의 맨 뒤는 더 볼 행이
 * 남았으면(`hasMore`) 놓지 않는다 — 아직 받지 않은 행들 뒤로 가 화면에서 사라진다(`row-drag.ts` 와 같은 규칙). 자식 묶음은 펼 때 끝까지
 * 읽으므로 그 걱정이 없다.
 *
 * **자기 자신 · 자기 자손 위에는 놓을 수 없다**(순환 — 하위 항목 SI3). 서버도 거부하지만(`wouldCreateCycle`) 화면은 표시부터 하지 않는다.
 * 제자리(지금과 같은 부모 · 같은 다음 형제)도 보내지 않는다. 권한은 서버가 판정한다.
 */

/** 화면의 평평한 트리 한 줄 — 차례대로 · 깊이(최상위 0). */
export type TreeRow = { readonly id: string; readonly depth: number }

/** 줄의 세로 자리까지 — 화면의 `getBoundingClientRect` 에서. */
export type TreeRowBox = TreeRow & { readonly top: number; readonly height: number }

/** 놓을 자리 — 새 부모(null 이면 최상위)와 "이 행 앞에"(null 이면 전체 순서의 맨 뒤 = 그 부모 묶음의 끝). */
export type SubItemDrop = { readonly parentId: string | null; readonly before: string | null }

export type TreeDropZone = 'before' | 'after' | 'inside'

/** 끄는 동안의 표시 — 가로 줄(그 깊이만큼 들인다) 또는 안에 넣을 줄을 두른 상자. */
export type TreeDropMark =
  | { readonly kind: 'line'; readonly y: number; readonly depth: number }
  | { readonly kind: 'inside'; readonly top: number; readonly height: number }

/** 줄의 위 · 아래 이만큼(비율)은 "앞" · "뒤" — 가운데는 "안"(사이드바와 같다). */
export const TREE_EDGE_RATIO = 0.25

/** 줄 안의 어느 자리인가 — `offsetY` 는 줄 위쪽에서 잰 포인터 y. */
export function treeDropZone(offsetY: number, height: number): TreeDropZone {
  if (height <= 0) return 'inside'
  const ratio = offsetY / height
  if (ratio < TREE_EDGE_RATIO) return 'before'
  if (ratio > 1 - TREE_EDGE_RATIO) return 'after'
  return 'inside'
}

/** `index` 줄의 보이는 자손이 끝나는 자리(그 다음 줄의 번호 — 자손이 없으면 `index + 1`). */
export function subtreeEnd(rows: readonly TreeRow[], index: number): number {
  const depth = rows[index]?.depth ?? 0
  let end = index + 1
  while (end < rows.length && rows[end]!.depth > depth) end += 1
  return end
}

/** `index` 줄이 서 있는 자리의 부모 — 앞쪽으로 처음 만나는 한 단계 얕은 줄. 최상위면 null. */
export function treeParentAt(rows: readonly TreeRow[], index: number): string | null {
  const depth = rows[index]?.depth ?? 0
  if (depth === 0) return null
  for (let j = index - 1; j >= 0; j--) if (rows[j]!.depth === depth - 1) return rows[j]!.id
  return null
}

/** `index` 줄의 보이는 다음 형제 — 없으면 null(그 묶음의 끝). */
function nextSiblingId(rows: readonly TreeRow[], index: number): string | null {
  const next = rows[subtreeEnd(rows, index)]
  return next !== undefined && next.depth === rows[index]!.depth ? next.id : null
}

/** `index` 줄의 보이는 앞 형제의 번호 — 없으면 -1(부모를 넘지 않는다). */
function previousSiblingIndex(rows: readonly TreeRow[], index: number): number {
  const depth = rows[index]!.depth
  for (let j = index - 1; j >= 0; j--) {
    if (rows[j]!.depth < depth) return -1
    if (rows[j]!.depth === depth) return j
  }
  return -1
}

/** 지금과 같은 자리인가 — 같은 부모 · 같은 다음 형제. */
function inPlace(rows: readonly TreeRow[], index: number, drop: SubItemDrop): boolean {
  return drop.parentId === treeParentAt(rows, index) && drop.before === nextSiblingId(rows, index)
}

/**
 * 끄는 줄을 대상 줄의 `zone` 에 놓을 자리. 놓을 수 없으면 undefined(보내지 않는다 · 표시도 없다).
 *
 * - 자기 자신 · 자기 자손 위는 undefined(순환).
 * - 앞 — 대상과 같은 부모 · 대상 앞.
 * - 뒤 — 대상과 같은 부모 · 대상의 다음 형제 앞(없으면 null = 묶음의 끝). 대상이 펼쳐져 자식이 보이면 그 줄 바로 아래는 첫 자식의
 *   자리다 — 대상 밑 · 첫 자식 앞(그래야 가로 줄이 선 자리와 놓인 자리가 같다).
 * - 안 — 대상 밑의 마지막 자식(before null). 접혀 있어도 된다.
 * - 최상위의 맨 뒤인데 더 볼 행이 남았으면 undefined · 제자리면 undefined.
 */
export function subItemDrop(rows: readonly TreeRow[], draggedId: string, targetId: string, zone: TreeDropZone, hasMore: boolean): SubItemDrop | undefined {
  const d = rows.findIndex((r) => r.id === draggedId)
  const t = rows.findIndex((r) => r.id === targetId)
  if (d < 0 || t < 0) return undefined
  if (t >= d && t < subtreeEnd(rows, d)) return undefined
  const target = rows[t]!
  let drop: SubItemDrop
  if (zone === 'inside') drop = { parentId: target.id, before: null }
  else if (zone === 'before') drop = { parentId: treeParentAt(rows, t), before: target.id }
  else if (rows[t + 1]?.depth === target.depth + 1) drop = { parentId: target.id, before: rows[t + 1]!.id }
  else drop = { parentId: treeParentAt(rows, t), before: nextSiblingId(rows, t) }
  // 끄는 줄 앞에 놓기 = 끄는 줄 바로 앞 형제의 뒤 · 끄는 줄이 첫 자식인 부모의 아래 — 어느 쪽이든 제자리다
  if (drop.before === draggedId) return undefined
  if (drop.parentId === null && drop.before === null && hasMore) return undefined
  return inPlace(rows, d, drop) ? undefined : drop
}

/**
 * 포인터가 선 자리의 놓을 자리와 표시. 놓을 수 없으면 null.
 *
 * 포인터 아래의 줄을 대상으로 `treeDropZone` 을 잰다. 첫 줄보다 위면 첫 줄의 앞 · 마지막 줄보다 아래면 **최상위의 맨 뒤**(마지막 줄이 깊은
 * 자식이어도 — 펼친 마지막 부모 뒤로 꺼낼 길이 여기뿐이다).
 */
export function subItemDropAt(
  boxes: readonly TreeRowBox[],
  draggedId: string,
  pointerY: number,
  hasMore: boolean,
): { readonly drop: SubItemDrop; readonly mark: TreeDropMark } | null {
  const last = boxes.at(-1)
  if (last === undefined) return null
  const d = boxes.findIndex((b) => b.id === draggedId)
  if (d < 0) return null
  if (pointerY >= last.top + last.height) {
    const drop: SubItemDrop = { parentId: null, before: null }
    if (hasMore || inPlace(boxes, d, drop)) return null
    return { drop, mark: { kind: 'line', y: last.top + last.height, depth: 0 } }
  }
  const target = boxes.find((b) => pointerY < b.top + b.height)!
  const zone = pointerY < target.top ? 'before' : treeDropZone(pointerY - target.top, target.height)
  const drop = subItemDrop(boxes, draggedId, target.id, zone, hasMore)
  if (drop === undefined) return null
  if (zone === 'inside') return { drop, mark: { kind: 'inside', top: target.top, height: target.height } }
  if (zone === 'before') return { drop, mark: { kind: 'line', y: target.top, depth: target.depth } }
  return { drop, mark: { kind: 'line', y: target.top + target.height, depth: drop.parentId === target.id ? target.depth + 1 : target.depth } }
}

/**
 * 키로 한 칸(Alt+↑ · Alt+↓) — 형제 사이로만. ↑ 는 바로 앞 형제의 앞 · ↓ 는 바로 다음 형제의 다음 형제 앞(없으면 묶음의 끝). 첫 · 끝 형제면
 * undefined(부모를 넘지 않는다). 최상위의 끝으로 가는데 더 볼 행이 남았으면 undefined.
 */
export function subItemStep(rows: readonly TreeRow[], draggedId: string, direction: 'up' | 'down', hasMore: boolean): SubItemDrop | undefined {
  const d = rows.findIndex((r) => r.id === draggedId)
  if (d < 0) return undefined
  const parentId = treeParentAt(rows, d)
  if (direction === 'up') {
    const previous = previousSiblingIndex(rows, d)
    return previous < 0 ? undefined : { parentId, before: rows[previous]!.id }
  }
  const next = subtreeEnd(rows, d)
  if (rows[next]?.depth !== rows[d]!.depth) return undefined
  const before = nextSiblingId(rows, next)
  return before === null && parentId === null && hasMore ? undefined : { parentId, before }
}

/**
 * 화면의 목록을 먼저 그 자리로 — 끄는 줄과 **보이는 자손을 함께** 옮기고 깊이를 새 자리에 맞춘다(자식은 부모 관계로 따라가므로 서버에서
 * 따로 옮기지 않는다). 새 부모가 접혀 있으면 묶음이 화면에서 빠진다(`hidden` — 그 부모를 펴면 선다 · M-1). 옮길 수 없으면 null.
 */
export function moveTreeRows<T extends { readonly id: string }>(
  rows: readonly T[],
  depthOf: ReadonlyMap<string, number>,
  expanded: ReadonlySet<string>,
  draggedId: string,
  drop: SubItemDrop,
): { readonly rows: T[]; readonly depthOf: Map<string, number>; readonly hidden: readonly string[] } | null {
  const flat: TreeRow[] = rows.map((r) => ({ id: r.id, depth: depthOf.get(r.id) ?? 0 }))
  const d = flat.findIndex((r) => r.id === draggedId)
  if (d < 0) return null
  const end = subtreeEnd(flat, d)
  const block = rows.slice(d, end)
  const restRows = [...rows.slice(0, d), ...rows.slice(end)]
  const restFlat = [...flat.slice(0, d), ...flat.slice(end)]
  let at: number
  let depth: number
  if (drop.before !== null) {
    at = restFlat.findIndex((r) => r.id === drop.before)
    if (at < 0) return null
    depth = restFlat[at]!.depth
  } else if (drop.parentId === null) {
    at = restFlat.length
    depth = 0
  } else {
    const p = restFlat.findIndex((r) => r.id === drop.parentId)
    if (p < 0 || !expanded.has(drop.parentId)) return { rows: restRows, depthOf: new Map(depthOf), hidden: block.map((r) => r.id) }
    at = subtreeEnd(restFlat, p)
    depth = restFlat[p]!.depth + 1
  }
  const shift = depth - flat[d]!.depth
  const nextDepth = new Map(depthOf)
  for (const r of flat.slice(d, end)) nextDepth.set(r.id, r.depth + shift)
  return { rows: [...restRows.slice(0, at), ...block, ...restRows.slice(at)], depthOf: nextDepth, hidden: [] }
}

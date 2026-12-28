/**
 * 열의 줄바꿈 — "모든 열 줄바꿈"(WR-1 · F-04-02 · 04 `wrap_cells`)의 판정과, 도구줄과 표가 같은 값을 보게 하는 알림.
 *
 * 그리기는 늘 **열의 `wrap`** 만 본다. 도구줄의 단추와 표(그룹 덩이마다 하나)는 서로 다른 컴포넌트라 각자 열을 들고 있으므로,
 * 값을 바꾼 쪽이 알리고 듣는 쪽이 자기 사본에 옮긴다. 저장하지 않는다 — 듣는 쪽이 없으면 버려진다.
 */

type WrapColumn = { readonly propertyId: string; readonly wrap: boolean }

/** 속성 id → 줄바꿈. */
export type ColumnWraps = Readonly<Record<string, boolean>>

export const wrapsOf = (columns: readonly WrapColumn[]): ColumnWraps => Object.fromEntries(columns.map((c) => [c.propertyId, c.wrap]))

/** `wraps` 에 있는 열만 그 값으로 — 달라진 것이 없으면 같은 배열(다시 그리지 않는다). */
export function withWraps<T extends WrapColumn>(current: T[], wraps: ColumnWraps): T[] {
  let changed = false
  const next = current.map((column) => {
    const wrap = wraps[column.propertyId]
    if (wrap === undefined || wrap === column.wrap) return column
    changed = true
    return { ...column, wrap }
  })
  return changed ? next : current
}

/** 단추의 켜짐 — **보이는** 열이 모두 줄바꿈이면 `true`, 모두 아니면(열이 없어도) `false`, 섞이면 `'mixed'`. */
export function wrapAllState(columns: readonly (WrapColumn & { readonly visible: boolean })[]): boolean | 'mixed' {
  const shown = columns.filter((c) => c.visible)
  const on = shown.filter((c) => c.wrap).length
  return on === 0 ? false : on === shown.length ? true : 'mixed'
}

/** `saving` 은 그 값을 서버에 적는 중인 요청 — 표는 그것이 끝날 때까지 다시 읽은 옛 값을 받지 않는다. */
type Listener = (wraps: ColumnWraps, saving?: Promise<unknown>) => void

const listeners = new Map<string, Set<Listener>>()

/** 이 뷰의 줄바꿈이 바뀌는 것을 듣는다. 돌려주는 함수가 그만 듣는다. */
export function onColumnWraps(viewId: string, listener: Listener): () => void {
  const set = listeners.get(viewId) ?? new Set<Listener>()
  listeners.set(viewId, set.add(listener))
  return () => {
    set.delete(listener)
    if (set.size === 0 && listeners.get(viewId) === set) listeners.delete(viewId)
  }
}

export function announceColumnWraps(viewId: string, wraps: ColumnWraps, saving?: Promise<unknown>): void {
  for (const listener of listeners.get(viewId) ?? []) listener(wraps, saving)
}

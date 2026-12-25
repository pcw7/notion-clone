/**
 * 고른 행 · 카드를 함께 끄는 화면의 몫 (MR-3 · 정본 [보강 MR-3])
 *
 * **끌기 시작한 뒤에 받는다**(표 · 갤러리 · 보드가 `import()` 로) — 처음 받는 JS 에 싣지 않는다. 여기 있는 것은 셋이다: 끄는 동안의 모습(흐림 ·
 * "3개" 배지), 놓았을 때의 먼저 그리기(고르기의 저장소에 올라온 화면 모두에), 그리고 요청 · 답의 반영. 놓을 자리를 세는 것은 각 화면이 한다
 * (`row-drag.ts` · `board-drag.ts`).
 */

import { dropCards, enteringRows, moveCards, type DropTarget } from '@/lib/database/board-drag'
import type { RowJson } from '@/lib/database/http'
import { MAX_BULK_ROWS } from '@/lib/database/limits'
import { overLimitText, type BulkPatch, type RowSelectionStore } from '@/lib/database/row-selection'
import { applyBulkToGroups, applyBulkToRows } from '@/lib/database/row-selection-apply'
import { writtenVersions } from '@/lib/database/written-versions'
import { base, call, JSON_HEADERS } from './table-api'

/** 끄는 것들을 흐리게 하고 포인터 옆에 수를 띄운다. 돌려준 함수가 둘 다 거둔다. */
export function showDragging(from: Element | null, ids: readonly string[], x: number, y: number): () => void {
  // 덩이 · 가로줄이 여럿이면 그 전부에서 — 고른 것은 화면을 건너 흩어져 있다
  const scope = from?.closest('[data-testid="db-grouped"], [data-testid="db-sub-grouped"]') ?? from
  const marked = ids.flatMap((id) => [...(scope?.querySelectorAll(`[data-row-id="${CSS.escape(id)}"]`) ?? [])])
  for (const element of marked) element.setAttribute('data-multi-drag', '')
  const badge = document.createElement('div')
  badge.dataset.testid = 'db-drag-count'
  badge.setAttribute('aria-hidden', 'true')
  badge.className = 'pointer-events-none fixed z-50 whitespace-nowrap rounded-full bg-blue-600 px-2 py-0.5 text-xs font-medium tabular-nums text-white shadow-md'
  badge.textContent = `${ids.length}개`
  // 화면 오른쪽 끝에서는 안으로 당긴다 — 배지가 잘리지 않게
  const place = (px: number, py: number) => {
    badge.style.left = `${Math.min(px + 14, document.documentElement.clientWidth - badge.offsetWidth - 4)}px`
    badge.style.top = `${py + 10}px`
  }
  document.body.append(badge)
  place(x, y)
  const follow = (event: PointerEvent) => place(event.clientX, event.clientY)
  window.addEventListener('pointermove', follow)
  return () => {
    window.removeEventListener('pointermove', follow)
    badge.remove()
    for (const element of marked) element.removeAttribute('data-multi-drag')
  }
}

export type ManyMove = {
  readonly store: RowSelectionStore
  readonly workspaceId: string
  readonly viewId: string
  /** 끄는 행 — 화면의 차례. */
  readonly ids: readonly string[]
  /** 놓은 열 · 덩이(묶지 않았으면 `''`)와 앞 행. */
  readonly target: DropTarget
  /** 다중 선택으로 묶었을 때 끈 열. 값이 하나인 속성 · 묶지 않은 화면은 null. */
  readonly from: string | null
  /** 하위 그룹 보드의 놓은 가로줄. */
  readonly lane?: string
  /** 묶은 화면(카드 옮기기)이면 — 없으면 차례 바꾸기. */
  readonly grouped?: { readonly within: boolean; readonly search: string | null }
}

export type ManyMoveResult = { readonly error: string | null; readonly notice: string | null }

const DONE: ManyMoveResult = { error: null, notice: null }

type Held = { readonly key: string; readonly rows: readonly RowJson[] }

/**
 * 먼저 그리고(낙관적), 요청을 보낼 함수를 돌려준다 — 부르는 화면이 제 옮기기 줄에 세운다. 거절되면 까닭을 돌려주고 화면들이 서버 것을 다시
 * 읽는다. 답이 오면 행을 새 값으로 갈고, 뷰의 조건 밖으로 나간 것은 뺀다.
 */
export function moveMany(move: ManyMove): () => Promise<ManyMoveResult> {
  const { store, ids, target, from, lane } = move
  if (ids.length > MAX_BULK_ROWS) return () => Promise.resolve({ error: overLimitText(ids.length, MAX_BULK_ROWS), notice: null })

  // 화면마다 지금 서 있는 것을 모은다 — 바꾸지 않고 그대로 돌려준다
  const held: Held[] = []
  store.broadcast(
    { kind: 'moved', ids: [] },
    {
      rows: (rows, key = '') => {
        held.push({ key, rows })
        return rows
      },
      groups: (groups) => {
        for (const g of groups) held.push({ key: (g as unknown as Held).key, rows: g.rows })
        return groups
      },
    },
  )
  const byId = new Map(held.flatMap((h) => h.rows).map((row) => [row.id, row]))
  const rows = ids.flatMap((id) => byId.get(id) ?? [])
  const entering = enteringRows(held, rows, target.key, from)

  const draw: BulkPatch = {
    rows: (current, key = '') => moveCards([{ key, rows: current, count: current.length }], rows, target, from, entering)[0]!.rows,
    // 다른 가로줄로 간 행은 이 가로줄의 모든 열에서 빠진다(가로줄의 값이 바뀐다)
    groups: (groups, own) => {
      const columns = groups as unknown as readonly (Held & { readonly count: number })[]
      const next = own === lane ? moveCards(columns, rows, target, from, entering) : columns.map((column) => dropCards(column, rows))
      return next as unknown as typeof groups
    },
  }
  store.broadcast({ kind: 'moved', ids }, draw)

  return async () => {
    const url = `${base(move.workspaceId)}/views/${move.viewId}`
    const result =
      move.grouped === undefined
        ? await call(`${url}/rows`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ rowIds: ids, beforeRowId: target.beforeRowId }) }, () => [])
        : await call(
            `${url}/groups`,
            {
              method: 'POST',
              headers: JSON_HEADERS,
              body: JSON.stringify({
                action: 'move',
                rowIds: ids,
                groupKey: target.key,
                beforeRowId: target.beforeRowId,
                ...move.grouped,
                ...(from === null ? {} : { fromGroupKey: from }),
                ...(lane === undefined ? {} : { subGroupKey: lane }),
              }),
            },
            (body) => body.moved as { row: RowJson; inView: boolean }[],
          )
    if (!result.ok) {
      store.broadcast({ kind: 'reload' }, draw)
      return { error: result.message, notice: null }
    }
    const moved: readonly { row: RowJson; inView: boolean }[] = result.value
    if (moved.length === 0) return DONE
    const fresh = moved.map((m) => m.row)
    for (const row of fresh) writtenVersions.note(row)
    const gone = moved.filter((m) => !m.inView).map((m) => m.row.id)
    const set = { kind: 'set', propertyId: '', rows: fresh, names: {} } as const
    const drop = { kind: 'trashed', ids: gone } as const
    store.broadcast(
      { kind: 'moved', ids },
      {
        rows: (current) => applyBulkToRows(applyBulkToRows(current, set), drop),
        groups: (groups) => applyBulkToGroups(applyBulkToGroups(groups, set), drop),
      },
    )
    return { error: null, notice: gone.length === 0 ? null : `${gone.length}개는 이 보기의 조건에 맞지 않아 보이지 않습니다.` }
  }
}

/** 표 · 갤러리가 놓은 뒤 — 먼저 그리고, 그 화면의 옮기기 줄에 세워 보낸 다음 결과를 적는다. */
export function dropOnList(drop: {
  readonly store: RowSelectionStore
  readonly workspaceId: string
  readonly viewId: string
  readonly ids: readonly string[]
  /** 놓은 덩이(묶지 않았으면 `''`)와 앞 행. */
  readonly target: DropTarget
  /** 끈 화면의 덩이 — 묶지 않았으면 없다. */
  readonly group: { readonly key: string; readonly multi?: boolean } | null | undefined
  /** 끈 덩이에 지금 있는 행. */
  readonly here: readonly RowJson[]
  readonly search: string | null
  readonly chain: { current: Promise<void> }
  readonly setPendingMoves: (update: (count: number) => number) => void
  readonly setError: (error: string | null) => void
  readonly setNotice: (notice: string | null) => void
}): void {
  const { group, target, ids } = drop
  const here = new Set(drop.here.map((r) => r.id))
  const send = moveMany({
    store: drop.store,
    workspaceId: drop.workspaceId,
    viewId: drop.viewId,
    ids,
    target,
    from: group?.multi === true ? group.key : null,
    ...(group ? { grouped: { within: target.key === group.key && ids.every((id) => here.has(id)), search: drop.search } } : {}),
  })
  drop.setError(null)
  drop.setNotice(null)
  drop.setPendingMoves((n) => n + 1)
  drop.chain.current = drop.chain.current.then(async () => {
    const result = await send()
    drop.setPendingMoves((n) => n - 1)
    if (result.error !== null) drop.setError(result.error)
    if (result.notice !== null) drop.setNotice(result.notice)
  })
}

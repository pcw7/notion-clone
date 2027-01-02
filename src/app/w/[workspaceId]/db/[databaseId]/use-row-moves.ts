/**
 * 행을 다른 자리로 옮기기(HC-16 — `database-table.tsx` 에서 옮겼다 · 10n-60 · G-2c · MR-3 · DT-1) — 화면을 먼저 그 모양으로 그리고, 요청을 차례로 보낸다.
 * 놓을 자리를 찾는 것은 `use-row-drag.ts` 다.
 *
 * 표와 나누는 법: 행 · 선택의 상태는 표가 갖는다 — 여기는 `screen` 으로 읽고 바꾼다. 보내는 줄(`chain`)과 보내는 수만 여기 있다.
 */

import { useRef, useState } from 'react'

import type { RowJson } from '@/lib/database/http'
import { reorderRows } from '@/lib/database/row-drag'
import type { RowSelectionStore } from '@/lib/database/row-selection'
import type { SubItemDrop } from '@/lib/database/sub-item-drop'
import type { RelationIcons } from './cell-view'
import type { GroupLane } from './group-lanes'
import * as api from './table-api'

/** 하위 항목 트리의 끌기 규칙(`sub-item-drop.ts`) — 받아 온 모듈. */
export type TreeDropRules = typeof import('@/lib/database/sub-item-drop')

/** 옮긴 뒤의 화면 — 펼친 트리면 깊이 · 접힌 것까지. `left` 는 이 덩이를 떠난 행. */
export type MovedScreen = {
  readonly rows: RowJson[]
  readonly depthOf?: ReadonlyMap<string, number>
  readonly hidden?: readonly string[]
  readonly left?: string
}

export function useRowMoves({
  workspaceId,
  viewId,
  group,
  search,
  selectionStore,
  screen,
  tree,
  setError,
  setNotice,
  reload,
}: {
  workspaceId: string
  viewId: string
  group: { readonly key: string } | null | undefined
  search: string | null | undefined
  selectionStore: RowSelectionStore
  screen: {
    readonly now: () => { readonly rows: RowJson[]; readonly depthOf: ReadonlyMap<string, number>; readonly expanded: ReadonlySet<string> }
    /** 돌던 다시 읽기를 버리고 화면에 그린다 — 선택은 행으로 지킨다. */
    readonly show: (moved: MovedScreen) => void
    /** 돌던 다시 읽기를 버린다(옛 자리). */
    readonly discardReads: () => void
  }
  /** 하위 항목 트리 — 아니면 null. */
  tree: {
    readonly parentPropertyId: string
    readonly onRelationChange: (row: RowJson, known: Readonly<Record<string, string>>, knownIcons: RelationIcons, propertyId?: string) => void
  } | null
  setError: (message: string | null) => void
  setNotice: (message: string | null) => void
  reload: () => void
}) {
  /**
   * 보낼 옮기기의 줄 — 누를 때마다 화면은 바로 그 차례로 그리고, 요청은 차례로 보낸다(Alt+↓ 를 연달아 눌러도 버리지 않는다 · 서버가 받는
   * 차례가 화면의 차례와 같다). 보내는 동안 표에 `aria-busy` 를 단다.
   */
  const chain = useRef<Promise<void>>(Promise.resolve())
  const [pendingMoves, setPendingMoves] = useState(0)
  /** 앞서 옮긴 차례가 저장될 때 — 행을 끼워 넣는 쪽이 기다린다. */
  const movesSettled = () => chain.current

  /**
   * 고른 행을 함께(MR-3 · 정본 [보강 MR-3]) — `key` 덩이(묶지 않았으면 `''`)의 `before` 앞에. 그리기 · 배지 · 요청은 `multi-drag.ts`(끌 때 받는다).
   */
  const dropMany = (ids: readonly string[], key: string, before: string | null) => {
    const drop = {
      store: selectionStore, workspaceId, viewId, ids, target: { key, beforeRowId: before },
      group, here: screen.now().rows, search: search ?? null,
      chain, setPendingMoves, setError, setNotice,
    }
    import('./multi-drag').then(({ dropOnList }) => dropOnList(drop), () => setError('끌어 옮기기를 불러오지 못했습니다'))
  }
  /**
   * 이 행을 `before` 앞에 — 화면을 먼저 그 차례로 그리고 보낸다. 거절되면 까닭을 말하고 서버의 차례를 다시 읽는다(뒤에 줄 선 옮기기가 있을 수
   * 있어 "직전 화면으로 되돌리기" 는 틀린다). 새 차례는 표 변경 신호의 다시 읽기도 확인한다.
   */
  const moveRowTo = (rowId: string, before: string | null) => {
    const previous = screen.now().rows
    const next = reorderRows(previous, rowId, before)
    if (next === previous) return
    // 그사이 돌던 다시 읽기(옛 차례)를 버린다 · 선택은 행으로 지킨다(다시 읽기와 같다)
    // 다음 키는 새 차례에서 센다 — 키(이산 입력)가 만든 효과는 커밋 끝에 바로 돌아 `rowsRef` 가 그 전에 맞춰진다(React 18)
    screen.show({ rows: [...next] })
    setPendingMoves((n) => n + 1)
    chain.current = chain.current.then(async () => {
      // 덩이 안이면 보드 열의 자리 — 보드의 이동 명령에 "덩이 안 차례만"(셀을 쓰지 않는다 · G-2b)
      const result = group
        ? await api.moveCard(workspaceId, viewId, { rowId, groupKey: group.key, beforeRowId: before, search: search ?? null, within: true })
        : await api.moveTableRow(workspaceId, viewId, rowId, before)
      setPendingMoves((n) => n - 1)
      if (!result.ok) {
        setError(result.message)
        void reload()
      }
    })
  }
  /**
   * 다른 덩이로(G-2c · 정본 [보강 G-1] ⑧) — 그 그룹의 값이 된다(보드 카드를 다른 열에 놓는 것과 같다 · `within` 없이). 이 덩이에서 먼저 빼고,
   * 서버의 답(새 값의 행)을 그 덩이가 받는다. 거절되면 까닭을 말하고 두 덩이가 다시 읽는다. 옮기기 줄(`chain`)에 선다 — 덩이 안 옮기기와
   * 보내는 차례가 섞이지 않는다.
   */
  const moveRowToLane = (rowId: string, key: string, lane: GroupLane, before: string | null) => {
    const previous = screen.now().rows
    if (!previous.some((r) => r.id === rowId)) return
    // 이제 이 덩이의 행이 아니다(`left`) — 다시 읽기가 "내가 고친 행"으로 되살리지 않게
    screen.show({ rows: previous.filter((r) => r.id !== rowId), left: rowId })
    setPendingMoves((n) => n + 1)
    chain.current = chain.current.then(async () => {
      const result = await api.moveCard(workspaceId, viewId, {
        rowId,
        groupKey: key,
        beforeRowId: before,
        search: search ?? null,
        ...(group ? { fromGroupKey: group.key } : {}),
      })
      setPendingMoves((n) => n - 1)
      if (!result.ok) {
        setError(result.message)
        void reload()
        lane.reload()
        return
      }
      lane.receive(result.value.row, before, result.value.inView)
    })
  }

  /**
   * 트리의 행을 그 자리로(DT-1) — 화면을 먼저 그 모양으로 그리고(펼친 자손이 함께 · 자식은 부모 관계로 따라가므로 따로 보내지 않는다) 옮기기
   * 줄에 선다. 부모가 바뀌면 **상위 항목을 먼저** 바꾸고(셀 쓰기와 같은 길 — 권한 · 순환은 서버가 판정한다) 그다음 자리를 둔다
   * (`moveViewRow` — 형제의 차례는 전체 순서의 부분이다). 상위 항목이 거절되면 자리를 보내지 않는다. 어느 쪽이든 거절되면 까닭을 말하고 서버의
   * 트리를 다시 읽는다(되돌리기). 부모가 바뀌었으면 끝나고도 다시 읽는다 — 옛 부모 · 새 부모의 하위 항목 수(토글)가 바뀌었다.
   */
  const moveTreeRowTo = (rules: TreeDropRules, rowId: string, drop: SubItemDrop) => {
    if (tree === null) return
    const { rows: previous, depthOf, expanded } = screen.now()
    const flat = previous.map((r) => ({ id: r.id, depth: depthOf.get(r.id) ?? 0 }))
    const from = flat.findIndex((r) => r.id === rowId)
    if (from < 0) return
    const reparent = rules.treeParentAt(flat, from) !== drop.parentId
    const placed = rules.moveTreeRows(previous, depthOf, expanded, rowId, drop)
    if (placed === null) return
    // 그사이 돌던 다시 읽기(옛 자리)를 버린다 · 선택은 행으로 지킨다(`moveRowTo` 와 같다)
    screen.show({ rows: placed.rows, depthOf: placed.depthOf, hidden: placed.hidden })
    setPendingMoves((n) => n + 1)
    const parentProperty = tree.parentPropertyId
    chain.current = chain.current.then(async () => {
      try {
        if (reparent) {
          // 상위 항목은 하나다(`limit: 'one'`) — 더하면 바뀐다 · 최상위로 꺼내면 비운다
          const linked = await api.linkRows(workspaceId, rowId, parentProperty, drop.parentId === null ? { clear: true } : { add: [drop.parentId] })
          if (!linked.ok) {
            setError(linked.message)
            void reload()
            return
          }
          tree.onRelationChange(linked.value, {}, {}, parentProperty)
        }
        const moved = await api.moveTableRow(workspaceId, viewId, rowId, drop.before)
        // 두 요청 사이에 출발한 다시 읽기(새 부모 · 옛 자리)를 버린다
        screen.discardReads()
        if (!moved.ok) {
          setError(reparent ? `상위 항목은 바꿨지만 자리를 두지 못했습니다 — ${moved.message}` : moved.message)
          void reload()
          return
        }
        if (reparent) void reload()
      } finally {
        setPendingMoves((n) => n - 1)
      }
    })
  }

  return { pendingMoves, movesSettled, dropMany, moveRowTo, moveRowToLane, moveTreeRowTo }
}

/**
 * 행 끌기의 놓을 자리(HC-16 — `database-table.tsx` 에서 옮겼다 · 10n-60 · F-04-01 · AS-1 · G-2c · DT-1) — 손잡이를 잡고 옮기는 동안의 표시와
 * 놓았을 때 어디로 보낼지, 그리고 다른 덩이의 행을 받는 차선.
 *
 * 표와 나누는 법: 행 상태와 옮길 수 있는가의 판정은 표가 갖고, 옮기는 일은 `use-row-moves.ts` 가 한다. 여기는 DOM 에서 자리를 재고 끌기의
 * 상태(흐림 · 가로 줄 · 두른 상자)만 갖는다.
 */

import { useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'

import type { RowJson } from '@/lib/database/http'
import { foreignDropBefore, foreignDropLineY, rowDropBefore, rowDropLineY, stepTarget, type RowBox } from '@/lib/database/row-drag'
import type { RowSelectionStore } from '@/lib/database/row-selection'
// 하위 항목 트리의 끌기 규칙(DT-1)은 트리를 고칠 수 있을 때만 받는다 — 처음 받는 JS 에 넣지 않는다(아래 `treeDrop`)
import type { TreeDropMark, TreeRowBox } from '@/lib/database/sub-item-drop'
import { TAB_DRAG_THRESHOLD } from '@/lib/database/tab-drag'
import { scrollerOf } from '@/lib/dom/edge-scroll'
import { startEdgeScroll } from '../../drag-autoscroll'
import { onDragEscape } from './drag-escape'
import { GroupLanesContext, type GroupLane } from './group-lanes'
import type { TreeDropRules, useRowMoves } from './use-row-moves'

/** 덩이의 표 — 놓을 수 있는가(`accepts`)와 값(`cells`)은 그룹 화면이 준다. */
type TableGroup = { readonly key: string; readonly accepts?: boolean } | null | undefined

/** 지금 화면의 행 자리 — "조건 밖" 으로 남은 행과 `without`(끄는 것들)은 뺀다. */
function rowBoxesIn(frame: HTMLElement | null, heldOutside: (rowId: string) => boolean, without?: readonly string[]): RowBox[] {
  return [...(frame?.querySelectorAll<HTMLElement>('tbody tr[data-row-id]') ?? [])].map((el) => {
    const r = el.getBoundingClientRect()
    return { id: el.dataset.rowId ?? '', top: r.top, height: r.height }
  }).filter((box) => !heldOutside(box.id) && without?.includes(box.id) !== true)
}

export function useRowDrag({
  enabled,
  tree,
  group,
  canEditContent,
  hasMore,
  selectionStore,
  scrollRef,
  titleId,
  shown,
  heldOutside,
  moves,
  stopColumnScroll,
}: {
  /** 손으로 둔 차례를 바꿀 수 있는가(표의 `canReorder`). */
  enabled: boolean
  /** 하위 항목 트리인가. */
  tree: boolean
  group: TableGroup
  canEditContent: boolean
  hasMore: boolean
  selectionStore: RowSelectionStore
  /** 표의 가로 스크롤 틀 — 행 자리를 여기서 잰다. */
  scrollRef: RefObject<HTMLDivElement | null>
  /** 제목 열의 속성 id — 트리의 가로 줄을 들이는 기준. */
  titleId: string | undefined
  /** 지금 화면의 행(동기 사본). */
  shown: () => { readonly rows: readonly RowJson[]; readonly depthOf: ReadonlyMap<string, number> }
  heldOutside: (rowId: string) => boolean
  moves: Pick<ReturnType<typeof useRowMoves>, 'dropMany' | 'moveRowTo' | 'moveRowToLane' | 'moveTreeRowTo'>
  /** 사라질 때 열 머리 끌기의 자동 스크롤도 멈춘다. */
  stopColumnScroll: () => void
}) {
  /** 끌기였던 손잡이 누르기 — 끝에 오는 `click` 이 메뉴를 열지 않게. 다음 누르기에서 지운다. */
  const gripDragged = useRef(false)
  /**
   * 잡은 행 · 잡은 y · 끌기가 시작됐는가(4px 를 넘었다) · 지금 줄을 그리게 한 다른 덩이(G-2c — 떠나면 그 줄을 지운다) · 함께 끌리는 행(MR-3 ·
   * 화면의 차례 · 고르지 않은 행을 잡으면 그것 하나) · 흐림 · 배지를 거두는 함수.
   */
  const rowGrab = useRef<{ id: string; startY: number; active: boolean; lane: GroupLane | null; moving: readonly string[]; end?: () => void } | null>(null)
  const [draggingRow, setDraggingRow] = useState<string | null>(null)
  /** 행 끌기의 가장자리 자동 스크롤(AS-1) — 멈추는 함수 · 마지막 포인터 위치 · 지금 렌더의 판정(루프가 낡은 값을 쓰지 않게). 열 머리 끌기도 같다. */
  const rowScrollStop = useRef<(() => void) | null>(null)
  const rowPoint = useRef({ x: 0, y: 0 })
  const rowTrack = useRef<((grab: NonNullable<typeof rowGrab.current>, x: number, y: number) => void) | null>(null)
  useEffect(
    () => () => {
      rowScrollStop.current?.()
      stopColumnScroll()
    },
    // 사라질 때 한 번 — `stopColumnScroll` 은 늘 같은 ref 를 읽는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  /** 놓일 자리의 가로 줄 — 표 틀의 위에서 잰 y. */
  const [rowLineY, setRowLineY] = useState<number | null>(null)
  /** 그룹 덩이들이 서로를 찾는 자리(G-2c) — 그룹 화면 밖이면 null. */
  const lanes = useContext(GroupLanesContext)
  const rowBoxes = () => rowBoxesIn(scrollRef.current, heldOutside)
  /** 함께 끄는 것 가운데 이 덩이 안에서 옮길 것 — "조건 밖" 으로 남은 행은 덩이 안에서 옮기면 값이 되돌아가므로 뺀다(G-1 ④). */
  const movingHere = (moving: readonly string[]) => moving.filter((id) => !heldOutside(id))

  // ── 하위 항목 트리의 행 끌기(DT-1 · 정본 [보강 DT-1]) ──────────────────
  /** 트리의 끌기 규칙(`sub-item-drop.ts`) — 트리를 고칠 수 있는 화면에서만 받는다(처음 받는 JS 밖). 받기 전의 끌기 · 키는 표시 없이 흘려보낸다. */
  const treeDrop = useRef<TreeDropRules | null>(null)
  const treeDragOn = enabled && tree
  useEffect(() => {
    if (!treeDragOn || treeDrop.current !== null) return
    void import('@/lib/database/sub-item-drop').then((module) => {
      treeDrop.current = module
    })
  }, [treeDragOn])
  /** 화면의 트리 — 차례와 깊이. */
  const treeRows = () => {
    const { rows, depthOf } = shown()
    return rows.map((r) => ({ id: r.id, depth: depthOf.get(r.id) ?? 0 }))
  }
  const treeBoxes = (): TreeRowBox[] =>
    [...(scrollRef.current?.querySelectorAll<HTMLElement>('tbody tr[data-row-id]') ?? [])].map((el) => {
      const r = el.getBoundingClientRect()
      return { id: el.dataset.rowId ?? '', depth: Number(el.dataset.depth ?? 0), top: r.top, height: r.height }
    })
  /** 트리에서 안에 넣을 줄을 두른 상자 — 표 틀의 위에서 잰 자리. */
  const [rowInside, setRowInside] = useState<{ readonly top: number; readonly height: number } | null>(null)
  /** 트리의 가로 줄은 놓일 깊이만큼 들인다 — 표 틀의 왼쪽에서 잰 x(평평한 표는 0). */
  const [rowLineLeft, setRowLineLeft] = useState(0)
  const showTreeMark = (mark: TreeDropMark | null) => {
    const frame = scrollRef.current
    const box = frame?.getBoundingClientRect()
    if (mark === null || mark.kind === 'inside') {
      setRowLineY(null)
      setRowInside(mark === null ? null : { top: mark.top - (box?.top ?? 0), height: mark.height })
      return
    }
    setRowInside(null)
    setRowLineY(mark.y - (box?.top ?? 0))
    const cell = titleId === undefined ? null : frame?.querySelector(`tbody tr[data-row-id] td[data-property-id="${titleId}"]`)
    const base = cell == null || box === undefined ? 0 : cell.getBoundingClientRect().left - box.left + (frame?.scrollLeft ?? 0)
    setRowLineLeft(base + mark.depth * 20)
  }

  /** 키로 한 칸(10n-60 — Alt+↑↓) — `rowId` 는 고른 칸의 행. */
  const stepRow = (rowId: string | undefined, direction: 'up' | 'down') => {
    // 하위 항목 트리(DT-1)는 형제 사이로만 — 첫 · 끝 형제에서 멈춘다(부모를 넘지 않는다). 규칙을 아직 받지 못했으면 이 키는 흘려보낸다
    if (tree) {
      const rules = treeDrop.current
      if (rowId === undefined || rules === null) return
      const drop = rules.subItemStep(treeRows(), rowId, direction, hasMore)
      if (drop !== undefined) moves.moveTreeRowTo(rules, rowId, drop)
      return
    }
    // 덩이에 남은 "조건 밖" 행(G-2b)은 한 칸에 세지 않는다 — 옮길 수도, 그 앞에 놓을 수도 없다
    const ids = shown().rows.filter((r) => !heldOutside(r.id)).map((r) => r.id)
    const at = ids.indexOf(rowId ?? '')
    const target = at < 0 ? undefined : stepTarget(ids, at, direction, hasMore)
    if (target !== undefined) moves.moveRowTo(ids[at]!, target)
  }

  const onGripPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, rowId: string) => {
    if (!enabled || event.button !== 0) return
    // 칸 고르기(mousedown) · 글자 고르기로 번지지 않게
    event.preventDefault()
    gripDragged.current = false
    rowGrab.current = { id: rowId, startY: event.clientY, active: false, lane: null, moving: [rowId] }
  }
  useEffect(() => {
    if (!enabled) return
    /** 이 포인터 자리에서 놓으면 어디인가 — 움직였을 때 · 굴린 뒤(자동 스크롤 · 휠 · AS-1)에 같이 쓴다. 행 자리는 늘 지금 화면에서 잰다. */
    const track = (g: NonNullable<typeof rowGrab.current>, clientX: number, clientY: number) => {
      // 하위 항목 트리(DT-1) — 앞 · 뒤는 그 깊이의 가로 줄 · 안은 그 줄을 두른다 · 자기 자손 위는 표시가 없다
      if (tree) {
        showTreeMark(treeDrop.current?.subItemDropAt(treeBoxes(), g.id, clientY, hasMore)?.mark ?? null)
        return
      }
      // 다른 덩이 위면(G-2c) 그 덩이가 제 자리 표시를 그린다 — 이 덩이의 줄은 지운다
      const foreign = lanes !== null && group ? lanes.laneAt(clientY, group.key) : null
      if (g.lane !== null && g.lane !== foreign?.lane) g.lane.preview(null)
      g.lane = foreign?.lane ?? null
      if (foreign !== null) {
        setRowLineY(null)
        foreign.lane.preview({ x: clientX, y: clientY }, g.moving)
        return
      }
      const y = rowDropLineY(rowBoxes(), movingHere(g.moving), clientY, hasMore)
      const top = scrollRef.current?.getBoundingClientRect().top ?? 0
      setRowLineY(y === null ? null : y - top)
    }
    rowTrack.current = track
    const onPointerMove = (event: PointerEvent) => {
      const g = rowGrab.current
      if (g === null) return
      if (!g.active && Math.abs(event.clientY - g.startY) <= TAB_DRAG_THRESHOLD) return
      rowPoint.current = { x: event.clientX, y: event.clientY }
      if (!g.active) {
        g.active = true
        gripDragged.current = true
        setDraggingRow(g.id)
        // 고른 행을 잡았으면 고른 것이 함께 간다(MR-3) — 하위 항목 트리는 한 행만. 값을 못 쓰는 사람(내 나만 보는 뷰의 손 순서만 · OV-2)은
        // 다른 덩이의 행을 끌어오지 못한다
        if (!tree) {
          const picked = selectionStore.dragging(g.id)
          g.moving = group && !canEditContent ? picked.filter((id) => shown().rows.some((r) => r.id === id)) : picked
        }
        if (g.moving.length > 1) {
          void import('./multi-drag').then(({ showDragging }) => {
            if (rowGrab.current === g) g.end = showDragging(scrollRef.current, g.moving, rowPoint.current.x, rowPoint.current.y)
          })
        }
        // 가장자리 자동 스크롤(AS-1) — 세로는 표를 담은 스크롤 틀. 굴리면 포인터 아래 행이 바뀌니 마지막 포인터 자리로 다시 판정한다
        const frame = scrollRef.current
        const yBox = frame === null ? document.scrollingElement : scrollerOf(frame)
        rowScrollStop.current?.()
        rowScrollStop.current =
          yBox === null
            ? null
            : startEdgeScroll({
                targets: () => [{ element: yBox, axis: 'y' }],
                point: () => rowPoint.current,
                scrolled: () => {
                  const grab = rowGrab.current
                  if (grab !== null && grab.active) rowTrack.current?.(grab, rowPoint.current.x, rowPoint.current.y)
                },
              })
      }
      track(g, event.clientX, event.clientY)
    }
    const onPointerUp = (event: PointerEvent) => {
      const g = rowGrab.current
      rowGrab.current = null
      rowScrollStop.current?.()
      rowScrollStop.current = null
      if (g === null || !g.active) return
      g.end?.()
      setDraggingRow(null)
      setRowLineY(null)
      setRowInside(null)
      g.lane?.preview(null)
      if (tree) {
        const rules = treeDrop.current
        const at = rules?.subItemDropAt(treeBoxes(), g.id, event.clientY, hasMore) ?? null
        if (rules !== null && at !== null) moves.moveTreeRowTo(rules, g.id, at.drop)
        return
      }
      const foreign = lanes !== null && group ? lanes.laneAt(event.clientY, group.key) : null
      if (foreign !== null) {
        const { key, lane } = foreign
        const into = lane.dropAt({ x: event.clientX, y: event.clientY }, g.moving)
        if (into === undefined) return
        if (g.moving.length > 1) moves.dropMany(g.moving, key, into)
        else moves.moveRowToLane(g.id, key, lane, into)
        return
      }
      const own = movingHere(g.moving)
      const before = rowDropBefore(rowBoxes(), own, event.clientY, hasMore)
      if (before === undefined) return
      if (own.length > 1) moves.dropMany(own, group?.key ?? '', before)
      else moves.moveRowTo(g.id, before)
    }
    const onPointerCancel = () => {
      rowGrab.current?.lane?.preview(null)
      rowGrab.current?.end?.()
      rowGrab.current = null
      rowScrollStop.current?.()
      rowScrollStop.current = null
      setDraggingRow(null)
      setRowLineY(null)
      setRowInside(null)
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    const stopEscape = onDragEscape(() => rowGrab.current?.active === true, onPointerCancel)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      stopEscape()
    }
  })

  return { gripDragged, onGripPointerDown, stepRow, draggingRow, rowLineY, rowLineLeft, rowInside }
}

/**
 * 이 덩이를 차선으로 올린다(G-2c) — 끄는 표가 이 덩이에 줄을 그리게 하고 옮긴 행을 넘긴다. 렌더마다 다시 올린다(지금의 행 · 더 보기 ·
 * 조건 밖을 그대로 읽게 — 위의 포인터 듣기와 같다). 돌려주는 것은 다른 덩이에서 끌어 오는 행이 놓일 가로 줄.
 */
export function useRowLane({
  group,
  enabled,
  canEditContent,
  hasMore,
  scrollRef,
  heldOutside,
  receive,
  reload,
}: {
  group: TableGroup
  enabled: boolean
  canEditContent: boolean
  hasMore: boolean
  scrollRef: RefObject<HTMLDivElement | null>
  heldOutside: (rowId: string) => boolean
  receive: GroupLane['receive']
  reload: () => void
}) {
  const lanes = useContext(GroupLanesContext)
  /** 다른 덩이에서 끌어 오는 행이 놓일 가로 줄(G-2c) — 표 틀의 위에서 잰 y. */
  const [laneLineY, setLaneLineY] = useState<number | null>(null)
  useEffect(() => {
    if (lanes === null || !group || !enabled) return
    // 채울 값이 없는 범주(10n-27)에는 놓지 못한다 — 줄도 서지 않는다. 다른 덩이에 놓으면 그 그룹의 값이 되므로(값 쓰기) 내용을 고칠 수 없으면 — 내 나만 보는
    // 뷰의 손 순서만 열린 사람(OV-2) — 놓는 자리가 서지 않는다(놓은 뒤 거부되는 화면을 만들지 않는다)
    const accepts = group.accepts !== false && canEditContent
    const frameTop = () => scrollRef.current?.getBoundingClientRect().top ?? 0
    // 행이 없으면 몸의 위(머리 행 아래)에
    const emptyLineY = () => scrollRef.current?.querySelector('tbody')?.getBoundingClientRect().top ?? null
    const rowBoxes = (without?: readonly string[]) => rowBoxesIn(scrollRef.current, heldOutside, without)
    return lanes.register(group.key, {
      bounds: () => scrollRef.current?.closest<HTMLElement>('[data-testid="db-group"]')?.getBoundingClientRect() ?? null,
      dropAt: (point, moving) => (accepts ? foreignDropBefore(rowBoxes(moving), point.y, hasMore) : undefined),
      preview: (point, moving) => {
        const y = point === null || !accepts ? null : foreignDropLineY(rowBoxes(moving), point.y, hasMore, emptyLineY())
        setLaneLineY(y === null ? null : y - frameTop())
      },
      receive,
      reload,
    })
  })
  return laneLineY
}

/**
 * 열의 폭 · 고정 · 옮기기(HC-6 — `database-table.tsx` 에서 옮겼다) — 컬럼 폭 · 순서(CW-1 · F-04-02)와 컬럼 고정(FZ-1), 머리 끌기.
 */

import { useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type RefObject, type SetStateAction } from 'react'

import type { ViewColumn } from '@/lib/database/view-columns'
import { defaultColumnWidth } from '@/lib/database/cell-format'
import { startEdgeScroll } from '../../drag-autoscroll'
import { columnDropAt, COLUMN_DRAG_THRESHOLD_PX, reorderIds, type ColumnDrop } from './column-drag'
import { useFrozenOffsets } from './use-frozen-offsets'
import * as api from './table-api'

export function useColumnDrag({
  scrollRef,
  theadRef,
  columns,
  setColumns,
  writeSchema,
  setError,
  workspaceId,
  viewId,
  isGrid,
  frozenEdge,
}: {
  scrollRef: RefObject<HTMLDivElement | null>
  theadRef: RefObject<HTMLTableSectionElement | null>
  columns: ViewColumn[]
  setColumns: Dispatch<SetStateAction<ViewColumn[]>>
  writeSchema: <T>(request: () => Promise<T>) => Promise<T>
  setError: (message: string | null) => void
  workspaceId: string
  viewId: string
  isGrid: boolean
  frozenEdge: string | null | undefined
}) {
  const colGrab = useRef<{ id: string; startX: number; active: boolean } | null>(null)
  const [colDrag, setColDrag] = useState<{ id: string; drop: ColumnDrop | null } | null>(null)

  // ── 컬럼 고정(FZ-1 · F-04-02) — 보이는 컬럼 앞의 N 개. 같은 뷰 설정(`updateView`)이라 권한 · 변경 신호는 그대로다. 낙관적이고 실패면 되돌린다.
  // 경계는 속성 id 다(정본 V2 — `view.frozen_upto_property_id`) — 컬럼을 옮기면 고정이 그 컬럼을 따른다. 고정 개수는 경계 컬럼의 자리 + 1 이다.
  const [edge, setEdge] = useState<string | null>(frozenEdge ?? null)
  // 서버 화면이 다시 그려져 경계가 달라졌으면 따른다(다른 사람이 바꿨다 — 묶은 표의 덩이가 이 길이다)
  const [served, setServed] = useState<string | null>(frozenEdge ?? null)
  if ((frozenEdge ?? null) !== served) {
    setServed(frozenEdge ?? null)
    setEdge(frozenEdge ?? null)
  }
  const frozenCount = edge === null ? 0 : columns.findIndex((c) => c.propertyId === edge) + 1
  const frozenAt = useFrozenOffsets(
    scrollRef,
    columns.map((c) => c.width ?? defaultColumnWidth(c.type)),
    isGrid ? frozenCount : 0,
  )
  /** 이 컬럼까지 고정(`propertyId`) 또는 풀기(`null`). */
  const changeFrozen = async (next: string | null): Promise<string | null> => {
    const before = edge
    if (next === before) return null
    setEdge(next)
    const result = await writeSchema(() => api.updateView(workspaceId, viewId, { frozenUptoPropertyId: next }))
    if (result.ok) return null
    setEdge(before)
    return result.message
  }

  const patchColumn = (propertyId: string, patch: Partial<Pick<ViewColumn, 'width' | 'dateFormat' | 'timeFormat' | 'showAs' | 'description'>>) =>
    setColumns((current) => current.map((c) => (c.propertyId === propertyId ? ({ ...c, ...patch } as ViewColumn) : c)))
  const commitColumnWidth = async (propertyId: string, width: number, base: number | null) => {
    setError(null)
    const result = await api.setColumnWidth(workspaceId, viewId, propertyId, width)
    if (!result.ok) {
      patchColumn(propertyId, { width: base })
      setError(result.message)
    }
  }
  /** 컬럼을 `beforeId` 앞으로(`null` 이면 맨 뒤) — 로컬 순서를 먼저 바꾸고 실패면 되돌린다. 실패 이유를 돌려준다(없으면 `null`). */
  const moveColumnTo = async (propertyId: string, beforeId: string | null): Promise<string | null> => {
    const before = columns.map((c) => c.propertyId)
    const after = reorderIds(before, propertyId, beforeId)
    if (after.every((id, i) => id === before[i])) return null
    const byId = (ids: readonly string[]) => (current: ViewColumn[]) =>
      ids.flatMap((id) => current.find((c) => c.propertyId === id) ?? [])
    setColumns(byId(after))
    const result = await writeSchema(() => api.moveColumn(workspaceId, viewId, propertyId, beforeId))
    if (result.ok) return null
    setColumns(byId(before))
    return result.message
  }
  /** 머리 끌기의 가장자리 자동 스크롤(AS-1) — 멈추는 함수(표가 사라질 때 표가 부른다) · 마지막 포인터 위치. */
  const colScrollStop = useRef<(() => void) | null>(null)
  const colPoint = useRef({ x: 0, y: 0 })
  const onColumnGrab = (id: string, e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    colGrab.current = { id, startX: e.clientX, active: false }
  }
  const dropForColumn = (id: string, x: number): ColumnDrop | null => {
    const spans = [...(theadRef.current?.querySelectorAll<HTMLElement>('th[data-property-id]') ?? [])].map((th) => {
      const rect = th.getBoundingClientRect()
      return { id: th.dataset.propertyId ?? '', left: rect.left, right: rect.right }
    })
    return columnDropAt(spans, id, x)
  }
  const onColumnGrabMove = (e: ReactPointerEvent<HTMLElement>) => {
    const g = colGrab.current
    if (g === null) return
    if (!g.active && Math.abs(e.clientX - g.startX) < COLUMN_DRAG_THRESHOLD_PX) return
    colPoint.current = { x: e.clientX, y: e.clientY }
    if (!g.active) {
      g.active = true
      // 가장자리 자동 스크롤(AS-1) — 가로는 표의 가로 상자. 굴리면 머리 칸이 움직이니 마지막 포인터 자리로 놓을 자리를 다시 센다
      const box = scrollRef.current
      colScrollStop.current?.()
      colScrollStop.current =
        box === null
          ? null
          : startEdgeScroll({
              targets: () => [{ element: box, axis: 'x' }],
              point: () => colPoint.current,
              scrolled: () => {
                const grab = colGrab.current
                if (grab !== null && grab.active) setColDrag({ id: grab.id, drop: dropForColumn(grab.id, colPoint.current.x) })
              },
            })
    }
    setColDrag({ id: g.id, drop: dropForColumn(g.id, e.clientX) })
  }
  const endColumnGrab = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const g = colGrab.current
    colGrab.current = null
    colScrollStop.current?.()
    colScrollStop.current = null
    if (g === null) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    setColDrag(null)
    if (!g.active || cancelled) return
    const drop = dropForColumn(g.id, e.clientX)
    if (drop === null) return // 제자리 — 요청하지 않는다
    void moveColumnTo(g.id, drop.beforeId).then((failure) => {
      if (failure !== null) setError(failure)
    })
  }

  return {
    colDrag,
    colScrollStop,
    frozenCount,
    frozenAt,
    changeFrozen,
    /** 다른 곳에서 바꾼 경계를 따른다(VL-1) — 저장하지 않는다. */
    followFrozen: setEdge,
    patchColumn,
    commitColumnWidth,
    moveColumnTo,
    onColumnGrab,
    onColumnGrabMove,
    endColumnGrab,
  }
}

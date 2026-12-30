/**
 * 관계 칸의 저장(HC-11 — `database-table.tsx` 에서 옮겼다). 안에 React 훅은 없다.
 */

import type { Dispatch, SetStateAction } from 'react'

import { notOlder } from '@/lib/database/delta-merge'
import type { RowJson } from '@/lib/database/http'
import type { RelationIcons } from './cell-view'
import * as api from './table-api'

export function useRelationCell({
  markTouched,
  addLabels,
  setRows,
  refreshRollups,
  setError,
  workspaceId,
}: {
  markTouched: (rowId: string, propertyId?: string) => void
  addLabels: (known: Readonly<Record<string, string>>, knownIcons: RelationIcons) => void
  setRows: Dispatch<SetStateAction<RowJson[]>>
  refreshRollups: (rowIds: string[]) => void
  setError: (message: string | null) => void
  workspaceId: string
}) {
  // ── relation ───────────────────────────────────────────────────────

  /**
   * 연결이 바뀌었다 — 서버가 준 행으로 갈아 끼우고, 방금 고른 행의 제목을 맵에 넣는다.
   *
   * 셀 쓰기와 같은 버전 거르기를 탄다(`database-table.tsx` 머리말). 제목을 **먼저** 넣지 않으면 칩이 한 번 "제목 없음"으로 깜빡인다 —
   * 같은 배치라 순서는 상관없지만, 맵에 넣지 않으면 훅이 그 id 를 서버에 다시 묻는다.
   */
  const onRelationChange = (row: RowJson, known: Readonly<Record<string, string>>, knownIcons: RelationIcons, propertyId?: string) => {
    markTouched(row.id, propertyId)
    addLabels(known, knownIcons)
    setRows((current) => current.map((r) => (r.id === row.id && notOlder(row.version, r.version) ? row : r)))
    // ★ 이 행이 **무엇을 모으는지**가 바뀌었다 — rollup 은 연결을 타고 계산한다. 그 행만 다시 묻는다.
    refreshRollups([row.id])
  }

  /** relation 칸을 비운다(10n-38 · `Delete`) — 답은 바뀐 행이다. 연결이 바뀐 것과 같은 길로 받는다(`onRelationChange` — rollup 을 다시 묻는다). */
  const clearRelation = async (row: RowJson, propertyId: string) => {
    setError(null)
    const result = await api.linkRows(workspaceId, row.id, propertyId, { clear: true })
    if (!result.ok) {
      setError(result.message)
      return
    }
    onRelationChange(result.value, {}, {}, propertyId)
  }

  return { onRelationChange, clearRelation }
}

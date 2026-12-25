'use client'

/**
 * 표 · 갤러리 · 보드가 고르기의 저장소에 올라타는 길 (MR-1 · MR-2)
 *
 * 화면이 여럿(그룹 덩이 · 보드의 가로줄)이면 바깥의 저장소(`RowSelectionContext`)를 함께 쓰고 막대도 바깥에 하나다. 아니면 제 것이다.
 */

import { useContext, useEffect, useRef, useState } from 'react'

import { createRowSelectionStore, type RowSelectionStore, type SelectionParticipant } from '@/lib/database/row-selection'
import { RowSelectionContext } from './row-selection-host'

export function useSelectionStore(): { readonly store: RowSelectionStore; readonly shared: boolean } {
  const shared = useContext(RowSelectionContext)
  const [own] = useState(createRowSelectionStore)
  return { store: shared ?? own, shared: shared !== null }
}

/** 이 화면을 올린다 — 서 있는 행 · 답을 반영하는 길. 그리기마다 최신 것을 읽게 하고, 행이 바뀌면 사라진 행을 뺀다. */
export function useRowParticipant(store: RowSelectionStore, enabled: boolean, participant: SelectionParticipant): void {
  const latest = useRef(participant)
  useEffect(() => {
    latest.current = participant
  })
  useEffect(() => {
    if (!enabled) return
    return store.register({
      rank: () => latest.current.rank(),
      ids: () => latest.current.ids(),
      hasMore: () => latest.current.hasMore(),
      apply: (change, patch) => latest.current.apply(change, patch),
    })
  }, [store, enabled])
  useEffect(() => {
    if (enabled) store.sync()
  })
}

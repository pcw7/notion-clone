'use client'

/**
 * 여러 행 고르기의 얇은 입구 — 나눠 쓰는 저장소와 막대의 지연 로드 (MR-1 · 정본 [보강 MR-1])
 *
 * 고름의 규칙은 `lib/database/row-selection.ts`, 막대의 몸(`row-bulk-bar.tsx`)은 처음 고를 때 받는다 — 표의 처음 받는 JS 에 싣지 않는다.
 * 표가 여럿(그룹 덩이 · `grouped-rows.tsx`)이면 저장소와 막대는 바깥에 하나다.
 */

import dynamic from 'next/dynamic'
import { createContext, useEffect, useState, useSyncExternalStore, type ComponentProps } from 'react'

import { EMPTY_SNAPSHOT, type RowSelectionStore } from '@/lib/database/row-selection'
import type { RowBulkBar } from './row-bulk-bar'

export const RowSelectionContext = createContext<RowSelectionStore | null>(null)

const RowBulkBarLazy = dynamic(() => import('./row-bulk-bar').then((m) => m.RowBulkBar), { ssr: false })

export function useRowSelection(store: RowSelectionStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => EMPTY_SNAPSHOT)
}

/** 지금 행을 고른 표 — 한 페이지에 표가 여럿(본문 안의 데이터베이스들)이어도 고름은 한 표에만 있다. 막대가 화면 아래 한 자리라 겹치지 않게 한다. */
let picking: RowSelectionStore | null = null

/** 처음 고르면 막대를 세우고 그 뒤로 둔다 — 고름이 비어도 "휴지통으로 · 되돌리기" 가 그 자리에 선다. */
export function RowBulkHost(props: ComponentProps<typeof RowBulkBar>) {
  const { store } = props
  const picked = useRowSelection(store).ids.size > 0
  useEffect(() => {
    if (!picked) return
    if (picking !== store) picking?.clear()
    picking = store
    return () => {
      if (picking === store) picking = null
    }
  }, [picked, store])
  const [used, setUsed] = useState(false)
  if (picked && !used) setUsed(true)
  return used ? <RowBulkBarLazy {...props} /> : null
}

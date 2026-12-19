'use client'

/**
 * 페이지 위의 행 피크 — 본문 안의 표에서 연 행 (IB-4 · F-04-14 · F-02-20)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강] 페이지 열기 모드 ⑧
 *
 * 창(`RowPeek`)과 몸(`PeekPageContent`)은 데이터베이스 화면의 것 그대로다. 여기는 페이지에서만 다른 셋을 채운다:
 *   - 이전 · 다음 행 — 서버가 아니라 본문의 표가 지금 보여 주는 차례에서(`inline-seats.ts`). 주소로 바로 열었으면 표가 설 때까지 흐리다
 *   - 열려 있는 동안 그 행의 표를 켜 둔다 — 피크에서 고친 값이 뒤의 표에 바로 온다
 *   - 닫으면 포커스를 그 행의 여는 단추로 — 사람이 그사이 다른 곳에 포커스를 두었으면(바깥 본문에 치고 있다) 빼앗지 않는다
 */

import { useRouter } from 'next/navigation'
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'

import { pagePeekBase, rowOpenHref, type PagePeek as PagePeekAt } from '@/lib/database/open-pages'

import { RowPeek } from '../db/[databaseId]/row-peek'
import { focusRow, followRow, neighborsOf, watchTables } from './inline-seats'
import { isFocusLeftBehind, markPeekOpen } from './page-keys'

export function PagePeek({ workspaceId, pageId, rowId, mode, children }: PagePeekAt & { readonly workspaceId: string; readonly pageId: string; readonly children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const neighbors = useSyncExternalStore(watchTables, () => neighborsOf(rowId, pageId), () => null)
  const [prev, next] = neighbors?.split(' ') ?? ['', '']
  const base = pagePeekBase(workspaceId, pageId, mode === 'center' ? 'center_peek' : 'side_peek')
  const hrefOf = (id: string | undefined) => (id ? rowOpenHref(workspaceId, id, base) : null)

  const shown = neighbors !== null
  useEffect(() => {
    if (shown) followRow(rowId, pageId)
  }, [shown, rowId, pageId])

  useEffect(() => markPeekOpen(true), [rowId])
  useEffect(() => () => markPeekOpen(false), [])

  // 막 연 자리(표의 그 칸)에서 누른 Esc — 표가 먼저 받으면 고른 칸을 푸는 데 쓰여 두 번 눌러야 닫힌다. 다른 자리의 Esc 는 `RowPeek` 의 규칙 그대로다
  const router = useRouter()
  const closeHref = `/w/${workspaceId}/${pageId}`
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !isFocusLeftBehind()) return
      event.preventDefault()
      event.stopPropagation()
      router.push(closeHref, { scroll: false })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [closeHref, router])

  const closing = useRef({ rowId, held: false })
  useEffect(() => {
    closing.current.rowId = rowId
  }, [rowId])
  useLayoutEffect(() => {
    const state = closing.current
    const here = box.current
    return () => {
      // DOM 이 아직 있다 — 포커스가 창 안이거나 · 아무 데도 없거나 · 연 자리(그 칸)에 남아 있는가
      const active = document.activeElement
      state.held = active === null || active === document.body || here?.contains(active) === true || isFocusLeftBehind()
    }
  }, [])
  useEffect(() => {
    const state = closing.current
    const here = box.current
    return () => {
      // 가운데 보기의 포커스 가두기가 연 요소로 돌려놓은 다음에 — 이전 · 다음으로 옮겨 갔으면 연 행이 아니라 보던 행이다
      queueMicrotask(() => {
        if (state.held && here?.isConnected !== true) focusRow(state.rowId, pageId)
      })
    }
  }, [pageId])

  return (
    // `data-page-peek` — 옆 보기가 바깥 페이지의 오른쪽을 덮는 동안 거기 뜨는 것(찾기 줄 · 코멘트 패널)을 비켜 세운다(`editor.css`)
    <div ref={box} data-page-peek={mode} className="contents">
      <RowPeek mode={mode} closeHref={closeHref} fullHref={rowOpenHref(workspaceId, rowId, null)} prevHref={hrefOf(prev)} nextHref={hrefOf(next)}>
        {children}
      </RowPeek>
    </div>
  )
}

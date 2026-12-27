'use client'

/**
 * 휴지통 패널 — F-11-05.
 *
 * 사이드바에는 **줄(수가 붙은 여는 단추)** 만 있다. 누르면 사이드바 옆에 창(`trash-list.tsx`)이 뜬다 — 목록은 그때 받는다(TF-1 · 정본 §3.4
 * [보강 TF-1]). 창의 규칙(거르기 · 원래 자리 · 복원 · 영구 삭제 · 빈 상태)은 그 파일의 머리말에 있다.
 *
 * BD-3: 창은 늦게 받는다 — 줄에 올리거나 포커스하면 미리 받는다. 거르기 · 결과 문구는 닫았다 열어도 남도록 여기가 쥔다.
 */

import dynamic from 'next/dynamic'
import { Trash2 } from 'lucide-react'
import { SIDEBAR_ICON, SIDEBAR_ICON_STROKE, SIDEBAR_ROW } from './sidebar-style'
import { useRef, useState } from 'react'

// 타입만 — 값을 가져오면 거르기 모듈이 모든 화면의 처음 받는 JS 에 든다
import type { TrashFilters } from '@/lib/block/trash-query'

const NO_FILTERS: TrashFilters = { q: '', by: null, editor: null, in: null, teamspace: null }

const TrashList = dynamic(() => import('./trash-list').then((m) => m.TrashList))
const prefetchList = (): void => {
  void import('./trash-list').catch(() => undefined)
}

/** 거르기와 고른 것의 이름(고른 순간에 안다 — 다시 읽지 않는다). */
export type TrashView = { readonly filters: TrashFilters; readonly names: Readonly<Record<string, string>> }

export function TrashPanel({
  workspaceId,
  count,
  teamspaces,
}: {
  workspaceId: string
  /** 휴지통의 줄 수 — 옛 서버의 답에는 없을 수 있다(그때는 0). */
  count: number
  /** "위치" 거르기에 서는 것 — 내가 멤버인 teamspace. */
  teamspaces: readonly { readonly id: string; readonly name: string }[]
}) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<TrashView>({ filters: NO_FILTERS, names: {} })
  const [message, setMessage] = useState<string | null>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)

  return (
    <section className="flex flex-col gap-2">
      <button
        ref={toggleRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        onPointerEnter={prefetchList}
        onFocus={prefetchList}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="trash-toggle"
        className={SIDEBAR_ROW}
      >
        <Trash2 aria-hidden className={SIDEBAR_ICON} strokeWidth={SIDEBAR_ICON_STROKE} />
        <span>휴지통 {count > 0 && `(${count})`}</span>
      </button>

      {open && (
        <TrashList
          workspaceId={workspaceId}
          count={count}
          teamspaces={teamspaces}
          view={view}
          onView={setView}
          message={message}
          onMessage={setMessage}
          anchorRef={toggleRef}
          onClose={(refocus) => {
            setOpen(false)
            if (refocus) toggleRef.current?.focus()
          }}
        />
      )}
    </section>
  )
}

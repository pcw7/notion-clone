'use client'

/**
 * 데이터베이스 "···" 의 "행 페이지 레이아웃" (DH-1 · F-16-01 · 정본 [보강 DH-1])
 *
 * 지금 보는 뷰의 첫 행을 행 페이지로 열면서 편집 모드로 연다(`?layout=edit` — `row-property-group.tsx`). 볼 행이 없으면 흐리고 까닭을 말한다(까닭은
 * 화면이 준다) — 편집기의 미리보기는 실제 행을 쓴다.
 *
 * 서버가 그릴 때 행이 없었어도 그 뒤에 생겼거나(첫 행을 막 만들었다) 보이는 범위(달력 · 타임라인 · 지도) 밖에 있을 수 있다(FX-41) — 이 줄이
 * 보일 때(메뉴를 열 때) 행 읽기 길로 한 줄만 다시 묻고, 있으면 켠다.
 */

import { useEffect, useRef, useState } from 'react'

import Link from '@/app/link'
import { MENU_ROW } from '../../[pageId]/page-menu'

const LABEL = '행 페이지 레이아웃'

export function RowLayoutMenuLink({
  workspaceId,
  viewId,
  rowId,
  reason,
  recheck,
}: {
  workspaceId: string
  viewId: string
  /** 화면이 그린 첫 행 — 없으면 null. */
  rowId: string | null
  /** 행이 없는 까닭 — 흐린 줄 밑에 */
  reason: string
  /** 행을 그리는 뷰라 다시 물어볼 만한가(폼 · 대시보드 · 차트는 아니다). */
  recheck: boolean
}) {
  const [found, setFound] = useState<{ readonly viewId: string; readonly rowId: string } | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const target = rowId ?? (found?.viewId === viewId ? found.rowId : null)
  const wanted = target === null && recheck

  useEffect(() => {
    const el = box.current
    if (!wanted || el === null) return
    let asking = false
    let gone = false
    // 닫힌 메뉴 안에서는 보이지 않는다 — 열려서 보일 때마다 묻는다
    const observer = new IntersectionObserver((entries) => {
      if (asking || !entries.some((entry) => entry.isIntersecting)) return
      asking = true
      void fetch(`/api/workspaces/${workspaceId}/views/${viewId}/rows?limit=1`)
        .then(async (res) => (res.ok ? ((await res.json()) as { rows?: { id?: unknown }[] }) : null))
        .then((body) => {
          const id = body?.rows?.[0]?.id
          if (!gone && typeof id === 'string') setFound({ viewId, rowId: id })
        })
        .catch(() => {})
        .finally(() => {
          asking = false
        })
    })
    observer.observe(el)
    return () => {
      gone = true
      observer.disconnect()
    }
  }, [wanted, workspaceId, viewId])

  if (target !== null) {
    return (
      <Link href={`/w/${workspaceId}/${target}?layout=edit`} data-testid="db-row-layout" className={MENU_ROW}>
        {LABEL}
      </Link>
    )
  }
  return (
    <div ref={box} className="flex flex-col">
      <button type="button" disabled aria-describedby="db-row-layout-reason" data-testid="db-row-layout" className={MENU_ROW}>
        {LABEL}
      </button>
      <p id="db-row-layout-reason" className="px-2 pb-1 text-xs leading-snug text-neutral-400">
        {reason}
      </p>
    </div>
  )
}

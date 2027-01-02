'use client'

/**
 * 데이터베이스 "···" 의 "행 페이지 레이아웃" (DH-1 · F-16-01 · 정본 [보강 DH-1])
 *
 * 지금 보는 뷰의 첫 행을 행 페이지로 열면서 편집 모드로 연다(`?layout=edit` — `row-property-group.tsx`). 볼 행이 없으면 흐리고 까닭을 말한다(까닭은
 * 화면이 준다) — 편집기의 미리보기는 실제 행을 쓴다.
 */

import Link from '@/app/link'
import { MENU_ROW } from '../../[pageId]/page-menu'

const LABEL = '행 페이지 레이아웃'

export function RowLayoutMenuLink({ rowHref, reason }: { rowHref: string | null; /** `rowHref` 가 없는 까닭 — 흐린 줄 밑에 */ reason: string }) {
  if (rowHref !== null) {
    return (
      <Link href={`${rowHref}?layout=edit`} data-testid="db-row-layout" className={MENU_ROW}>
        {LABEL}
      </Link>
    )
  }
  return (
    <div className="flex flex-col">
      <button type="button" disabled aria-describedby="db-row-layout-reason" data-testid="db-row-layout" className={MENU_ROW}>
        {LABEL}
      </button>
      <p id="db-row-layout-reason" className="px-2 pb-1 text-xs leading-snug text-neutral-400">
        {reason}
      </p>
    </div>
  )
}

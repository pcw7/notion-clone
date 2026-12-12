'use client'

/**
 * 휴지통 패널 — F-11-05.
 *
 * 목록에는 **삭제 루트만** 나온다(서버가 그렇게 준다). 각 행에서 복원 또는
 * 영구 삭제를 한다.
 *
 * F-11-05 가 짚은 빈 상태 규칙을 지킨다: *"휴지통이 비어 있을 때와 검색 결과
 * 0건을 **구분해** 표시할 것(같은 문구를 쓰면 사용자가 검색어를 의심하지 않는다)."*
 *
 * 데이터베이스의 data source 도 여기 온다(8e-3a) — "데이터 소스 · 그 데이터베이스 이름"으로 적고, 되살리기 · 영구 삭제는 그 소스의
 * 주소(`/data-sources/{id}/trash`)로 보낸다. 함께 들어간 행은 소스 한 줄로 묶여 따로 나오지 않는다(삭제 루트만).
 *
 * BD-3: 이 파일은 **줄(펼치기 단추)** 만 쥔다. 목록(`trash-list.tsx`)은 펼친 뒤에야 받는다 — 줄에 올리거나 포커스하면 미리 받는다.
 */

import dynamic from 'next/dynamic'
import { Trash2 } from 'lucide-react'
import { SIDEBAR_ICON, SIDEBAR_ICON_STROKE, SIDEBAR_ROW } from './sidebar-style'
import { useState } from 'react'

import type { PageIcon } from '@/lib/block/page-icon'

export type TrashRow = {
  id: string
  /** 페이지(행 · 템플릿 포함)인가 data source 인가(8e-3a). */
  kind: 'page' | 'database' | 'data_source'
  /** data source 면 그 데이터베이스의 이름. */
  databaseName: string | null
  title: string
  /** 그 페이지의 아이콘(8c-2) — 없으면 null(기본 글리프). */
  icon: PageIcon | null
  trashedAt: string
  purgeAfter: string | null
  descendantCount: number
}

const TrashList = dynamic(() => import('./trash-list').then((m) => m.TrashList))
const prefetchList = (): void => {
  void import('./trash-list').catch(() => undefined)
}

export function TrashPanel({
  workspaceId,
  entries,
}: {
  workspaceId: string
  entries: TrashRow[]
}) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [message, setMessage] = useState<string | null>(null)

  return (
    <section className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        onPointerEnter={prefetchList}
        onFocus={prefetchList}
        aria-expanded={open}
        data-testid="trash-toggle"
        className={SIDEBAR_ROW}
      >
        <Trash2 aria-hidden className={SIDEBAR_ICON} strokeWidth={SIDEBAR_ICON_STROKE} />
        <span>휴지통 {entries.length > 0 && `(${entries.length})`}</span>
      </button>

      {open && (
        <TrashList
          workspaceId={workspaceId}
          entries={entries}
          filter={filter}
          onFilter={setFilter}
          message={message}
          onMessage={setMessage}
        />
      )}
    </section>
  )
}

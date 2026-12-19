'use client'

/**
 * 보드 뷰 한 장 — 보드이거나, 하위 그룹이 있으면 가로줄마다의 보드 (IB-5a · F-04-03 · F-04-11)
 *
 * 데이터베이스 화면과 본문 안의 보드가 이것 하나를 세운다 — 받는 값은 `boardJson`(`lib/database/inline-screen.ts`)이 정한다.
 */

import type { ComponentProps } from 'react'

import { DatabaseBoard, type GroupProperty } from './database-board'
import { SubGroupedBoard, type LaneJson } from './sub-grouped-board'
import { SearchEmpty } from './view-search'

type BoardProps = Omit<ComponentProps<typeof DatabaseBoard>, 'lane' | 'live' | 'key'>

export function BoardView({
  sub,
  ...board
}: BoardProps & {
  /** 하위 그룹(B-4b) — 가로줄의 속성과 가로줄들. 없으면 null. */
  readonly sub: { readonly property: GroupProperty; readonly lanes: readonly LaneJson[] } | null
}) {
  return (
    <>
      {/* 보드는 열을 남긴다 — 맞는 카드가 하나도 없으면 위에 안내를 둔다(2e-2 · 04 *"빈 테이블만 보이면 필터 버그로 오인"*) */}
      {board.search && board.groups.every((g) => g.count === 0) && <SearchEmpty search={board.search} />}
      {sub === null ? <DatabaseBoard {...board} /> : <SubGroupedBoard subProperty={sub.property} lanes={sub.lanes} board={board} />}
    </>
  )
}

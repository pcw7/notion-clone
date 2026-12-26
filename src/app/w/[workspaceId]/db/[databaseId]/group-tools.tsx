'use client'

/**
 * 도구줄의 패널을 가리키는 안내 — 데이터베이스 화면과 본문 안의 데이터베이스가 같이 쓴다 (IB-3 · IB-5 · F-04-11)
 *
 * 본문의 도구줄은 접혀 있을 수 있어, 그때만 펴고 그 패널까지 여는 단추가 함께 선다(`OpenToolsContext`).
 *
 * 아래의 안내들은 뷰가 그릴 속성이 지워졌을 때의 것이다 — 저절로 다른 속성을 고르지 않는다.
 */

import { useContext, type ReactNode } from 'react'

import type { ToolsPanel } from '@/lib/database/inline-tools'
import { OpenToolsContext } from './screen-router'

/** 안내 단추가 여는 패널 — 필터는 열 머리에서 연다(HM-1). */
type HintPanel = Exclude<ToolsPanel, 'filter'>

const PANELS: Readonly<Record<HintPanel, { readonly name: string; readonly testId: string }>> = {
  group: { name: '그룹', testId: 'db-group-hidden-open' },
  calendar: { name: '달력', testId: 'db-cal-needs-open' },
  chart: { name: '차트', testId: 'db-chart-needs-open' },
}

export function OpenToolsButton({ panel }: { readonly panel: HintPanel }) {
  const open = useContext(OpenToolsContext)
  if (open === null) return null
  return (
    <button
      type="button"
      data-testid={PANELS[panel].testId}
      onClick={() => open(panel)}
      className="ml-1 rounded px-1 underline underline-offset-2 hover:bg-neutral-100 dark:hover:bg-neutral-800"
    >
      {PANELS[panel].name} 열기
    </button>
  )
}

const Needs = ({ testId, children }: { readonly testId: string; readonly children: ReactNode }) => (
  <p className="px-2 text-sm text-neutral-500" data-testid={testId}>
    {children}
  </p>
)

/** 그룹 속성이 지워진 보드(`not_grouped`). */
export function BoardNeedsGroup({ canEdit }: { readonly canEdit: boolean }) {
  return (
    <Needs testId="db-board-needs-group">
      이 보드의 그룹 속성이 지워졌습니다.{' '}
      {canEdit ? '도구줄의 "그룹"에서 그룹 기준을 다시 고르세요.' : '고칠 수 있는 사람이 그룹 기준을 다시 골라야 합니다.'}
      {canEdit && <OpenToolsButton panel="group" />}
    </Needs>
  )
}

export function CalendarNeedsDate({ canEdit }: { readonly canEdit: boolean }) {
  return (
    <Needs testId="db-cal-needs-date">
      이 캘린더의 날짜 속성이 지워졌습니다.{' '}
      {canEdit ? '도구줄의 "달력"에서 날짜 속성을 다시 고르세요.' : '고칠 수 있는 사람이 날짜 속성을 다시 골라야 합니다.'}
      {canEdit && <OpenToolsButton panel="calendar" />}
    </Needs>
  )
}

export function ChartNeedsGroup({ canEdit }: { readonly canEdit: boolean }) {
  return (
    <Needs testId="db-chart-needs-group">
      X축으로 쓸 속성이 없습니다.{' '}
      {canEdit ? '도구줄의 "차트"에서 X축을 다시 고르세요.' : '고칠 수 있는 사람이 X축을 다시 골라야 합니다.'}
      {canEdit && <OpenToolsButton panel="chart" />}
    </Needs>
  )
}

export function TimelineNeedsDate() {
  return <Needs testId="db-timeline-needs-date">이 타임라인의 날짜 속성이 지워졌습니다. 고칠 수 있는 사람이 날짜 속성을 다시 골라야 합니다.</Needs>
}

export function MapNeedsPlace() {
  return <Needs testId="db-map-needs-place">장소 속성을 먼저 만드세요</Needs>
}

/** 핀이 상한에 걸렸다 — 수는 서버 준비의 상한(`MAX_MAP_PINS`)이다. */
export function MapTruncated({ shown }: { readonly shown: number }) {
  return (
    <p className="px-2 pb-1 text-xs text-neutral-500" data-testid="db-map-truncated">
      {shown}개까지 보입니다
    </p>
  )
}

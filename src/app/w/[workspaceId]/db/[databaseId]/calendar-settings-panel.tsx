'use client'

/**
 * 캘린더의 "달력" 설정 패널 (F-04-06 · 정본 §3.6) — `view-toolbar.tsx` 에서 나눔 (HC-8). 단추를 누를 때에야 읽는다(번들 예산).
 */

import type { CalendarLayoutPatch, ViewCalendarLayout } from '@/lib/database/calendar'
import type { ViewColumn } from '@/lib/database/view-columns'
import { useViewerWeekStartSetting } from '@/lib/settings/viewer-locale-client'
import { FOLLOW_WEEK_START, followWeekStartLabel } from '@/lib/settings/week-start'
import { FIELD, Popover } from './group-controls'

/**
 * 캘린더의 날짜 속성(2g-2 · F-04-06). 고르는 즉시 저장한다(그 키만 · 서버가 합친다). 날짜 속성이 지워졌으면 "지워진 속성"을 보이고 다른
 * 것을 고르게 한다. 뷰의 설정이라 `edit_structure` 다.
 */
export default function CalendarPanel({
  columns,
  layout,
  locked,
  onSave,
  onClose,
}: {
  columns: ViewColumn[]
  layout: ViewCalendarLayout
  locked: boolean
  onSave: (patch: CalendarLayoutPatch) => Promise<boolean>
  onClose: () => void
}) {
  const dates = columns.filter((c) => c.type === 'date')
  const weekStartSetting = useViewerWeekStartSetting()
  return (
    <Popover label="달력" testId="db-cal-layout-panel" onClose={onClose}>
      <label className="flex items-center gap-2 text-sm">
        날짜 속성
        <select
          aria-label="달력에 놓을 날짜 속성"
          data-testid="db-cal-date-select"
          value={layout.date_property_id ?? ''}
          disabled={locked}
          onChange={(e) => {
            if (e.target.value !== '') void onSave({ date_property_id: e.target.value })
          }}
          className={FIELD}
        >
          {layout.date_property_id === null && <option value="">지워진 속성 — 고르세요…</option>}
          {dates.map((c) => (
            <option key={c.propertyId} value={c.propertyId}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {/* 보기 단위(C-5) — 달 · 주 */}
      <label className="flex items-center gap-2 text-sm">
        보기 단위
        <select
          aria-label="달력의 보기 단위"
          data-testid="db-cal-range"
          value={layout.view_range}
          disabled={locked}
          onChange={(e) => void onSave({ view_range: e.target.value === 'week' ? 'week' : 'month' })}
          className={FIELD}
        >
          <option value="month">달</option>
          <option value="week">주</option>
        </select>
      </label>
      {/* 주의 시작 요일 · 주말 숨기기(C-3) — 그 키만 저장한다. 일 · 월을 고르면 고른 값을 그대로 저장하고(LR-2 · 기본값이어도), "설정을 따름" 이면 키를 지운다 */}
      <label className="flex items-center gap-2 text-sm">
        주의 시작
        <select
          aria-label="달력의 주의 시작 요일"
          data-testid="db-cal-week-start"
          value={layout.week_start_chosen ? layout.week_start : FOLLOW_WEEK_START}
          disabled={locked}
          onChange={(e) => void onSave({ week_start: e.target.value === 'monday' ? 'monday' : e.target.value === 'sunday' ? 'sunday' : null })}
          className={FIELD}
        >
          <option value={FOLLOW_WEEK_START}>{followWeekStartLabel(weekStartSetting, 'sunday')}</option>
          <option value="sunday">일요일</option>
          <option value="monday">월요일</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          data-testid="db-cal-show-weekends"
          checked={layout.show_weekends}
          disabled={locked}
          onChange={(e) => void onSave({ show_weekends: e.target.checked })}
        />
        주말 보이기
      </label>
    </Popover>
  )
}

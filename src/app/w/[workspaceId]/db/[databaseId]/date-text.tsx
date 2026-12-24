'use client'

/**
 * 뷰가 고른 형식의 날짜 글 — DF-1 (정본 [보강 DF-1])
 *
 * 형식을 고른 칸 · 배지만 이리로 온다(기본은 `cell-view.tsx` 의 평문 길). 지연 로드한다(`editors-lazy.tsx`) — 글을 만드는 코드를 첫 JS 에 싣지
 * 않는다. 서버 렌더에는 그대로 서고 청크는 그 화면에서만 받는다.
 */

import { formatDate, wallClockOf } from '@/lib/database/cell-format'
import { dateTitleOf, formatDateAs } from '@/lib/database/date-format'
import type { DateLook } from '@/lib/database/date-look'
import type { DateValue } from '@/lib/database/property-types'
import { useViewerTodayValue } from './viewer-today-value'

/** 상대 · 짧은 형식이면 마우스를 올려 전체 날짜를 본다. */
export function DateText({ value, look, className }: { value: DateValue; look: DateLook; className?: string }) {
  const today = useViewerTodayValue(look.dateFormat === 'relative')
  return (
    <span className={className} title={dateTitleOf(value, look)} data-testid="db-date-text">
      {formatDateAs(value, { date: look.dateFormat, time: look.timeFormat, today })}
    </span>
  )
}

/** 만든 · 마지막 편집 시각 — 그 순간을 보는 사람의 시간대의 벽시계로 옮긴 뒤 같은 형식으로. 시간대를 아직 모르면 빈 칸. */
export function AutoTimeText({ iso, timeZone, look }: { iso: string; timeZone: string | null; look: DateLook }) {
  const today = useViewerTodayValue(look.dateFormat === 'relative')
  const wall = timeZone === null ? null : wallClockOf(iso, timeZone)
  const value = wall === null ? null : { start: wall }
  // 상대 · 짧은 형식의 전체 날짜 — 고른 시간 형식이 12시간이면 그것으로
  const whole =
    value !== null && (look.dateFormat === 'relative' || look.dateFormat === 'short')
      ? look.timeFormat === '12_hour'
        ? formatDateAs(value, { time: '12_hour' })
        : formatDate(value)
      : undefined
  return (
    <span className="block truncate" data-testid="db-auto-time" data-iso={iso} title={whole}>
      {value === null ? '' : formatDateAs(value, { date: look.dateFormat, time: look.timeFormat, today })}
    </span>
  )
}

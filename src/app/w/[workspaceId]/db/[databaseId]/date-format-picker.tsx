'use client'

/**
 * 날짜 형식 · 시간 형식 고르개 — DF-1 (04 F-04-12 · 정본 [보강 DF-1])
 *
 * 속성 메뉴와 "속성" 패널이 같이 쓴다. 두 묶음이고 보기의 날은 보는 사람의 오늘이다. 하나를 골라도 닫지 않는다(둘을 이어 고른다). 처음 열 때
 * 받는다(`editors-lazy.tsx`).
 */

import { useEffect } from 'react'

import { DATE_FORMATS, TIME_FORMATS, formatDateAs, type DateFormat, type DateLook, type TimeFormat } from '@/lib/database/date-format'
import { preloadDateText } from './editors-lazy'
import { FormatPicker } from './format-picker'
import { useViewerTodayValue } from './viewer-today-value'

const DATE_LABEL: Readonly<Record<DateFormat, string>> = {
  full: '전체 날짜',
  short: '짧게',
  year_month_day: '년/월/일',
  month_day_year: '월/일/년',
  day_month_year: '일/월/년',
  relative: '상대',
}

const TIME_LABEL: Readonly<Record<TimeFormat, string>> = { '24_hour': '24시간', '12_hour': '12시간', hidden: '숨김' }

export function DateFormatPicker({ value, busy, onPick }: { value: DateLook; busy: boolean; onPick: (look: DateLook) => void }) {
  // 보기의 날 — 브라우저에서만 서므로 늘 값이 있다
  const today = useViewerTodayValue(true) ?? ''
  useEffect(preloadDateText, [])
  return (
    <FormatPicker
      testId="db-date-format-list"
      busy={busy}
      groups={[
        {
          label: '날짜 형식',
          testId: 'db-date-format',
          value: value.dateFormat ?? 'full',
          items: DATE_FORMATS.map((format) => ({ value: format, label: DATE_LABEL[format], example: formatDateAs({ start: today }, { date: format, today }) })),
          onPick: (format) => onPick({ dateFormat: format as DateFormat }),
        },
        {
          label: '시간 형식',
          testId: 'db-time-format',
          value: value.timeFormat ?? '24_hour',
          items: TIME_FORMATS.map((format) => ({
            value: format,
            label: TIME_LABEL[format],
            example: format === 'hidden' ? '날짜만' : format === '12_hour' ? '오후 3:21' : '15:21',
          })),
          onPick: (format) => onPick({ timeFormat: format as TimeFormat }),
        },
      ]}
    />
  )
}

'use client'

/**
 * 숫자 형식 고르개 — NF-1 (03 F-03-03 · 정본 [보강 NF-1])
 *
 * 속성 메뉴와 "속성" 패널이 같이 쓴다. 모양과 키보드는 `format-picker.tsx`(날짜 형식과 같은 뼈대). 처음 열 때 받는다(`editors-lazy.tsx`).
 */

import { formatNumber, NUMBER_FORMATS, type NumberFormat } from '@/lib/database/number-format'
import { FormatPicker } from './format-picker'

const LABEL: Readonly<Record<NumberFormat, string>> = {
  number: '숫자',
  number_with_commas: '쉼표가 있는 숫자',
  percent: '퍼센트',
  won: '원',
  dollar: '달러',
  euro: '유로',
  yen: '엔',
  pound: '파운드',
  yuan: '위안',
}

/** 보기 — 퍼센트는 0.12, 그 밖은 1234. */
const exampleOf = (format: NumberFormat): string => formatNumber(format === 'percent' ? 0.12 : 1234, format)

export function NumberFormatPicker({
  value,
  busy,
  onPick,
}: {
  value: NumberFormat
  busy: boolean
  onPick: (format: NumberFormat) => void
}) {
  return (
    <FormatPicker
      testId="db-number-format-list"
      busy={busy}
      groups={[
        {
          label: '숫자 형식',
          testId: 'db-number-format',
          value,
          items: NUMBER_FORMATS.map((format) => ({ value: format, label: LABEL[format], example: exampleOf(format) })),
          onPick: (format) => onPick(format as NumberFormat),
        },
      ]}
    />
  )
}

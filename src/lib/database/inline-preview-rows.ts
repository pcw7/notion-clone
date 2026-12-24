/**
 * 인라인 미리보기의 칸 글자 만들기 — `inline-preview.ts` 에서 떼었다(번들 줄이기 4 · BD-4)
 *
 * 행 읽기의 응답을 머리와 칸의 글자로 바꾼다(순수). 칸 서식 · 속성 종류 · 열 판정(`cell-format` · `view-columns` ⇒ 속성 종류 · 필터 ·
 * rollup 함수)을 끌어오므로 **미리보기를 처음 읽을 때 지연 로드**한다 — 인라인 데이터베이스가 없는 페이지의 첫 JS 에 싣지 않는다.
 */

import { cellText, readCell } from './cell-format.ts'
import { todayIn } from './date-group.ts'
import { formatDateAs } from './date-format.ts'
import type { RowJson } from './http.ts'
import { formatNumber } from './number-format.ts'
import { INLINE_PREVIEW_COLUMNS, INLINE_PREVIEW_ROWS, type InlinePreview } from './inline-preview.ts'
import { isCellColumn, type ViewColumn } from './view-columns.ts'

const PREVIEW_TYPES: ReadonlySet<string> = new Set(['title', 'rich_text', 'number', 'select', 'multi_select', 'status', 'checkbox', 'date', 'url', 'email', 'phone_number', 'place'])

/**
 * 행 읽기의 응답(보이는 열 · 행 · 더 있는가) → 미리보기. 보이는 열 중 칸 값이 있는 것을 순서대로, 상한까지. `timeZone` 은 보는 사람의 것 — 날짜의
 * 상대 표기(DF-1)가 그 시간대의 오늘을 쓴다.
 */
export function inlinePreviewOf(columns: readonly ViewColumn[], rows: readonly RowJson[], hasMore: boolean, timeZone = 'UTC'): InlinePreview {
  const shown = columns.filter((c) => c.visible && isCellColumn(c) && PREVIEW_TYPES.has(c.type)).slice(0, INLINE_PREVIEW_COLUMNS)
  const picked = rows.slice(0, INLINE_PREVIEW_ROWS)
  return {
    headers: shown.map((c) => c.name),
    rows: picked.map((row) => ({
      id: row.id,
      cells: shown.map((column) => {
        if (column.type === 'title') return row.title || '제목 없음'
        if (!isCellColumn(column)) return ''
        const value = readCell(column.type, row.properties[column.propertyId])
        // 숫자 표시 형식(NF-1) — 본문 안의 표도 앱의 표처럼
        if (value.type === 'number' && value.number !== null) return formatNumber(value.number, column.numberFormat)
        // 뷰가 고른 날짜 형식(DF-1) — 형식이 없으면 `cellText` 와 같은 글이다
        if (value.type === 'date' && value.date !== null) return formatDateAs(value.date, { date: column.dateFormat, time: column.timeFormat, today: todayIn(timeZone) })
        return cellText(value, column.options)
      }),
    })),
    openAt: Math.max(0, shown.findIndex((c) => c.type === 'title')),
    more: hasMore || rows.length > INLINE_PREVIEW_ROWS,
  }
}

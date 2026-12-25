/**
 * 날짜 표시 형식의 타입 · 열 헬퍼 — DF-1 (정본 [보강 DF-1])
 *
 * 표 · 카드가 첫 JS 에서 쓰는 것만 여기 둔다. 이름의 목록과 글을 만드는 코드는 `date-format.ts` — 형식을 고른 칸이나 고르개가 있을 때 지연
 * 로드한다(템플릿 편집 화면의 첫 JS 예산).
 */

import type { ShowAs } from './gauge.ts'

export type DateFormat = 'full' | 'short' | 'year_month_day' | 'month_day_year' | 'day_month_year' | 'relative'
export type TimeFormat = '24_hour' | '12_hour' | 'hidden'

/** 뷰의 열이 드는 것 — 기본(`full` · `24_hour`)이면 열쇠가 없다. */
export type DateLook = { readonly dateFormat?: DateFormat; readonly timeFormat?: TimeFormat }

/** 기본이 아닌 것을 하나라도 골랐는가 — 아니면 화면은 전과 같은 길(평문)로 그린다. */
export const hasPickedLook = (look: DateLook | undefined): look is DateLook => look?.dateFormat !== undefined || look?.timeFormat !== undefined

/** 날짜 형식을 고를 수 있는 속성 타입. */
export const hasDateLook = (type: string): boolean => type === 'date' || type === 'created_time' || type === 'last_edited_time'

/** 제자리에서 옮기는 열의 모양 — 날짜 형식과 막대 · 고리(NG-1 · 고르는 메뉴가 열린 채여야 해서 다시 마운트 기준에 없다). */
type MovedLook = DateLook & { readonly propertyId: string; readonly showAs?: ShowAs }

const showAsKey = (column: MovedLook): string => (column.showAs === undefined ? '' : JSON.stringify(column.showAs))

/** 화면이 든 열에 서버의 열의 형식을 옮긴다 — 달라진 것이 없으면 같은 배열(다시 그리지 않는다). 표는 열을 자기 상태로 든다. */
export function withDateLooks<T extends MovedLook>(current: T[], server: readonly MovedLook[]): T[] {
  const byId = new Map(server.map((c) => [c.propertyId, c]))
  let changed = false
  const next = current.map((column) => {
    const from = byId.get(column.propertyId)
    if (from === undefined || (from.dateFormat === column.dateFormat && from.timeFormat === column.timeFormat && showAsKey(from) === showAsKey(column))) {
      return column
    }
    changed = true
    return { ...column, dateFormat: from.dateFormat, timeFormat: from.timeFormat, ...(showAsKey(from) === showAsKey(column) ? {} : { showAs: from.showAs }) }
  })
  return changed ? next : current
}

/** 열들의 형식 지문 — 서버가 새로 준 값이 달라졌는지 본다. */
export const dateLookSignature = (columns: readonly MovedLook[]): string =>
  columns.map((c) => `${c.propertyId}:${c.dateFormat ?? ''}:${c.timeFormat ?? ''}:${showAsKey(c)}`).join()

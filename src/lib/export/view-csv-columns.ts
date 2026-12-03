/**
 * 뷰 CSV 의 열 고르기 · 파일 이름 — F-04-26 (VE-1 · 정본 §3.6 [보강 VE-0])
 *
 * DB 를 모르는 순수 함수다 — 어떤 열을 어떤 차례로 담을지만 정한다. 칸의 글자는 백업 CSV 와 **같은 함수**(`csv.ts` 의 `cellPlainText`)가 만든다.
 *
 *   - 열 = 이 뷰의 **보이는 프로퍼티**, 뷰의 차례대로(`ViewDetail.columns` 는 이미 뷰 순서다)
 *   - 제목 열은 **늘 첫째** — 뷰가 숨겼어도 넣는다(이름 없는 행은 쓸모가 없다 · 화면은 제목을 숨기지 못하게 막지만 옛 데이터는 모른다)
 *   - 숨긴 프로퍼티는 뺀다. 버튼 열은 값이 없는 열이라 뺀다
 */

import type { ViewColumn } from '../database/view-columns.ts'
import { safeFileName } from './names.ts'
import type { CsvColumn } from './csv.ts'

// 판정은 의존성 없는 모듈에 있다 — 화면이 이 파일(→ names → zip → node:zlib)을 끌어가지 않게
export { NOT_EXPORTABLE_VIEW_TYPES, isExportableViewType } from './view-export-types.ts'

function toCsvColumn(column: ViewColumn): CsvColumn | null {
  if (column.type === 'button') return null
  return {
    propertyId: column.propertyId,
    name: column.name,
    type: column.type,
    ...(column.options.length > 0 ? { options: column.options } : {}),
  }
}

/** 뷰의 컬럼 → CSV 열. 제목 열이 첫째 · 숨긴 것은 뺀다 · 나머지는 뷰의 차례. */
export function viewCsvColumns(columns: readonly ViewColumn[]): CsvColumn[] {
  const title = columns.find((c) => c.type === 'title')
  const shown = columns.filter((c) => c.visible && c.type !== 'title')
  return [...(title === undefined ? [] : [title]), ...shown].flatMap((c) => {
    const column = toCsvColumn(c)
    return column === null ? [] : [column]
  })
}

const UNTITLED = '제목 없음'

/** `<데이터베이스 제목> — <뷰 이름>.csv` — 백업과 같은 규칙(`safeFileName` · 이모지 · 운영체제가 못 받는 글자가 빠진다). */
export function viewCsvFileName(databaseName: string, viewName: string): string {
  return `${safeFileName(databaseName, UNTITLED)} — ${safeFileName(viewName, UNTITLED)}.csv`
}

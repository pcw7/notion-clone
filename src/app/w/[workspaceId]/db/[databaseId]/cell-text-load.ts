/**
 * 여러 줄 입력칸 · 서식 잇기 · 날짜 고르개를 나눠 받는다 (ML-1 · DE-1 — 데이터베이스 화면의 처음 받는 JS 예산). 표가 읽히자마자 받으므로 보통은
 * 누르기 전에 와 있고, 아직이면 다 받은 뒤에 칸을 연다. `React.lazy` 를 쓰지 않는다 — 처음 그릴 때 한 번 미뤄져 그 사이에 친 글자가 사라진다.
 */

import { loadRunEditor } from '@/lib/database/cell-format'

import type { CellTextarea } from './cell-textarea'
import type { DatePicker } from './date-picker'

export type { DatePickerHandle } from './date-picker'

export let LoadedCellTextarea: typeof CellTextarea | null = null
/** 위와 같은 때에 온다. */
export let LoadedDatePicker: typeof DatePicker | null = null

export const loadCellText = (): Promise<void> =>
  Promise.all([import('./cell-textarea'), loadRunEditor()]).then(([m]) => {
    LoadedCellTextarea = m.CellTextarea
    LoadedDatePicker = m.DatePicker
  })

if (typeof window !== 'undefined') loadCellText().catch(() => undefined)

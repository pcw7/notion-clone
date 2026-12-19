/**
 * 카드에서 속성 고치기(EC-1 · F-04-03 · F-04-05) — 연필 단추가 서는 조건
 *
 * 정본: 00-canonical-data-model.md [보강 EC-1]
 *
 * 순수 — 보드 · 갤러리 카드가 같이 쓴다. 팝오버는 카드가 배지로 세우는 컬럼(뷰의 보이는 속성 · 제목과 그룹 속성은 뺀 것)을 **값이 빈 것까지**
 * 레코드로 보인다. 단추는 고칠 수 있는 칸이 하나라도 있을 때만 선다 — 읽기 전용 칸(rollup · 고유 ID · 수식 · 만든 · 고친 시각과 사람)만 있으면
 * 열어 봐야 할 일이 없다.
 */

import type { ViewColumn } from './view.ts'
import { isAutoMetaType } from './property-types.ts'

/** 칸을 고칠 수 없는 유형인가 — 표의 `startEdit` 이 편집기를 열지 않는 것과 같다. */
export function isReadOnlyCardColumn(type: string): boolean {
  return type === 'rollup' || type === 'unique_id' || type === 'formula' || isAutoMetaType(type)
}

/** 이 카드에서 고칠 수 있는 칸이 있는가. */
export function hasEditableCardColumn(columns: readonly Pick<ViewColumn, 'type'>[]): boolean {
  return columns.some((c) => !isReadOnlyCardColumn(c.type))
}

/**
 * 연필 단추를 세울까 — 내용 고치기 권한 · 잠기지 않은 행 · 고칠 수 있는 칸이 있다.
 * 서버의 거부(`locked` · 권한)가 진실이고 이것은 눌러 봐야 헛일인 단추를 안 세우는 것이다.
 */
export function showsCardEdit(input: {
  readonly canEditContent: boolean
  readonly locked: boolean | undefined
  readonly columns: readonly Pick<ViewColumn, 'type'>[]
}): boolean {
  return input.canEditContent && input.locked !== true && hasEditableCardColumn(input.columns)
}

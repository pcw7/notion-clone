/**
 * 표의 머리 메뉴에서 날짜 형식을 골랐을 때 — DF-1. 고를 때만 받는다(`database-table.tsx` — 첫 JS 예산).
 *
 * 뷰의 것이라 줄바꿈처럼 로컬을 먼저 바꾼다. 되면 서버 렌더도 다시 받고(그룹의 다른 표), 안 되면 되돌리고 까닭을 돌려준다.
 */

import { dateLookOf } from '@/lib/database/date-format'
import type { DateLook } from '@/lib/database/date-look'
import { setColumnDateLook } from './table-api-panels'

export async function pickDateLook(on: {
  workspaceId: string
  viewId: string
  propertyId: string
  before: DateLook
  look: DateLook
  patch: (look: DateLook) => void
  refresh: () => void
}): Promise<string | null> {
  const { before, look } = on
  // 기본을 고르면 열쇠가 빠지므로 둘을 늘 적어 덮는다
  const next = dateLookOf(look.dateFormat ?? before.dateFormat, look.timeFormat ?? before.timeFormat)
  on.patch({ dateFormat: next.dateFormat, timeFormat: next.timeFormat })
  const result = await setColumnDateLook(on.workspaceId, on.viewId, on.propertyId, look)
  if (result.ok) {
    on.refresh()
    return null
  }
  on.patch(before)
  return result.message
}

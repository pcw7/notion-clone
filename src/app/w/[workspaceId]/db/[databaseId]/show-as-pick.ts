/**
 * 표의 머리 메뉴에서 막대 · 고리를 바꿨을 때 — NG-1. 고를 때만 받는다(`database-table.tsx` — 첫 JS 예산).
 *
 * 로컬을 먼저 바꾼다(고르는 메뉴가 열린 채다). 되면 서버 렌더도 다시 받고(그룹의 다른 표), 안 되면 되돌리고 까닭을 돌려준다.
 */

import type { ShowAs } from '@/lib/database/gauge'
import { setShowAs } from './table-api-panels'

export async function pickShowAs(on: {
  workspaceId: string
  dataSourceId: string
  propertyId: string
  before: ShowAs | undefined
  showAs: ShowAs | null
  patch: (showAs: ShowAs | undefined) => void
  refresh: () => void
}): Promise<string | null> {
  on.patch(on.showAs ?? undefined)
  const result = await setShowAs(on.workspaceId, on.dataSourceId, on.propertyId, on.showAs)
  if (result.ok) {
    on.refresh()
    return null
  }
  on.patch(on.before)
  return result.message
}

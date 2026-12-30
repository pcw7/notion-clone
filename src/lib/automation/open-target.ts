/**
 * 여는 액션이 가리키는 곳 — 그 사람이 지금 볼 수 있는 살아 있는 페이지 · 데이터베이스인가 (BO-1 · F-08-07)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BO-1]
 *
 * 저장할 때(`action-check.ts`)와 실행할 때(`engine.ts`)가 같이 묻는다. 없는 것 · 다른 워크스페이스 · 휴지통 · 템플릿 행 · 볼 수 없는 것은
 * 모두 같은 답(null)이다 — 있는지 없는지를 가르지 않는다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { Tx } from '../db/tx.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'

export async function openTargetOf(tx: Tx, ctx: SessionContext, pageId: string): Promise<'page' | 'database' | null> {
  const found = await tx.queryMaybe<{ type: 'page' | 'database' }>(
    `SELECT b.type FROM block b LEFT JOIN page p ON p.id = b.id
      WHERE b.id = $1 AND b.workspace_id = $2 AND b.type IN ('page', 'database') AND b.lifecycle = 'live' AND p.is_template IS NOT TRUE`,
    [pageId, ctx.workspaceId],
  )
  if (found === null || !can(await effectiveCaps(tx, ctx, pageId), 'view')) return null
  return found.type
}

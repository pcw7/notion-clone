/**
 * 지운 속성의 조건을 뺀 알림 (RT-3 · F-05-16) — `view.ts` 에서 나눔 (HC-8)
 *
 * 정본: 00-canonical-data-model.md §3.6 (`view_filter_notice` · 0154)
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction } from '../db/tx.ts'
import { VIEW_NOTICE_DAYS } from './view-notice-text.ts'
import { isFailure, openView, type ViewResult } from './view-read.ts'

/**
 * 속성을 지우거나 타입을 바꿔 이 뷰의 조건을 뺐다는 알림(0154 `view_filter_notice` · `view-prune.ts`). 개인 층은 그 사람에게만, 공유 층은
 * 그 층이 걸려 있는 사람에게(개인 것이 대체한 쪽은 그 사람의 화면이 바뀌지 않았다). 한 사람에게 한 번 — 화면이 보이면 `ackViewNotices`.
 */
export type ViewFilterNotice = {
  readonly id: string
  readonly propertyName: string
  readonly reason: 'property_deleted' | 'type_changed'
  /** 뺀 필터 규칙 · 정렬 키 수. */
  readonly filters: number
  readonly sorts: number
  /** 나만 보는 층(개인 필터 · 정렬)에서 뺐다 — 아니면 뷰의 공유 층. */
  readonly personal: boolean
}

const MAX_VIEW_NOTICES = 20

/**
 * 이 사람이 아직 보지 않은 알림 — 볼 수 없는 뷰면 없다. 뷰 화면이 그릴 때마다 부르므로 알림 질의(인덱스 하나)를 먼저 하고, 있을 때만 권한을
 * 판정한다(대개 없다 — 판정의 질의 여럿을 아낀다).
 */
export async function listViewNotices(ctx: SessionContext, viewId: string): Promise<ViewFilterNotice[]> {
  return withReadTransaction(async (tx) => {
    const rows = await tx.query<{
      id: string
      property_name: string
      reason: ViewFilterNotice['reason']
      filters: number
      sorts: number
      personal: boolean
    }>(
      `SELECT n.id, n.property_name, n.reason, n.filters, n.sorts, n.user_id IS NOT NULL AS personal
         FROM view_filter_notice n
         LEFT JOIN view_user_override o ON o.view_id = n.view_id AND o.user_id = $2
        WHERE n.view_id = $1
          AND n.created_at > now() - make_interval(days => $3)
          AND (n.user_id = $2
               OR (n.user_id IS NULL AND ((n.filters > 0 AND o.filter IS NULL) OR (n.sorts > 0 AND o.sorts IS NULL))))
          AND NOT EXISTS (SELECT 1 FROM view_filter_notice_seen s WHERE s.notice_id = n.id AND s.user_id = $2)
        ORDER BY n.created_at, n.id
        LIMIT $4`,
      [viewId, ctx.userId, VIEW_NOTICE_DAYS, MAX_VIEW_NOTICES],
    )
    if (rows.length === 0) return []
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return []
    return rows.map((r) => ({
      id: r.id,
      propertyName: r.property_name,
      reason: r.reason,
      filters: r.filters,
      sorts: r.sorts,
      personal: r.personal,
    }))
  })
}

/** 화면이 알림을 보였다 — 다시 보이지 않는다. 이 뷰의 · 나에게 온(내 것이거나 공유 층) 알림만 적는다. 이미 봤으면 그대로. */
export async function ackViewNotices(ctx: SessionContext, viewId: string, ids: readonly string[]): Promise<ViewResult<{ readonly seen: number }>> {
  const wanted = ids.filter((id) => typeof id === 'string' && UUID_LIKE.test(id)).slice(0, MAX_VIEW_NOTICES)
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return gate
    if (wanted.length === 0) return { ok: true, value: { seen: 0 } } as const
    const rows = await tx.query<{ notice_id: string }>(
      `INSERT INTO view_filter_notice_seen (notice_id, user_id)
       SELECT n.id, $2 FROM view_filter_notice n
        WHERE n.id = ANY($3::uuid[]) AND n.view_id = $1 AND (n.user_id IS NULL OR n.user_id = $2)
       ON CONFLICT (notice_id, user_id) DO NOTHING
       RETURNING notice_id`,
      [viewId, ctx.userId, wanted],
    )
    return { ok: true, value: { seen: rows.length } } as const
  })
}

const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

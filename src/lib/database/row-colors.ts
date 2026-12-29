/**
 * 조건부 색의 판정 — 서버에서, 필터와 같은 코드로 (RC-1 · F-03-16 · 정본 §3.6 [보강 RC-1])
 *
 * 규칙마다 `compileFilter` 의 술어를 만들어 **한 질의**로 묻는다(`row-color-match.ts`). 권한 · 살아 있음 · 템플릿 아님은 행 질의(`queryRows`)의 것을 그대로 꺼내
 * 쓰므로 볼 수 없는 행은 답에 없다. "나" · 오늘 · 주의 시작 요일은 필터와 같은 맥락이다. 칠하는 뷰 · 규칙은 `paintedRowColorRules` 가 정한다(RC-2).
 */

import { refreshDerivedValues } from './derived-values.ts'
import type { FilterNode } from './filter.ts'
import { compileRowsQuery, readPropertyTypes } from './query.ts'
import { todayOrUtc } from './relative-date.ts'
import { rowColorColumns, rowColorFrom, usableRules } from './row-color-match.ts'
import { MAX_ROW_COLOR_IDS, paintedRowColorRules, type RowColorCell, type RowColors } from './row-color-rules.ts'
import { getView, type ViewDetail, type ViewFailure } from './view-read.ts'
import { withReadTransaction } from '../db/tx.ts'
import { weekStartForFilter } from '../settings/locale-read.ts'
import type { SessionContext } from '../auth/session-context.ts'

/** `today` 는 보는 사람의 오늘(`YYYY-MM-DD`) — 없으면 UTC 의 것. */
export type RowColorOptions = { readonly today?: string | null }

export async function readRowColors(
  ctx: SessionContext,
  viewId: string,
  rowIds: readonly string[],
  options: RowColorOptions = {},
): Promise<{ readonly ok: true; readonly value: RowColors } | { readonly ok: false; readonly reason: ViewFailure }> {
  const view = await getView(ctx, viewId)
  if (!view.ok) return { ok: false, reason: view.reason }
  return { ok: true, value: await computeRowColors(ctx, view.value, rowIds, options) }
}

/** 이미 읽은 뷰로 — 화면의 첫 렌더가 쓴다. */
export async function computeRowColors(
  ctx: SessionContext,
  view: Pick<ViewDetail, 'dataSourceId' | 'type' | 'rowColors'>,
  rowIds: readonly string[],
  options: RowColorOptions = {},
): Promise<RowColors> {
  const rules = paintedRowColorRules(view.type, view.rowColors)
  const ids = [...new Set(rowIds)]
  if (rules.length === 0 || ids.length === 0) return {}
  const { dataSourceId } = view

  // 수식으로 거르는 규칙은 그 캐시를 먼저 채운다(읽기는 READ ONLY 다)
  await refreshDerivedValues(ctx, dataSourceId, rules.map((rule) => rule.condition.property_id))

  return withReadTransaction(async (tx) => {
    const types = await readPropertyTypes(tx, dataSourceId)
    const usable = usableRules(rules, types)
    if (usable.length === 0) return {}
    // "이번 주" 가 있으면 보는 사람의 주 시작 — 필터와 같은 판단을 조건 전부로
    const weekStart = await weekStartForFilter(tx, ctx.userId, { op: 'or', children: usable.map((rule) => rule.condition) } as FilterNode)

    const out: Record<string, RowColorCell> = {}
    for (let at = 0; at < ids.length; at += MAX_ROW_COLOR_IDS) {
      const compiled = await compileRowsQuery(tx, ctx, dataSourceId, { today: options.today ?? undefined, onlyRowIds: ids.slice(at, at + MAX_ROW_COLOR_IDS) })
      if (compiled === null) return {}
      const { params, where } = compiled
      const context = { me: ctx.userId, today: todayOrUtc(options.today), weekStart, currentPage: null }
      const columns = rowColorColumns(usable, types, params, context)
      const rows = await tx.query<{ id: string } & Record<string, unknown>>(
        `SELECT p.id, ${columns.join(', ')}
           FROM page p
           JOIN block b ON b.id = p.id
          WHERE ${where.join(' AND ')}`,
        [dataSourceId, ...params.values],
      )
      for (const row of rows) {
        const color = rowColorFrom(usable, row)
        if (color !== null) out[row.id] = color
      }
    }
    return out
  })
}

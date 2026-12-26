/**
 * 조건부 색의 판정 — 서버에서, 필터와 같은 코드로 (RC-1 · F-03-16 · 정본 §3.6 [보강 RC-1])
 *
 * 규칙마다 `compileFilter` 의 술어를 만들어 **한 질의**로 묻는다. 권한 · 살아 있음 · 템플릿 아님은 행 질의(`queryRows`)의 것을 그대로 꺼내
 * 쓰므로 볼 수 없는 행은 답에 없다. "나" · 오늘 · 주의 시작 요일은 필터와 같은 맥락이다.
 *
 * ⚠ 필터는 지워진 속성 · 모르는 연산자를 "거르지 않는다"(술어 null)로 읽지만 여기서는 **"맞지 않는다"** 다 — 뒤집히면 표 전체가 칠해진다.
 * 지금 속성 타입과 어긋난 옛 규칙(선택지 id 를 숫자로 …)은 묻기 전에 뺀다 — 질의가 던지지 않게.
 */

import { refreshDerivedValues } from './derived-values.ts'
import { compileFilter, validateFilter, type FilterNode, type PropertyTypes } from './filter.ts'
import { compileRowsQuery, readPropertyTypes } from './query.ts'
import { todayOrUtc } from './relative-date.ts'
import { MAX_ROW_COLOR_IDS, pickRowColor, type RowColorCell, type RowColorRule, type RowColors } from './row-color-rules.ts'
import { getView, type ViewDetail, type ViewFailure } from './view.ts'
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
  view: Pick<ViewDetail, 'dataSourceId' | 'rowColors'>,
  rowIds: readonly string[],
  options: RowColorOptions = {},
): Promise<RowColors> {
  const rules = view.rowColors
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
      const columns = usable.map((rule, i) => `(${compileFilter(rule.condition, types, params, context) ?? 'FALSE'}) IS TRUE AS r${i}`)
      const rows = await tx.query<{ id: string } & Record<string, unknown>>(
        `SELECT p.id, ${columns.join(', ')}
           FROM page p
           JOIN block b ON b.id = p.id
          WHERE ${where.join(' AND ')}`,
        [dataSourceId, ...params.values],
      )
      for (const row of rows) {
        const color = pickRowColor(usable, (i) => row[`r${i}`] === true)
        if (color !== null) out[row.id] = color
      }
    }
    return out
  })
}

/** 지금 속성 타입에 맞는 규칙만 — 지워진 속성 · 타입이 바뀌어 어긋난 것은 남겨 두고 묻지 않는다. */
export function usableRules(rules: readonly RowColorRule[], types: PropertyTypes): RowColorRule[] {
  return rules.filter((rule) => validateFilter(rule.condition, types).length === 0)
}

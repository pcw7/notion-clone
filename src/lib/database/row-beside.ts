/**
 * 행 사이에 새 행 — 기준 행의 바로 위 · 아래에 만든다 (IR-1 · F-04-02 · F-03-01)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 IR-1]
 *
 * 만들기는 있던 길 그대로다(빈 행 `createRowIn` · 템플릿 `createRowFromTemplateIn`) — 자리(`order_key` · `row_position`)는 그 길의 `place` 가
 * 정한다. 여기가 더하는 것은 **하위 항목의 부모 물려받기** 하나다: 기준 행이 하위 항목이면 새 행도 같은 부모 밑이고, 최상위면 새 행도
 * 최상위다(템플릿이 부모를 적어 두었어도). 부모는 요청이 적지 않고 서버가 기준 행에서 읽는다. 전부 한 트랜잭션이다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { relationFailureStatus, rowFailureStatus, templateFailureStatus } from './http.ts'
import { linkPrefilledIn, linkRowsIn } from './relation.ts'
import { canViewRow } from './row-access.ts'
import { createRowIn, type CreateRowInput, type RowPlace, type RowSummary } from './row.ts'
import { readSubItemPair } from './sub-items.ts'
import { createRowFromTemplateIn } from './template.ts'

export type CreateRowBesideResult =
  | { readonly ok: true; readonly value: { readonly row: RowSummary; readonly skippedPages: number; readonly skippedLinks: number } }
  | { readonly ok: false; readonly status: number; readonly reason: string; readonly issues?: readonly unknown[] }

export async function createRowBeside(
  ctx: SessionContext,
  dataSourceId: string,
  place: RowPlace,
  input: Pick<CreateRowInput, 'cells' | 'viewFilter'> & { readonly templateId?: string },
): Promise<CreateRowBesideResult> {
  return withCommandTransaction(async (tx): Promise<CreateRowBesideResult> => {
    const pair = await readSubItemPair(tx, dataSourceId)
    const rowInput = { cells: input.cells, viewFilter: input.viewFilter, place }

    let made: { row: RowSummary; skippedPages: number; skippedLinks: number }
    if (input.templateId !== undefined) {
      const copied = await createRowFromTemplateIn(tx, ctx, dataSourceId, input.templateId, rowInput)
      if (!copied.ok) return { ...copied, status: templateFailureStatus(copied.reason) }
      made = copied.value
    } else {
      const created = await createRowIn(tx, ctx, dataSourceId, rowInput)
      if (!created.ok) return { ...created, status: rowFailureStatus(created.reason) }
      // 뷰의 필터가 정하는 relation(10n-47) — 하위 항목 짝은 기준 행이 정한다
      const skip = pair === null ? undefined : new Set([pair.parentPropertyId, pair.childrenPropertyId])
      const linked = await linkPrefilledIn(tx, ctx, created.value, dataSourceId, input.viewFilter, skip)
      made = { row: linked, skippedPages: 0, skippedLinks: 0 }
    }

    if (pair !== null) {
      const parent = await parentBeside(tx, ctx, dataSourceId, pair.parentPropertyId, place.rowId)
      if (parent !== undefined) {
        const current = await tx.query<{ id: string }>(`SELECT to_page_id AS id FROM relation_edge WHERE property_id = $1 AND from_page_id = $2`, [
          pair.parentPropertyId,
          made.row.id,
        ])
        const add = parent === null || current.some((e) => e.id === parent) ? [] : [parent]
        const remove = current.map((e) => e.id).filter((id) => id !== parent)
        if (add.length > 0 || remove.length > 0) {
          const linked = await linkRowsIn(tx, ctx, made.row.id, pair.parentPropertyId, add, remove, null)
          if (!linked.ok) return { ...linked, status: relationFailureStatus(linked.reason) }
          made = { ...made, row: linked.value }
        }
      }
    }
    return { ok: true, value: made }
  })
}

/**
 * 기준 행의 부모 — 최상위면 null. 손대지 말아야 하면 undefined: 기준 행이 이 표의 살아 있는 행이 아니거나(새 행은 맨 끝에 선다),
 * 부모를 볼 수 없다(트리에서 기준 행은 부모 없이 선다 — 그 부모 밑에 넣으면 새 행이 다른 자리에 선다).
 */
async function parentBeside(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  parentPropertyId: string,
  anchorId: string,
): Promise<string | null | undefined> {
  if (!isUuid(anchorId)) return undefined
  const anchor = await tx.queryMaybe<{ parent: string | null }>(
    `SELECT tb.id AS parent
       FROM page p
       JOIN block b ON b.id = p.id
       LEFT JOIN relation_edge e ON e.property_id = $2 AND e.from_page_id = p.id
       LEFT JOIN page tp ON tp.id = e.to_page_id AND tp.data_source_id = $3 AND NOT tp.is_template
       LEFT JOIN block tb ON tb.id = tp.id AND tb.lifecycle = 'live'
      WHERE p.id = $1 AND p.data_source_id = $3 AND NOT p.is_template AND b.lifecycle = 'live'`,
    [anchorId, parentPropertyId, dataSourceId],
  )
  if (anchor === null) return undefined
  if (anchor.parent === null) return null
  return (await canViewRow(tx, ctx, anchor.parent)) ? anchor.parent : undefined
}

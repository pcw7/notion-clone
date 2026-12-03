/**
 * 뷰 단위 내보내기 — 지금 보는 뷰를 CSV 로 (F-04-26 · VE-1 · 정본 §3.6 [보강 VE-0])
 *
 * ──────────────────────────────────────────────────────────────────────
 * 조회 길이 하나다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 행은 화면이 읽는 길(`getView` → `queryRows` + keyset 커서)로 읽는다 — 04 F-04-26 *"별도 조회 경로를 만들면 필터·권한 로직이 두 벌이 된다"*.
 * 그래서 행 단위 접근("만들기만" · 사람 규칙)과 휴지통 · 템플릿 제외가 화면과 같다. 요청자의 `SessionContext` 로만 읽는다.
 *
 *   - 필터 · 정렬 = **이 사람이 실제로 보는 것**(`effectiveFilter` · `effectiveSorts` — 개인 필터가 있으면 그것이 공유 것을 대체한다) ·
 *     정렬이 없으면 이 뷰의 수동 순서
 *   - 툴바 검색어(`q`)는 임시 상태라 걸지 않는다
 *   - 그룹 · 캘린더의 달 · 타임라인의 구간 · 지도의 범위는 **걸지 않는다** — CSV 는 평평하다. 필터를 통과한 행 전부를 한 번씩
 *   - 하위 항목은 **화면이 들이는 행**을 따른다(정본 §3.5 [보강 P-1] ⑦) — 하위 항목을 펴는 표 · 목록은 평평한 목록의 포함 규칙(`flatScope` —
 *     부모만 · 하위만 · 둘 다, 필터는 들어온 행에)을, 부모만 그리는 보드 · 갤러리 · 캘린더는 최상위 행만. 펼친 표의 "맥락 행"(맞은 자손 때문에
 *     흐리게 서는 맞지 않는 조상)은 담지 않는다 — 필터를 지난 행만
 *
 * 칸의 글자는 백업 CSV 와 같은 `tableToCsv` · `cellPlainText` 다. 셀이 아닌 칸(고유 ID · 만든 · 고친 · relation · rollup · 수식)은 스냅숏이
 * 하듯 같은 읽기 트랜잭션에서 끼운다 — relation 은 엣지에서 읽어 **요청자가 볼 수 있는 행의 제목만**(`readRelationTitles`).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 일관성 — 솔직하게
 * ──────────────────────────────────────────────────────────────────────
 *
 * keyset 커서라 페이지 사이에 행이 바뀌어도 **같은 행이 두 번 나오거나 빠지지 않는다**(정렬 값이 바뀐 행은 한쪽에만 나올 수 있다). 그러나 한
 * 스냅숏으로 읽는 것은 아니다 — 읽는 동안 고쳐진 행은 고치기 전 · 후 값이 섞일 수 있다. 칸을 끼우는 읽기만 한 트랜잭션이다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { recordForContextIn } from '../audit/audit.ts'
import { textRun } from '../contracts/rich-text.ts'
import { withReadTransaction, withTransaction } from '../db/tx.ts'
import { getDatabase } from '../database/database.ts'
import { computeFormulaValues } from '../database/formula-property.ts'
import { peopleIdsOf, peopleNamesIn } from '../database/people.ts'
import { isAutoMetaTimeType, type AutoMetaType } from '../database/property-types.ts'
import { MAX_QUERY_LIMIT } from '../database/limits.ts'
import { queryRows, type QueriedRow } from '../database/query.ts'
import { computeRollupsIn } from '../database/rollup.ts'
import { uniqueIdCell } from '../database/unique-id-format.ts'
import { getView } from '../database/view.ts'
import { cardParentsOnlyPair, nestsSubItems, showsParentsOnly, subItemPairOf } from '../database/view-columns.ts'
import { editorLabel } from '../block/edit-info.ts'
import { readableScopes } from '../permissions/effective.ts'
import { canListMembers } from '../workspace/list.ts'
import { tableToCsv, type CsvColumn, type ExportRollupCell } from './csv.ts'
import { exportPolicyAllows } from './download.ts'
import { EMPTY_RELATION, readRelationTitles } from './snapshot.ts'
import { isExportableViewType, viewCsvColumns, viewCsvFileName } from './view-csv-columns.ts'

/** 동기 응답 한 번으로 만드는 행 수의 상한. 넘으면 `too_large` — 잘린 파일을 보내지 않는다. */
export const MAX_VIEW_EXPORT_ROWS = 10_000

export type ViewCsvFailure = 'not_found' | 'forbidden' | 'not_exportable' | 'export_disabled' | 'too_large'

export type ViewCsvOptions = {
  /** 행 수 상한 — 시험이 작게 줄이는 데 쓴다. 없으면 `MAX_VIEW_EXPORT_ROWS`. */
  readonly maxRows?: number
  /** 보는 사람의 오늘(`YYYY-MM-DD`) — 상대 날짜 필터가 이것으로 범위를 편다. */
  readonly today?: string | null
}

export type ViewCsvResult =
  | { readonly ok: true; readonly value: { readonly csv: string; readonly fileName: string; readonly rowCount: number } }
  | { readonly ok: false; readonly reason: ViewCsvFailure }

const fail = (reason: ViewCsvFailure): ViewCsvResult => ({ ok: false, reason })

const UNTITLED = '제목 없음'

export async function exportViewCsv(ctx: SessionContext, viewId: string, options: ViewCsvOptions = {}): Promise<ViewCsvResult> {
  const maxRows = options.maxRows ?? MAX_VIEW_EXPORT_ROWS

  const found = await getView(ctx, viewId)
  if (!found.ok) return fail(found.reason === 'forbidden' ? 'forbidden' : 'not_found')
  const view = found.value
  // 정책(6e-1) — 끄면 소유자만. 멤버에게는 어떤 뷰인지 말하기 전에 막는다
  if (!(await exportPolicyAllows(ctx))) return fail('export_disabled')
  if (!isExportableViewType(view.type)) return fail('not_exportable')

  // ── 행 — 화면과 같은 길 · keyset 커서를 돈다 ──
  // 하위 항목: 화면이 들이는 행과 같게(행 라우트와 같은 판정) — 펴는 표 · 목록은 평평한 포함 규칙, 부모만 그리는 카드 뷰는 최상위만
  const nest = nestsSubItems(view.type) ? subItemPairOf(view.columns) : null
  const parentsOnly = showsParentsOnly(view.type) ? cardParentsOnlyPair(view.columns, view.subItemDisplay) : null
  const rows: QueriedRow[] = []
  const seen = new Set<string>()
  let cursor: string | null = null
  for (;;) {
    const page = await queryRows(ctx, view.dataSourceId, {
      filter: view.effectiveFilter,
      sorts: view.effectiveSorts,
      manualOrderViewId: view.id,
      limit: MAX_QUERY_LIMIT,
      cursor,
      ...(nest === null ? {} : { flatScope: { parentPropertyId: nest.parentPropertyId, scope: view.subItemFilterScope } }),
      ...(parentsOnly === null ? {} : { tree: { parentPropertyId: parentsOnly.parentPropertyId, under: null } }),
      ...(options.today === undefined ? {} : { today: options.today }),
    })
    if (!page.ok) return fail(page.reason === 'forbidden' ? 'forbidden' : 'not_found')
    for (const row of page.value.rows) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      rows.push(row)
    }
    if (rows.length > maxRows) return fail('too_large')
    if (!page.value.hasMore || page.value.nextCursor === null) break
    cursor = page.value.nextCursor
  }

  const columns = viewCsvColumns(view.columns)
  const now = new Date()
  const formulas = columns.some((c) => c.type === 'formula') ? await computeFormulaValues(ctx, view.dataSourceId, rows, now) : null

  // ── 셀이 아닌 칸 — 같은 읽기 트랜잭션에서 요청자의 권한으로 ──
  const cellsOf = await withReadTransaction(async (tx) => {
    const rowIds = rows.map((r) => r.id)
    const viewColumns = new Map(view.columns.map((c) => [c.propertyId, c]))

    const relationColumns = columns.filter((c) => c.type === 'relation').map((c) => c.propertyId)
    const relationTitles =
      relationColumns.length === 0 ? new Map() : await readRelationTitles(tx, ctx.workspaceId, await readableScopes(tx, ctx), rowIds, [{ columns }])

    const rollupColumns = columns.filter((c) => c.type === 'rollup').map((c) => c.propertyId)
    const computed = rollupColumns.length === 0 || rows.length === 0 ? null : await computeRollupsIn(tx, ctx, view.dataSourceId, rowIds)
    const rollups = computed !== null && computed.ok ? computed.value : null

    const people = await peopleNamesIn(tx, ctx.workspaceId, peopleIdsOf(rows.flatMap((r) => Object.values(r.properties))))

    // 만든 · 고친 사람의 이름 — 멤버 목록을 받을 수 있는 역할에게만(게스트는 "멤버")
    const metaTypes = columns.filter((c): c is CsvColumn & { type: AutoMetaType } => c.type === 'created_by' || c.type === 'last_edited_by')
    const metaUserIds = metaTypes.length === 0 ? [] : [...new Set(rows.flatMap((r) => [r.createdBy, r.lastEditedBy]).filter((id): id is string => id !== null))]
    const metaNames = new Map(
      metaUserIds.length === 0 || !canListMembers(ctx.role)
        ? []
        : (await tx.query<{ id: string; name: string }>(`SELECT id, name FROM "user" WHERE id = ANY($1::uuid[])`, [metaUserIds])).map((u) => [u.id, u.name] as const),
    )

    const cellsByRow = new Map(
      rows.map((row) => {
        const cells: Record<string, unknown> = { ...row.properties }
        for (const column of columns) {
          const id = column.propertyId
          switch (column.type) {
            case 'title':
              if (cells[id] === undefined) cells[id] = { type: 'title', title: row.title === '' ? [] : [textRun(row.title)] }
              break
            case 'unique_id': {
              const source = viewColumns.get(id)
              if (source?.type === 'unique_id' && row.uniqueSeq !== null) cells[id] = uniqueIdCell(source.uniqueId.prefix, row.uniqueSeq)
              break
            }
            case 'created_time':
            case 'last_edited_time':
            case 'created_by':
            case 'last_edited_by': {
              const type = column.type
              const text = isAutoMetaTimeType(type)
                ? (type === 'created_time' ? row.createdAt : row.lastEditedAt).toISOString()
                : (() => {
                    const user = type === 'created_by' ? row.createdBy : row.lastEditedBy
                    return user === null ? '' : editorLabel(user, metaNames, canListMembers(ctx.role))
                  })()
              cells[id] = { type: 'auto_meta_export', text }
              break
            }
            case 'relation':
              cells[id] = relationTitles.get(`${row.id} ${id}`) ?? EMPTY_RELATION
              break
            case 'rollup': {
              const info = rollups?.columns[id]
              const cell = rollups?.values[row.id]?.[id]
              if (info?.state === 'ok' && cell !== undefined) {
                const exported: ExportRollupCell = { type: 'rollup_export', cell, targetType: info.targetType, targetOptions: info.targetOptions }
                cells[id] = exported
              } else {
                delete cells[id]
              }
              break
            }
            case 'formula': {
              const value = formulas?.values[row.id]?.[id]
              if (value === undefined) delete cells[id]
              else cells[id] = value
              break
            }
          }
        }
        return [row.id, cells] as const
      }),
    )
    return { cellsByRow, people }
  })

  // 사람 칸 — 이름은 이 워크스페이스의 활동 중인 사람만(없는 id 는 "떠난 사용자")
  const withNames = columns.map((c) => (c.type === 'people' ? { ...c, names: cellsOf.people } : c))

  const { csv } = tableToCsv(
    withNames,
    rows.map((r) => ({ cells: cellsOf.cellsByRow.get(r.id) ?? {} })),
    UNTITLED,
  )

  const database = await getDatabase(ctx, view.databaseId)
  const fileName = viewCsvFileName(database.ok ? database.value.name : '', view.name)

  // 감사 로그(F-11-12) — 만든 뒤에. 내보내기는 읽기만 하는 명령이라 따로 쓴다
  await withTransaction((tx) =>
    recordForContextIn(tx, ctx, 'workspace.exported', {
      target: { type: 'page', id: view.databaseId },
      metadata: { scope: 'view', viewId: view.id, rows: rows.length },
    }),
  )

  return { ok: true, value: { csv, fileName, rowCount: rows.length } }
}

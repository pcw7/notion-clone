/**
 * 익스포트 스냅샷 읽기 — F-09-14 (3조각)
 *
 * 정본: 09-api-integrations.md F-09-14 엣지 케이스 — 권한 없음 · 동시편집 · 대용량
 *       02-page-workspace.md F-02-22 — *"잡 시작 시점의 스냅샷 기준으로 진행"*
 *
 * DB 에서 읽어 `ExportSnapshot`(plan.ts)을 만든다. 파일 이름 · Markdown · ZIP 은 모른다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 한 스냅샷으로 읽는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 권한 · 페이지 트리 · 본문 · 표 · 파일 메타를 **한 트랜잭션**(`withReadTransaction` —
 * REPEATABLE READ)에서 읽는다. 문장마다 시점이 다르면 읽는 사이 옮겨진 페이지가 두 번 나오거나
 * (조립이 던진다) 빠진다. 첨부의 **바이트**는 스냅샷 밖에서 흘려보낼 때 읽는다 — 파일은 id 로
 * 불변이다(내용을 바꾸면 새 파일이다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 볼 수 없는 것은 DB 밖으로 나오지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 내용 질의가 `perm_scope_id = ANY(readableScopes)` 로 거른다 — 사이드바 · 검색과 같은 규칙이다
 * (§3.3-32). 읽은 뒤 조립 단계에서 거르지 않는다. 그러면 볼 수 없는 제목 · 본문이 한 번은 메모리에
 * 올라오고, 거르기를 빠뜨리는 순간 ZIP 에 들어간다.
 *
 * 볼 수 없는 하위 페이지는 **자리**(id · 부모 · 순서 — 제목 없이)만 따로 읽어 부모 본문에 참조로
 * 둔다. 편집기가 이미 그 참조를 보여주므로(`readScope` 는 권한을 거르지 않는다) 새로 알려주는 것이
 * 없고, 조립이 그 참조를 빼며 `omitted_pages` 로 센다 — 백업에서 무엇이 빠졌는지 사용자가 안다.
 * 워크스페이스 전체에서 "볼 수 없는 페이지 N개"를 세지는 **않는다** — 남의 비공개 페이지 수를
 * 알려주는 일이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 트리의 부모는 가장 가까운 "읽은" 조상이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * `page-tree.ts`(사이드바)와 같은 규칙이다. 볼 수 없는 페이지 B 밑에 따로 공유받은 C 가 있으면 C 는
 * B 를 건너뛰어 그 위 페이지의 자식이 된다 — 사이드바가 C 를 보여주는 자리와 같다. 버리면 볼 수
 * 있는 페이지가 백업에서 빠진다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { readImageSource } from '../block/image.ts'
import { FILE_TYPE } from '../block/file-block.ts'
import { VIDEO_TYPE } from '../block/video-block.ts'
import { AUDIO_TYPE } from '../block/audio-block.ts'
import { PDF_TYPE } from '../block/pdf-block.ts'
import { BOOKMARK_TYPE, bookmarkCacheUrl, readBookmarkUrl } from '../block/bookmark-block.ts'
import { readLinkPreviews } from '../link-preview/link-preview.ts'
import { plainTitleOf, readTitle } from '../block/page.ts'
import { PAGE_TYPE, isRefType } from '../block/types.ts'
import { SYNCED_BLOCK_TYPE, syncedFromOf } from '../block/synced-block.ts'
import { syncedOriginalPagesIn } from '../block/synced-block-resolve.ts'
import { withVerificationExpiry } from '../database/verification-cell.ts'
import { AUTO_META_TYPES, DEFAULT_PROPERTY_TYPE, hasOptionRegistry, isAutoMetaTimeType, isMvpPropertyType, type AutoMetaType } from '../database/property-types.ts'
import { editorLabel } from '../block/edit-info.ts'
import { canListMembers } from '../workspace/list.ts'
import { uniqueIdCell } from '../database/unique-id-format.ts'
import { readOptionsOf } from '../database/options.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { rowsToDoc, type BodyRow, type EditorBlock, type EditorDoc } from '../editor/document.ts'
import { isUuid } from '../ids.ts'
import { readableScopes } from '../permissions/effective.ts'
import type { CsvColumn, ExportRelationCell, ExportRollupCell } from './csv.ts'
import { computeRollupsIn } from '../database/rollup.ts'
import type { ExportFile, ExportNode, ExportSnapshot } from './plan.ts'
import { peopleNamesIn } from '../database/people.ts'
import { compileLiveFormulas, evaluateRowFormulas, type FormulaSourceProperty } from '../database/formula-schema.ts'
import type { SelectOption } from '../database/property-types.ts'
import type { FormulaValue } from '../formula/formula.ts'

/**
 * 한 번에 읽는 블록 상한. 넘으면 읽기를 멈추고 `too_large` 다 — 전부 메모리에 올린 뒤에 ZIP 크기로
 * 거절하면 이미 늦다. 동기 다운로드(HANDOFF §2 계획)가 감당할 규모의 선이고, 잡 큐가 오면 올린다.
 */
export const MAX_EXPORT_BLOCKS = 200_000

/** 잘라 주는 읽기(`truncate`)가 "못 읽은 블록"으로 남기는 id 의 상한 — 노션의 `unknown_block_ids` 와 같은 100. */
export const TRUNCATION_ID_LIMIT = 100

export type ExportScopeInput = { readonly kind: 'page'; readonly rootId: string } | { readonly kind: 'workspace' }

export type SnapshotFailure =
  /** 없거나 볼 수 없는 페이지 — 둘을 구분하지 않는다(§3.3-31). */
  | 'not_found'
  | 'too_large'

export type SnapshotResult =
  | { readonly ok: true; readonly value: ExportSnapshot }
  | { readonly ok: false; readonly reason: SnapshotFailure }

type BlockRow = {
  id: string
  type: string
  parent_type: string
  parent_id: string
  order_key: string
  ancestor_path: string[]
  properties: Record<string, unknown> | null
  format: Record<string, unknown> | null
}

type PlaceholderRow = Pick<BlockRow, 'id' | 'parent_id' | 'order_key' | 'ancestor_path'>

const byOrder = (a: { order_key: string; id: string }, b: { order_key: string; id: string }): number =>
  a.order_key < b.order_key ? -1 : a.order_key > b.order_key ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

/** 경로를 뒤에서부터 훑어 집합에 든 첫 조상. */
function nearestIn(path: readonly string[], set: ReadonlySet<string>): string | null {
  for (let i = path.length - 1; i >= 0; i -= 1) if (set.has(path[i])) return path[i]
  return null
}

export async function readExportSnapshot(
  ctx: SessionContext,
  scope: ExportScopeInput,
  options: {
    readonly maxBlocks?: number
    /**
     * 얕게(페이지 범위만 · MCP `fetch` — MC-1) — 루트와 **루트 본문의 블록**만 읽는다. 하위 페이지 · 데이터베이스는 노드 자체(제목 · 링크용)만
     * 담고 그 안의 본문 · 행은 읽지 않는다(루트와 자기 사이에 다른 page · database 가 낀 블록은 범위 밖). 내보내기(ZIP · CSV)는 주지 않는다.
     */
    readonly shallow?: boolean
    /**
     * 잘라서 돌려준다(MD-1 · 공개 API `GET /v1/pages/{id}/markdown`) — `shallow` 페이지 범위에서만. 상한을 넘으면 `too_large` 로 거절하는 대신
     * 얕은 층(깊이)부터 `maxBlocks` 개까지 읽고(부모는 늘 자식보다 앞이라 잘린 뒤에도 트리가 이어진다) `value.truncation` 에 못 읽은 블록의
     * 앞쪽 id 를 싣는다. 동기화 블록의 펼침이 상한을 넘으면 펼치지 않는다(사본은 "생략"으로 센다).
     */
    readonly truncate?: boolean
  } = {},
): Promise<SnapshotResult> {
  const maxBlocks = options.maxBlocks ?? MAX_EXPORT_BLOCKS
  const truncate = options.truncate === true && options.shallow === true

  return withReadTransaction(async (tx) => {
    // 첫 문장이 스냅샷을 정한다. 익스포트 시각도 그 시점이다.
    const { now } = await tx.queryOne<{ now: Date }>(`SELECT now() AS now`)
    const scopes = await readableScopes(tx, ctx)
    const readable = new Set(scopes)

    let rootId: string | null = null
    if (scope.kind === 'page') {
      if (!isUuid(scope.rootId)) return { ok: false, reason: 'not_found' } as const
      const root = await tx.queryMaybe<{ id: string; perm_scope_id: string }>(
        `SELECT id, perm_scope_id FROM live_block
          WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database')`,
        [scope.rootId, ctx.workspaceId],
      )
      if (root === null || !readable.has(root.perm_scope_id)) return { ok: false, reason: 'not_found' } as const
      rootId = root.id
    }

    // 범위 조건. 페이지 범위는 그 노드와 자손이다 — `@>` 라야 ancestor_path 의 GIN 인덱스를 탄다.
    const subtree =
      rootId === null
        ? ''
        : options.shallow === true
          ? `AND (b.id = $4 OR (b.ancestor_path @> ARRAY[$4]::uuid[] AND NOT EXISTS (
               SELECT 1 FROM live_block a
                WHERE a.id = ANY(b.ancestor_path[array_position(b.ancestor_path, $4::uuid) + 1:]) AND a.type IN ('page', 'database'))))`
          : `AND (b.id = $4 OR b.ancestor_path @> ARRAY[$4]::uuid[])`
    const rangeParams = rootId === null ? [] : [rootId]

    // ── ① 읽을 수 있는 블록 전부 — 페이지 · 표 · 본문 ──
    // 잘라 주는 모드는 얕은 층부터(깊이 → 순서 키 → id) 읽어 앞 `maxBlocks` 개를 쓰고, 뒤 `UNKNOWN_IDS_MAX` 개의 id 를 "못 읽은 블록"으로 남긴다
    const fetched = await tx.query<BlockRow>(
      `SELECT b.id, b.type, b.parent_type, b.parent_id, b.order_key, b.ancestor_path, b.properties, b.format
         FROM live_block b
        WHERE b.workspace_id = $1 AND b.perm_scope_id = ANY($2::uuid[]) ${subtree}
        ${truncate ? 'ORDER BY cardinality(b.ancestor_path), b.order_key, b.id' : ''}
        LIMIT $3`,
      [ctx.workspaceId, scopes, maxBlocks + (truncate ? TRUNCATION_ID_LIMIT : 1), ...rangeParams],
    )
    if (fetched.length > maxBlocks && !truncate) return { ok: false, reason: 'too_large' } as const
    const blocks = fetched.slice(0, maxBlocks)
    let truncated = fetched.length > maxBlocks
    const omittedBlockIds = fetched.slice(maxBlocks).map((b) => b.id)

    // ── ② 볼 수 없는 하위 페이지의 자리 — 제목 · 본문 없이 ──
    const placeholderRows = await tx.query<PlaceholderRow>(
      `SELECT b.id, b.parent_id, b.order_key, b.ancestor_path
         FROM live_block b
        WHERE b.workspace_id = $1 AND b.type = 'page' AND b.parent_type = 'block'
          AND NOT (b.perm_scope_id = ANY($2::uuid[])) ${subtree}
        ${truncate ? 'ORDER BY cardinality(b.ancestor_path), b.order_key, b.id' : ''}
        LIMIT $3`,
      [ctx.workspaceId, scopes, maxBlocks + 1, ...rangeParams],
    )
    if (placeholderRows.length > maxBlocks && !truncate) return { ok: false, reason: 'too_large' } as const
    // 잘라 주는 모드 — 자리 표시는 읽은 블록과 함께 상한을 나눠 쓰지 않는다(따로 `maxBlocks` 까지 · 넘으면 잘린 것이다)
    const placeholders = placeholderRows.slice(0, maxBlocks)
    if (placeholderRows.length > maxBlocks) truncated = true

    // ── ②' 동기화 블록 사본이 가리키는 원본의 내용(SB-5 · 정본 [보강 SB-0] ⑰ [SB-5 고침] ⓐ) — 같은 스냅숏 · 같은 범위 술어 ──
    let synced = await readSyncedContents(tx, ctx.workspaceId, scopes, blocks, maxBlocks - blocks.length)
    if (synced === null) {
      if (!truncate) return { ok: false, reason: 'too_large' } as const
      synced = { contents: new Map(), rows: [] }
      truncated = true
    }

    // ── ③ DB 행의 셀. 템플릿 행은 내보내지 않는다(불변식 R1) ──
    // 고유 ID 는 셀이 아니다(C1) — 행의 번호(`unique_seq`)와 표의 접두사를 함께 읽어 그 행의 ID 칸에 끼운다(`uniqueIdCell` · 2a-2b).
    // 살아 있는 ID 프로퍼티가 없으면 끼우지 않는다 — 표에도 그 열이 없다.
    const rowIds = blocks.filter((b) => b.type === PAGE_TYPE && b.parent_type === 'data_source').map((b) => b.id)
    const pageRows = rowIds.length === 0
      ? []
      : await tx.query<{
          id: string
          data_source_id: string
          is_template: boolean
          properties_cache: Record<string, unknown> | null
          unique_seq: string | null
          unique_id_property: string | null
          unique_id_prefix: string | null
          created_at: Date
          created_by: string | null
          last_edited_at: Date
          last_edited_by: string | null
          meta_properties: { id: string; type: string }[] | null
        }>(
          `SELECT p.id, p.data_source_id, p.is_template, p.properties_cache, p.unique_seq, ds.unique_id_prefix,
                  (SELECT pr.id FROM property pr
                    WHERE pr.data_source_id = p.data_source_id AND pr.type = 'unique_id' AND pr.deleted_at IS NULL) AS unique_id_property,
                  rb.created_at, rb.created_by, rb.last_edited_at, rb.last_edited_by,
                  (SELECT json_agg(json_build_object('id', mp.id, 'type', mp.type::text)) FROM property mp
                    WHERE mp.data_source_id = p.data_source_id AND mp.deleted_at IS NULL
                      AND mp.type IN ('created_time', 'created_by', 'last_edited_time', 'last_edited_by')) AS meta_properties
             FROM page p JOIN data_source ds ON ds.id = p.data_source_id JOIN block rb ON rb.id = p.id
            WHERE p.id = ANY($1::uuid[])`,
          [rowIds],
        )
    const templates = new Set(pageRows.filter((r) => r.is_template).map((r) => r.id))
    // 만든 · 고친 시각과 사람(PT-3) — 칸이 없다(C1). 행 페이지 블록의 열을 글로 끼운다. 이름은 멤버 목록을 받을 수 있는 역할에게만(게스트는 "멤버")
    const metaUserIds = [...new Set(pageRows.filter((r) => (r.meta_properties?.length ?? 0) > 0).flatMap((r) => [r.created_by, r.last_edited_by]).filter((id): id is string => id !== null))]
    const metaNames = new Map(
      metaUserIds.length === 0 || !canListMembers(ctx.role)
        ? []
        : (await tx.query<{ id: string; name: string }>(`SELECT id, name FROM "user" WHERE id = ANY($1::uuid[])`, [metaUserIds])).map((u) => [u.id, u.name] as const),
    )
    const autoMetaCells = (r: (typeof pageRows)[number]): Record<string, unknown> =>
      Object.fromEntries(
        (r.meta_properties ?? []).map((m) => {
          const type = m.type as AutoMetaType
          const text = isAutoMetaTimeType(type)
            ? (type === 'created_time' ? r.created_at : r.last_edited_at).toISOString()
            : (() => {
                const id = type === 'created_by' ? r.created_by : r.last_edited_by
                return id === null ? '' : editorLabel(id, metaNames, canListMembers(ctx.role))
              })()
          return [m.id, { type: 'auto_meta_export', text }]
        }),
      )
    const cellsOf = new Map(
      pageRows.map((r) => [
        r.id,
        {
          ...(r.unique_id_property !== null && r.unique_seq !== null
            ? { ...(r.properties_cache ?? {}), [r.unique_id_property]: uniqueIdCell(r.unique_id_prefix, Number(r.unique_seq)) }
            : (r.properties_cache ?? {})),
          ...autoMetaCells(r),
        },
      ]),
    )

    // 표 — 데이터베이스마다 **소유한** 소스의 표(붙인 것은 원본에서 한 번 나간다). 노드를 고르기 전에 읽는다: 소유한 소스가 없는 그릇
    // (본문 안의 연결된 데이터베이스 — 정본 [보강 L-1] ④)은 표가 없으므로 노드가 아니다 — 본문의 참조는 뺀 참조로 빠진다.
    const tables = await readTables(tx, ctx.workspaceId, blocks.filter((b) => b.type === 'database').map((b) => b.id), now)

    // ── ④ 노드와 트리 ──
    const nodeRows = blocks.filter(
      (b) => (b.type === PAGE_TYPE && !templates.has(b.id)) || (b.type === 'database' && (tables.get(b.id)?.length ?? 0) > 0),
    )
    const nodeIds = new Set(nodeRows.map((b) => b.id))
    const typeOf = new Map(nodeRows.map((b) => [b.id, b.type]))

    const roots: BlockRow[] = []
    const childrenOf = new Map<string, BlockRow[]>()
    const rowsOf = new Map<string, BlockRow[]>()
    for (const node of nodeRows) {
      const parent = node.id === rootId ? null : nearestIn(node.ancestor_path, nodeIds)
      if (parent === null) {
        roots.push(node)
      } else if (typeOf.get(parent) === 'database') {
        // 표 밑에 놓일 수 있는 것은 행뿐이다. 템플릿 행의 하위 페이지처럼 자리가 없는 것은 두지 않는다
        // — MVP 에는 템플릿 행을 만드는 경로가 없다.
        if (node.parent_type === 'data_source') push(rowsOf, parent, node)
      } else {
        push(childrenOf, parent, node)
      }
    }

    // ── ⑤ 본문. 블록은 가장 가까운 페이지 조상의 문서에 속한다 ──
    const pageIds = new Set([
      ...blocks.filter((b) => b.type === PAGE_TYPE).map((b) => b.id),
      ...placeholders.map((p) => p.id),
    ])
    const bodyRows = new Map<string, BodyRow[]>()
    for (const block of blocks) {
      // 행 · 최상위 노드는 어느 본문에도 들어가지 않는다. 페이지 밑의 데이터베이스(인라인 — I-4a)는 그 페이지 본문의 **참조**로 든다 —
      // 하위 페이지 참조와 같다(본문의 자리에 표로의 링크 · 표 자체는 노드로 따로 나간다). 정본 §3.5 [보강 I-1] ⑥.
      if (block.parent_type !== 'block') continue
      const owner = nearestIn(block.ancestor_path, pageIds)
      if (owner !== null) push(bodyRows, owner, block)
    }
    for (const placeholder of placeholders) {
      const owner = nearestIn(placeholder.ancestor_path, pageIds)
      if (owner !== null) push(bodyRows, owner, { ...placeholder, type: PAGE_TYPE, properties: null, format: null })
    }

    const databaseIds = nodeRows.filter((b) => b.type === 'database').map((b) => b.id)
    // 수식 칸(10n-35) — 셀이 아니다(C1). 같은 트랜잭션에서 표 화면과 같은 함수로 계산해 그 행의 칸 묶음에 끼운다(고유 ID 와 같은 자리).
    // 행은 자기 data source 의 표의 식으로 계산한다(8e-1 — 소스마다 속성이 다르다).
    // relation 칸(10n-36) — 캐시(앞 25개 · 걸러지지 않은 id)가 아니라 엣지를 읽어 권한으로 가른 제목 · 볼 수 없는 개수를 끼운다. 연결이
    // 없는 칸도 빈 묶음을 끼운다 — 캐시의 봉투를 남기지 않는다.
    // rollup 칸(10n-37) — 저장하지 않는 값이다. 같은 트랜잭션에서 표 화면과 같은 함수(`computeRollupsIn`)로 **내보내는 사람의 권한으로**
    // 계산해 끼운다(볼 수 없는 연결은 빼고 개수만). 설정이 끊긴 rollup 은 끼우지 않는다(빈 칸).
    // 행이 범위의 루트면(RX-1) 그 행도 같은 길로 — 그 행의 데이터베이스의 표(열 · 식)가 있으면 한 묶음으로 더한다. 데이터베이스 내보내기가 행에 쓰는 것과 같은 열 · 같은 계산이다.
    const rootRow = nodeRows.find((b) => b.id === rootId && b.parent_type === 'data_source') ?? null
    const rootTable = rootRow === null ? null : await readRowTable(tx, ctx.workspaceId, scopes, pageRows.find((r) => r.id === rootRow.id)?.data_source_id ?? null, now)
    const groups: { readonly table: Table; readonly rows: readonly BlockRow[] }[] = [
      ...databaseIds.flatMap((databaseId) =>
        (tables.get(databaseId) ?? []).map((table) => ({ table, rows: (rowsOf.get(databaseId) ?? []).filter((row) => row.parent_id === table.dataSourceId) })),
      ),
      ...(rootRow !== null && rootTable !== null ? [{ table: rootTable, rows: [rootRow] }] : []),
    ]
    const relationTitles = await readRelationTitles(tx, ctx.workspaceId, scopes, rowIds, groups.map((g) => g.table))
    for (const { table, rows: tableRows } of groups) {
      const relations = table.columns.filter((c) => c.type === 'relation').map((c) => c.propertyId)
      const rollupColumns = table.columns.filter((c) => c.type === 'rollup').map((c) => c.propertyId)
      if (table.formulasOf === null && relations.length === 0 && rollupColumns.length === 0) continue
      const computed =
        rollupColumns.length === 0 || tableRows.length === 0
          ? null
          : await computeRollupsIn(tx, ctx, table.dataSourceId, tableRows.map((row) => row.id))
      const rollups = computed !== null && computed.ok ? computed.value : null
      for (const row of tableRows) {
        const cells = cellsOf.get(row.id) ?? {}
        const linked = Object.fromEntries(relations.map((p) => [p, relationTitles.get(`${row.id} ${p}`) ?? EMPTY_RELATION]))
        const rolled: Record<string, ExportRollupCell> = {}
        for (const p of rollupColumns) {
          const info = rollups?.columns[p]
          const cell = rollups?.values[row.id]?.[p]
          if (info?.state === 'ok' && cell !== undefined) {
            rolled[p] = { type: 'rollup_export', cell, targetType: info.targetType, targetOptions: info.targetOptions }
          }
        }
        cellsOf.set(row.id, { ...withVerificationExpiry(cells, now), ...linked, ...rolled, ...(table.formulasOf?.(cells) ?? {}) })
      }
    }

    const nodes = new Map<string, ExportNode>()
    for (const node of nodeRows) {
      if (node.type !== PAGE_TYPE) continue
      const doc = withSyncedContents(rowsToDoc(node.id, bodyRows.get(node.id) ?? []), synced.contents)
      nodes.set(node.id, {
        kind: 'page',
        id: node.id,
        title: readTitle(node.properties),
        doc,
        childIds: inDocumentOrder(childrenOf.get(node.id) ?? [], doc),
        ...(cellsOf.has(node.id) ? { cells: cellsOf.get(node.id) } : {}),
        ...(node.id === rootRow?.id && rootTable !== null ? { rowColumns: rootTable.columns } : {}),
      })
    }

    for (const database of nodeRows.filter((b) => b.type === 'database')) {
      // 행은 자기 data source 의 표에 놓인다(8e-1) — 소스가 여럿이면 표도 여럿이다. 어느 소스에도 들지 않는 행은 없다(R3 · DS1).
      const rows = rowsOf.get(database.id) ?? []
      nodes.set(database.id, {
        kind: 'database',
        id: database.id,
        name: plainTitleOf(database.properties),
        sources: (tables.get(database.id) ?? []).map((table) => ({
          id: table.dataSourceId,
          name: table.name,
          columns: table.columns,
          rowIds: rows.filter((row) => row.parent_id === table.dataSourceId).sort(byOrder).map((row) => row.id),
        })),
      })
    }

    return {
      ok: true,
      value: {
        scope: rootId === null ? { kind: 'workspace' } : { kind: 'page', rootId },
        exportedAt: now,
        rootIds: roots.sort(byOrder).map((root) => root.id),
        nodes,
        // 펼친 사본의 이미지 · 파일 · 북마크도(SB-5 — 그 페이지의 첨부로 나간다)
        files: await readFiles(tx, ctx, [...blocks, ...synced.rows]),
        // 북마크의 제목(F-4b) — 메타 캐시를 읽기만
        bookmarkTitles: await readBookmarkTitles([...blocks, ...synced.rows]),
        excluded: {},
        // 볼 수 없는 하위 페이지의 id(본문 자리만 있다) — 마크다운이 "볼 수 없음"으로 표시한다(MD-1). 제목은 읽지 않았다
        unreadablePageIds: new Set(placeholders.map((p) => p.id)),
        ...(truncated ? { truncation: { omittedBlockIds } } : {}),
      },
    } as const
  })
}

/**
 * 사본이 가리키는 원본 X 들의 내용(SB-5 · ⑰) — X 의 행이 살아 있는 원본이고 X 의 페이지 A 가 살아 있으며 **X 의 범위를 내보내는 사람이 읽을 수
 * 있을 때만**(SY10 — B 를 읽을 수 있다고 A 를 내주지 않는다) X 의 하위 행을 같은 범위 술어로 읽는다. 못 읽는 X 는 지도에 없다 — 그 사본은 자식이
 * 없고 마크다운이 주석 한 줄로 센다. 펼친 행은 블록 상한(`room`)에 든다 — 넘으면 null.
 */
async function readSyncedContents(
  tx: Tx,
  workspaceId: string,
  scopes: readonly string[],
  blocks: readonly BlockRow[],
  room: number,
): Promise<{ readonly contents: ReadonlyMap<string, readonly EditorBlock[]>; readonly rows: readonly BlockRow[] } | null> {
  const wanted = blocks.flatMap((b) => {
    const from = b.type === SYNCED_BLOCK_TYPE ? syncedFromOf(b.properties, b.id) : null
    return from === null ? [] : [from]
  })
  if (wanted.length === 0) return { contents: new Map(), rows: [] }
  const readable = new Set(scopes)
  const originals = [...(await syncedOriginalPagesIn(tx, workspaceId, wanted))]
    .filter(([, page]) => page.live && readable.has(page.permScopeId))
    .map(([id]) => id)
  if (originals.length === 0) return { contents: new Map(), rows: [] }
  const rows = await tx.query<BlockRow>(
    `SELECT b.id, b.type, b.parent_type, b.parent_id, b.order_key, b.ancestor_path, b.properties, b.format
       FROM live_block b
      WHERE b.workspace_id = $1 AND b.perm_scope_id = ANY($2::uuid[]) AND b.ancestor_path && $3::uuid[]
      LIMIT $4`,
    [workspaceId, scopes, originals, Math.max(0, room) + 1],
  )
  if (rows.length > room) return null
  const set = new Set(originals)
  const under = new Map<string, BlockRow[]>()
  for (const row of rows) {
    const x = row.ancestor_path.find((id) => set.has(id))
    if (x !== undefined) push(under, x, row)
  }
  return { contents: new Map(originals.map((x) => [x, rowsToDoc(x, under.get(x) ?? []).blocks])), rows }
}

/** 사본마다 원본의 내용을 자식으로 — 지도에 없는(못 읽거나 없는) 원본의 사본은 그대로(자식 없음). */
function withSyncedContents(doc: EditorDoc, contents: ReadonlyMap<string, readonly EditorBlock[]>): EditorDoc {
  if (contents.size === 0) return doc
  const walk = (blocks: readonly EditorBlock[]): EditorBlock[] =>
    blocks.map((block) => {
      const from = block.type === SYNCED_BLOCK_TYPE ? syncedFromOf(block.properties, block.id) : null
      if (from !== null) return { ...block, children: contents.get(from) ?? [] }
      return block.children && block.children.length > 0 ? { ...block, children: walk(block.children) } : block
    })
  return { blocks: walk(doc.blocks) }
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/**
 * 자식의 순서 — 본문에 참조가 있는 것(하위 페이지 · 인라인 데이터베이스)은 **본문에 보이는 순서**(토글 안까지), 참조가 없는 것
 * (볼 수 없는 페이지 밑에서 올라온 것)은 그 뒤에 `order_key` 순.
 */
function inDocumentOrder(children: readonly BlockRow[], doc: EditorDoc): string[] {
  const position = new Map<string, number>()
  const walk = (blocks: readonly EditorBlock[]): void => {
    for (const block of blocks) {
      if (isRefType(block.type) && !position.has(block.id)) position.set(block.id, position.size)
      walk(block.children ?? [])
    }
  }
  walk(doc.blocks)

  return [...children]
    .sort((a, b) => {
      const pa = position.get(a.id)
      const pb = position.get(b.id)
      if (pa !== undefined && pb !== undefined) return pa - pb
      if (pa !== undefined) return -1
      if (pb !== undefined) return 1
      return byOrder(a, b)
    })
    .map((child) => child.id)
}

type Table = {
  readonly dataSourceId: string
  readonly name: string
  readonly columns: CsvColumn[]
  /** 이 표의 수식을 한 행의 칸으로 계산한다(10n-35) — 수식이 없으면 null. */
  readonly formulasOf: ((cells: Readonly<Record<string, unknown>>) => Record<string, FormulaValue>) | null
}

/**
 * 행이 범위의 루트일 때(RX-1) 그 행의 표 — 행이 든 data source 를 **소유한** 데이터베이스가 있고 **내보내는 사람이 그 데이터베이스를 읽을 수 있을 때만**.
 * 못 읽으면 null — 열 이름 · 식 · 옵션(다른 행의 값이 아니라 데이터베이스의 구조)이 파일에 실리지 않는다. 행만 읽을 수 있는 사람은 본문만 받는다.
 * 읽는 것은 데이터베이스 내보내기와 같은 `readTables` 다 — 열 · 순서 · 숨김 규칙(숨긴 열 없음 · 내보내기는 뷰가 아니다)이 같다.
 */
async function readRowTable(
  tx: Tx,
  workspaceId: string,
  scopes: readonly string[],
  dataSourceId: string | null,
  now: Date,
): Promise<Table | null> {
  if (dataSourceId === null) return null
  const owner = await tx.queryMaybe<{ owner_database_id: string }>(
    `SELECT ds.owner_database_id
       FROM data_source ds
       JOIN live_block d ON d.id = ds.owner_database_id
      WHERE ds.id = $1 AND ds.lifecycle = 'live' AND d.workspace_id = $2 AND d.type = 'database' AND d.perm_scope_id = ANY($3::uuid[])`,
    [dataSourceId, workspaceId, scopes],
  )
  if (owner === null) return null
  const tables = await readTables(tx, workspaceId, [owner.owner_database_id], now)
  return (tables.get(owner.owner_database_id) ?? []).find((table) => table.dataSourceId === dataSourceId) ?? null
}

/**
 * 표마다 **소유한** data source 들(부착 순서 · 8e-1)의 살아 있는 프로퍼티 · 옵션. 붙인 것(linked)은 넣지 않는다 — 그 행은 원본 데이터베이스의
 * 표로 나간다(두 번 내보내지 않는다).
 */
async function readTables(tx: Tx, workspaceId: string, databaseIds: readonly string[], now: Date): Promise<Map<string, Table[]>> {
  if (databaseIds.length === 0) return new Map()

  const sources = await tx.query<{ id: string; owner_database_id: string; name: string }>(
    `SELECT ds.id, ds.owner_database_id, ds.name
       FROM data_source ds
       JOIN database_data_source dds ON dds.database_id = ds.owner_database_id AND dds.data_source_id = ds.id
      WHERE ds.owner_database_id = ANY($1::uuid[]) AND ds.lifecycle = 'live'
      ORDER BY ds.owner_database_id, dds.order_idx, ds.id`,
    [databaseIds],
  )
  const sourceIds = sources.map((s) => s.id)
  // config 는 수식의 식 · 결과 타입을 읽는다(10n-35)
  const properties = await tx.query<{ id: string; data_source_id: string; name: string; type: string; config: unknown }>(
    `SELECT id, data_source_id, name, type::text AS type, config
       FROM property
      WHERE data_source_id = ANY($1::uuid[]) AND deleted_at IS NULL
      ORDER BY data_source_id, order_idx, id`,
    [sourceIds],
  )
  // 옵션을 읽는 곳은 `database/options.ts` 하나다 — status 옵션의 그룹 순서가 표 · 보드 · 익스포트에서 같다.
  const optionsOf = await readOptionsOf(tx, properties.filter((p) => hasOptionRegistry(p.type)).map((p) => p.id))
  // 사람 칸의 이름(6g-1 · 정본 §3.5 [보강] 사람 속성 ⑦) — 이 워크스페이스의 활동 중인 사람. 칸에 든 사람만 읽는다
  const peopleProperties = new Set(properties.filter((p) => p.type === 'people').map((p) => p.id))
  const names =
    peopleProperties.size === 0
      ? new Map<string, string>()
      : await peopleNamesIn(
          tx,
          workspaceId,
          (
            await tx.query<{ id: string }>(
              `SELECT DISTINCT person ->> 'id' AS id
                 FROM page_property_value v, jsonb_array_elements(v.value -> 'people') AS person
                WHERE v.property_id = ANY($1::text[])`,
              [[...peopleProperties]],
            )
          ).map((r) => r.id),
        )

  const tables = new Map<string, Table[]>()
  for (const source of sources) {
    const own = properties.filter((p) => p.data_source_id === source.id)
    push(tables, source.owner_database_id, {
      dataSourceId: source.id,
      name: source.name,
      formulasOf: formulasFor(own, optionsOf, now),
      columns: own
        .map((p) => ({
          propertyId: p.id,
          name: p.name,
          type: columnTypeOf(p.type),
          ...(hasOptionRegistry(p.type) ? { options: optionsOf.get(p.id) ?? [] } : {}),
          ...(p.type === 'people' ? { names } : {}),
        })),
    })
  }
  return tables
}

/**
 * 한 표의 수식 계산기(10n-35) — 표 화면 · 서버의 `computeFormulaValues` 와 같은 함수다. 그 표의 살아 있는 속성 **전부**(숨긴 것이 없다 —
 * 내보내기는 뷰가 아니다) · 옵션 이름 · 내보낸 시각(`now()`). 수식이 없으면 null.
 */
function formulasFor(
  own: readonly FormulaSourceProperty[],
  optionsOf: ReadonlyMap<string, readonly SelectOption[]>,
  now: Date,
): Table['formulasOf'] {
  if (!own.some((p) => p.type === 'formula')) return null
  const formulas = compileLiveFormulas(own)
  const typeOf = new Map(own.map((p) => [p.id, p.type]))
  const optionNames = new Map<string, string>()
  for (const p of own) for (const o of optionsOf.get(p.id) ?? []) optionNames.set(o.id, o.name)
  return (cells) => evaluateRowFormulas(formulas, (id) => typeOf.get(id) ?? null, cells, (id) => optionNames.get(id) ?? null, { now })
}

/** 스냅숏이 값을 끼우는 셀 아닌 열 — 고유 ID(③) · 수식(10n-35) · relation(10n-36) · rollup(10n-37). */
const COMPUTED_COLUMNS: readonly CsvColumn['type'][] = ['unique_id', 'formula', 'relation', 'rollup', 'verification', ...AUTO_META_TYPES]

/**
 * 열의 타입. 스키마 ENUM 은 24종이다 — 읽기는 관대하게(`property.ts` 의 `toSummary` 와 같은 규칙). 스냅숏이 값을 끼우는 열은 그대로 두고,
 * 그 밖의 모르는 타입은 글로 읽는다(값이 없어 빈 칸이다 — 버튼 등).
 */
function columnTypeOf(type: string): CsvColumn['type'] {
  if (isMvpPropertyType(type)) return type
  return COMPUTED_COLUMNS.find((t) => t === type) ?? DEFAULT_PROPERTY_TYPE
}

export const EMPTY_RELATION: ExportRelationCell = { type: 'relation_titles', titles: [], hidden: 0 }

/**
 * 내보내는 행들의 relation 칸(10n-36 · 정본 [보강] `relation_edge` — [보강 10n-36]). 엣지를 칩 순서로 한 번에 읽고 표 화면과 같은 규칙
 * (`loadRelationLabels`)으로 가른다 — 볼 수 있으면 제목 · 살아 있지만 볼 수 없으면 개수만 · 휴지통 · 템플릿 행은 빠진다. 열쇠는
 * `"<행 id> <프로퍼티 id>"`.
 */
export async function readRelationTitles(
  tx: Tx,
  workspaceId: string,
  scopes: readonly string[],
  rowIds: readonly string[],
  tables: readonly { readonly columns: readonly CsvColumn[] }[],
): Promise<Map<string, ExportRelationCell>> {
  const propertyIds = tables.flatMap((t) => t.columns.filter((c) => c.type === 'relation').map((c) => c.propertyId))
  if (propertyIds.length === 0 || rowIds.length === 0) return new Map()
  const edges = await tx.query<{ property_id: string; from_page_id: string; title: unknown; readable: boolean }>(
    `SELECT e.property_id, e.from_page_id, b.properties -> 'title' AS title, (b.perm_scope_id = ANY($3::uuid[])) AS readable
       FROM relation_edge e
       JOIN page p ON p.id = e.to_page_id
       JOIN block b ON b.id = p.id
      WHERE e.property_id = ANY($1::text[]) AND e.from_page_id = ANY($2::uuid[])
        AND b.workspace_id = $4 AND b.lifecycle = 'live' AND p.is_template = false
      ORDER BY e.from_page_id, e.property_id, e.order_idx COLLATE "C", p.id`,
    [propertyIds, rowIds, scopes, workspaceId],
  )
  const grouped = new Map<string, { titles: string[]; hidden: number }>()
  for (const edge of edges) {
    const key = `${edge.from_page_id} ${edge.property_id}`
    const cell = grouped.get(key) ?? { titles: [], hidden: 0 }
    if (edge.readable) cell.titles.push(plainTitleOf({ title: edge.title }))
    else cell.hidden += 1
    grouped.set(key, cell)
  }
  return new Map([...grouped].map(([key, cell]) => [key, { type: 'relation_titles', titles: cell.titles, hidden: cell.hidden }]))
}

/** 본문 북마크의 제목(F-4b) — 메타 캐시를 읽기만 한다(내보내기가 가져오기를 일으키지 않는다). 열쇠는 해시를 뗀 주소. */
async function readBookmarkTitles(blocks: readonly BlockRow[]): Promise<Map<string, string>> {
  const urls = new Set<string>()
  for (const block of blocks) {
    if (block.type !== BOOKMARK_TYPE) continue
    const url = readBookmarkUrl(block.properties)
    const key = url === null ? null : bookmarkCacheUrl(url)
    if (key !== null) urls.add(key)
  }
  if (urls.size === 0) return new Map()
  const previews = await readLinkPreviews([...urls])
  return new Map([...previews].flatMap(([key, preview]) => (preview.title === null ? [] : [[key, preview.title] as const])))
}

/** 본문이 가리키는 우리 파일 중 **이 워크스페이스** 것의 메타. 다른 워크스페이스의 id 는 없는 것과 같다. */
async function readFiles(tx: Tx, ctx: SessionContext, blocks: readonly BlockRow[]): Promise<Map<string, ExportFile>> {
  const ids = new Set<string>()
  for (const block of blocks) {
    // 이미지 · 파일 블록(F-1a) — 출처의 모양이 같다
    if (block.type !== 'image' && block.type !== FILE_TYPE && block.type !== VIDEO_TYPE && block.type !== AUDIO_TYPE && block.type !== PDF_TYPE) continue
    const source = readImageSource(block.properties)
    if (source?.kind === 'file') ids.add(source.fileId)
  }
  if (ids.size === 0) return new Map()

  const rows = await tx.query<{ id: string; mime: string; original_name: string | null; size_bytes: string | number }>(
    `SELECT id, mime, original_name, size_bytes FROM file WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
    [ctx.workspaceId, [...ids]],
  )
  return new Map(
    rows.map((row) => [
      row.id,
      { id: row.id, mime: row.mime, originalName: row.original_name, sizeBytes: Number(row.size_bytes) },
    ]),
  )
}

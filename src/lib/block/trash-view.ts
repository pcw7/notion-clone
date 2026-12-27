/**
 * 휴지통의 페이지 열어 보기 — 읽기 전용 (TV-1 · F-11-05 · 정본 §3.4 [보강 TV-1])
 *
 * 휴지통의 페이지를 읽는 **유일한 길**이다. `getPage` · `loadDocState` 같은 "살아 있는 페이지" 함수의 `lifecycle='live'` 술어는 넓히지 않는다 —
 * 그 술어가 검색 · 백링크 · 내보내기 · 공개 API · 협업 서버를 막고 있다.
 *
 * 볼 수 있는 사람 = 휴지통 목록과 같은 술어(`readableScopes` 의 `perm_scope_id`). 볼 수 없는 것 · `purged` · 다른 워크스페이스 · 페이지가 아닌
 * 것은 모두 `null` 이다(가르지 않는다). 데이터베이스 · 데이터 소스는 열어 보지 않는다. 방문을 적지 않는다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { BlockId } from '../ids.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps, readableScopes } from '../permissions/effective.ts'
import { readBodyState } from '../collab/doc-store.ts'
import { readBodyYDoc } from '../collab/ydoc.ts'
import { rowsToDoc, type EditorBlock, type EditorDoc } from '../editor/document.ts'
import type { PreviewLabels } from '../editor/read-only-deps.ts'
import { canListMembers } from '../workspace/list.ts'
import { editorLabel, editorNames } from './edit-info.ts'
import { loadMentionLabels, mentionIdsOf } from './mention-candidates.ts'
import { plainTitleOf } from './page.ts'
import { pageIconOfFormat, readPageIcon, type PageIcon } from './page-icon.ts'
import { readBodyScope } from './save-page-body.ts'
import { DATABASE_TYPE, PAGE_TYPE } from './types.ts'

export type TrashedRoot = {
  readonly id: string
  /** 볼 수 없으면 null — 이름을 싣지 않는다. */
  readonly title: string | null
  /** 그 루트를 열어 볼 수 있는가 — 볼 수 있는 페이지만(데이터베이스 · 데이터 소스는 열지 않는다). */
  readonly linkable: boolean
}

export type TrashedPageView = {
  readonly id: string
  readonly title: string
  readonly icon: PageIcon | null
  readonly doc: EditorDoc
  /** 본문의 이름표 — 지금의 권한으로 거른 것. */
  readonly labels: PreviewLabels
  /** 데이터베이스의 행인가 — 속성은 그리지 않는다. */
  readonly isRow: boolean
  readonly deletedBy: string
  readonly trashedAt: Date
  /** 영구 삭제까지 남은 날(올림 · 지났으면 0) — 기한이 없으면 null. */
  readonly daysLeft: number | null
  /** 상위와 함께 들어갔으면 그 루트 — 자기가 루트면 null. */
  readonly root: TrashedRoot | null
  /** 되살릴 수 있는가 — 루트이고 고칠 수 있고, 행이면 그 데이터 소스가 살아 있다. */
  readonly canRestore: boolean
  /** 영구 삭제할 수 있는가 — 루트이고 고칠 수 있다. */
  readonly canPurge: boolean
}

type Row = {
  parent_type: string
  parent_id: string
  properties: { title?: unknown } | null
  format: unknown
  trash_root_id: string | null
  trashed_at: Date
  trashed_by: string | null
  purge_after: Date | null
  perm_scope_id: string
}

/** 휴지통에 있고 볼 수 있는 페이지의 행 — 아니면 null. */
async function findViewable(tx: Tx, ctx: SessionContext, pageId: string): Promise<{ row: Row; scopes: string[] } | null> {
  const row = await tx.queryMaybe<Row>(
    `SELECT parent_type, parent_id, properties, format, trash_root_id, trashed_at, trashed_by, purge_after, perm_scope_id
       FROM block
      WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'trashed'`,
    [pageId, ctx.workspaceId],
  )
  if (row === null) return null
  const scopes = await readableScopes(tx, ctx)
  return scopes.includes(row.perm_scope_id) ? { row, scopes } : null
}

/** 열려 있던 편집기가 "휴지통에 들어간 것인가"를 묻는다 — 본문을 읽지 않는다. */
export async function isViewableTrashedPage(ctx: SessionContext, pageId: BlockId): Promise<boolean> {
  return withReadTransaction(async (tx) => (await findViewable(tx, ctx, pageId)) !== null)
}

export async function readTrashedPage(ctx: SessionContext, pageId: BlockId): Promise<TrashedPageView | null> {
  const read = await withReadTransaction(async (tx) => {
    const found = await findViewable(tx, ctx, pageId)
    if (found === null) return null
    const { row, scopes } = found
    const doc = await readTrashedBody(tx, ctx, pageId)
    const refs = await refLabels(tx, ctx, scopes, pageRefIdsOf(doc.blocks))
    const isRoot = row.trash_root_id === pageId
    const root = isRoot || row.trash_root_id === null ? null : await readRoot(tx, ctx, scopes, row.trash_root_id)
    const editable = isRoot && can(await effectiveCaps(tx, ctx, pageId), 'edit_content')
    // 행 · 템플릿은 데이터 소스가 살아 있어야 돌아올 자리가 있다(`restorePage` 와 같은 규칙)
    const sourceGone =
      editable && row.parent_type === 'data_source'
        ? (await tx.queryMaybe<{ one: number }>(`SELECT 1 AS one FROM data_source WHERE id = $1 AND lifecycle <> 'live'`, [row.parent_id])) !== null
        : false
    return { row, doc, refs, root, editable, sourceGone }
  })
  if (read === null) return null

  const { row, doc, refs } = read
  const ids = mentionIdsOf(doc)
  const mentions = await loadMentionLabels(ctx, { userIds: ids.userIds, pageIds: ids.pageIds, groupIds: ids.groupIds, emojiIds: ids.emojiIds })
  const names = await editorNames(ctx, [row.trashed_by])
  return {
    id: pageId,
    title: plainTitleOf(row.properties),
    icon: pageIconOfFormat(row.format),
    doc,
    labels: {
      ...mentions,
      pages: { ...mentions.pages, ...refs.titles },
      pageIcons: { ...mentions.pageIcons, ...refs.icons },
    },
    isRow: row.parent_type === 'data_source',
    deletedBy: editorLabel(row.trashed_by, names, canListMembers(ctx.role)),
    trashedAt: row.trashed_at,
    daysLeft: row.purge_after === null ? null : Math.max(0, Math.ceil((row.purge_after.getTime() - Date.now()) / 86_400_000)),
    root: read.root,
    canRestore: read.editable && !read.sourceGone,
    canPurge: read.editable,
  }
}

/** 본문 — Y.Doc 이 정본이다(X-1). 한 번도 옮기지 않은 페이지는 행에서 읽는다(함께 버린 하위 페이지의 참조도 남는다). 쓰지 않는다. */
async function readTrashedBody(tx: Tx, ctx: SessionContext, pageId: string): Promise<EditorDoc> {
  const state = await readBodyState(tx, pageId)
  if (state === null) {
    const scope = await readBodyScope(tx, ctx, pageId)
    return rowsToDoc(pageId, scope.filter((r) => r.lifecycle !== 'purged'))
  }
  const doc = readBodyYDoc(state.ydoc, pageId).doc
  state.ydoc.destroy()
  return doc
}

/** 본문의 하위 페이지 · 데이터베이스 참조 id — 그 블록의 id 가 곧 그 페이지다. */
function pageRefIdsOf(blocks: readonly EditorBlock[]): string[] {
  const out: string[] = []
  const walk = (list: readonly EditorBlock[]): void => {
    for (const block of list) {
      if (block.type === PAGE_TYPE || block.type === DATABASE_TYPE) out.push(block.id)
      if (block.children !== undefined) walk(block.children)
    }
  }
  walk(blocks)
  return out
}

/**
 * 참조의 이름 · 아이콘 — 살아 있는 것과 **휴지통의 것**(함께 버린 하위 페이지). 볼 수 없거나 영구 삭제된 것은 null 이다.
 * 멘션은 여기 오지 않는다(`loadMentionLabels` — 살아 있는 것만).
 */
async function refLabels(
  tx: Tx,
  ctx: SessionContext,
  scopes: readonly string[],
  ids: readonly string[],
): Promise<{ titles: Record<string, string | null>; icons: Record<string, PageIcon> }> {
  const titles: Record<string, string | null> = Object.fromEntries(ids.map((id) => [id, null]))
  const icons: Record<string, PageIcon> = {}
  if (ids.length === 0) return { titles, icons }
  const rows = await tx.query<{ id: string; properties: { title?: unknown } | null; icon: unknown; type: string }>(
    `SELECT b.id, b.type, b.properties, CASE WHEN b.type = 'database' THEN d.icon ELSE b.format -> 'page_icon' END AS icon
       FROM block b
       LEFT JOIN database d ON b.type = 'database' AND d.id = b.id
      WHERE b.id = ANY($1::uuid[]) AND b.workspace_id = $2 AND b.type IN ('page', 'database')
        AND b.lifecycle IN ('live', 'trashed') AND b.perm_scope_id = ANY($3::uuid[])`,
    [ids, ctx.workspaceId, scopes],
  )
  for (const r of rows) {
    titles[r.id] = plainTitleOf(r.properties)
    const icon = readPageIcon(r.icon)
    if (icon !== null) icons[r.id] = icon
  }
  return { titles, icons }
}

/** 함께 들어간 묶음의 루트 — 페이지 · 데이터베이스 블록이거나 data source(8e-3a). */
async function readRoot(tx: Tx, ctx: SessionContext, scopes: readonly string[], rootId: string): Promise<TrashedRoot> {
  const block = await tx.queryMaybe<{ type: string; properties: { title?: unknown } | null; perm_scope_id: string }>(
    `SELECT type, properties, perm_scope_id FROM block WHERE id = $1 AND workspace_id = $2`,
    [rootId, ctx.workspaceId],
  )
  if (block !== null) {
    const visible = scopes.includes(block.perm_scope_id)
    return { id: rootId, title: visible ? plainTitleOf(block.properties) : null, linkable: visible && block.type === 'page' }
  }
  const source = await tx.queryMaybe<{ name: string; perm_scope_id: string }>(
    `SELECT ds.name, b.perm_scope_id FROM data_source ds JOIN block b ON b.id = ds.owner_database_id
      WHERE ds.id = $1 AND b.workspace_id = $2`,
    [rootId, ctx.workspaceId],
  )
  return { id: rootId, title: source !== null && scopes.includes(source.perm_scope_id) ? source.name : null, linkable: false }
}

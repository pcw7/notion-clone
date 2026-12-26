/**
 * 블록을 다른 페이지로 옮기기 — MV-1 (F-01-08 "Move to", DB 명령)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 MV-1] · [보강 SB-0] ⓒ · [보강 LK-1] · 판결 X-1(본문 순서의 정본은 Y.Doc) · V-5(명령 1건 = 원자성 단위)
 *
 * 고른 블록을 **자식까지 통째로**, **id 를 지킨 채** 받는 페이지의 맨 뒤(또는 `places` 가 말하는 자리 — 되돌리기)에 붙인다. 한 트랜잭션 — 두 본문 ·
 * 블록 행 · 코멘트 · 백링크 · 리마인더가 함께 바뀌거나 아무것도 바뀌지 않는다.
 *
 * 순서가 전부다.
 *   ① 두 페이지 행을 **깊이 순(같으면 id 순)** 으로 잠근다(LK-1) → 두 본문을 같은 순서로 연다. A→B 와 B→A 가 동시에 와도 한 줄에 선다
 *   ② 원본에 밀린 투영이 있으면 먼저 한다 — 행이 본문과 같아야 ③ 이 옮길 행을 빠뜨리지 않는다
 *   ③ **블록 행을 먼저** 받는 페이지 밑으로 옮긴다(부모 · 경로 · 권한 스코프 · 임시 차례 키). 원본을 먼저 투영하면 "본문에서 사라진 블록"의
 *      행을 지워 FK CASCADE 가 버튼의 액션(`automation.host_page_id`)을 함께 지운다. 코멘트 · 백링크 · 리마인더의 페이지도 여기서 바꾼다
 *   ④ 두 본문을 쓰고 투영한다 — 받는 쪽 투영은 지우고 넣는 것이 아니라 **고친다**
 *   ⑤ 글자 범위 코멘트의 앵커를 새 문서에서 다시 만든다 — 앵커는 Y 항목을 가리키는데 옮긴 글은 새 항목이다
 */

import { randomUUID } from 'node:crypto'

import type { Node as PmNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'

import type { SessionContext } from '../auth/session-context.ts'
import { normalizeBody } from '../collab/normalize.ts'
import { hasUnknownBodyContent } from '../collab/repair.ts'
import { readBodyPm } from '../collab/ydoc.ts'
import { anchorFromStored, resolveTextRangeAnchor, storedAnchor, textRangeAnchor } from '../comment/anchor.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { blockIdOf } from '../editor/attr-read.ts'
import { blockDeletionRanges } from '../editor/block-selection.ts'
import { emptyParagraphContainer, pmToDoc } from '../editor/pm-adapter.ts'
import { canNestUnder, describeContainer, findContainerById } from '../editor/pm-blocks.ts'
import { blockSchema, SUGGESTION_DELETE_MARK, SUGGESTION_FORMAT_MARK, SUGGESTION_INSERT_MARK } from '../editor/schema.ts'
import { isUuid } from '../ids.ts'
import { effectiveCaps, readableScopes, scopesWith } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { isLocked } from '../permissions/lock.ts'
import { notTemplateRow } from '../search/template-rows.ts'
import { openPageBody, type PageBodyWrite } from './body-write.ts'
import { plainTitleOf } from './page.ts'
import { readPageIcon, type PageIcon } from './page-icon.ts'
import { readBodyScope } from './save-page-body.ts'
import { isRefType, MAX_TREE_DEPTH } from './types.ts'

/** 한 번에 옮길 수 있는 블록 수(고른 것 — 자식은 세지 않는다). */
export const MAX_MOVE_BLOCKS = 200

/** 옮기기 전의 자리 — 되돌리기가 그대로 준다. `parentId` 는 본문 최상위면 그 페이지 · `afterId` 는 앞 형제(없으면 맨 앞). */
export type BlockPlace = { readonly id: string; readonly parentId: string; readonly afterId: string | null }

export type MoveBlocksFailure =
  | 'not_found'
  | 'forbidden'
  | 'locked'
  | 'same_page'
  /** 고른 것 안에 하위 페이지 · 데이터베이스가 있다 — 페이지 이동은 권한 · 서브트리가 걸린 다른 명령이다. */
  | 'has_page'
  /** 열린 제안이 든 블록이 있다. */
  | 'suggestion'
  | 'invalid'
  | 'too_deep'
  | 'too_large'
  /** 원본 본문에 이 서버가 모르는 블록이 있다 — 옮기면 잃는다. */
  | 'unsupported'

export type MoveBlocksResult =
  | {
      readonly ok: true
      readonly value: {
        readonly toPageId: string
        /** 받는 페이지의 제목(평문 · 빈 글일 수 있다). */
        readonly title: string
        /** 옮긴 최상위 블록 — 원본의 문서 순서 · 옮기기 전의 자리. */
        readonly places: readonly BlockPlace[]
      }
    }
  | { readonly ok: false; readonly reason: MoveBlocksFailure; readonly message: string }

const MESSAGES: Readonly<Record<MoveBlocksFailure, string>> = {
  not_found: '페이지나 블록을 찾을 수 없습니다. 페이지를 새로 고친 뒤 다시 시도해 주세요.',
  forbidden: '블록을 옮길 권한이 없습니다.',
  locked: '잠긴 페이지입니다 — 잠금을 풀어야 블록을 옮길 수 있습니다.',
  same_page: '지금 페이지로는 옮길 수 없습니다.',
  has_page: '하위 페이지나 데이터베이스가 든 블록은 옮길 수 없습니다. 그 페이지의 메뉴에서 옮겨 주세요',
  suggestion: '제안을 먼저 처리해 주세요',
  invalid: '옮길 수 없는 블록입니다.',
  too_deep: '옮기면 블록이 너무 깊어집니다.',
  too_large: '받는 페이지가 너무 커서 옮길 수 없습니다.',
  unsupported: '이 페이지에 새 버전의 블록이 있어 옮길 수 없습니다. 페이지를 새로 고쳐 주세요.',
}

const fail = (reason: MoveBlocksFailure): MoveBlocksResult => ({ ok: false, reason, message: MESSAGES[reason] })

const SUGGESTION_MARKS: ReadonlySet<string> = new Set([SUGGESTION_INSERT_MARK, SUGGESTION_DELETE_MARK, SUGGESTION_FORMAT_MARK])

export type LockedPage = { id: string; ancestor_path: string[]; perm_scope_id: string; version: string; properties: { title?: unknown } | null }

/** 페이지 행(하나 · 둘)을 LK-1 순서로 잠그고 그 순서를 돌려준다. */
export async function lockPages(tx: Tx, ctx: SessionContext, ids: readonly string[]): Promise<LockedPage[]> {
  return tx.query<LockedPage>(
    `SELECT id, ancestor_path, perm_scope_id, version, properties FROM block
      WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'
      ORDER BY cardinality(ancestor_path), id
      FOR UPDATE`,
    [ids, ctx.workspaceId],
  )
}

/** 밀린 투영이 있으면 하고 다시 연다 — 행이 본문과 같아야 옮길 행을 빠뜨리지 않는다. */
export async function caughtUp(tx: Tx, ctx: SessionContext, body: PageBodyWrite): Promise<PageBodyWrite> {
  if (BigInt(body.seq) <= BigInt(body.projectedSeq)) return body
  const done = await body.finish({ deepPageRefs: 'lift' })
  if (!done.ok) throw new Error(`밀린 투영이 거부됐다(${done.reason}): ${body.pageId}`)
  return openPageBody(tx, ctx, body.pageId)
}

export type Picked = {
  readonly node: PmNode
  readonly place: BlockPlace
}

/** 고른 블록들을 문서 순서로 — 조상이 함께 온 자손은 뺀다. 하나라도 본문에 없으면 null. */
export function pickBlocks(doc: PmNode, pageId: string, ids: readonly string[]): Picked[] | null {
  const wanted = new Set(ids)
  const found = new Set<string>()
  const out: Picked[] = []
  const walk = (group: PmNode, parentId: string, covered: boolean): void => {
    let previous: string | null = null
    group.forEach((container) => {
      const id = blockIdOf(container)
      const hit = wanted.has(id)
      if (hit) found.add(id)
      if (hit && !covered) out.push({ node: container, place: { id, parentId, afterId: previous } })
      if (container.childCount > 1) walk(container.child(1), id, covered || hit)
      previous = id
    })
  }
  doc.forEach((group) => walk(group, pageId, false))
  return found.size === wanted.size ? out : null
}

/** 한 서브트리의 블록 id · 부모 · 경로 — 높이(뿌리 = 1)도. */
function subtreeRows(
  root: PmNode,
  rootParent: string,
  rootPath: readonly string[],
): { readonly rows: { id: string; parent: string; path: readonly string[] }[]; readonly height: number } {
  const rows: { id: string; parent: string; path: readonly string[] }[] = []
  let height = 0
  const walk = (container: PmNode, parent: string, path: readonly string[], depth: number): void => {
    const id = blockIdOf(container)
    rows.push({ id, parent, path })
    height = Math.max(height, depth)
    if (container.childCount > 1) container.child(1).forEach((child) => walk(child, id, [...path, id], depth + 1))
  }
  walk(root, rootParent, rootPath, 1)
  return { rows, height }
}

/** 서브트리에 하위 페이지 · 데이터베이스 · 제안이 있는가. */
export function inspect(root: PmNode): 'has_page' | 'suggestion' | null {
  let page = false
  let suggestion = false
  const visit = (node: PmNode): void => {
    if (node.type.name === 'blockContainer' && node.firstChild !== null) {
      const name = node.firstChild.type.name
      if (name === 'page_ref' || name === 'database_ref' || isRefType(name)) page = true
    }
    if (node.marks.some((mark) => SUGGESTION_MARKS.has(mark.type.name))) suggestion = true
    node.forEach(visit)
  }
  visit(root)
  return page ? 'has_page' : suggestion ? 'suggestion' : null
}

/** 받는 문서에 블록 하나를 넣는다 — 자리가 없거나(사라졌다 · 말하지 않았다) 자식을 못 받으면 맨 뒤. */
function insertBlock(tr: Transaction, pageId: string, node: PmNode, place: BlockPlace | undefined): void {
  const { blockGroup: GROUP } = blockSchema.nodes
  // 빈 페이지(빈 문단 하나)는 대체한다 — `block/page-refs.ts` 와 같은 규칙
  if (pmToDoc(tr.doc).blocks.length === 0) {
    tr.replaceWith(0, tr.doc.content.size, GROUP.create(null, [node]))
    return
  }
  const end = (): void => void tr.insert(tr.doc.content.size - 1, node)
  if (place === undefined) return end()
  const parent = place.parentId === pageId ? null : findContainerById(tr.doc, place.parentId)
  if (place.parentId !== pageId && (parent === null || !canNestUnder(parent))) return end()

  if (place.afterId === null) {
    if (parent === null) return void tr.insert(1, node)
    if (parent.groupPos !== null) return void tr.insert(parent.groupPos + 1, node)
    return void tr.insert(parent.contentPos + parent.contentNode.nodeSize, GROUP.create(null, [node]))
  }
  const after = findContainerById(tr.doc, place.afterId)
  if (after === null) return end()
  // 앞 형제가 그 부모 밑에 그대로 있어야 한다 — 다른 곳으로 옮겨졌으면 따라가지 않는다
  const $after = tr.doc.resolve(after.pos)
  const holder = $after.depth <= 1 ? pageId : blockIdOf($after.node($after.depth - 1))
  if (holder !== place.parentId) return end()
  tr.insert(after.pos + describeContainer(after.node, after.pos).node.nodeSize, node)
}

/** 고르개의 한 줄 — 페이지 옮기기의 것과 같은 모양(`move-picker.tsx`). */
export type BlockMoveTarget = { readonly id: string; readonly title: string; readonly icon: PageIcon | null; readonly path: readonly string[] }

export const BLOCK_MOVE_TARGET_LIMIT = 50
const TARGET_QUERY_MAX = 100

/**
 * 블록을 받을 수 있는 페이지 — **본문을 고칠 수 있는** 페이지(DB 행 페이지 포함 · 지금 페이지 · 잠긴 페이지 · 템플릿 행 빼고). 페이지 옮기기의 목록
 * (`searchMoveTargets` — 하위 페이지를 둘 수 있는 곳)과 판정이 다르다. 판정은 질의 안에서 · 상한도 거른 뒤에 센다. 차례: 검색어가 비면 최근 연 것 ·
 * 있으면 그 글자로 시작하는 제목 먼저. 원본을 못 보면 `not_found`, 고칠 수 없으면 `forbidden`.
 */
export async function searchBlockMoveTargets(
  ctx: SessionContext,
  fromPageId: string,
  rawQuery: string,
): Promise<
  | { readonly ok: true; readonly targets: BlockMoveTarget[]; readonly more: boolean }
  | { readonly ok: false; readonly reason: 'not_found' | 'forbidden' }
> {
  if (!isUuid(fromPageId)) return { ok: false, reason: 'not_found' }
  const query = rawQuery.trim().slice(0, TARGET_QUERY_MAX)
  const escaped = query.replace(/[\\%_]/g, (c) => `\\${c}`)
  return withReadTransaction(async (tx) => {
    const page = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
      [fromPageId, ctx.workspaceId],
    )
    const caps = page === null ? null : await effectiveCaps(tx, ctx, fromPageId)
    if (caps === null || !can(caps, 'view')) return { ok: false, reason: 'not_found' } as const
    if (!can(caps, 'edit_content')) return { ok: false, reason: 'forbidden' } as const

    const editable = await scopesWith(tx, ctx, ['view', 'edit_content'])
    if (editable.length === 0) return { ok: true, targets: [], more: false } as const
    const rows = await tx.query<{ id: string; title_text: string | null; page_icon: unknown; ancestor_path: string[] }>(
      `WITH hits AS (
         SELECT s.doc_id, s.title_text, s.ancestor_ids, s.created_at,
                ($4 <> '' AND s.title_text ILIKE $4 || '%') AS k_prefix,
                rv.last_visited_at AS k_visit,
                array_length(s.ancestor_ids, 1) AS k_depth
           FROM search_document s
           LEFT JOIN recent_visit rv ON rv.user_id = $5 AND rv.workspace_id = s.workspace_id AND rv.block_id = s.doc_id
          WHERE s.workspace_id = $1 AND s.type = 'page' AND s.in_trash = false
            AND s.doc_id <> $2
            AND s.perm_scope_id = ANY($3::uuid[])
            AND NOT EXISTS (SELECT 1 FROM node_lock l WHERE l.node_id = s.doc_id)
            AND ${notTemplateRow('s.doc_id')}
            AND ($4 = '' OR s.title_text ILIKE '%' || $4 || '%')
          ORDER BY k_prefix DESC, k_visit DESC NULLS LAST, k_depth NULLS FIRST, s.created_at, s.doc_id
          LIMIT ${BLOCK_MOVE_TARGET_LIMIT + 1})
       SELECT h.doc_id AS id, h.title_text, b.format -> 'page_icon' AS page_icon, h.ancestor_ids AS ancestor_path
         FROM hits h JOIN live_block b ON b.id = h.doc_id
        ORDER BY h.k_prefix DESC, h.k_visit DESC NULLS LAST, h.k_depth NULLS FIRST, h.created_at, h.doc_id`,
      [ctx.workspaceId, fromPageId, editable, escaped, ctx.userId],
    )
    const more = rows.length > BLOCK_MOVE_TARGET_LIMIT
    if (more) rows.length = BLOCK_MOVE_TARGET_LIMIT

    // 경로 라벨 — 조상 중 볼 수 있는 페이지의 제목만
    const ancestorIds = [...new Set(rows.flatMap((row) => row.ancestor_path))]
    const readable = ancestorIds.length === 0 ? [] : await readableScopes(tx, ctx)
    const ancestors =
      readable.length === 0
        ? []
        : await tx.query<{ id: string; properties: { title?: unknown } | null }>(
            `SELECT id, properties FROM live_block WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND type = 'page' AND perm_scope_id = ANY($3::uuid[])`,
            [ancestorIds, ctx.workspaceId, readable],
          )
    const titleOf = new Map(ancestors.map((a) => [a.id, plainTitleOf(a.properties)]))
    return {
      ok: true,
      more,
      targets: rows.map((row) => ({
        id: row.id,
        title: row.title_text ?? '',
        icon: readPageIcon(row.page_icon),
        path: row.ancestor_path.flatMap((id) => {
          const title = titleOf.get(id)
          return title === undefined ? [] : [title]
        }),
      })),
    } as const
  })
}

/**
 * 그 본문 블록이 **지금** 든 페이지 — 옮긴 블록을 가리키는 옛 블록 링크(`/{옛 페이지}#{블록}`)가 따라가는 데 쓴다. 볼 수 있는 살아 있는 페이지일
 * 때만(아니면 null — 없는 것과 가르지 않는다).
 */
export async function locateBlock(ctx: SessionContext, blockId: string): Promise<string | null> {
  if (!isUuid(blockId)) return null
  return withReadTransaction(async (tx) => {
    const row = await tx.queryMaybe<{ id: string }>(
      `SELECT p.id FROM block b
         CROSS JOIN LATERAL (
           SELECT a.id, a.lifecycle FROM unnest(b.ancestor_path) WITH ORDINALITY AS t(id, depth)
             JOIN block a ON a.id = t.id AND a.type = 'page'
            ORDER BY t.depth DESC LIMIT 1
         ) p
        WHERE b.id = $1 AND b.workspace_id = $2 AND b.type NOT IN ('page', 'database') AND p.lifecycle = 'live'`,
      [blockId, ctx.workspaceId],
    )
    return row !== null && can(await effectiveCaps(tx, ctx, row.id), 'view') ? row.id : null
  })
}

export async function moveBlocksToPage(
  ctx: SessionContext,
  fromPageId: string,
  input: { readonly blockIds: readonly string[]; readonly toPageId: string; readonly places?: readonly BlockPlace[] },
): Promise<MoveBlocksResult> {
  const toPageId = input.toPageId
  if (!isUuid(fromPageId) || !isUuid(toPageId)) return fail('not_found')
  const blockIds = [...new Set(input.blockIds)]
  if (blockIds.length === 0 || blockIds.length > MAX_MOVE_BLOCKS || !blockIds.every((id) => isUuid(id))) return fail('invalid')
  if (fromPageId === toPageId) return fail('same_page')

  return withCommandTransaction(async (tx): Promise<MoveBlocksResult> => {
    const locked = await lockPages(tx, ctx, [fromPageId, toPageId])
    const from = locked.find((p) => p.id === fromPageId)
    const to = locked.find((p) => p.id === toPageId)
    if (from === undefined || to === undefined) return fail('not_found')
    // 못 보면 없는 것과 같다 · 볼 수만 있으면 forbidden
    for (const pageId of [fromPageId, toPageId]) {
      const caps = await effectiveCaps(tx, ctx, pageId)
      if (!can(caps, 'view')) return fail('not_found')
      if (!can(caps, 'edit_content')) return fail('forbidden')
    }
    if ((await isLocked(tx, fromPageId)) || (await isLocked(tx, toPageId))) return fail('locked')

    // 본문(스냅샷)도 행과 같은 순서로 잠근다. 받는 쪽을 **행을 옮기기 전에** 연다 — 처음 여는 본문은 그 순간의 행으로 옮겨진다
    const bodies = new Map<string, PageBodyWrite>()
    for (const page of locked) bodies.set(page.id, await openPageBody(tx, ctx, page.id))
    const source = await caughtUp(tx, ctx, bodies.get(fromPageId)!)
    const target = bodies.get(toPageId)!

    if (hasUnknownBodyContent(source.ydoc)) return fail('unsupported')
    const sourceDoc = normalizeBody(readBodyPm(source.ydoc), { seed: fromPageId }).doc
    const picked = pickBlocks(sourceDoc, fromPageId, blockIds)
    if (picked === null) return fail('not_found')
    if (picked.some((p) => p.node.firstChild?.type.name === 'column')) return fail('invalid')
    for (const p of picked) {
      const problem = inspect(p.node)
      if (problem !== null) return fail(problem)
    }

    const failure = await relocateBlocksIn(tx, ctx, {
      from: fromPageId,
      to,
      source,
      target,
      picked,
      places: input.places ?? [],
      cut: picked.map((p) => p.place.id),
    })
    if (failure !== null) return fail(failure)
    return { ok: true, value: { toPageId, title: plainTitleOf(to.properties), places: picked.map((p) => p.place) } }
  })
}

/**
 * 옮기기의 알맹이(③~⑤ — 머리말) — 고른 서브트리를 `from` 본문에서 `to` 페이지 본문으로. 부르는 쪽이 페이지 행을 잠그고 두 본문을 열었고(원본의
 * 밀린 투영은 끝났다), 권한 · 거절을 이미 봤다. `cut` 은 원본 본문에서 빼는 블록 — 보통은 옮기는 것 그대로이고, 페이지로 바꾸기(MV-2)는 자식을
 * 옮기고 그 부모 블록을 뺀다. 거절(`too_deep` · `too_large`)을 돌려주면 부르는 쪽이 트랜잭션을 되돌려야 한다.
 */
export async function relocateBlocksIn(
  tx: Tx,
  ctx: SessionContext,
  move: {
    readonly from: string
    readonly to: LockedPage
    readonly source: PageBodyWrite
    readonly target: PageBodyWrite
    readonly picked: readonly Picked[]
    readonly places: readonly BlockPlace[]
    readonly cut: readonly string[]
  },
): Promise<'too_deep' | 'too_large' | null> {
  const { from: fromPageId, to, source, target, picked, cut } = move
  const toPageId = to.id

  // ── 받는 쪽의 자리(경로 · 깊이) ──────────────────────────────────
  const placeOf = new Map(move.places.map((p) => [p.id, p] as const))
  const rootPath = [...to.ancestor_path, toPageId]
  const targetDoc = normalizeBody(readBodyPm(target.ydoc), { seed: toPageId }).doc
  const moved: { id: string; parent: string; path: readonly string[] }[] = []
  for (const p of picked) {
    // 자리의 부모가 받는 본문에 있으면 그 밑의 경로 — 아니면 맨 위. 행의 경로는 ④의 투영이 문서대로 다시 맞춘다
    const place = placeOf.get(p.place.id)
    const parent = place === undefined || place.parentId === toPageId ? null : findContainerById(targetDoc, place.parentId)
    let parentPath: string[] = rootPath
    let parentId = toPageId
    if (parent !== null && canNestUnder(parent)) {
      const $pos = targetDoc.resolve(parent.pos)
      const above: string[] = []
      for (let depth = 1; depth <= $pos.depth; depth += 1) {
        if ($pos.node(depth).type.name === 'blockContainer') above.push(blockIdOf($pos.node(depth)))
      }
      parentId = parent.id
      parentPath = [...rootPath, ...above, parent.id]
    }
    const { rows, height } = subtreeRows(p.node, parentId, parentPath)
    if (parentPath.length + height - 1 >= MAX_TREE_DEPTH) return 'too_deep'
    moved.push(...rows)
  }
  const movedIds = moved.map((row) => row.id)

  // ── 글자 범위 코멘트의 지금 자리(옮기기 전) ──────────────────────
  const discussions = await tx.query<{ id: string; parent_block_id: string; anchor: unknown }>(
    `SELECT id, parent_block_id, anchor FROM discussion
      WHERE workspace_id = $1 AND page_id = $2 AND parent_block_id = ANY($3::uuid[]) AND anchor IS NOT NULL`,
    [ctx.workspaceId, fromPageId, movedIds],
  )
  const ranges = discussions.flatMap((d) => {
    const anchor = anchorFromStored(d.anchor)
    const range = anchor === null ? null : resolveTextRangeAnchor(source.ydoc, d.parent_block_id, anchor)
    return anchor === null || range === null || range.start >= range.end ? [] : [{ id: d.id, blockId: d.parent_block_id, anchor, range }]
  })

  // ── ③ 블록 행을 먼저 옮긴다 ──────────────────────────────────────
  // 원본 본문 범위의 행만 — 본문(Y.Doc)에 남의 id 를 적어 넣어도 그 행은 움직이지 않는다
  const inSource = new Set((await readBodyScope(tx, ctx, fromPageId)).filter((r) => !isRefType(r.type)).map((r) => r.id))
  await tx.query(
    `UPDATE block b
        SET parent_id = m.parent, ancestor_path = ARRAY(SELECT jsonb_array_elements_text(m.path)::uuid),
            perm_scope_id = $3, order_key = '~' || b.id::text
       FROM jsonb_to_recordset($1::jsonb) AS m(id uuid, parent uuid, path jsonb)
      WHERE b.id = m.id AND b.workspace_id = $2`,
    [JSON.stringify(moved.filter((row) => inSource.has(row.id))), ctx.workspaceId, to.perm_scope_id],
  )
  await tx.query(
    `UPDATE discussion SET page_id = $3 WHERE workspace_id = $1 AND page_id = $2 AND parent_block_id = ANY($4::uuid[])`,
    [ctx.workspaceId, fromPageId, toPageId, movedIds],
  )
  // 백링크의 출처 · 칩의 리마인더 — 행을 새로 만들지 않고 옮긴다(새로 만들면 멘션 알림이 다시 가고 리마인더가 다시 울린다)
  await tx.query(`UPDATE link_edge SET source_page_id = $2 WHERE source_page_id = $1 AND source_block_id = ANY($3::uuid[])`, [
    fromPageId,
    toPageId,
    movedIds,
  ])
  await tx.query(`UPDATE reminder SET page_id = $2 WHERE page_id = $1 AND block_id = ANY($3::uuid[]) AND property_id IS NULL`, [
    fromPageId,
    toPageId,
    movedIds,
  ])

  // ── ④ 두 본문 ────────────────────────────────────────────────────
  source.change((tr) => {
    const positions = cut.map((id) => findContainerById(tr.doc, id)!.pos)
    const { ranges: cuts, emptiesDoc } = blockDeletionRanges(tr.doc, positions)
    if (emptiesDoc) tr.insert(cuts[cuts.length - 1].to, emptyParagraphContainer())
    for (let i = cuts.length - 1; i >= 0; i -= 1) tr.delete(cuts[i].from, cuts[i].to)
  })
  target.change((tr) => {
    // 받는 본문에 같은 id 가 남아 있으면(되돌리기가 되살린 옛 사본) 그쪽에 새 id — 아니면 정규화가 옮겨 온 쪽의 id 를 바꾼다
    for (const id of movedIds) {
      const stale = findContainerById(tr.doc, id)
      if (stale !== null) tr.setNodeMarkup(stale.pos, undefined, { ...stale.node.attrs, blockId: randomUUID() })
    }
    for (const p of picked) insertBlock(tr, toPageId, p.node, placeOf.get(p.place.id))
  })

  const left = await source.finish({ deepPageRefs: 'lift' })
  if (!left.ok) throw new Error(`원본의 투영이 거부됐다(${left.reason}): ${fromPageId}`)
  // 옮겨 온 멘션은 새로 부른 것이 아니다
  const arrived = await target.finish({ deepPageRefs: 'lift', quietMentions: true })
  if (!arrived.ok) {
    if (arrived.reason === 'doc_too_large') return 'too_large'
    throw new Error(`받는 페이지의 투영이 거부됐다(${arrived.reason}): ${toPageId}`)
  }
  // 원본의 투영은 빠진 행을 보지 못한다(이미 옮겼다) — 바뀐 페이지의 카운터는 여기서 올린다 [X-6]
  await tx.query(`UPDATE block SET version = version + 1, last_edited_by = $2, last_edited_at = now() WHERE id = $1`, [
    fromPageId,
    ctx.userId,
  ])

  // ── ⑤ 코멘트 앵커 ────────────────────────────────────────────────
  for (const item of ranges) {
    const next = textRangeAnchor(target.ydoc, item.blockId, item.range.start, item.range.end)
    if (next === null) continue
    await tx.query(`UPDATE discussion SET anchor = $2::jsonb WHERE id = $1`, [
      item.id,
      JSON.stringify(storedAnchor({ ...next, quotedText: item.anchor.quotedText })),
    ])
  }
  return null
}

/**
 * 페이지 활동 — Updates 패널이 읽는 것 (히스토리 · 활동 4d-3 · F-11-04)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강] Updates 패널 ① ~ ⑦ · [보강] 활동 기록(무엇을 남기는가 — `activity.ts`)
 *
 * 그 페이지의 `activity_event` 를 최신순으로 30개씩 읽는다. 이 파일이 지키는 것은 **새지 않는 것**이다.
 *
 *   - 문은 페이지 화면과 같다 — 살아 있고 볼 수 있는 페이지만. 아니면 없는 페이지와 같은 답(`not_found`).
 *   - 보이는 종류는 **허용 목록**(`PAGE_ACTIVITY_TYPES`)이다. 멘션 · 접근 요청 · 리마인더는 한 사람 · 관리자의 것이라 빠진다. 새 종류는
 *     여기 넣기 전까지 보이지 않는다 — 빠지는 쪽이 새는 쪽보다 낫다.
 *   - 옮기기의 목적지는 읽는 사람이 **볼 수 있는 살아 있는 페이지**일 때만 제목을 준다(사이드바 · 휴지통과 같은 `readableScopes` 규칙).
 *   - 행위자의 이름은 지금의 이름이다(payload 에 이름이 없다). 탈퇴한 사람은 이름을 싣지 않는다.
 *   - "하위 포함"(UP-1)은 읽는 사람이 볼 수 있는 하위 페이지만 · 깊이 3 · 200 개 상한(`readSubpages`) — 볼 수 없는 하위의 제목 · 활동은 나오지 않는다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { plainTitleOf } from '../block/page.ts'
import { decodeCursor, encodeCursor } from '../contracts/pagination.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps, readableScopes } from '../permissions/effective.ts'
import { PAGE_ACTIVITY_TYPES, type PageActivityType } from './page-activity-types.ts'

// 허용 목록(정본 ②)은 웹훅(4e-2)과 함께 쓴다 — 순환을 피해 작은 모듈에 둔다
export { PAGE_ACTIVITY_TYPES, type PageActivityType } from './page-activity-types.ts'

/** 한 번에 읽는 수(정본 ③). */
export const PAGE_ACTIVITY_PAGE_SIZE = 30

export type PageActivityActor = {
  readonly id: string
  /** 지금의 이름. 탈퇴했으면 빈 글이다(`deleted`). */
  readonly name: string
  readonly deleted: boolean
  /** 공개 API 의 개인 토큰으로 한 일인가(AC-4 · `activity_event.via_api` — DB 가 채운다). 사람은 위의 id 그대로다. */
  readonly viaApi: boolean
}

export type PageActivityItem = {
  readonly id: string
  readonly type: PageActivityType
  readonly at: Date
  /** 일을 한 사람. 시스템이면 null. */
  readonly actor: PageActivityActor | null
  /** `page.moved` 의 새 부모 — 읽는 사람이 볼 수 있는 살아 있는 페이지일 때만(정본 ⑤). 아니면 null. */
  readonly movedTo: { readonly id: string; readonly title: string } | null
  /** CSV 합치기(CV-2)로 더한 행의 수 — `property.updated` 의 `csvRows`. 그 밖의 항목은 null. */
  readonly csvRows: number | null
  /** 어느 페이지의 활동인가(UP-1) — 읽은 그 페이지거나, "하위 포함"일 때 하위 페이지. */
  readonly pageId: string
  /** 하위 페이지의 지금 제목(UP-1) — 읽은 그 페이지의 항목이면 null. */
  readonly pageTitle: string | null
  /** 눌러 갈 본문 블록(UP-1) — `comment.created` 처럼 블록을 가리키는 항목이고 그 블록이 아직 있을 때만. 아니면 null(페이지만 연다). */
  readonly blockId: string | null
}

export type PageActivityResult =
  | {
      readonly ok: true
      readonly items: readonly PageActivityItem[]
      readonly nextCursor: string | null
      /** "하위 포함"인데 하위 페이지가 상한(`SUBPAGE_LIMIT`)을 넘어 일부만 넣었다(UP-1). 끄면 늘 false. */
      readonly truncated: boolean
    }
  | { readonly ok: false; readonly reason: 'not_found' | 'invalid_cursor' }

/** "하위 포함"의 상한(UP-1) — 깊이(페이지 단위 · 직계 = 1)와 개수. 넘으면 `truncated`. */
export const SUBPAGE_MAX_DEPTH = 3
export const SUBPAGE_LIMIT = 200
/** 깊이를 가리기 전의 후보 상한 — 얕은 순. 넘으면 truncated(위키 루트처럼 하위가 수천인 페이지에서 질의가 커지지 않게). */
export const SUBPAGE_CANDIDATES = 1000

type Row = {
  id: string
  page_id: string
  block_id: string | null
  type: PageActivityType
  created_at: Date
  at_micros: string
  actor_id: string | null
  actor_name: string | null
  actor_deleted: boolean | null
  via_api: boolean
  payload: Record<string, unknown>
}

/** 커서 — 마지막 항목의 시각(마이크로초 · Date 는 밀리초라 같은 밀리초의 이벤트를 건너뛴다)과 id. */
function readCursor(raw: string | null | undefined): { micros: string; id: string } | null | 'invalid' {
  if (raw === null || raw === undefined || raw === '') return null
  const cursor = decodeCursor(raw)
  if (cursor === null || !/^\d{1,19}$/.test(cursor.sortKey) || !isUuid(cursor.id)) return 'invalid'
  return { micros: cursor.sortKey, id: cursor.id }
}

/**
 * 페이지의 활동 — 최신순 · 커서(정본 ③). 볼 수 없거나 없는(휴지통 포함) 페이지면 `not_found`, 커서가 깨졌으면 `invalid_cursor`.
 */
export async function listPageActivity(
  ctx: SessionContext,
  pageId: string,
  options: { readonly cursor?: string | null; readonly limit?: number; readonly includeSubpages?: boolean } = {},
): Promise<PageActivityResult> {
  if (!isUuid(pageId)) return { ok: false, reason: 'not_found' }
  const cursor = readCursor(options.cursor)
  if (cursor === 'invalid') return { ok: false, reason: 'invalid_cursor' }
  const limit = Math.min(Math.max(Math.floor(options.limit ?? PAGE_ACTIVITY_PAGE_SIZE), 1), 100)

  return withReadTransaction(async (tx) => {
    // 문은 페이지 화면과 같다(`getPage`) — 살아 있는 페이지 · `view`. 아니면 없는 페이지와 같은 답이다.
    const page = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
      [pageId, ctx.workspaceId],
    )
    if (page === null || !can(await effectiveCaps(tx, ctx, pageId), 'view')) return { ok: false, reason: 'not_found' } as const

    // "하위 포함"(UP-1) — 읽는 사람이 볼 수 있는 하위 페이지만 더한다(질의 하나 · 페이지마다 판정하지 않는다)
    const subpages = options.includeSubpages === true ? await readSubpages(tx, ctx, pageId) : { titles: new Map<string, string>(), truncated: false }
    const pageIds = [pageId, ...subpages.titles.keys()]

    const rows = await tx.query<Row>(
      `SELECT e.id, e.page_id, e.block_id, e.type, e.created_at, e.payload, e.actor_id, e.via_api,
              (extract(epoch FROM e.created_at) * 1000000)::bigint::text AS at_micros,
              u.name AS actor_name, u.deleted_at IS NOT NULL AS actor_deleted
         FROM activity_event e
         LEFT JOIN "user" u ON u.id = e.actor_id
        WHERE e.page_id = ANY($1::uuid[]) AND e.workspace_id = $2 AND e.type = ANY($3::text[])
          AND ($4::bigint IS NULL
               OR (e.created_at, e.id) < ('epoch'::timestamptz + $4::bigint * interval '1 microsecond', $5::uuid))
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT $6`,
      [pageIds, ctx.workspaceId, PAGE_ACTIVITY_TYPES, cursor?.micros ?? null, cursor?.id ?? null, limit + 1],
    )
    const more = rows.length > limit
    const shown = more ? rows.slice(0, limit) : rows
    const destinations = await readDestinations(tx, ctx, shown)
    const blocks = await readExistingBlocks(tx, ctx, shown)
    const last = shown.at(-1)

    return {
      ok: true,
      items: shown.map((r): PageActivityItem => {
        const to = r.type === 'page.moved' ? r.payload.to : undefined
        return {
          id: r.id,
          type: r.type,
          at: r.created_at,
          actor:
            r.actor_id === null
              ? null
              : { id: r.actor_id, name: r.actor_deleted ? '' : (r.actor_name ?? ''), deleted: r.actor_deleted === true, viaApi: r.via_api === true },
          movedTo: typeof to === 'string' ? (destinations.get(to) ?? null) : null,
          csvRows: r.type === 'property.updated' && typeof r.payload.csvRows === 'string' ? Number(r.payload.csvRows) : null,
          pageId: r.page_id,
          pageTitle: r.page_id === pageId ? null : (subpages.titles.get(r.page_id) ?? ''),
          blockId: r.block_id !== null && blocks.has(`${r.page_id}:${r.block_id}`) ? r.block_id : null,
        }
      }),
      nextCursor: more && last !== undefined ? encodeCursor({ sortKey: last.at_micros, id: last.id }) : null,
      truncated: subpages.truncated,
    } as const
  })
}

/**
 * 열린 패널이 "다시 읽어라"를 받을 페이지들(UP-3) — 이 페이지 + (`includeSubpages` 이면) 읽는 사람이 **지금** 볼 수 있는 하위 페이지(목록과 같은
 * 규칙 `readSubpages`). 이 페이지를 볼 수 없으면 null — 구독을 닫을 신호다. 볼 수 없는 하위는 들어 있지 않다(언제 무언가 일어났는지도 새지 않게).
 */
export async function activityScopePageIds(ctx: SessionContext, pageId: string, includeSubpages: boolean): Promise<ReadonlySet<string> | null> {
  if (!isUuid(pageId)) return null
  return withReadTransaction(async (tx) => {
    const page = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
      [pageId, ctx.workspaceId],
    )
    if (page === null || !can(await effectiveCaps(tx, ctx, pageId), 'view')) return null
    const subpages = includeSubpages ? await readSubpages(tx, ctx, pageId) : null
    return new Set([pageId, ...(subpages?.titles.keys() ?? [])])
  })
}

/**
 * 이 페이지의 하위 페이지 — 정본 [보강 UP-1]. **본문으로 이어진 살아 있는 하위 페이지**만(DB 행 페이지 · 그 아래는 뺀다), 깊이 `SUBPAGE_MAX_DEPTH`
 * (페이지 단위) · 최대 `SUBPAGE_LIMIT` 개(얕은 것 · 오래된 것부터). 읽는 사람이 볼 수 있는 곳(`readableScopes` — 사이드바 · 검색과 같은
 * `perm_scope_id = ANY(scopes)`)에 있는 것만 — 볼 수 없는 하위 페이지의 제목 · 활동은 나오지 않는다. 질의 하나(`ancestor_path @> {페이지}` — GIN).
 *
 * 사슬(이 페이지 아래의 조상들)이 전부 살아 있고 `parent_type='block'` 이어야 한다 — 휴지통에 간 중간 페이지 아래나 DB 행 아래는 닿지 않는다.
 */
async function readSubpages(tx: Tx, ctx: SessionContext, pageId: string): Promise<{ titles: Map<string, string>; truncated: boolean }> {
  const scopes = await readableScopes(tx, ctx)
  if (scopes.length === 0) return { titles: new Map(), truncated: false }
  // 후보는 경로가 짧은(얕은) 순으로 SUBPAGE_CANDIDATES 개까지만 — 하위가 수천인 위키 루트에서 아래 LATERAL(조상 펴기)이 후보마다 돌지 않게.
  // 넘었으면(`total`) 잘린 것이다 — 깊이 판정 전에 잘랐으니 truncated 로 알린다.
  const rows = await tx.query<{ id: string; properties: { title?: unknown }; total: number }>(
    `SELECT c.id, c.properties, c.total
       FROM (SELECT b.id, b.properties, b.created_at, b.ancestor_path, array_position(b.ancestor_path, $1::uuid) AS pos,
                    count(*) OVER () AS total
               FROM block b
              WHERE b.workspace_id = $2 AND b.type = 'page' AND b.lifecycle = 'live' AND b.parent_type = 'block'
                AND b.ancestor_path @> ARRAY[$1::uuid] AND b.perm_scope_id = ANY($3::uuid[])
              ORDER BY cardinality(b.ancestor_path), b.created_at, b.id
              LIMIT $6) c
      CROSS JOIN LATERAL (
            SELECT count(*) FILTER (WHERE ab.type = 'page') AS pages,
                   coalesce(bool_and(ab.lifecycle = 'live' AND ab.parent_type = 'block'), true) AS ok
              FROM unnest(c.ancestor_path) WITH ORDINALITY AS a(id, n)
              JOIN block ab ON ab.id = a.id
             WHERE a.n > c.pos) d
      WHERE d.ok AND d.pages < $4
      ORDER BY d.pages, c.created_at, c.id
      LIMIT $5`,
    [pageId, ctx.workspaceId, scopes, SUBPAGE_MAX_DEPTH, SUBPAGE_LIMIT + 1, SUBPAGE_CANDIDATES],
  )
  const truncated = rows.length > SUBPAGE_LIMIT || Number(rows[0]?.total ?? 0) > SUBPAGE_CANDIDATES
  return {
    titles: new Map((truncated ? rows.slice(0, SUBPAGE_LIMIT) : rows).map((p) => [p.id, plainTitleOf(p.properties)])),
    truncated,
  }
}

/**
 * 항목이 가리키는 블록 중 아직 있는 것(UP-1 · UP-2) — 지워졌으면 눌러도 페이지만 열린다. 페이지 스레드의 "블록"(= 페이지 id)은 블록이 아니다.
 * **그 항목의 페이지 안의 블록**일 때만이다(UP-2 — 다른 페이지의 블록 id 로 이동하게 하지 않는다). 키는 `페이지id:블록id`.
 */
async function readExistingBlocks(tx: Tx, ctx: SessionContext, rows: readonly Row[]): Promise<Set<string>> {
  const pairs = rows.filter((r) => r.block_id !== null && r.block_id !== r.page_id)
  if (pairs.length === 0) return new Set()
  const found = await tx.query<{ page_id: string; id: string }>(
    `SELECT p.page_id, b.id
       FROM unnest($1::uuid[], $2::uuid[]) AS p(page_id, block_id)
       JOIN block b ON b.id = p.block_id
      WHERE b.workspace_id = $3 AND b.type <> 'page' AND b.lifecycle = 'live' AND b.ancestor_path @> ARRAY[p.page_id]`,
    [pairs.map((r) => r.page_id), pairs.map((r) => r.block_id as string), ctx.workspaceId],
  )
  return new Set(found.map((b) => `${b.page_id}:${b.id}`))
}

/** 옮기기의 목적지 중 읽는 사람이 볼 수 있는 살아 있는 페이지의 제목(정본 ⑤ — 사이드바 · 휴지통과 같은 규칙). */
async function readDestinations(tx: Tx, ctx: SessionContext, rows: readonly Row[]): Promise<Map<string, { id: string; title: string }>> {
  const ids = [
    ...new Set(
      rows
        .filter((r) => r.type === 'page.moved')
        .map((r) => r.payload.to)
        .filter((id): id is string => typeof id === 'string' && isUuid(id)),
    ),
  ]
  if (ids.length === 0) return new Map()
  const scopes = await readableScopes(tx, ctx)
  if (scopes.length === 0) return new Map()
  const pages = await tx.query<{ id: string; properties: { title?: unknown } }>(
    `SELECT id, properties FROM block
      WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'
        AND perm_scope_id = ANY($3::uuid[])`,
    [ids, ctx.workspaceId, scopes],
  )
  return new Map(pages.map((p) => [p.id, { id: p.id, title: plainTitleOf(p.properties) }]))
}

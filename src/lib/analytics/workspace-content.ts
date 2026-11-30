/**
 * 워크스페이스 분석 — 콘텐츠 탭의 읽기 (61번 트랙 조회 분석 VA-4 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑬ [VA-4] — 노션 도움말 workspace-analytics(Settings → Analytics → Content: 페이지마다
 *       조회 · 고유 조회자 · 마지막 편집 · 이름으로 찾기 · 만든 때 / 만든 사람 / 팀스페이스 필터 · CSV · 소유자가 아닌 멤버는 이 탭만 — 볼 수
 *       있는 페이지만)
 *
 *   · 누가 — 멤버급 넷(소유자 포함)의 로그인 세션 · Enterprise(`workspaceAnalyticsTabs` 의 `content`). 게스트 · API 토큰 · 위임은 forbidden.
 *   · 어느 페이지 — **보는 사람이 지금 볼 수 있는 살아 있는 페이지**만. 권한은 WHERE 안의 술어다(후처리가 아니다 — 건수 · 쪽 · CSV 모두):
 *     `readableScopes`(검색 · 사이드바 · 최근 방문 · 인박스가 쓰는 같은 스코프 목록 — `perm_scope_id = ANY(scopes)`) **또는** 행 단위 규칙이
 *     이 사람에게 연 행(`ruleOpensRowSql` — 인박스의 `CAN_SEE` 와 같은 모양 · 판정 `effectiveCaps` 와 같은 답). 소유자도 같은 길을 지난다 —
 *     판정에 소유자의 우회가 없으므로 남의 개인 페이지는 소유자에게도 서지 않는다(노션과 같다). 휴지통 · 템플릿 행 · 데이터베이스 자신은
 *     빠진다(데이터베이스 화면은 조회가 아니다 — VA-0 ②).
 *   · 행 페이지(C-3) — **기간 안에 조회나 편집(`page_edit`)이 있는 행만** 선다. 행이 아닌 페이지는 조회가 0 이어도 선다(쓰이지 않는 페이지를
 *     찾는 자리 — 조회 오름차순이면 맨 앞). 행까지 늘 세우면 큰 데이터베이스 하나가 목록 · CSV 를 채운다.
 *   · 수 — 기간 안의 조회(`page_view` 의 행 — 사람 · 게스트 · 익명 방문자 모두 · 페이지 분석의 `total` 과 같은 수) · 고유 조회자(기간 전체의
 *     서로 다른 사람 · 방문자 — 페이지 분석의 `unique` 와 같다). 지금 볼 수 없게 된 사람 · 떠난 사람의 지난 조회도 든다(VA-0 ⑦).
 *   · 마지막 편집 · 만든 때 · 사람은 `block` 의 칸(페이지 화면 · 페이지 분석과 같은 값). 팀스페이스는 루트 블록의 부모(B8) — 보는 사람이 그
 *     팀스페이스를 볼 수 있을 때만(스코프에 있다) 이름을 준다. 멤버가 아닌 팀스페이스의 페이지를 따로 공유받았으면 칸이 빈다(검색의 팀스페이스
 *     필터와 같은 뜻 — 소속을 캐지 못한다). 고르개도 그 팀스페이스들뿐이다.
 *   · 수집이 꺼졌으면 `enabled: false` 와 빈 것 전부 — VA-2 · VA-3 과 같다.
 *   · 질의 — 스코프 목록(요청마다 한 번 · 메모) · **페이지 목록 한 문장**(기간의 조회를 페이지마다 묶는 CTE 하나 · 권한 · 필터 · 정렬 · 쪽 ·
 *     전체 수) · 팀스페이스 고르개 한 문장. 페이지 수만큼 도는 질의가 없다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { plainTitleOf } from '../block/page.ts'
import { readPageIcon, type PageIcon } from '../block/page-icon.ts'
import { escapeLike } from '../database/filter.ts'
import { ruleOpensRowSql } from '../database/row-access.ts'
import { withReadTransaction } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { readableScopes } from '../permissions/effective.ts'
import { normalizeQuery } from '../search/search.ts'
import { analyticsRangeIn, isAnalyticsOptions, type AnalyticsOptions, type AnalyticsRange } from './page-view.ts'
import { workspaceAnalyticsGate, type WorkspaceAnalyticsGate } from './workspace-analytics.ts'

// ── 목록의 조건 ───────────────────────────────────────────────────────

/** 정렬할 수 있는 칸 — 수 · 날짜만(노션의 Content 표). 처음은 조회가 많은 차례. */
export const CONTENT_SORT_KEYS = ['views', 'viewers', 'lastEdited', 'created'] as const
export type ContentSortKey = (typeof CONTENT_SORT_KEYS)[number]
export type ContentSortDir = 'desc' | 'asc'

/** 화면의 한 쪽("더 보기" 한 번) · 화면이 한 번에 받을 수 있는 최대 · CSV 의 최대 줄. */
export const CONTENT_PAGE_SIZE = 50
export const CONTENT_PAGE_MAX = 100
export const CONTENT_CSV_MAX = 10_000
/** 만든 사람 필터의 "나" — 보는 사람으로 읽는다(검색의 `SEARCH_ME` 와 같은 뜻 · 화면이 내 id 를 몰라도 된다). */
export const CONTENT_ME = 'me'

export type ContentFilters = {
  /** 제목으로 찾기(검색과 같은 정규화 — 공백을 접고 200자) · 빈 글이면 없음. */
  readonly query: string
  /** 만든 때 — 보는 사람의 시간대의 날(YYYY-MM-DD · 양끝 포함). */
  readonly createdFrom: string | null
  readonly createdTo: string | null
  /** 사람 id 또는 `CONTENT_ME`. */
  readonly createdBy: string | null
  readonly teamspace: string | null
}

export type ContentListOptions = ContentFilters & {
  readonly sort: ContentSortKey
  readonly dir: ContentSortDir
  readonly offset: number
  readonly limit: number
}

export const NO_CONTENT_FILTERS: ContentFilters = { query: '', createdFrom: null, createdTo: null, createdBy: null, teamspace: null }
export const DEFAULT_CONTENT_LIST: ContentListOptions = { ...NO_CONTENT_FILTERS, sort: 'views', dir: 'desc', offset: 0, limit: CONTENT_PAGE_SIZE }

const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/

/** 달력에 있는 날인가(2026-02-30 은 아니다). */
function isDay(value: string): boolean {
  if (!DAY_SHAPE.test(value)) return false
  const [y, m, d] = value.split('-').map(Number) as [number, number, number]
  const at = new Date(Date.UTC(y, m - 1, d))
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d
}

/**
 * 화면 · CSV 가 보낸 목록의 조건(`q` · `from` · `to` · `by` · `ts` · `sort` · `dir` · `offset` · `limit`) — 없으면 기본 · 틀리면 null(라우트가
 * 400 `invalid_filter`). 사람 · 팀스페이스는 uuid 모양만 본다(없는 것이면 0건 — 있는지를 캐지 못한다).
 */
export function contentListOptionsOf(params: URLSearchParams, maxLimit: number = CONTENT_PAGE_MAX): ContentListOptions | null {
  const text = (name: string): string | null => {
    const value = params.get(name)
    return value === null || value === '' ? null : value
  }
  const createdFrom = text('from')
  const createdTo = text('to')
  const createdBy = text('by')
  const teamspace = text('ts')
  const sort = text('sort') ?? DEFAULT_CONTENT_LIST.sort
  const dir = text('dir') ?? DEFAULT_CONTENT_LIST.dir
  const offset = text('offset') ?? '0'
  const limit = text('limit') ?? String(Math.min(CONTENT_PAGE_SIZE, maxLimit))
  if (createdFrom !== null && !isDay(createdFrom)) return null
  if (createdTo !== null && !isDay(createdTo)) return null
  if (createdFrom !== null && createdTo !== null && createdFrom > createdTo) return null
  if (createdBy !== null && createdBy !== CONTENT_ME && !isUuid(createdBy)) return null
  if (teamspace !== null && !isUuid(teamspace)) return null
  if (!(CONTENT_SORT_KEYS as readonly string[]).includes(sort) || (dir !== 'desc' && dir !== 'asc')) return null
  if (!/^\d{1,7}$/.test(offset) || !/^\d{1,5}$/.test(limit)) return null
  const options: ContentListOptions = {
    query: normalizeQuery(params.get('q') ?? ''),
    createdFrom,
    createdTo,
    createdBy,
    teamspace,
    sort: sort as ContentSortKey,
    dir,
    offset: Number(offset),
    limit: Number(limit),
  }
  return isContentListOptions(options, maxLimit) ? options : null
}

/** 조건의 모양이 맞는가 — 읽기가 다시 본다(라우트를 지나지 않고 부르는 쪽 · 시험). */
export function isContentListOptions(options: ContentListOptions, maxLimit: number = CONTENT_CSV_MAX): boolean {
  const { createdFrom, createdTo, createdBy, teamspace, offset, limit } = options
  return (
    typeof options.query === 'string' &&
    options.query === normalizeQuery(options.query) &&
    (createdFrom === null || isDay(createdFrom)) &&
    (createdTo === null || isDay(createdTo)) &&
    (createdFrom === null || createdTo === null || createdFrom <= createdTo) &&
    (createdBy === null || createdBy === CONTENT_ME || isUuid(createdBy)) &&
    (teamspace === null || isUuid(teamspace)) &&
    (CONTENT_SORT_KEYS as readonly string[]).includes(options.sort) &&
    (options.dir === 'desc' || options.dir === 'asc') &&
    Number.isInteger(offset) &&
    offset >= 0 &&
    Number.isInteger(limit) &&
    limit >= 1 &&
    limit <= maxLimit
  )
}

// ── 읽기 ──────────────────────────────────────────────────────────────

export type ContentPerson = { readonly userId: string; readonly name: string; readonly avatarUrl: string | null }
/** 만든 · 마지막으로 고친 한 번 — 사람이 없으면(가져온 페이지 등) null. */
export type ContentStamp = { readonly at: string; readonly by: ContentPerson | null }

/** 페이지 한 줄. */
export type ContentPage = {
  readonly pageId: string
  readonly title: string
  readonly icon: PageIcon | null
  /** 데이터베이스의 행 페이지(C-3) — 기간 안에 조회 · 편집이 있을 때만 선다. */
  readonly row: boolean
  /** 기간 안의 조회(사람 · 게스트 · 익명 방문자 — 페이지 분석의 `total`). */
  readonly views: number
  /** 기간 전체의 서로 다른 사람 · 방문자(페이지 분석의 `unique`). */
  readonly viewers: number
  readonly lastEdited: ContentStamp
  readonly created: ContentStamp
  /** 루트가 선 팀스페이스 — 보는 사람이 그 팀스페이스를 볼 수 있을 때만. */
  readonly teamspace: { readonly id: string; readonly name: string } | null
}

export type ContentTeamspace = { readonly id: string; readonly name: string }

export type WorkspaceContentAnalytics = {
  /** 워크스페이스가 조회 분석을 켰는가 — 껐으면 수도 목록도 없다. */
  readonly enabled: boolean
  readonly range: AnalyticsRange
  /** 조건에 맞는 페이지의 수(이 쪽이 아니라 전체). */
  readonly total: number
  readonly offset: number
  /** 이 쪽의 페이지 — 고른 정렬의 차례. */
  readonly pages: readonly ContentPage[]
  /** 팀스페이스 고르개 — 보는 사람이 볼 수 있는 보관되지 않은 팀스페이스(이름순). */
  readonly teamspaces: readonly ContentTeamspace[]
}

export type WorkspaceContentFailure = WorkspaceAnalyticsGate | 'invalid_range' | 'invalid_filter'
export type WorkspaceContentResult =
  | { readonly ok: true; readonly value: WorkspaceContentAnalytics }
  | { readonly ok: false; readonly reason: WorkspaceContentFailure }

type ContentRow = {
  total: number
  id: string | null
  properties: { title?: unknown } | null
  page_icon: unknown
  is_row: boolean
  views: number
  viewers: number
  created_at: Date
  created_by: string | null
  c_name: string | null
  c_avatar: string | null
  last_edited_at: Date
  last_edited_by: string | null
  e_name: string | null
  e_avatar: string | null
  teamspace_id: string | null
  teamspace_name: string | null
}

/**
 * 정렬 — 고정된 표에서 온다(사용자 값이 SQL 에 들어가지 않는다). 같으면 최근에 고친 것 → id(쪽을 넘겨도 차례가 흔들리지 않게). 조회가 0 인
 * 페이지는 내림차순이면 맨 뒤 · 오름차순이면 맨 앞이다(쓰이지 않는 페이지 찾기).
 */
function orderBy(alias: string, sort: ContentSortKey, dir: ContentSortDir): string {
  const d = dir === 'desc' ? 'DESC' : 'ASC'
  switch (sort) {
    case 'views':
      return `${alias}.views ${d}, ${alias}.viewers ${d}, ${alias}.last_edited_at DESC, ${alias}.id`
    case 'viewers':
      return `${alias}.viewers ${d}, ${alias}.views ${d}, ${alias}.last_edited_at DESC, ${alias}.id`
    case 'lastEdited':
      return `${alias}.last_edited_at ${d}, ${alias}.id`
    case 'created':
      return `${alias}.created_at ${d}, ${alias}.id`
  }
}

const person = (id: string | null, name: string | null, avatarUrl: string | null): ContentPerson | null =>
  id === null ? null : { userId: id, name: name ?? '', avatarUrl }

/** 콘텐츠 탭(⑬) — 볼 수 있는 페이지마다 기간의 조회 · 고유 조회자 · 마지막 편집 · 만든 때 · 팀스페이스. 한 스냅샷에서 읽는다. */
export async function readWorkspaceContent(
  ctx: SessionContext,
  options: AnalyticsOptions,
  list: ContentListOptions = DEFAULT_CONTENT_LIST,
): Promise<WorkspaceContentResult> {
  if (!isAnalyticsOptions(options)) return { ok: false, reason: 'invalid_range' }
  if (!isContentListOptions(list)) return { ok: false, reason: 'invalid_filter' }
  return withReadTransaction(async (tx): Promise<WorkspaceContentResult> => {
    const refused = await workspaceAnalyticsGate(ctx, 'content', tx)
    if (refused !== null) return { ok: false, reason: refused }
    const window = await analyticsRangeIn(tx, options)
    if (window === null) return { ok: false, reason: 'invalid_range' }
    const { range, startAt } = window
    const empty = { range, total: 0, offset: list.offset, pages: [], teamspaces: [] }

    // 껐으면 아무 수도 주지 않는다 — "Save and display"(VA-0 ④ · 행은 남아 다시 켜면 돌아온다)
    const enabled = (await tx.queryOne<{ enabled: boolean }>(`SELECT analytics_enabled AS enabled FROM workspace WHERE id = $1`, [ctx.workspaceId])).enabled
    if (!enabled) return { ok: true, value: { enabled: false, ...empty } }

    // ★ 권한 — 볼 수 있는 스코프(검색 · 사이드바와 같은 목록). 하나도 없으면 질의할 것이 없다.
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return { ok: true, value: { enabled: true, ...empty } }

    // $1 워크스페이스 · $2 기간의 시작 · $3 스코프 · $4 보는 사람(행 단위 규칙) · 그 뒤로 필터 · 쪽
    const params: unknown[] = [ctx.workspaceId, startAt, scopes, ctx.userId]
    const bind = (value: unknown): string => {
      params.push(value)
      return `$${params.length}`
    }
    let zone: string | null = null
    const tz = (): string => (zone ??= bind(range.timeZone))
    const narrow: string[] = []
    // 제목 — 검색 · `@` 후보와 같은 색인 칸(`search_document.title_text` — 앱이 제목을 바꾸는 트랜잭션에서 쓴다)
    if (list.query !== '') narrow.push(`AND s.title_text ILIKE ${bind(`%${escapeLike(list.query)}%`)}`)
    // 만든 때 — 보는 사람의 시간대의 날(양끝 포함)
    if (list.createdFrom !== null) narrow.push(`AND b.created_at >= (${bind(list.createdFrom)}::date::timestamp AT TIME ZONE ${tz()})`)
    if (list.createdTo !== null) narrow.push(`AND b.created_at < ((${bind(list.createdTo)}::date + 1)::timestamp AT TIME ZONE ${tz()})`)
    if (list.createdBy !== null) narrow.push(`AND b.created_by = ${bind(list.createdBy === CONTENT_ME ? ctx.userId : list.createdBy)}::uuid`)
    // 팀스페이스 — 루트의 부모 · 볼 수 있는 팀스페이스만(아니면 없는 팀스페이스와 같은 0건)
    if (list.teamspace !== null) {
      const t = bind(list.teamspace)
      narrow.push(`AND r.parent_type = 'teamspace' AND r.parent_id = ${t}::uuid AND ${t}::uuid = ANY($3::uuid[])`)
    }
    const limit = bind(list.limit)
    const offset = bind(list.offset)

    const rows = await tx.query<ContentRow>(
      `WITH v AS (
         -- 기간의 조회를 페이지마다 한 번에(색인 ix_page_view_workspace 의 범위 하나)
         SELECT pv.page_id, count(*)::int AS views,
                count(DISTINCT coalesce(pv.user_id::text, pv.visitor_hash))::int AS viewers
           FROM page_view pv
          WHERE pv.workspace_id = $1 AND pv.viewed_at >= $2
          GROUP BY pv.page_id
       ), c AS (
         SELECT b.id, b.properties, b.format -> 'page_icon' AS page_icon, (p.id IS NOT NULL) AS is_row,
                coalesce(v.views, 0) AS views, coalesce(v.viewers, 0) AS viewers,
                b.created_at, b.created_by, b.last_edited_at, b.last_edited_by,
                CASE WHEN r.parent_type = 'teamspace' AND r.parent_id = ANY($3::uuid[]) THEN r.parent_id END AS teamspace_id
           FROM search_document s
           JOIN block b ON b.id = s.doc_id
           JOIN block r ON r.id = coalesce(b.ancestor_path[1], b.id)
           LEFT JOIN page p ON p.id = b.id
           LEFT JOIN v ON v.page_id = b.id
          WHERE s.workspace_id = $1 AND s.type = 'page' AND s.in_trash = false
            AND b.workspace_id = $1 AND b.type = 'page' AND b.lifecycle = 'live'
            AND (p.id IS NULL OR p.is_template = false)   -- 템플릿 행은 서지 않는다(R1)
            -- ★ 권한. 후처리가 아니다 — 스코프(검색 · 사이드바와 같다) 또는 규칙이 이 사람에게 연 행(인박스와 같다)
            AND (b.perm_scope_id = ANY($3::uuid[]) OR (p.id IS NOT NULL AND ${ruleOpensRowSql('$4')}))
            -- 행 페이지는 기간 안에 조회 · 편집이 있을 때만
            AND (p.id IS NULL OR v.page_id IS NOT NULL
                 OR EXISTS (SELECT 1 FROM page_edit pe WHERE pe.page_id = b.id AND pe.edited_at >= $2))
            ${narrow.join('\n            ')}
       )
       SELECT n.total, x.*
         FROM (SELECT count(*)::int AS total FROM c) n
         LEFT JOIN LATERAL (
           SELECT c.*, cu.name AS c_name, cu.avatar_url AS c_avatar, eu.name AS e_name, eu.avatar_url AS e_avatar, t.name AS teamspace_name
             FROM c
             LEFT JOIN "user" cu ON cu.id = c.created_by
             LEFT JOIN "user" eu ON eu.id = c.last_edited_by
             LEFT JOIN teamspace t ON t.id = c.teamspace_id
            ORDER BY ${orderBy('c', list.sort, list.dir)}
            LIMIT ${limit} OFFSET ${offset}
         ) x ON true
        ORDER BY ${orderBy('x', list.sort, list.dir)}`,
      params,
    )
    const teamspaces = await tx.query<ContentTeamspace>(
      `SELECT id, name FROM teamspace WHERE workspace_id = $1 AND archived_at IS NULL AND id = ANY($2::uuid[]) ORDER BY lower(name), id`,
      [ctx.workspaceId, scopes],
    )

    const pages = rows
      .filter((row): row is ContentRow & { id: string } => row.id !== null)
      .map(
        (row): ContentPage => ({
          pageId: row.id,
          title: plainTitleOf(row.properties),
          icon: readPageIcon(row.page_icon),
          row: row.is_row === true,
          views: row.views,
          viewers: row.viewers,
          lastEdited: { at: row.last_edited_at.toISOString(), by: person(row.last_edited_by, row.e_name, row.e_avatar) },
          created: { at: row.created_at.toISOString(), by: person(row.created_by, row.c_name, row.c_avatar) },
          teamspace: row.teamspace_id === null ? null : { id: row.teamspace_id, name: row.teamspace_name ?? '' },
        }),
      )
    return {
      ok: true,
      value: {
        enabled: true,
        range,
        total: rows[0]?.total ?? 0,
        offset: list.offset,
        pages,
        teamspaces: teamspaces.map((t) => ({ id: t.id, name: t.name })),
      },
    }
  })
}

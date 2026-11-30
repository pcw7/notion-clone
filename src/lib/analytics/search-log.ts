/**
 * 워크스페이스 분석 — 검색의 기록 · 검색 탭의 읽기 (61번 트랙 조회 분석 VA-5 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ① ② ③ · 마이그레이션 0163 · 노션 도움말 workspace-analytics(Search 탭 — queries ·
 *       searches · unique searches · click-through rate · *"only queries searched by more than 1 user and more than once"*)
 *
 *   · 검색 하나 = 검색창(빠른 찾기)에서 **멈춘** 말 하나 — 화면이 정한다(`search-overlay.tsx` — 결과가 선 뒤 1.5초 그대로이거나 그 전에
 *     결과를 열었을 때 · 한 번 연 검색창에서 같은 말은 화면이 붙인 같은 id). 여기는 그 id 로 **한 행**을 쓴다 — 다시 보내도 한 행이고, 결과를
 *     열었다는 알림은 같은 행의 `opened_at` 을 한 번 채운다. 남의 id 로는 아무것도 바뀌지 않는다(워크스페이스 · 사람 해시 · 말이 같아야 한다).
 *   · 게이트 — 로그인 세션(API 토큰 · 위임은 사람이 찾은 것이 아니다 · DB 도 토큰 행위자를 거부한다) · 게스트가 아닌 멤버(분석의 "멤버" 와
 *     같다) · `workspace.analytics_enabled`(쓰는 문장 안에서 읽는다 — 꺼졌으면 행이 없다). 조회 기록의 옵트아웃(계정 · 페이지)은 검색을 막지
 *     않는다 — 그 옵트아웃은 *조회* 의 일이다(편집 수와 같다 · [VA-3] ①). 두 글자 미만은 남기지 않는다.
 *   · 찾은 사람은 이름 없이 — 워크스페이스마다의 HMAC 해시(`searcherHash` — 키는 `AUTH_SECRET` 에서 유도). 서로 다른 사람의 수만 센다.
 *   · 읽기(검색 탭 · 소유자 · Enterprise) — 기간의 검색 · 검색한 사람 · 결과를 연 검색의 합과 **기준을 넘은 말만**의 표: 두 사람 이상이 **각자**
 *     두 번 이상 찾은 말(노션의 *"more than 1 user and more than once"* — 한 사람이 다섯 번 찾은 말도, 두 사람이 한 번씩 찾은 말도 서지
 *     않는다). 기준은 SQL 의 HAVING 이다(화면이 거르지 않는다 — CSV 도 같은 읽기). 사람마다로 내려가는 읽기는 **없다**.
 *   · 수집이 꺼졌으면 `enabled: false` 와 빈 것 전부(멤버 · 콘텐츠 탭과 같다 — VA-0 ④ 의 "Save and display").
 *
 * 기록은 곁가지다 — 실패해도 던지지 않는다(조회 기록과 같은 까닭).
 */

import { createHmac, hkdfSync } from 'node:crypto'

import { isLoginSession, type SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, withTransaction } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { isMemberRole } from '../workspace/member-rules.ts'
import { analyticsRangeIn, isAnalyticsOptions, type AnalyticsOptions, type AnalyticsRange } from './page-view.ts'
import { normalizeSearchTerm } from './search-shared.ts'
import { workspaceAnalyticsGate, type WorkspaceAnalyticsFailure } from './workspace-analytics.ts'

/** 검색 탭의 표 — 많이 찾은 차례로 이만큼(화면). CSV 는 `SEARCH_CSV_LIMIT` 까지. */
export const SEARCH_TOP_LIMIT = 100
export const SEARCH_CSV_LIMIT = 1000

// ── 찾은 사람 ────────────────────────────────────────────────────────

let cachedKey: { readonly secret: string; readonly key: Buffer } | null = null

/** 해시의 키 — `AUTH_SECRET` 에서 유도한다(다른 용도의 키와 섞이지 않게 info 가 다르다). 없으면 던진다(기록이 빠진다 — 닫힌 쪽). */
function searcherKey(): Buffer {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET 이 없다 — 검색한 사람의 해시를 만들 수 없다')
  if (cachedKey?.secret !== secret) {
    cachedKey = { secret, key: Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'notion-clone/search-searcher/v1', 32)) }
  }
  return cachedKey.key
}

/** 저장하는 찾은 사람 — HMAC-SHA256(키, `search:{워크스페이스}:{사람}`) hex(0163 의 CHECK 가 모양을 본다). */
export function searcherHash(workspaceId: string, userId: string): string {
  return createHmac('sha256', searcherKey()).update(`search:${workspaceId}:${userId}`, 'utf8').digest('hex')
}

// ── 기록 ──────────────────────────────────────────────────────────────

/** 화면이 보내는 것 — 그 검색의 id · 친 말 · 결과를 열었나. */
export type SearchLogInput = { readonly id: unknown; readonly query: unknown; readonly opened: unknown }

/**
 * 검색 하나를 남기거나(처음 온 id) 그 검색에서 결과를 열었다고 적는다(같은 id · 처음 연 것). 무엇이든 썼으면 true — 같은 것을 다시 보냈거나 ·
 * 게이트 · 틀린 값 · 실패면 false.
 */
export async function recordSearch(ctx: SessionContext, input: SearchLogInput): Promise<boolean> {
  if (!isLoginSession(ctx) || !isMemberRole(ctx.role)) return false
  const term = normalizeSearchTerm(input.query)
  if (term === null || typeof input.id !== 'string' || !isUuid(input.id)) return false
  const opened = input.opened === true
  try {
    const hash = searcherHash(ctx.workspaceId, ctx.userId)
    return await withTransaction(async (tx) => {
      const rows = await tx.query<{ id: string }>(
        `INSERT INTO search_query AS s (id, workspace_id, searcher_hash, query, opened_at)
         SELECT $1::uuid, w.id, $3, $4, CASE WHEN $5::boolean THEN now() END
           FROM workspace w
          WHERE w.id = $2 AND w.analytics_enabled
         ON CONFLICT (id) DO UPDATE SET opened_at = EXCLUDED.opened_at
          WHERE s.workspace_id = EXCLUDED.workspace_id AND s.searcher_hash = EXCLUDED.searcher_hash AND s.query = EXCLUDED.query
            AND s.opened_at IS NULL AND EXCLUDED.opened_at IS NOT NULL
         RETURNING s.id`,
        [input.id, ctx.workspaceId, hash, term, opened],
      )
      return rows.length > 0
    })
  } catch {
    return false
  }
}

// ── 읽기 ──────────────────────────────────────────────────────────────

/** 검색어 한 줄 — 기간 안의 검색 · 서로 다른 검색한 사람 · 결과를 연 검색(클릭률 = opened / searches). */
export type SearchQueryRow = { readonly query: string; readonly searches: number; readonly searchers: number; readonly opened: number }

export type WorkspaceSearchAnalytics = {
  /** 워크스페이스가 조회 분석을 켰는가 — 껐으면 수가 하나도 없다. */
  readonly enabled: boolean
  readonly range: AnalyticsRange
  /** 기간의 모든 검색(기준에 못 미친 말도 — 말은 보이지 않고 수만 든다). */
  readonly searches: number
  /** 기간에 검색한 서로 다른 사람. */
  readonly searchers: number
  /** 결과를 연 검색. */
  readonly opened: number
  /** 기준을 넘은 말만 — 많이 찾은 차례(같으면 검색한 사람 · 말). */
  readonly queries: readonly SearchQueryRow[]
}

export type WorkspaceSearchResult =
  | { readonly ok: true; readonly value: WorkspaceSearchAnalytics }
  | { readonly ok: false; readonly reason: WorkspaceAnalyticsFailure }

/** 검색 탭 — 기간의 합 · 기준을 넘은 말(많이 찾은 차례로 `limit` 줄). 한 스냅샷에서 읽는다. */
export async function readWorkspaceSearches(
  ctx: SessionContext,
  options: AnalyticsOptions,
  { limit = SEARCH_TOP_LIMIT }: { readonly limit?: number } = {},
): Promise<WorkspaceSearchResult> {
  if (!isAnalyticsOptions(options)) return { ok: false, reason: 'invalid_range' }
  return withReadTransaction(async (tx): Promise<WorkspaceSearchResult> => {
    const refused = await workspaceAnalyticsGate(ctx, 'search', tx)
    if (refused !== null) return { ok: false, reason: refused }
    const window = await analyticsRangeIn(tx, options)
    if (window === null) return { ok: false, reason: 'invalid_range' }
    const { range, startAt } = window

    const enabled = (await tx.queryOne<{ enabled: boolean }>(`SELECT analytics_enabled AS enabled FROM workspace WHERE id = $1`, [ctx.workspaceId])).enabled
    if (!enabled) return { ok: true, value: { enabled: false, range, searches: 0, searchers: 0, opened: 0, queries: [] } }

    const totals = await tx.queryOne<{ searches: number; searchers: number; opened: number }>(
      `SELECT count(*)::int AS searches, count(DISTINCT searcher_hash)::int AS searchers, count(opened_at)::int AS opened
         FROM search_query
        WHERE workspace_id = $1 AND searched_at >= $2`,
      [ctx.workspaceId, startAt],
    )
    // 기준(노션의 "1명보다 많은 사람이 · 한 번보다 많이") — 두 번 이상 찾은 사람이 둘 이상인 말만. 한 사람의 말 · 한 번씩의 말은 서지 않는다
    const queries = await tx.query<SearchQueryRow>(
      `WITH per AS (
         SELECT query, searcher_hash, count(*) AS n, count(opened_at) AS o
           FROM search_query
          WHERE workspace_id = $1 AND searched_at >= $2
          GROUP BY query, searcher_hash
       )
       SELECT query, sum(n)::int AS searches, count(*)::int AS searchers, sum(o)::int AS opened
         FROM per
        GROUP BY query
       HAVING count(*) FILTER (WHERE n > 1) > 1
        ORDER BY searches DESC, searchers DESC, query
        LIMIT $3`,
      [ctx.workspaceId, startAt, Math.max(1, Math.min(limit, SEARCH_CSV_LIMIT))],
    )
    return { ok: true, value: { enabled: true, range, searches: totals.searches, searchers: totals.searchers, opened: totals.opened, queries } }
  })
}

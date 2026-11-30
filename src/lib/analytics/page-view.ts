/**
 * 조회 분석 — 조회 기록 · 4항 AND 게이트 · 페이지마다 나만 끄기 · 페이지 분석 읽기 (61번 트랙 조회 분석 VA-1 · F-17-02 · F-17-03)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0]
 *
 *   · 조회 = 화면을 새로 연 한 번(②) — 남기는 자리는 `nav/return-visit.ts` 의 `recordVisitIfViewable` 하나(`getPage` 를 지난 뒤)와 공개 화면
 *     (`app/p/public-page.tsx` — `readPublicPage` 가 연 것)이다. 같은 사람(방문자) · 같은 페이지의 60초 안은 하나(③).
 *   · 게이트(④) — 조직(지금은 켜짐) AND 워크스페이스 AND 계정 AND 페이지. **꺼졌으면 행이 없다**(이름 없는 행으로도 남기지 않는다). 익명
 *     방문자는 조직 · 워크스페이스 층만. API 토큰 · 위임(자동화)은 남기지 않는다(DB 의 `tg_human_only_actor` 가 토큰을 한 번 더 막는다).
 *   · 페이지마다 나만 끄기(⑤) — 볼 수 있는 사람이면 누구나 · 로그인 세션만.
 *   · 읽기(⑦ — VA-2 의 서버) — `edit_content` 가 있는 사람만(볼 수만 있으면 forbidden · 볼 수 없으면 not_found). 워크스페이스가 껐으면 조회는
 *     비운다(행은 남는다). [VA-2] 익명 방문자는 서로 다른 수(`anonymous`)로만 · 만든 · 고친 사람에 "API 로" 표지(AC-4).
 *
 * 기록은 곁가지다 — 실패해도 던지지 않는다(`recordVisit` 머리말과 같은 까닭: 기록이 빠지는 편이 화면이 안 열리는 것보다 낫다).
 */

import { isLoginSession, type SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { isVisitorKey, newVisitorKey, visitorHash } from './visitor.ts'

/** 같은 사람(방문자) · 같은 페이지의 이 시간 안 조회는 하나(③ — 노션이 편집 하나를 세는 1분 창과 같은 단위). */
export const PAGE_VIEW_MERGE_SECONDS = 60
export const ANALYTICS_DEFAULT_DAYS = 30
export const ANALYTICS_MAX_DAYS = 365
/** 조회자 · 편집자 목록의 길이 — 최근순. */
export const ANALYTICS_LIST_LIMIT = 100

// ── 게이트 ────────────────────────────────────────────────────────────

/** 게이트의 층 — 이 차례로 본다(막는 첫 층을 알린다). */
export const VIEW_GATE_LAYERS = ['organization', 'workspace', 'account', 'page'] as const
export type ViewGateLayer = (typeof VIEW_GATE_LAYERS)[number]
/** 층마다 "남겨도 된다". */
export type ViewGate = Readonly<Record<ViewGateLayer, boolean>>

/** 4항 AND — 막는 첫 층(없으면 null). 위가 아래를 덮지 않는다 — 하나라도 거짓이면 남기지 않는다(17 F-17-03). */
export function blockedLayer(gate: ViewGate): ViewGateLayer | null {
  for (const layer of VIEW_GATE_LAYERS) if (!gate[layer]) return layer
  return null
}

/**
 * 이 워크스페이스 · 페이지 · 사람(익명이면 null)의 게이트. 쓰는 트랜잭션에서 매번 읽는다(④ — 끄면 그 즉시 선다). 없는 워크스페이스 ·
 * 없는 사람은 닫힌다.
 */
async function readGateIn(tx: Tx, workspaceId: string, pageId: string, userId: string | null): Promise<ViewGate> {
  const row = await tx.queryMaybe<{ workspace: boolean; account: boolean; page: boolean }>(
    `SELECT w.analytics_enabled AS workspace,
            ($2::uuid IS NULL OR NOT coalesce((SELECT u.analytics_opt_out FROM "user" u WHERE u.id = $2::uuid), true)) AS account,
            ($2::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM page_view_opt_out o WHERE o.user_id = $2::uuid AND o.page_id = $3)) AS page
       FROM workspace w
      WHERE w.id = $1`,
    [workspaceId, userId, pageId],
  )
  if (row === null) return { organization: false, workspace: false, account: false, page: false }
  // 조직 층 — 조직 콘솔(17 F-17-03 의 organization 토글)이 생기면 그 칸이다. 지금은 켜짐(정본 ④)
  return { organization: true, workspace: row.workspace, account: row.account, page: row.page }
}

// ── 기록 ──────────────────────────────────────────────────────────────

type Viewer = { readonly userId: string } | { readonly visitorHash: string }

/**
 * 조회 하나를 남긴다 — 게이트를 지나고, 살아 있는 `type='page'` 블록이고, 같은 주인의 60초 안 조회가 없을 때만. 남겼으면 true.
 * 동시에 온 둘이 함께 들어가는 경합은 받아들인다(수가 하나 많을 뿐 — ③).
 */
async function recordViewIn(tx: Tx, workspaceId: string, pageId: string, viewer: Viewer): Promise<boolean> {
  const userId = 'userId' in viewer ? viewer.userId : null
  const visitor = 'visitorHash' in viewer ? viewer.visitorHash : null
  if (blockedLayer(await readGateIn(tx, workspaceId, pageId, userId)) !== null) return false
  const rows = await tx.query<{ id: string }>(
    `INSERT INTO page_view (workspace_id, page_id, user_id, visitor_hash)
     SELECT b.workspace_id, b.id, $3::uuid, $4::text
       FROM block b
      WHERE b.id = $1 AND b.workspace_id = $2 AND b.type = 'page' AND b.lifecycle = 'live'
        AND NOT EXISTS (
          SELECT 1 FROM page_view v
           WHERE v.page_id = $1 AND v.viewed_at > now() - make_interval(secs => $5)
             AND (v.user_id = $3::uuid OR v.visitor_hash = $4::text))
     RETURNING id`,
    [pageId, workspaceId, userId, visitor, PAGE_VIEW_MERGE_SECONDS],
  )
  return rows.length > 0
}

/**
 * 사람이 화면을 새로 연 조회 — 부르는 쪽(`recordVisitIfViewable`)이 `getPage` 로 볼 수 있음을 이미 확인했다. 로그인 세션만(④ — API 토큰 ·
 * 위임은 사람이 화면을 연 것이 아니다). 남겼으면 true · 게이트 · 겹침 · 실패면 false.
 */
export async function recordPageView(ctx: SessionContext, pageId: string): Promise<boolean> {
  if (!isLoginSession(ctx) || !isUuid(pageId)) return false
  try {
    return await withTransaction((tx) => recordViewIn(tx, ctx.workspaceId, pageId, { userId: ctx.userId }))
  } catch {
    return false
  }
}

/**
 * 공개 화면의 익명 조회(⑧) — `readPublicPage` · `readSitePage` 가 연 페이지. `visitorKey` 는 쿠키 `nc_visitor` 의 값 — 없거나 모양이 틀리면
 * 이 조회만의 새 방문자(새 고유 조회자)다. 사람의 층 둘은 없다(조직 · 워크스페이스만).
 */
export async function recordPublicPageView(
  target: { readonly workspaceId: string; readonly pageId: string },
  visitorKey: string | null | undefined,
): Promise<boolean> {
  if (!isUuid(target.workspaceId) || !isUuid(target.pageId)) return false
  const key = isVisitorKey(visitorKey) ? visitorKey : newVisitorKey()
  try {
    return await withTransaction((tx) =>
      recordViewIn(tx, target.workspaceId, target.pageId, { visitorHash: visitorHash(target.workspaceId, key) }),
    )
  } catch {
    return false
  }
}

// ── 페이지마다 나만 끄기 ──────────────────────────────────────────────

/** 이 페이지에서 내 조회 기록 — `record` 는 이 페이지의 내 설정 · `blockedBy` 는 지금 막는 첫 층(없으면 남는다). */
export type ViewHistoryState = { readonly record: boolean; readonly blockedBy: ViewGateLayer | null }
export type ViewHistoryFailure = 'not_found' | 'session_required'
export type ViewHistoryResult =
  | { readonly ok: true; readonly value: ViewHistoryState }
  | { readonly ok: false; readonly reason: ViewHistoryFailure }

/** 살아 있는 이 워크스페이스의 페이지이고 볼 수 있는가 — 아니면 없는 것과 같다. */
async function viewablePageIn(tx: Tx, ctx: SessionContext, pageId: string): Promise<boolean> {
  if (!isUuid(pageId)) return false
  const page = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
    [pageId, ctx.workspaceId],
  )
  return page !== null && can(await effectiveCaps(tx, ctx, pageId), 'view')
}

async function historyStateIn(tx: Tx, ctx: SessionContext, pageId: string): Promise<ViewHistoryState> {
  const gate = await readGateIn(tx, ctx.workspaceId, pageId, ctx.userId)
  return { record: gate.page, blockedBy: blockedLayer(gate) }
}

/** 이 페이지의 내 조회 기록 상태 — 볼 수 있는 사람이면 누구나. */
export async function readPageViewHistory(ctx: SessionContext, pageId: string): Promise<ViewHistoryResult> {
  return withReadTransaction(async (tx) => {
    if (!(await viewablePageIn(tx, ctx, pageId))) return { ok: false, reason: 'not_found' } as const
    return { ok: true, value: await historyStateIn(tx, ctx, pageId) } as const
  })
}

/**
 * 이 페이지에서 내 조회를 남길지(⑤ — 노션의 Analytics → Settings → My view history) — **볼 수 있는 사람이면 누구나**(자기 흔적의 일이다 ·
 * 편집 권한을 묻지 않는다) · 로그인 세션만(`session_required` — DB 도 사람 전용). 끄기는 그 쌍의 행 하나 · 켜기는 그 행을 지운다. 감사 기록은
 * 남기지 않는다(내 계정 범위의 설정과 같다). 이미 남은 조회는 그대로다(④ 소급하지 않는다).
 */
export async function setPageViewHistory(ctx: SessionContext, pageId: string, record: boolean): Promise<ViewHistoryResult> {
  if (!isLoginSession(ctx)) return { ok: false, reason: 'session_required' }
  return withCommandTransaction(async (tx) => {
    if (!(await viewablePageIn(tx, ctx, pageId))) return { ok: false, reason: 'not_found' } as const
    if (record) {
      await tx.query(`DELETE FROM page_view_opt_out WHERE user_id = $1 AND page_id = $2`, [ctx.userId, pageId])
    } else {
      await tx.query(
        `INSERT INTO page_view_opt_out (user_id, page_id, workspace_id) VALUES ($1, $2, $3) ON CONFLICT (user_id, page_id) DO NOTHING`,
        [ctx.userId, pageId, ctx.workspaceId],
      )
    }
    return { ok: true, value: await historyStateIn(tx, ctx, pageId) } as const
  })
}

// ── 읽기 (VA-2 의 서버) ───────────────────────────────────────────────

export type AnalyticsPerson = { readonly userId: string; readonly name: string; readonly avatarUrl: string | null }
export type AnalyticsDay = { readonly day: string; readonly total: number; readonly unique: number }
/** 만든 · 마지막으로 고친 한 번 — `viaApi` 는 개인 토큰으로 한 일(AC-4 · 화면이 이름 뒤에 "API 로"). */
export type AnalyticsStamp = { readonly by: AnalyticsPerson | null; readonly at: string; readonly viaApi: boolean }

export type PageAnalytics = {
  /** 워크스페이스가 조회 분석을 켰는가 — 껐으면 조회(날 · 합 · 조회자)는 비어 있다(⑦ — 행은 남는다). */
  readonly enabled: boolean
  /** 날의 범위(보는 사람의 시간대 · 양끝 포함). */
  readonly range: { readonly from: string; readonly to: string; readonly days: number; readonly timeZone: string }
  /** 날마다 — 0 인 날도 있다. 고유는 그날의 서로 다른 사람 · 방문자. */
  readonly days: readonly AnalyticsDay[]
  /** 기간의 총 조회(날의 합). */
  readonly total: number
  /** 기간 전체의 서로 다른 사람 · 방문자 — 날의 고유를 더한 것이 아니다. */
  readonly unique: number
  /**
   * [VA-2] 기간 안의 서로 다른 익명 방문자(공개 화면 — ⑧) — **수로만** 준다(목록에 한 명씩 세우지 않는다). `unique` 의 부분이라
   * 본 사람의 수는 `unique - anonymous` 다(사람 · 방문자의 열쇠는 겹치지 않는다 — uuid 와 64자 hex).
   */
  readonly anonymous: number
  /** 기간 안에 본 사람(익명 방문자는 수에만) — 마지막 시각의 최근순. */
  readonly viewers: readonly (AnalyticsPerson & { readonly lastViewedAt: string; readonly views: number })[]
  readonly created: AnalyticsStamp
  readonly lastEdited: AnalyticsStamp
  /**
   * 기간 안에 고친 사람(보관 중인 버전의 `editor_ids`) — 마지막으로 고친 때의 최근순. `viaApi` 는 그 사람이 마지막으로 든 버전에서 API 로
   * 고쳤는가(`api_editor_ids` — AC-4).
   */
  readonly editors: readonly (AnalyticsPerson & { readonly lastEditedAt: string; readonly viaApi: boolean })[]
  /** 이 페이지에서 내 조회 기록 상태(VA-2 의 "내 조회 기록"). */
  readonly mine: ViewHistoryState
}

export type AnalyticsOptions = { readonly days: number; readonly timeZone: string }
export type AnalyticsFailure = 'not_found' | 'forbidden' | 'invalid_range'
export type AnalyticsResult =
  | { readonly ok: true; readonly value: PageAnalytics }
  | { readonly ok: false; readonly reason: AnalyticsFailure }

const TIME_ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/

/** IANA 시간대 이름인가(브라우저의 `Intl` 이 아는 것 · 모양). DB 도 아는지는 읽을 때 본다. */
export function isTimeZoneName(value: string): boolean {
  if (value === 'UTC') return true
  if (!TIME_ZONE_SHAPE.test(value)) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** 화면이 보낸 기간 · 시간대 — 없으면 기본(`defaultDays` — 페이지 분석 30일 · UTC) · 틀리면 null. */
export function analyticsOptionsOf(
  raw: { readonly days?: string | null; readonly tz?: string | null },
  defaultDays: number = ANALYTICS_DEFAULT_DAYS,
): AnalyticsOptions | null {
  const daysRaw = raw.days ?? null
  const days = daysRaw === null || daysRaw === '' ? defaultDays : /^\d{1,3}$/.test(daysRaw) ? Number(daysRaw) : NaN
  if (!Number.isInteger(days) || days < 1 || days > ANALYTICS_MAX_DAYS) return null
  const timeZone = raw.tz === null || raw.tz === undefined || raw.tz === '' ? 'UTC' : raw.tz
  return isTimeZoneName(timeZone) ? { days, timeZone } : null
}

/** 읽는 문 — 볼 수 없거나 없거나 휴지통이면 not_found · 볼 수만(코멘트만) 있으면 forbidden(⑦ — 노션의 "owner or editor" = `edit_content`). */
async function readerGateIn(tx: Tx, ctx: SessionContext, pageId: string): Promise<'not_found' | 'forbidden' | null> {
  if (!isUuid(pageId)) return 'not_found'
  const page = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
    [pageId, ctx.workspaceId],
  )
  if (page === null) return 'not_found'
  const caps = await effectiveCaps(tx, ctx, pageId)
  if (!can(caps, 'view')) return 'not_found'
  if (!can(caps, 'edit_content')) return 'forbidden'
  return null
}

type PersonRow = { user_id: string; name: string; avatar_url: string | null }
const personOf = (row: PersonRow): AnalyticsPerson => ({ userId: row.user_id, name: row.name, avatarUrl: row.avatar_url })

/** 기간의 모양이 맞는가 — 1 ~ 365일 · IANA 시간대(DB 가 아는지는 `analyticsRangeIn` 이 본다). */
export function isAnalyticsOptions(options: AnalyticsOptions): boolean {
  return Number.isInteger(options.days) && options.days >= 1 && options.days <= ANALYTICS_MAX_DAYS && isTimeZoneName(options.timeZone)
}

export type AnalyticsRange = { readonly from: string; readonly to: string; readonly days: number; readonly timeZone: string }

/**
 * 날의 범위 — 보는 사람의 시간대로 오늘에서 days-1 날 전까지 · 시작 시각은 그 첫날 0시(그 시간대). DB 가 모르는 시간대면 null(부르는 쪽이
 * `invalid_range`). 페이지 분석(⑦)과 워크스페이스 분석([VA-3])이 같은 경계를 쓴다.
 */
export async function analyticsRangeIn(tx: Tx, options: AnalyticsOptions): Promise<{ readonly range: AnalyticsRange; readonly startAt: Date } | null> {
  const { timeZone, days } = options
  if (timeZone !== 'UTC') {
    const known = await tx.queryOne<{ known: boolean }>(`SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = $1) AS known`, [timeZone])
    if (!known.known) return null
  }
  const bounds = await tx.queryOne<{ from_day: string; to_day: string; start_at: Date }>(
    `SELECT to_char(s.first_day, 'YYYY-MM-DD') AS from_day, to_char(t.today, 'YYYY-MM-DD') AS to_day,
            (s.first_day::timestamp AT TIME ZONE $1) AS start_at
       FROM (SELECT (now() AT TIME ZONE $1)::date AS today) t
      CROSS JOIN LATERAL (SELECT t.today - ($2::int - 1) AS first_day) s`,
    [timeZone, days],
  )
  return { range: { from: bounds.from_day, to: bounds.to_day, days, timeZone }, startAt: bounds.start_at }
}

/** 페이지 분석(⑦) — 날마다 총 · 고유 · 기간의 합 · 조회자 · 만든 · 고친 사람 · 내 기록 상태. 한 스냅샷에서 읽는다. */
export async function readPageAnalytics(ctx: SessionContext, pageId: string, options: AnalyticsOptions): Promise<AnalyticsResult> {
  if (!isAnalyticsOptions(options)) return { ok: false, reason: 'invalid_range' }
  return withReadTransaction(async (tx): Promise<AnalyticsResult> => {
    const refused = await readerGateIn(tx, ctx, pageId)
    if (refused !== null) return { ok: false, reason: refused }
    const { timeZone } = options
    const window = await analyticsRangeIn(tx, options)
    if (window === null) return { ok: false, reason: 'invalid_range' }
    const { range } = window
    const bounds = { from_day: range.from, to_day: range.to, start_at: window.startAt }

    const page = await tx.queryOne<{
      created_at: Date
      last_edited_at: Date
      created_via_api: boolean
      last_edited_via_api: boolean
      c_id: string | null
      c_name: string | null
      c_avatar: string | null
      e_id: string | null
      e_name: string | null
      e_avatar: string | null
    }>(
      `SELECT b.created_at, b.last_edited_at, b.created_via_api, b.last_edited_via_api,
              c.id AS c_id, c.name AS c_name, c.avatar_url AS c_avatar,
              e.id AS e_id, e.name AS e_name, e.avatar_url AS e_avatar
         FROM block b
         LEFT JOIN "user" c ON c.id = b.created_by
         LEFT JOIN "user" e ON e.id = b.last_edited_by
        WHERE b.id = $1`,
      [pageId],
    )
    // 사람마다 그 사람이 든 마지막 버전 하나(DISTINCT ON) — 그 버전에서 API 로 고쳤는가가 "API 로" 표지다(AC-4)
    const editors = await tx.query<PersonRow & { last_edited_at: Date; via_api: boolean }>(
      `SELECT x.user_id, x.name, x.avatar_url, x.last_edited_at, x.via_api
         FROM (
           SELECT DISTINCT ON (e.id) e.id AS user_id, u.name, u.avatar_url, v.created_at AS last_edited_at,
                  (e.id = ANY (v.api_editor_ids)) AS via_api
             FROM page_version v
            CROSS JOIN LATERAL unnest(v.editor_ids) AS e(id)
             JOIN "user" u ON u.id = e.id
            WHERE v.page_id = $1 AND v.created_at >= $2 AND v.expires_at > now()
            ORDER BY e.id, v.created_at DESC, v.through_seq DESC
         ) x
        ORDER BY x.last_edited_at DESC, x.user_id
        LIMIT $3`,
      [pageId, bounds.start_at, ANALYTICS_LIST_LIMIT],
    )
    const mine = await historyStateIn(tx, ctx, pageId)
    const stamp = (id: string | null, name: string | null, avatar: string | null, at: Date, viaApi: boolean): AnalyticsStamp => ({
      by: id === null ? null : personOf({ user_id: id, name: name ?? '', avatar_url: avatar }),
      at: at.toISOString(),
      viaApi: viaApi === true,
    })
    const base = {
      range,
      created: stamp(page.c_id, page.c_name, page.c_avatar, page.created_at, page.created_via_api),
      lastEdited: stamp(page.e_id, page.e_name, page.e_avatar, page.last_edited_at, page.last_edited_via_api),
      editors: editors.map((row) => ({ ...personOf(row), lastEditedAt: row.last_edited_at.toISOString(), viaApi: row.via_api === true })),
      mine,
    }

    // 워크스페이스가 껐으면 조회는 비운다 — "Save and display"(④ · 행은 남아 다시 켜면 돌아온다)
    const enabled = (await tx.queryOne<{ enabled: boolean }>(`SELECT analytics_enabled AS enabled FROM workspace WHERE id = $1`, [ctx.workspaceId])).enabled
    if (!enabled) return { ok: true, value: { enabled: false, days: [], total: 0, unique: 0, anonymous: 0, viewers: [], ...base } }

    const dayRows = await tx.query<{ day: string; total: number; uniq: number }>(
      `SELECT to_char(g.day, 'YYYY-MM-DD') AS day, count(v.who)::int AS total, count(DISTINCT v.who)::int AS uniq
         FROM generate_series($2::date::timestamp, $3::date::timestamp, interval '1 day') AS g(day)
         LEFT JOIN (
           SELECT (pv.viewed_at AT TIME ZONE $4)::date AS day, coalesce(pv.user_id::text, pv.visitor_hash) AS who
             FROM page_view pv
            WHERE pv.page_id = $1 AND pv.viewed_at >= $5
         ) v ON v.day = g.day::date
        GROUP BY g.day
        ORDER BY g.day`,
      [pageId, bounds.from_day, bounds.to_day, timeZone, bounds.start_at],
    )
    // 익명 방문자는 수로만(VA-2) — 서로 다른 해시의 수 · 한 명씩 세우지 않는다(아래 조회자 목록은 사람만)
    const sums = await tx.queryOne<{ total: number; uniq: number; anon: number }>(
      `SELECT count(*)::int AS total, count(DISTINCT coalesce(user_id::text, visitor_hash))::int AS uniq,
              count(DISTINCT visitor_hash)::int AS anon
         FROM page_view
        WHERE page_id = $1 AND viewed_at >= $2`,
      [pageId, bounds.start_at],
    )
    const viewers = await tx.query<PersonRow & { last_viewed_at: Date; views: number }>(
      `SELECT pv.user_id, u.name, u.avatar_url, max(pv.viewed_at) AS last_viewed_at, count(*)::int AS views
         FROM page_view pv
         JOIN "user" u ON u.id = pv.user_id
        WHERE pv.page_id = $1 AND pv.viewed_at >= $2 AND pv.user_id IS NOT NULL
        GROUP BY pv.user_id, u.name, u.avatar_url
        ORDER BY last_viewed_at DESC, pv.user_id
        LIMIT $3`,
      [pageId, bounds.start_at, ANALYTICS_LIST_LIMIT],
    )
    return {
      ok: true,
      value: {
        enabled: true,
        days: dayRows.map((row) => ({ day: row.day, total: row.total, unique: row.uniq })),
        total: sums.total,
        unique: sums.uniq,
        anonymous: sums.anon,
        viewers: viewers.map((row) => ({ ...personOf(row), lastViewedAt: row.last_viewed_at.toISOString(), views: row.views })),
        ...base,
      },
    }
  })
}

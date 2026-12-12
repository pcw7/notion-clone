/**
 * 워크스페이스 분석 — 멤버 탭의 읽기 (61번 트랙 조회 분석 VA-3 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-3] — 노션 도움말 workspace-analytics(Settings → Analytics · Enterprise · Members 탭:
 *       지난 90일의 활동한 멤버 그래프 · 멤버마다 페이지 조회 · 페이지 편집 · 마지막 활동 · 조회 기록을 끈 멤버의 표지 · 가장 활발한 편집자 · CSV)
 *
 *   · 누가 — 멤버 탭은 워크스페이스 **소유자**의 로그인 세션만(노션은 소유자 · 분석 권한이 있는 관리자 — 우리에게 그 관리자 역할은 없다).
 *     API 토큰 · 위임은 거부한다(감사 로그 · 다른 소유자 설정과 같다 — `isLoginSession`). 소유자가 아니면 `forbidden`. 콘텐츠 탭([VA-4] —
 *     `workspace-content.ts`)은 게스트가 아닌 멤버에게도 연다(볼 수 있는 페이지만) — 탭마다의 판정은 `workspaceAnalyticsTabs` 하나다.
 *   · 요금제 — `analytics.workspace`(Enterprise 만 · 정본 목록의 `workspace_analytics`). 아니면 `plan_required` — 수집은 요금제와
 *     상관없이 쌓인다(올리면 지난 기록을 본다 · 보존 365일).
 *   · 수집이 꺼졌으면(`workspace.analytics_enabled = false`) **아무 수도 주지 않는다** — `enabled: false` 와 빈 목록(VA-0 ④ 의 "Save and
 *     display" · 페이지 분석과 같다). 행은 남아 다시 켜면 돌아온다.
 *   · 멤버 = 지금 이 워크스페이스의 멤버(게스트 · 초대만 받은 사람 · 나간 사람은 빠진다 — 그들의 행은 남는다). 그래프도 같은 사람들만 센다.
 *   · 활동한 날 = 그날 페이지를 하나라도 새로 열었거나(조회 — `page_view`) 고쳤다(편집 — `page_edit`). 조회는 게이트(조회 기록의 옵트아웃)를
 *     지난 것뿐이므로, 조회 기록을 끈 멤버는 편집으로만 활동이 잡힌다(그래서 표지가 선다).
 *   · 페이지 조회 · 페이지 편집은 기간 안의 수 · 마지막 활동은 남은 기록 전체에서(기간 밖이어도 그때를 보인다).
 *   · 볼 수 없는 페이지의 수 — 멤버 탭은 페이지를 보이지 않고 사람마다의 합만 보인다(소유자만 본다). 페이지마다의 목록(콘텐츠 탭)은 권한으로
 *     거른다(VA-4).
 */

import { hasAdminCap, isLoginSession, type SessionContext } from '../auth/session-context.ts'
import { entitlement } from '../billing/entitlement.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { isMemberRole } from '../workspace/member-rules.ts'
import { analyticsRangeIn, isAnalyticsOptions, type AnalyticsOptions, type AnalyticsRange } from './page-view.ts'

/** 처음 기간 — 노션의 멤버 그래프(지난 90일)와 같다. 화면은 30 · 90일 · 1년을 고른다. */
export const WORKSPACE_ANALYTICS_DEFAULT_DAYS = 90

/** 워크스페이스 분석의 탭 — 화면의 차례이기도 하다(노션의 Members → Content → AI → Search · [VA-5] 가 AI · 검색을 더했다). */
export const WORKSPACE_ANALYTICS_TABS = ['members', 'content', 'ai', 'search'] as const
export type WorkspaceAnalyticsTab = (typeof WORKSPACE_ANALYTICS_TABS)[number]

/**
 * 이 사람이 열 수 있는 탭 — **로그인 세션만**(API 토큰 · 위임은 하나도 없다). 멤버 · AI · 검색 탭은 소유자(VA-3 · [VA-5] — 사람마다의 합 ·
 * 워크스페이스 전체의 검색어는 페이지 권한으로 거를 수 없다) · 콘텐츠 탭은 멤버급 넷(`isMemberRole` — 소유자 · 멤버 관리자 · 멤버 · 제한된
 * 멤버 · [VA-4] — 볼 수 있는 페이지만 서므로 넓힐 수 있다). **게스트는 없다** — 노션의 "소유자가 아닌 멤버" 이고 게스트는 워크스페이스의
 * 멤버가 아니다(공유받은 페이지의 손님). 역할 이름으로 묻는다(레벨을 견주지 않는다). 설정의 패널이 서는지 · 어느 탭이 서는지 · 읽기의 문이
 * 모두 이 함수다.
 */
export function workspaceAnalyticsTabs(ctx: SessionContext): WorkspaceAnalyticsTab[] {
  if (!isLoginSession(ctx) || !isMemberRole(ctx.role)) return []
  // owner ∨ 관리 역할의 `analytics.read`(AR-1)는 모든 탭 · 그 밖의 멤버급은 콘텐츠 탭 하나
  return hasAdminCap(ctx, 'analytics.read') ? [...WORKSPACE_ANALYTICS_TABS] : ['content']
}

/** 이 탭을 열 수 있는가(기본은 멤버 탭 — VA-3 의 판정 그대로). */
export function canReadWorkspaceAnalytics(ctx: SessionContext, tab: WorkspaceAnalyticsTab = 'members'): boolean {
  return workspaceAnalyticsTabs(ctx).includes(tab)
}

/** 설정 → 분석 절이 서는가 — 탭이 하나라도 있다([VA-4] — 소유자가 아닌 멤버에게는 콘텐츠 탭 하나). */
export function canOpenWorkspaceAnalytics(ctx: SessionContext): boolean {
  return workspaceAnalyticsTabs(ctx).length > 0
}

export type WorkspaceAnalyticsGate = 'forbidden' | 'plan_required'

/** 읽기의 문 — 그 탭의 사람 · 요금제. 둘 다 지나면 null. */
export async function workspaceAnalyticsGate(
  ctx: SessionContext,
  tab: WorkspaceAnalyticsTab,
  db?: Pick<Tx, 'query'>,
): Promise<WorkspaceAnalyticsGate | null> {
  if (!canReadWorkspaceAnalytics(ctx, tab)) return 'forbidden'
  if (!(await entitlement(ctx.workspaceId, 'analytics.workspace', db))) return 'plan_required'
  return null
}

/** 멤버 한 줄 — 기간 안의 페이지 조회 · 페이지 편집 · 마지막 활동(남은 기록 전체) · 계정에서 조회 기록을 껐는가. */
export type MemberActivity = {
  readonly userId: string
  readonly name: string
  readonly email: string | null
  readonly avatarUrl: string | null
  readonly role: string
  readonly views: number
  readonly edits: number
  readonly lastActiveAt: string | null
  /** 계정에서 조회 기록을 껐다(AC-5 · `"user".analytics_opt_out`) — 화면이 눈 표지를 세운다(노션의 strikethrough eye). */
  readonly viewHistoryOff: boolean
}

/** 날마다 활동한 멤버의 수(0 인 날도 있다). */
export type ActiveDay = { readonly day: string; readonly active: number }

export type WorkspaceMembersAnalytics = {
  /** 워크스페이스가 조회 분석을 켰는가 — 껐으면 수가 하나도 없다. */
  readonly enabled: boolean
  readonly range: AnalyticsRange
  readonly days: readonly ActiveDay[]
  /** 기간 안에 한 번이라도 활동한 멤버. */
  readonly activeMembers: number
  /** 기간 안의 멤버들의 페이지 조회 · 편집의 합. */
  readonly views: number
  readonly edits: number
  /** 지금의 멤버 모두 — 페이지 조회가 많은 차례(같으면 편집 · 마지막 활동 · 이름). CSV 도 이 차례다. */
  readonly members: readonly MemberActivity[]
}

export type WorkspaceAnalyticsFailure = WorkspaceAnalyticsGate | 'invalid_range'
export type WorkspaceMembersResult =
  | { readonly ok: true; readonly value: WorkspaceMembersAnalytics }
  | { readonly ok: false; readonly reason: WorkspaceAnalyticsFailure }

type MemberRow = {
  user_id: string
  name: string
  email: string | null
  avatar_url: string | null
  role: string
  analytics_opt_out: boolean
  views: number
  edits: number
  last_active: Date | null
}

/** 멤버 탭(③) — 날마다 활동한 멤버 · 기간의 합 · 멤버마다의 수. 한 스냅샷에서 읽는다. */
export async function readWorkspaceMembers(ctx: SessionContext, options: AnalyticsOptions): Promise<WorkspaceMembersResult> {
  if (!isAnalyticsOptions(options)) return { ok: false, reason: 'invalid_range' }
  return withReadTransaction(async (tx): Promise<WorkspaceMembersResult> => {
    const refused = await workspaceAnalyticsGate(ctx, 'members', tx)
    if (refused !== null) return { ok: false, reason: refused }
    const window = await analyticsRangeIn(tx, options)
    if (window === null) return { ok: false, reason: 'invalid_range' }
    const { range, startAt } = window

    // 껐으면 아무 수도 주지 않는다 — "Save and display"(VA-0 ④ · 행은 남아 다시 켜면 돌아온다)
    const enabled = (await tx.queryOne<{ enabled: boolean }>(`SELECT analytics_enabled AS enabled FROM workspace WHERE id = $1`, [ctx.workspaceId])).enabled
    if (!enabled) return { ok: true, value: { enabled: false, range, days: [], activeMembers: 0, views: 0, edits: 0, members: [] } }

    const rows = await tx.query<MemberRow>(
      `WITH m AS (
         SELECT wm.user_id, wm.role, u.name, u.avatar_url, u.analytics_opt_out, ue.email::text AS email
           FROM workspace_member wm
           JOIN "user" u ON u.id = wm.user_id
           LEFT JOIN user_email ue ON ue.id = u.primary_email_id
          WHERE wm.workspace_id = $1 AND wm.role <> 'guest' AND wm.status IN ('active', 'suspended')
       ), v AS (
         SELECT user_id, count(*) FILTER (WHERE viewed_at >= $2)::int AS n, max(viewed_at) AS last
           FROM page_view
          WHERE workspace_id = $1 AND user_id IS NOT NULL
          GROUP BY user_id
       ), e AS (
         SELECT user_id, count(*) FILTER (WHERE edited_at >= $2)::int AS n, max(edited_at) AS last
           FROM page_edit
          WHERE workspace_id = $1
          GROUP BY user_id
       )
       SELECT m.user_id, m.name, m.email, m.avatar_url, m.role, m.analytics_opt_out,
              coalesce(v.n, 0) AS views, coalesce(e.n, 0) AS edits, GREATEST(v.last, e.last) AS last_active
         FROM m
         LEFT JOIN v ON v.user_id = m.user_id
         LEFT JOIN e ON e.user_id = m.user_id
        ORDER BY views DESC, edits DESC, last_active DESC NULLS LAST, m.name, m.user_id`,
      [ctx.workspaceId, startAt],
    )
    const memberIds = rows.map((row) => row.user_id)
    const dayRows = await tx.query<{ day: string; active: number }>(
      `SELECT to_char(g.day, 'YYYY-MM-DD') AS day, count(DISTINCT a.user_id)::int AS active
         FROM generate_series($3::date::timestamp, $4::date::timestamp, interval '1 day') AS g(day)
         LEFT JOIN (
           SELECT (pv.viewed_at AT TIME ZONE $5)::date AS day, pv.user_id
             FROM page_view pv
            WHERE pv.workspace_id = $1 AND pv.viewed_at >= $2 AND pv.user_id = ANY($6::uuid[])
           UNION ALL
           SELECT (pe.edited_at AT TIME ZONE $5)::date AS day, pe.user_id
             FROM page_edit pe
            WHERE pe.workspace_id = $1 AND pe.edited_at >= $2 AND pe.user_id = ANY($6::uuid[])
         ) a ON a.day = g.day::date
        GROUP BY g.day
        ORDER BY g.day`,
      [ctx.workspaceId, startAt, range.from, range.to, range.timeZone, memberIds],
    )

    const members = rows.map(
      (row): MemberActivity => ({
        userId: row.user_id,
        name: row.name,
        email: row.email,
        avatarUrl: row.avatar_url,
        role: row.role,
        views: row.views,
        edits: row.edits,
        lastActiveAt: row.last_active === null ? null : row.last_active.toISOString(),
        viewHistoryOff: row.analytics_opt_out === true,
      }),
    )
    return {
      ok: true,
      value: {
        enabled: true,
        range,
        days: dayRows.map((row) => ({ day: row.day, active: row.active })),
        activeMembers: members.filter((m) => m.views > 0 || m.edits > 0).length,
        views: members.reduce((sum, m) => sum + m.views, 0),
        edits: members.reduce((sum, m) => sum + m.edits, 0),
        members,
      },
    }
  })
}

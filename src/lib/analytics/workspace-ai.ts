/**
 * 워크스페이스 분석 — AI 탭의 읽기 (61번 트랙 조회 분석 VA-5 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ④ · §3.10 [보강 AI-1] ⑫(같은 원장) · 노션 도움말 workspace-analytics(AI 탭 —
 *       Active AI members · AI actions · AI actions per user)
 *
 *   · 원천은 AI 원장(`ai_usage`) 하나 — 새 기록을 두지 않는다. **AI 작업 하나 = 실패하지 않은 원장 한 줄**(응답 하나 — 질문 · 편집 · 번역 ·
 *     블록 · 채팅의 한 턴). 셈(F-10-12 하드 캡)과 AI 설정의 사용량(AI-7)이 세는 것과 같다 — 끝나지 않은 예약 · 멈춘 응답은 든다(몫에서
 *     빠졌다) · 실패는 빠진다(몫에 들지 않는다).
 *   · AI 를 쓴 멤버 = 기간 안에 작업이 하나라도 있는 사람(지금 멤버가 아니어도 — 원장은 그때 그 워크스페이스의 사람이었다고 FK 가 말한다 ·
 *     일어난 일이다). 날마다 = 그날 작업이 있는 서로 다른 사람.
 *   · 누가 — 소유자의 로그인 세션 · Enterprise(`workspaceAnalyticsTabs` 의 `ai`).
 *   · **조회 분석의 수집 스위치는 이 탭을 비우지 않는다** — 스위치는 "페이지 조회 분석을 남기고 보인다"(노션의 이름)이고 원장은 요금의
 *     셈이다(끌 수 없다). 같은 소유자가 AI 설정의 사용량(AI-7)에서 같은 수를 늘 본다 — 여기서 숨겨도 숨는 것이 없다.
 *   · 노션의 에이전트 · 커넥터 · 회의록 거르기는 없다(그 기능이 없다) · "AI 응답에 나온 페이지 상위 100" 은 없다(응답이 든 페이지를
 *     원장이 남기지 않는다 — 원장의 `page_id` 는 물은 자리다).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction } from '../db/tx.ts'
import { analyticsRangeIn, isAnalyticsOptions, type AnalyticsOptions, type AnalyticsRange } from './page-view.ts'
import { workspaceAnalyticsGate, type WorkspaceAnalyticsFailure } from './workspace-analytics.ts'

/** AI 를 쓴 사람 한 줄 — 기간 안의 작업 · 마지막으로 쓴 때. */
export type AiMemberActions = {
  readonly userId: string
  readonly name: string
  readonly email: string | null
  readonly avatarUrl: string | null
  readonly actions: number
  readonly lastUsedAt: string
}

/** 날마다 — AI 를 쓴 서로 다른 사람 · 작업(0 인 날도 있다). */
export type AiDay = { readonly day: string; readonly active: number; readonly actions: number }

export type WorkspaceAiAnalytics = {
  readonly range: AnalyticsRange
  readonly days: readonly AiDay[]
  /** 기간 안에 AI 를 쓴 서로 다른 사람. */
  readonly activeMembers: number
  /** 기간 안의 AI 작업. */
  readonly actions: number
  /** 작업이 많은 차례(같으면 최근에 쓴 · 이름). */
  readonly members: readonly AiMemberActions[]
}

export type WorkspaceAiResult =
  | { readonly ok: true; readonly value: WorkspaceAiAnalytics }
  | { readonly ok: false; readonly reason: WorkspaceAnalyticsFailure }

/** AI 탭 — 날마다 AI 를 쓴 사람 · 기간의 합 · 사람마다의 작업. 한 스냅샷에서 읽는다. */
export async function readWorkspaceAi(ctx: SessionContext, options: AnalyticsOptions): Promise<WorkspaceAiResult> {
  if (!isAnalyticsOptions(options)) return { ok: false, reason: 'invalid_range' }
  return withReadTransaction(async (tx): Promise<WorkspaceAiResult> => {
    const refused = await workspaceAnalyticsGate(ctx, 'ai', tx)
    if (refused !== null) return { ok: false, reason: refused }
    const window = await analyticsRangeIn(tx, options)
    if (window === null) return { ok: false, reason: 'invalid_range' }
    const { range, startAt } = window

    const rows = await tx.query<{ user_id: string; name: string; email: string | null; avatar_url: string | null; actions: number; last_used: Date }>(
      `SELECT a.user_id, u.name, ue.email::text AS email, u.avatar_url, count(*)::int AS actions, max(a.created_at) AS last_used
         FROM ai_usage a
         JOIN "user" u ON u.id = a.user_id
         LEFT JOIN user_email ue ON ue.id = u.primary_email_id
        WHERE a.workspace_id = $1 AND a.created_at >= $2 AND a.status <> 'failed'
        GROUP BY a.user_id, u.name, ue.email, u.avatar_url
        ORDER BY actions DESC, last_used DESC, u.name, a.user_id`,
      [ctx.workspaceId, startAt],
    )
    const dayRows = await tx.query<AiDay>(
      `SELECT to_char(g.day, 'YYYY-MM-DD') AS day, count(DISTINCT a.user_id)::int AS active, count(a.user_id)::int AS actions
         FROM generate_series($3::date::timestamp, $4::date::timestamp, interval '1 day') AS g(day)
         LEFT JOIN ai_usage a
           ON a.workspace_id = $1 AND a.created_at >= $2 AND a.status <> 'failed' AND (a.created_at AT TIME ZONE $5)::date = g.day::date
        GROUP BY g.day
        ORDER BY g.day`,
      [ctx.workspaceId, startAt, range.from, range.to, range.timeZone],
    )
    const members = rows.map(
      (row): AiMemberActions => ({
        userId: row.user_id,
        name: row.name,
        email: row.email,
        avatarUrl: row.avatar_url,
        actions: row.actions,
        lastUsedAt: row.last_used.toISOString(),
      }),
    )
    return {
      ok: true,
      value: {
        range,
        days: dayRows.map((d) => ({ day: d.day, active: d.active, actions: d.actions })),
        activeMembers: members.length,
        actions: members.reduce((sum, m) => sum + m.actions, 0),
        members,
      },
    }
  })
}

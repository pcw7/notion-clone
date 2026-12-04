/**
 * 내 토큰의 최근 MCP 호출 — 설정 화면이 읽는다 (MC-3 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-3] · §3.10 `mcp_tool_call`
 *
 * **자기 토큰의 기록만** 본다 — 토큰은 (워크스페이스 · 사용자)로 한 번 더 묶어 묻는다(남의 토큰 id 는 `not_found` — 있는지 말하지 않는다). 다른 사람 · 관리자
 * 보기는 범위 밖이다(조직 콘솔은 영구 제외 F-09-20).
 *
 * **세션에 매인 명령**이다 — 토큰 · 위임 컨텍스트는 `forbidden`(토큰 관리와 같다 · [보강 API-1] ②). 그래서 에이전트가 자기 기록을 지우려 읽어 가지 못한다.
 *
 * **대상의 제목은 지금 볼 수 있을 때만** 싣는다 — 기록은 호출 때의 id 만 갖고 있다(제목 · 인자는 남기지 않는다). 지금 이 사람의 읽기 범위에 있는 살아 있는
 * 페이지 · 데이터베이스면 제목, 범위 밖이면 "볼 수 없는 페이지", 휴지통 · 지워진 것은 "지운 페이지". 범위 밖인 것은 지웠는지조차 말하지 않는다
 * (기록이 권한을 새게 하지 않는다 — 블록 행이 아예 없는 것만 "지운" 으로 읽는다).
 */

import { isLoginSession, type SessionContext } from '../auth/session-context.ts'
import { plainTitleOf } from '../block/page.ts'
import { withReadTransaction } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { readableScopes } from '../permissions/effective.ts'
import { MCP_CALL_HISTORY_LIMIT, type McpCallEntry, type McpCallState, type McpTargetState } from './call-history-format.ts'

export type McpCallHistoryResult = { readonly ok: true; readonly value: McpCallEntry[] } | { readonly ok: false; readonly reason: 'forbidden' | 'not_found' }

type CallRow = { id: string; created_at: Date; tool: string; target_id: string | null; status: string; duration_ms: number }
type TargetRow = { id: string; lifecycle: string; perm_scope_id: string; properties: { title?: unknown } | null }

export async function listMyMcpCalls(ctx: SessionContext, tokenId: string): Promise<McpCallHistoryResult> {
  if (!isLoginSession(ctx)) return { ok: false, reason: 'forbidden' }
  if (!isUuid(tokenId)) return { ok: false, reason: 'not_found' }

  return withReadTransaction(async (tx) => {
    // 내 토큰(이 워크스페이스 · 이 사람의 것 · 폐기하지 않은 것)만
    const own = await tx.queryMaybe<{ id: string }>(`SELECT id FROM api_token WHERE id = $1 AND workspace_id = $2 AND user_id = $3 AND revoked_at IS NULL`, [
      tokenId,
      ctx.workspaceId,
      ctx.userId,
    ])
    if (own === null) return { ok: false, reason: 'not_found' } as const

    const calls = await tx.query<CallRow>(
      `SELECT id, created_at, tool, target_id, status, duration_ms FROM mcp_tool_call
        WHERE api_token_id = $1 AND workspace_id = $2 AND user_id = $3
        ORDER BY created_at DESC, id DESC LIMIT $4`,
      [tokenId, ctx.workspaceId, ctx.userId, MCP_CALL_HISTORY_LIMIT],
    )

    const targetIds = [...new Set(calls.flatMap((c) => (c.target_id === null ? [] : [c.target_id])))]
    const targets = new Map<string, TargetRow>()
    let scopes = new Set<string>()
    if (targetIds.length > 0) {
      const rows = await tx.query<TargetRow>(
        `SELECT id, lifecycle::text AS lifecycle, perm_scope_id, properties FROM block WHERE id = ANY($1::uuid[]) AND workspace_id = $2`,
        [targetIds, ctx.workspaceId],
      )
      for (const r of rows) targets.set(r.id, r)
      scopes = new Set(await readableScopes(tx, ctx))
    }

    const value = calls.map((c): McpCallEntry => {
      let state: McpTargetState = 'none'
      let title: string | null = null
      if (c.target_id !== null) {
        const target = targets.get(c.target_id)
        if (target === undefined) state = 'deleted'
        else if (!scopes.has(target.perm_scope_id)) state = 'hidden'
        else if (target.lifecycle !== 'live') state = 'deleted'
        else {
          state = 'visible'
          title = plainTitleOf(target.properties).trim()
        }
      }
      return { id: c.id, at: c.created_at.toISOString(), tool: c.tool, status: c.status as McpCallState, durationMs: c.duration_ms, targetState: state, targetTitle: title }
    })
    return { ok: true, value } as const
  })
}

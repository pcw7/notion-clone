/**
 * MCP 도구 호출 기록 (MC-1 · F-09-19 *"선택이 아니라 필수"*)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-1] ⑥ · §3.10 `mcp_tool_call` · 마이그레이션 0177
 *
 * **인자 원문 · 검색어 · 결과를 남기지 않는다** — 인자의 HMAC-SHA256(`argsDigest` — 키는 `AUTH_SECRET` 에서 유도)과 도구 이름 · 상태 · 걸린 시간 · (있으면) 대상 id 뿐이다.
 * 기록 실패는 응답을 막지 않는다 — 삼키고 한 줄 로그(토큰 · 인자는 찍지 않는다).
 */

import { createHmac, hkdfSync } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { query } from '../db/pool.ts'

export type McpCallStatus = 'ok' | 'error' | 'denied' | 'rate_limited'

/** 열쇠 순서를 고정한 JSON — 같은 인자는 같은 글이 된다. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const o = value as Record<string, unknown>
    return `{${Object.keys(o)
      .sort()
      .filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

let cachedKey: { readonly secret: string; readonly key: Buffer } | null = null

/** digest 의 키 — `AUTH_SECRET` 에서 유도한다(다른 용도의 키와 섞이지 않게 info 가 다르다). 없으면 던진다(기록이 빠진다 — 닫힌 쪽). */
function digestKey(): Buffer {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET 이 없다 — 인자의 digest 를 만들 수 없다')
  if (cachedKey?.secret !== secret) {
    cachedKey = { secret, key: Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'notion-clone/mcp-args/v1', 32)) }
  }
  return cachedKey.key
}

/**
 * 워크스페이스 + 도구 이름 + 인자(열쇠 순서 무관)의 HMAC-SHA256 hex. 원문은 어디에도 남기지 않는다. 키가 서버 비밀이라 짧은 검색어를 sha256 으로
 * 사전 대입해 되돌릴 수 없다(저장소만 새도 못 푼다).
 */
export function argsDigest(workspaceId: string, tool: string, args: unknown): string {
  return createHmac('sha256', digestKey()).update(`${workspaceId}\n${tool}\n${stable(args ?? {})}`, 'utf8').digest('hex')
}

export type McpCallRecord = {
  readonly tool: string
  readonly targetId: string | null
  readonly status: McpCallStatus
  /** 도구 인자 — 기록 안에서 digest 로만 남는다. */
  readonly args: unknown
  readonly durationMs: number
}

/** 한 줄을 남긴다. 실패해도 던지지 않는다. 토큰 id 는 컨텍스트의 `apiToken` 에서 온다(토큰이 아닌 컨텍스트면 남기지 않는다). */
export async function recordMcpCall(ctx: SessionContext, record: McpCallRecord): Promise<void> {
  const tokenId = ctx.apiToken?.tokenId
  if (tokenId === undefined) return
  try {
    await query(
      `INSERT INTO mcp_tool_call (workspace_id, user_id, api_token_id, tool, target_id, status, args_digest, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [ctx.workspaceId, ctx.userId, tokenId, record.tool, record.targetId, record.status, argsDigest(ctx.workspaceId, record.tool, record.args), Math.max(0, Math.round(record.durationMs))],
    )
  } catch (e) {
    console.error(`[mcp] 호출 기록을 남기지 못했다 — ${(e as Error).message.split('\n')[0]}`)
  }
}

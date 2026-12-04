/**
 * 내 MCP 호출 기록 — 화면에 쓰는 모양과 글 (MC-3 · F-09-19)
 *
 * **아무것도 import 하지 않는다** — 설정 화면(클라이언트 묶음)이 읽는 모듈이라, DB · `node:*` 를 끌고 들어가지 않게 따로 뒀다(`view-export-types.ts` 와 같은 이유).
 * 읽는 쪽 서버 함수는 `call-history.ts`.
 */

export type McpCallState = 'ok' | 'error' | 'denied' | 'rate_limited'

/** 대상이 지금 어떻게 보이는가 — `none` 은 대상이 없는 호출(검색 등) · `visible` 만 제목을 싣는다. 기록이 권한을 새게 하지 않는다. */
export type McpTargetState = 'none' | 'visible' | 'hidden' | 'deleted'

export type McpCallEntry = {
  readonly id: string
  /** ISO 문자열. */
  readonly at: string
  readonly tool: string
  readonly status: McpCallState
  readonly durationMs: number
  readonly targetState: McpTargetState
  /** `visible` 일 때만. */
  readonly targetTitle: string | null
}

export const MCP_CALL_HISTORY_LIMIT = 50

export const MCP_HIDDEN_TARGET = '볼 수 없는 페이지'
export const MCP_DELETED_TARGET = '지운 페이지'
export const MCP_NO_TARGET = '—'

const STATUS_LABEL: Readonly<Record<McpCallState, string>> = {
  ok: '성공',
  error: '오류',
  denied: '거부됨',
  rate_limited: '한도 초과',
}

export function mcpStatusLabel(status: string): string {
  return (STATUS_LABEL as Record<string, string>)[status] ?? status
}

/** 대상 칸의 글 — 제목은 지금 볼 수 있을 때만. */
export function mcpTargetText(entry: Pick<McpCallEntry, 'targetState' | 'targetTitle'>): string {
  switch (entry.targetState) {
    case 'visible':
      return entry.targetTitle !== null && entry.targetTitle.trim() !== '' ? entry.targetTitle : '제목 없음'
    case 'hidden':
      return MCP_HIDDEN_TARGET
    case 'deleted':
      return MCP_DELETED_TARGET
    default:
      return MCP_NO_TARGET
  }
}

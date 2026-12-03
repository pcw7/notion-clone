/**
 * POST /mcp — MCP 서버: 외부 AI 에이전트(Claude · Cursor 같은 MCP 클라이언트)가 개인 API 토큰으로 워크스페이스를 찾고 읽는다 (MC-1 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-1]. 문 · 프로토콜 · 도구는 `lib/mcp/` — 여기에 베끼지 않는다.
 * Streamable HTTP 의 JSON 응답만 쓴다. `GET` · `DELETE` 는 405 + `Allow: POST`(SSE 흐름도 세션도 없다).
 */

import { handleMcpPost, mcpMethodNotAllowed } from '@/lib/mcp/server'

export const POST = (request: Request): Promise<Response> => handleMcpPost(request)
export const GET = (): Response => mcpMethodNotAllowed()
export const DELETE = (): Response => mcpMethodNotAllowed()

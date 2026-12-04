/**
 * MCP 서버 — `POST /mcp` 의 문 (MC-1 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-1] ① ② ③ ⑤ ⑥ · 프로토콜의 세부는 `protocol.ts` 의 머리
 *
 * `/v1` 의 문(`lib/api/v1.ts`)과 같은 차례다 — 같은 부품(`api-door.ts`)을 쓴다:
 *   1. `Origin` 이 있으면 우리 출처여야 한다(명세: DNS rebinding 방어 — 아니면 403). 브라우저의 다른 사이트는 못 부른다 · CORS 머리도 없다.
 *   2. `Authorization: Bearer ntn_…`(개인 토큰) — 없거나 틀리거나 게이트가 막았으면 **HTTP 401** + `WWW-Authenticate: Bearer`(JSON-RPC 오류가 아니다 ·
 *      OAuth 를 열지 않으므로 `resource_metadata` 는 싣지 않는다). 쿠키는 보지 않는다.
 *   3. 본문 — `/v1` 과 같은 상한(500KB) · JSON 이 아니면 400 `-32700`.
 *   4. 판 협상 → 요청 제한(토큰마다 분당 180 · `search` 는 따로 분당 30) → 메서드 처리.
 *   5. 처리는 토큰 범위(`asActorOf` · `actor_kind = 'api_token'`) 안에서 돈다.
 *   5b. 능력(MC-4) — `tools/list` 는 토큰이 쓸 수 있는 도구만 · `tools/call` 은 능력이 모자라면 `isError` + 호출 기록 `denied`(`tool-capabilities.ts`).
 *   6. `tools/call` 은 끝나면 호출 기록(`call-log.ts`)을 남긴다 — 실패해도 응답은 간다.
 *
 * JSON 응답만 쓴다(SSE 스트림을 열지 않는다 — 도구가 오래 걸리지 않는다). 세션을 두지 않는다(`Mcp-Session-Id` 를 내주지 않는다).
 */

import { asActorOf } from '../db/actor.ts'
import { bearerApiToken, consumeTokenRate, readCappedBody, resolveApiTokenContext } from '../api/api-door.ts'
import { API_MAX_BODY_BYTES } from '../api/v1-protocol.ts'
import type { SessionContext } from '../auth/session-context.ts'
import type { RateLimitRule } from '../rate-limit.ts'
import { recordMcpCall, type McpCallStatus } from './call-log.ts'
import {
  classifyMessage,
  fetchTargetOf,
  finishResult,
  headerMismatch,
  MCP_INSTRUCTIONS,
  MCP_SERVER_INFO,
  MCP_SUPPORTED_VERSIONS,
  META_SERVER_INFO,
  negotiateEra,
  negotiateInitialize,
  parseJson,
  rpcError,
  rpcResult,
  RPC,
  type Era,
  type RpcId,
} from './protocol.ts'
import { MCP_QUERY_TOOLS, runQueryDataSource } from './query-tool.ts'
import { MCP_SKILL_TOOLS, runSearchSkills } from './skill-tool.ts'
import { capabilityAllows, type TokenCapability } from '../api/token-capabilities.ts'
import { deniedText, fixedToolCapability, toolVisible, updatePageCapabilities } from './tool-capabilities.ts'
import { MCP_TOOLS as READ_TOOLS, parseFetchArgs, runFetch, runSearch, type ToolOutcome } from './tools.ts'
import { MCP_WRITE_TOOLS, parseUpdatePageArgs, runCreateComment, runCreatePages, runUpdatePage } from './write-tools.ts'

/** 도구 목록 — 읽기 둘 · 질의 하나 다음 쓰기 셋(결정적인 순서). */
export const MCP_TOOLS = [...READ_TOOLS, ...MCP_SKILL_TOOLS, ...MCP_QUERY_TOOLS, ...MCP_WRITE_TOOLS] as const
const WRITE_TOOL_NAMES: ReadonlySet<string> = new Set(MCP_WRITE_TOOLS.map((t) => t.name))

export const MCP_RATE_NAMESPACE = 'mcp'
export const MCP_SEARCH_RATE_NAMESPACE = 'mcp-search'
/** 토큰마다 분당 180 요청(노션 MCP 의 사용자당 180) · `search` 는 따로 분당 30 — `/v1` 의 `API_RATE_RULE` 과 다른 이름공간. */
export const MCP_RATE_RULE: RateLimitRule = { limit: 180, windowSeconds: 60 }
export const MCP_SEARCH_RATE_RULE: RateLimitRule = { limit: 30, windowSeconds: 60 }

/** 시험이 상한을 작게 끼운다(라우트는 주지 않는다). */
export type McpOptions = { readonly rate?: RateLimitRule; readonly searchRate?: RateLimitRule; readonly fetchMaxBlocks?: number }

const BASE_HEADERS = { 'cache-control': 'no-store' } as const

type Reply = { readonly status: number; readonly body: unknown | null; readonly headers?: Readonly<Record<string, string>> }

function toResponse(reply: Reply): Response {
  if (reply.body === null) return new Response(null, { status: reply.status, headers: { ...BASE_HEADERS, ...reply.headers } })
  return Response.json(reply.body, { status: reply.status, headers: { ...BASE_HEADERS, ...reply.headers } })
}

/** `GET` · `DELETE` — 이 서버는 SSE 흐름도 세션도 없다(명세: 405). */
export function mcpMethodNotAllowed(): Response {
  return new Response(null, { status: 405, headers: { ...BASE_HEADERS, allow: 'POST' } })
}

const unauthorized = (): Response =>
  Response.json(
    { error: 'unauthorized', message: 'Send a personal API token as "Authorization: Bearer ntn_…". Create one in Settings > My account > API tokens.' },
    { status: 401, headers: { ...BASE_HEADERS, 'www-authenticate': 'Bearer' } },
  )

function toolReply(id: RpcId, era: Era, outcome: ToolOutcome): Reply {
  return {
    status: 200,
    body: rpcResult(id, finishResult(era, { content: [{ type: 'text', text: outcome.text }], isError: outcome.isError })),
  }
}

async function runTool(
  ctx: SessionContext,
  request: Request,
  name: string,
  args: unknown,
  options: McpOptions,
): Promise<ToolOutcome> {
  if (name === 'search' || name === 'search-skills') {
    // 스킬 찾기도 검색이다 — 같은 분당 상한을 나눠 쓴다
    const limit = await consumeTokenRate(ctx, MCP_SEARCH_RATE_NAMESPACE, options.searchRate ?? MCP_SEARCH_RATE_RULE)
    if (!limit.allowed) {
      return {
        text: `Search rate limit reached (${(options.searchRate ?? MCP_SEARCH_RATE_RULE).limit} searches per minute). Wait ${limit.retryAfter} seconds and try again, or use fetch with an id you already have.`,
        isError: true,
        status: 'rate_limited',
        targetId: null,
      }
    }
    return name === 'search' ? runSearch(ctx, args) : runSearchSkills(ctx, args, request)
  }
  if (name === 'query-data-source') return runQueryDataSource(ctx, args, request)
  // 쓰기 — 공개 API 의 쓰기 길 그대로(`write-tools.ts`)
  if (name === 'create-pages') return runCreatePages(ctx, args, request)
  if (name === 'update-page') return runUpdatePage(ctx, args, request)
  if (name === 'create-comment') return runCreateComment(ctx, args, request)
  return runFetch(ctx, args, request, options.fetchMaxBlocks === undefined ? {} : { maxBlocks: options.fetchMaxBlocks })
}

/** 이 토큰의 목록 — 쓸 수 있는 도구만(결정적인 순서는 `MCP_TOOLS` 그대로). */
function visibleTools(ctx: SessionContext) {
  const capabilities = ctx.apiToken?.capabilities ?? []
  return MCP_TOOLS.filter((t) => toolVisible(t.name, capabilities))
}

/**
 * 이 호출에 모자란 능력 — 빈 목록이면 된다. `update-page` 는 인자의 연산별로(한 호출에 필요한 능력을 모두) · `fetch "self"` 는 어느 토큰이든 ·
 * 인자가 틀린 `update-page` 는 아무것도 하지 않고 그 도구가 인자 오류로 답한다(같은 파서). 토큰의 컨텍스트가 아니면 능력이 없다(닫힌 쪽).
 */
function missingCapabilities(ctx: SessionContext, name: string, args: unknown): TokenCapability[] {
  const have = ctx.apiToken?.capabilities ?? []
  let needed: TokenCapability[]
  if (name === 'update-page') {
    const parsed = parseUpdatePageArgs(args)
    needed = parsed.ok ? updatePageCapabilities(parsed) : []
  } else if (name === 'fetch' && isFetchSelf(args)) {
    needed = []
  } else {
    const fixed = fixedToolCapability(name)
    needed = fixed === null ? [] : [fixed]
  }
  return needed.filter((c) => !capabilityAllows(have, c))
}

function isFetchSelf(args: unknown): boolean {
  const parsed = parseFetchArgs(args)
  return parsed.ok && fetchTargetOf(parsed.raw).kind === 'self'
}

type Headers = { readonly version: string | null; readonly method: string | null; readonly name: string | null }

async function handleOne(
  message: unknown,
  ctx: SessionContext,
  request: Request,
  headers: Headers,
  options: McpOptions,
): Promise<Reply> {
  const msg = classifyMessage(message)
  if (msg.kind === 'invalid') return { status: 400, body: rpcError(msg.id, RPC.invalidRequest, 'Invalid Request') }
  if (msg.kind === 'response') {
    // 클라이언트가 보낸 응답 — 앞 판은 받아 둔다(202) · 최신 판은 보내지 않는다(400)
    return headers.version === '2026-07-28'
      ? { status: 400, body: rpcError(null, RPC.invalidRequest, 'Invalid Request: clients must not send responses.') }
      : { status: 202, body: null }
  }
  if (msg.kind === 'notification') return { status: 202, body: null }

  const { id, method, params } = msg
  const negotiated = negotiateEra(headers.version, params)
  if (!negotiated.ok) return { status: negotiated.status, body: rpcError(id, negotiated.code, negotiated.message, negotiated.data) }
  const era = negotiated.era
  if (era.kind === 'modern') {
    const mismatch = headerMismatch({ method: headers.method, name: headers.name }, method, params)
    if (mismatch !== null) return { status: 400, body: rpcError(id, RPC.headerMismatch, mismatch) }
  }

  const toolName = method === 'tools/call' && typeof (params as { name?: unknown } | undefined)?.name === 'string' ? (params as { name: string }).name : null
  const toolArgs = method === 'tools/call' ? ((params as { arguments?: unknown } | undefined)?.arguments ?? {}) : null

  // 요청 제한 — MCP 요청 단위. 넘으면 HTTP 429 + Retry-After(도구 호출이면 기록도 남긴다)
  const limit = await consumeTokenRate(ctx, MCP_RATE_NAMESPACE, options.rate ?? MCP_RATE_RULE)
  if (!limit.allowed) {
    if (toolName !== null && MCP_TOOLS.some((t) => t.name === toolName)) {
      await recordMcpCall(ctx, { tool: toolName, targetId: null, status: 'rate_limited', args: toolArgs, durationMs: 0 })
    }
    return {
      status: 429,
      body: rpcError(id, 429, `Rate limit reached (${(options.rate ?? MCP_RATE_RULE).limit} requests per minute). Wait ${limit.retryAfter} seconds and retry.`),
      headers: { 'retry-after': String(limit.retryAfter) },
    }
  }

  const modern = era.kind === 'modern'
  const notFound = (): Reply => ({ status: modern ? 404 : 200, body: rpcError(id, RPC.methodNotFound, `Method not found: ${method}`) })

  switch (method) {
    case 'initialize': {
      if (modern) return notFound()
      const requested = (params as { protocolVersion?: unknown } | undefined)?.protocolVersion
      return {
        status: 200,
        body: rpcResult(id, {
          protocolVersion: negotiateInitialize(requested),
          capabilities: { tools: { listChanged: false } },
          serverInfo: MCP_SERVER_INFO,
          instructions: MCP_INSTRUCTIONS,
        }),
      }
    }
    case 'ping':
      return modern ? notFound() : { status: 200, body: rpcResult(id, {}) }
    case 'server/discover':
      return {
        status: 200,
        body: rpcResult(id, {
          ...finishResult(era, {}),
          supportedVersions: MCP_SUPPORTED_VERSIONS,
          capabilities: { tools: { listChanged: false } },
          _meta: { [META_SERVER_INFO]: MCP_SERVER_INFO },
          instructions: MCP_INSTRUCTIONS,
          ttlMs: 300_000,
          cacheScope: 'private',
        }),
      }
    case 'tools/list':
      // 토큰이 쓸 수 있는 도구만 — 모델이 못 쓰는 도구를 아예 모르게(인젝션 표면 · MC-4)
      return {
        status: 200,
        body: rpcResult(id, { ...finishResult(era, { tools: visibleTools(ctx) }), ...(modern ? { ttlMs: 300_000, cacheScope: 'private' } : {}) }),
      }
    case 'tools/call': {
      const rawArgs = (params as { arguments?: unknown } | undefined)?.arguments
      const argsOk = rawArgs === undefined || (typeof rawArgs === 'object' && rawArgs !== null && !Array.isArray(rawArgs))
      if (toolName === null || !argsOk) {
        return { status: 200, body: rpcError(id, RPC.invalidParams, 'Invalid params: "name" must be a string and "arguments" an object.') }
      }
      if (!MCP_TOOLS.some((t) => t.name === toolName)) return { status: 200, body: rpcError(id, RPC.invalidParams, `Unknown tool: ${toolName}`) }

      // 능력 — 토큰의 능력은 사람의 권한과 곱이다(MC-4). 목록에 없는 도구를 불러도 여기서 막는다 · 기록은 `denied`
      const missing = missingCapabilities(ctx, toolName, toolArgs)
      if (missing.length > 0) {
        await recordMcpCall(ctx, { tool: toolName, targetId: null, status: 'denied', args: toolArgs, durationMs: 0 })
        return toolReply(id, era, { text: deniedText(toolName, missing), isError: true, status: 'denied', targetId: null })
      }

      const started = Date.now()
      let outcome: ToolOutcome
      try {
        // 처리는 토큰 범위 안에서(AC-4 · `/v1` 의 7번과 같다)
        outcome = await asActorOf(ctx, () => runTool(ctx, request, toolName, toolArgs, options))
      } catch (e) {
        console.error(`[mcp] ${toolName} — ${(e as Error).message.split('\n')[0]}`)
        outcome = {
          text: WRITE_TOOL_NAMES.has(toolName)
            ? 'Something went wrong while saving. Fetch the page to check its current state before trying again.'
            : 'Something went wrong while reading this. Try again in a moment.',
          isError: true,
          status: 'error',
          targetId: null,
        }
      }
      const status: McpCallStatus = outcome.status
      await recordMcpCall(ctx, { tool: toolName, targetId: outcome.targetId, status, args: toolArgs, durationMs: Date.now() - started })
      return toolReply(id, era, outcome)
    }
    default:
      return notFound()
  }
}

/** `POST /mcp` — 라우트(`app/mcp/route.ts`)가 한 줄로 부른다. */
export async function handleMcpPost(request: Request, options: McpOptions = {}): Promise<Response> {
  try {
    const origin = request.headers.get('origin')
    if (origin !== null && origin !== new URL(request.url).origin) {
      return toResponse({ status: 403, body: rpcError(null, RPC.invalidRequest, 'Forbidden: unexpected Origin.') })
    }
    const token = bearerApiToken(request)
    if (token === null) return unauthorized()
    const ctx = await resolveApiTokenContext(token)
    if (ctx === null) return unauthorized()

    const read = await readCappedBody(request, API_MAX_BODY_BYTES)
    if (!read.ok) return toResponse({ status: 413, body: rpcError(null, RPC.invalidRequest, `Request body too large. The limit is ${API_MAX_BODY_BYTES / 1024}KB.`) })
    const parsed = parseJson(read.bytes.toString('utf8'))
    if (!parsed.ok) return toResponse({ status: 400, body: rpcError(null, RPC.parse, 'Parse error: the body is not valid JSON.') })

    const headers: Headers = {
      version: request.headers.get('mcp-protocol-version'),
      method: request.headers.get('mcp-method'),
      name: request.headers.get('mcp-name'),
    }

    if (Array.isArray(parsed.value)) {
      // 배치는 2025-03-26 만(머리가 없거나 그 판) — 명세에서 2025-06-18 부터 빠졌다
      if (parsed.value.length === 0 || (headers.version !== null && headers.version !== '2025-03-26')) {
        return toResponse({ status: 400, body: rpcError(null, RPC.invalidRequest, 'Invalid Request: JSON-RPC batches are only accepted for protocol version 2025-03-26.') })
      }
      if (parsed.value.length > 20) return toResponse({ status: 400, body: rpcError(null, RPC.invalidRequest, 'Invalid Request: at most 20 messages per batch.') })
      const replies: unknown[] = []
      for (const item of parsed.value) {
        const reply = await handleOne(item, ctx, request, headers, options)
        if (reply.body !== null) replies.push(reply.body)
      }
      return replies.length === 0 ? toResponse({ status: 202, body: null }) : toResponse({ status: 200, body: replies })
    }

    return toResponse(await handleOne(parsed.value, ctx, request, headers, options))
  } catch (e) {
    console.error(`[mcp] ${(e as Error).message.split('\n')[0]}`)
    return toResponse({ status: 500, body: rpcError(null, RPC.internal, 'Internal error') })
  }
}

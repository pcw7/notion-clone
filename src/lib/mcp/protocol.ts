/**
 * MCP 서버의 프로토콜 — 순수 (MC-1 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-1] ③
 *
 * JSON-RPC 2.0 을 손으로 쓴다(작다 · 새 런타임 의존성이 없다). 상태가 없다 — `Mcp-Session-Id` 를 내주지 않는다.
 * 명세 원문(2026-07-28 · 2025-11-25)에서 따온 것:
 *
 *   · **최신 판 2026-07-28(modern)** — `initialize` 가 없다 · 요청마다 `_meta` 에 `io.modelcontextprotocol/protocolVersion` ·
 *     `.../clientCapabilities`(필수) · `MCP-Protocol-Version` · `Mcp-Method`(모든 요청) · `Mcp-Name`(`tools/call` — `params.name`) 머리.
 *     `_meta` 의 필수 칸이 없으면 400 `-32602` · 머리가 본문과 다르거나 없으면 400 `-32020`(HeaderMismatch) · 모르는 판이면 400 `-32022`
 *     (`data.supported` · `data.requested`) · 모르는 메서드는 404 `-32601`(`ping` 도 — 이 판에서 없어졌다). 결과마다 `resultType: "complete"`.
 *     `server/discover` 는 `supportedVersions` · `capabilities` · `_meta` 의 `serverInfo` · `instructions` · `ttlMs` · `cacheScope`.
 *   · **앞 판(legacy) 2025-11-25 · 2025-06-18 · 2025-03-26** — `initialize` → `notifications/initialized` → `MCP-Protocol-Version` 머리. 세션을 두지
 *     않으므로 `initialize` 를 거치지 않은 요청도 받는다(머리가 없으면 2025-03-26 으로 본다 — 명세가 허용한다). `ping` 은 빈 결과.
 *   · 알림(id 없음)은 202 · 빈 본문 · 판과 상관없이. 클라이언트가 보낸 응답(result · error)도 앞 판에서는 202, 최신 판에서는 400.
 *   · **배치(JSON 배열)** — 2025-03-26 만 받는다(2025-06-18 부터 명세에서 빠졌다). 그 밖의 판 · 머리에서는 400 `-32600`.
 *   · 잘못된 JSON 은 400 `-32700`(id null) · JSON-RPC 모양이 아니면 400 `-32600` · 도구 이름을 모르거나 `params` 모양이 틀리면 `-32602`.
 *   · 도구 **안의** 오류(잘못된 인자 · 없는 페이지 · 한도)는 JSON-RPC 오류가 아니라 `result.isError: true`(명세의 구분).
 */

import { isUuid } from '../ids.ts'

export const MCP_LATEST_VERSION = '2026-07-28'
export const MCP_LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const
/** `server/discover` 의 `supportedVersions` · 오류의 `data.supported` — 새것부터. */
export const MCP_SUPPORTED_VERSIONS: readonly string[] = [MCP_LATEST_VERSION, ...MCP_LEGACY_VERSIONS]
/** 머리가 없는 요청을 보는 판(명세: 2025-06-18 앞의 클라이언트는 머리를 보내지 않았다). */
export const MCP_ASSUMED_VERSION = '2025-03-26'

export const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
export const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities'
export const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo'

export const MCP_SERVER_INFO = { name: 'notion-clone', title: 'Notion Clone', version: '1.0.0' } as const
export const MCP_INSTRUCTIONS =
  'Access to a workspace. Call search to find pages and databases by keyword, then fetch (with an id, an app URL, or "self") to read one as Markdown. To list the rows of a database, use query-data-source (a data source with a filter and sorts, or a view). To write, use create-pages (new pages or database rows), update-page (title, properties, and content deltas: update, insert, append or replace_text — fetch first) and create-comment. There is no delete, trash or move.'

/** JSON-RPC 의 코드 · MCP 가 정한 코드(2026-07-28 — 오류 코드 표). */
export const RPC = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  headerMismatch: -32020,
  unsupportedVersion: -32022,
} as const

export type RpcId = string | number

export type RpcMessage =
  | { readonly kind: 'request'; readonly id: RpcId; readonly method: string; readonly params: unknown }
  | { readonly kind: 'notification'; readonly method: string; readonly params: unknown }
  | { readonly kind: 'response' }
  | { readonly kind: 'invalid'; readonly id: RpcId | null }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** JSON-RPC 메시지 하나의 모양 — 요청 · 알림 · (클라이언트의) 응답 · 잘못된 것. id 는 null 이 될 수 없다(MCP 가 JSON-RPC 보다 좁다). */
export function classifyMessage(value: unknown): RpcMessage {
  if (!isObject(value) || value.jsonrpc !== '2.0') return { kind: 'invalid', id: idOf(value) }
  const hasId = 'id' in value
  if (typeof value.method === 'string') {
    if (value.params !== undefined && !isObject(value.params)) return { kind: 'invalid', id: idOf(value) }
    if (!hasId) return { kind: 'notification', method: value.method, params: value.params }
    if (typeof value.id !== 'string' && typeof value.id !== 'number') return { kind: 'invalid', id: null }
    return { kind: 'request', id: value.id, method: value.method, params: value.params }
  }
  if (hasId && ('result' in value || 'error' in value)) return { kind: 'response' }
  return { kind: 'invalid', id: idOf(value) }
}

function idOf(value: unknown): RpcId | null {
  if (!isObject(value)) return null
  return typeof value.id === 'string' || typeof value.id === 'number' ? value.id : null
}

export function parseJson(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false }
  }
}

// ── 판 협상 ─────────────────────────────────────────────────────────

export type Era =
  | { readonly kind: 'modern'; readonly version: typeof MCP_LATEST_VERSION }
  | { readonly kind: 'legacy'; readonly version: string }

export type EraResult =
  | { readonly ok: true; readonly era: Era }
  | { readonly ok: false; readonly status: 400; readonly code: number; readonly message: string; readonly data?: unknown }

const metaOf = (params: unknown): Record<string, unknown> | null => (isObject(params) && isObject(params._meta) ? params._meta : null)

/**
 * 이 요청이 어느 판인가 — 머리(`MCP-Protocol-Version`)가 먼저다.
 *   · 최신 판: 본문 `_meta` 의 판 · 능력이 있어야 하고(없으면 `-32602`) 판이 머리와 같아야 한다(`-32020`)
 *   · 앞 판: 머리가 앞 판 넷 중 하나
 *   · 머리가 없다: `_meta` 에 판을 실은 요청이면 최신 판인데 머리를 빠뜨린 것(`-32020`) · 아니면 앞 판(2025-03-26)
 *   · 모르는 판: `-32022` + 우리가 받는 판들
 */
export function negotiateEra(header: string | null, params: unknown): EraResult {
  const meta = metaOf(params)
  const bodyVersion = meta?.[META_VERSION]
  if (header === null) {
    if (bodyVersion !== undefined) {
      return { ok: false, status: 400, code: RPC.headerMismatch, message: 'Header mismatch: the MCP-Protocol-Version header is required.' }
    }
    return { ok: true, era: { kind: 'legacy', version: MCP_ASSUMED_VERSION } }
  }
  if (header === MCP_LATEST_VERSION) {
    if (typeof bodyVersion !== 'string' || !isObject(meta?.[META_CAPABILITIES])) {
      return {
        ok: false,
        status: 400,
        code: RPC.invalidParams,
        message: `Invalid params: _meta must carry "${META_VERSION}" and "${META_CAPABILITIES}" on every request.`,
      }
    }
    if (bodyVersion !== header) {
      return {
        ok: false,
        status: 400,
        code: RPC.headerMismatch,
        message: `Header mismatch: MCP-Protocol-Version header value '${header}' does not match body value '${bodyVersion}'.`,
      }
    }
    return { ok: true, era: { kind: 'modern', version: MCP_LATEST_VERSION } }
  }
  if ((MCP_LEGACY_VERSIONS as readonly string[]).includes(header)) return { ok: true, era: { kind: 'legacy', version: header } }
  return {
    ok: false,
    status: 400,
    code: RPC.unsupportedVersion,
    message: 'Unsupported protocol version',
    data: { supported: MCP_SUPPORTED_VERSIONS, requested: header },
  }
}

/** `Mcp-Name` 값 — `=?base64?…?=` 면 풀어서(명세의 값 인코딩). 풀 수 없으면 null. */
export function decodeHeaderValue(value: string): string | null {
  const m = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(value)
  if (m === null) return value
  try {
    return Buffer.from(m[1], 'base64').toString('utf8')
  } catch {
    return null
  }
}

/** 최신 판의 머리 ↔ 본문 검증 — `Mcp-Method`(모든 요청) · `Mcp-Name`(`tools/call` 의 `params.name`). 어긋나면 메시지, 맞으면 null. */
export function headerMismatch(headers: { readonly method: string | null; readonly name: string | null }, method: string, params: unknown): string | null {
  if (headers.method === null) return 'Header mismatch: the Mcp-Method header is required.'
  if (headers.method !== method) return `Header mismatch: Mcp-Method header value '${headers.method}' does not match body value '${method}'.`
  if (method === 'tools/call') {
    const bodyName = isObject(params) && typeof params.name === 'string' ? params.name : null
    if (headers.name === null) return 'Header mismatch: the Mcp-Name header is required for tools/call.'
    const decoded = decodeHeaderValue(headers.name)
    if (decoded === null || decoded !== bodyName) return `Header mismatch: Mcp-Name header value '${headers.name}' does not match body value '${bodyName ?? ''}'.`
  }
  return null
}

// ── 응답의 모양 ─────────────────────────────────────────────────────

export const rpcResult = (id: RpcId, result: Record<string, unknown>) => ({ jsonrpc: '2.0' as const, id, result })
export const rpcError = (id: RpcId | null, code: number, message: string, data?: unknown) => ({
  jsonrpc: '2.0' as const,
  id,
  error: { code, message, ...(data === undefined ? {} : { data }) },
})

/** 결과에 판마다의 꼬리를 붙인다 — 최신 판은 `resultType` · 서버 정보(`_meta`), 앞 판은 그대로. */
export function finishResult(era: Era, result: Record<string, unknown>): Record<string, unknown> {
  if (era.kind === 'legacy') return result
  const meta = isObject(result._meta) ? result._meta : {}
  return { resultType: 'complete', ...result, _meta: { ...meta, [META_SERVER_INFO]: MCP_SERVER_INFO } }
}

/** `initialize` 의 협상 — 받는 판이면 같은 판을, 아니면 우리의 가장 새 앞 판을(명세 2025-11-25). */
export function negotiateInitialize(requested: unknown): string {
  return typeof requested === 'string' && (MCP_LEGACY_VERSIONS as readonly string[]).includes(requested) ? requested : MCP_LEGACY_VERSIONS[0]
}

// ── 주소 → id ───────────────────────────────────────────────────────

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/gi

function dashed(hex: string): string {
  const h = hex.toLowerCase()
  return h.length === 32 ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` : h
}

export type FetchTarget = { readonly kind: 'self' } | { readonly kind: 'id'; readonly id: string } | { readonly kind: 'invalid' }

/**
 * `fetch` 의 id 인자 — `"self"` · uuid(대시 없는 32자도) · 앱 주소(`…/w/<워크스페이스>/<페이지>` · `…/p/<페이지>` · `…/db/<id>`).
 * 주소는 **경로의 마지막 uuid** 를 쓴다(앞의 것은 워크스페이스다). 주소에서 뽑은 id 도 권한은 그대로 묻는다 — 주소는 권한이 아니다.
 */
export function fetchTargetOf(raw: string): FetchTarget {
  const text = raw.trim()
  if (text.toLowerCase() === 'self') return { kind: 'self' }
  if (isUuid(dashed(text)) && /^[0-9a-f-]+$/i.test(text)) return { kind: 'id', id: dashed(text) }
  let path = text
  try {
    path = new URL(text).pathname
  } catch {
    // 주소가 아니다 — 아래에서 글 전체를 본다
  }
  const found = path.match(UUID_IN_TEXT)
  if (found === null || found.length === 0) return { kind: 'invalid' }
  const id = dashed(found[found.length - 1])
  return isUuid(id) ? { kind: 'id', id } : { kind: 'invalid' }
}

// ── 자르기 ─────────────────────────────────────────────────────────

/** `fetch` 본문의 상한(글자) — 큰 페이지가 클라이언트의 모델 문맥을 넘기지 않게. */
export const MCP_FETCH_MAX_CHARS = 100_000

/** 상한을 넘으면 줄 경계에서 자르고(되도록) 끝에 잘렸다는 표시와 다음 행동을 붙인다. 짝을 잃은 서로게이트를 남기지 않는다. */
export function truncateText(text: string, max: number): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= max) return { text, truncated: false }
  let end = max
  const code = text.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  const head = text.slice(0, end)
  const lineEnd = head.lastIndexOf('\n')
  const cut = lineEnd > max * 0.8 ? head.slice(0, lineEnd) : head
  return {
    text: `${cut}\n\n[Truncated: this page is longer than ${max.toLocaleString('en-US')} characters, so the rest is not shown. Use search to find a more specific sub-page and fetch it by id.]\n`,
    truncated: true,
  }
}

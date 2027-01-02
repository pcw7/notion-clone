/**
 * MCP 서버 — HTTP 수준 (MC-1 · F-09-19 · DB · Valkey)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-1] ① ~ ⑥
 *
 * 라우트 파일(`app/mcp/route.ts`)은 `handleMcpPost(request)` 한 줄이라, 같은 것을 여기서 `Request` 로 부른다. 실제 클라이언트(공식 SDK)로
 * 붙는 호환 검사는 devDependency 추가 승인 뒤.
 *
 *   ★ 토큰 없음 · 틀림 · 게스트로 내려간 사람 · 쿠키만 → HTTP 401 + WWW-Authenticate · GET → 405 Allow: POST
 *   ★ 두 판 모두 tools/list · 판 오류(-32022 · -32020 · -32602) · 모르는 메서드(-32601) · 잘못된 JSON(-32700) · 알림 202 · 배치는 2025-03-26 만
 *   ★ search — 볼 수 없는 것은 결과에 없다 · 0건은 명시적 문장 · 인자 오류는 isError
 *   ★ fetch — 볼 수 없는 페이지 = 없는 페이지와 같은 글 · self · 본문 Markdown · 데이터베이스 · 행 · 자르기
 *   ★ 분당 상한(시험 옵션으로 작게) · 호출 기록(원문 인자가 없다 · tools/list 는 안 남긴다) · 정책이 꺼지면 멤버의 읽기 거부
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createApiToken } from '../api/api-token.ts'
import { createPage } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { createRow } from '../database/row.ts'
import { getSchema } from '../database/property-schema.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import { reset } from '../rate-limit.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { MCP_RATE_NAMESPACE, MCP_SEARCH_RATE_NAMESPACE, handleMcpPost, mcpMethodNotAllowed, type McpOptions } from './server.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
// 링크를 `http://localhost` 로 못 박는다 — 앱 주소를 준 환경(.env)에서도 요청의 출처를 쓰게
delete process.env.NEXT_PUBLIC_APP_URL

before(async () => {
  // 호출 기록의 digest 키(`AUTH_SECRET` 에서 유도) — 환경에 없으면 시험용 값
  process.env.AUTH_SECRET ||= 'test-secret-for-mcp-digest-0123456789'
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  try {
    const { getValkey } = await import('../valkey.ts')
    await getValkey().ping()
  } catch (e) {
    skipReason = `Valkey 사용 불가: ${(e as Error).message.split('\n')[0]}`
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  const { closePool } = await import('../db/pool.ts')
  await closePool()
  const { closeValkey } = await import('../valkey.ts')
  await closeValkey()
})

// ── 부르기 ──────────────────────────────────────────────────

type Caller = Actor & { readonly api: string; readonly apiId: string; readonly ws: string }

async function withToken(actor: Actor, ws: string): Promise<Caller> {
  const made = await createApiToken(actor.ctx, { name: 'MCP 시험' })
  if (!made.ok) throw new Error(made.reason)
  return { ...actor, api: made.value.token, apiId: made.value.summary.id, ws }
}

async function workspace(name: string) {
  const ws = await createBareWorkspace(name)
  const owner = await withToken(await joinAs(ws, await createUser(`${name} 소유자`), 'owner'), ws)
  const member = await withToken(await joinAs(ws, await createUser(`${name} 멤버`), 'member'), ws)
  return { ws, owner, member }
}

const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }

// 시험이 JSON 의 안쪽을 자유롭게 짚는다 — 모양은 단언이 본다
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = { readonly status: number; readonly headers: Headers; readonly body: any }

async function send(who: Caller | null, body: unknown, headers: Record<string, string> = {}, options?: McpOptions, resetRate = true): Promise<Reply> {
  if (who !== null && resetRate) {
    await reset(MCP_RATE_NAMESPACE, who.apiId)
    await reset(MCP_SEARCH_RATE_NAMESPACE, who.apiId)
  }
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  const res = await handleMcpPost(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(who === null ? {} : { authorization: `Bearer ${who.api}` }), ...headers },
      body: raw,
    }),
    options,
  )
  const text = await res.text()
  return { status: res.status, headers: res.headers, body: text === '' ? null : JSON.parse(text) }
}

/** 최신 판(2026-07-28)의 요청. */
function modern(who: Caller | null, method: string, params: Record<string, unknown> = {}, options?: McpOptions, resetRate = true): Promise<Reply> {
  const name: Record<string, string> = typeof params.name === 'string' ? { 'mcp-name': params.name } : {}
  return send(who, { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...name }, options, resetRate)
}

/** 앞 판의 요청(머리 없이 2025-03-26 · 또는 지정한 판). */
function legacy(who: Caller | null, method: string, params: Record<string, unknown> | undefined, version: string | null = '2025-11-25', options?: McpOptions): Promise<Reply> {
  return send(who, { jsonrpc: '2.0', id: 7, method, ...(params === undefined ? {} : { params }) }, version === null ? {} : { 'mcp-protocol-version': version }, options)
}

const call = (who: Caller, name: string, args: unknown, era: 'modern' | 'legacy' = 'modern', options?: McpOptions, resetRate = true) =>
  era === 'modern' ? modern(who, 'tools/call', { name, arguments: args }, options, resetRate) : legacy(who, 'tools/call', { name, arguments: args })

const textOf = (r: Reply): string => {
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.result.content[0].text as string
}

const must = <T>(r: { ok: boolean; value?: T; reason?: string }, what: string): T => {
  if (!r.ok) throw new Error(`${what} 준비 실패: ${r.reason}`)
  return r.value as T
}

const para = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)] })

async function setBody(who: Actor, pageId: string, blocks: EditorBlock[]): Promise<void> {
  const body = await loadPageBody(who.ctx, pageId as never)
  assert.ok(body !== null)
  const saved = await savePageBody(who.ctx, pageId as never, { blocks }, { expectedVersion: body.version })
  assert.equal(saved.ok, true, JSON.stringify(saved))
}

const callRows = (tokenId: string) =>
  query<{ tool: string; status: string; args_digest: string; target_id: string | null; duration_ms: number }>(
    `SELECT tool, status, args_digest, target_id, duration_ms FROM mcp_tool_call WHERE api_token_id = $1 ORDER BY created_at, id`,
    [tokenId],
  )

// ── 문 ──────────────────────────────────────────────────────

describe('MCP 의 문 — 인증 · 메서드 · 본문', () => {
  test('★ 토큰 없음 · 틀린 토큰 · 우리 토큰의 모양이 아닌 것 · 쿠키만 → HTTP 401 + WWW-Authenticate: Bearer (JSON-RPC 가 아니다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member } = await workspace('MCP 문')
    const bad = [
      await modern(null, 'tools/list'),
      await send({ ...member, api: `ntn_${'x'.repeat(40)}` }, { jsonrpc: '2.0', id: 1, method: 'ping' }, {}, undefined, false),
      await send({ ...member, api: 'Bearer-nothing' }, { jsonrpc: '2.0', id: 1, method: 'ping' }, {}, undefined, false),
      await send(null, { jsonrpc: '2.0', id: 1, method: 'ping' }, { cookie: 'session=abc' }),
    ]
    for (const r of bad) {
      assert.equal(r.status, 401, JSON.stringify(r.body))
      assert.equal(r.headers.get('www-authenticate'), 'Bearer')
      assert.equal(r.body.jsonrpc, undefined, 'JSON-RPC 오류가 아니다')
      assert.ok(!/resource_metadata/.test(r.headers.get('www-authenticate') ?? ''))
      assert.equal(r.headers.get('access-control-allow-origin'), null, 'CORS 머리 없음')
      assert.equal(r.headers.get('mcp-session-id'), null, '세션을 내주지 않는다')
    }
  })

  test('★ 게스트로 내려간 사람의 토큰은 듣지 않는다 → 401 · 폐기한 토큰도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, member, owner } = await workspace('MCP 게이트')
    assert.equal((await modern(member, 'tools/list')).status, 200)
    await query(`UPDATE workspace_member SET role = 'guest' WHERE workspace_id = $1 AND user_id = $2`, [ws, member.userId])
    assert.equal((await modern(member, 'tools/list')).status, 401)
    assert.equal((await modern(owner, 'tools/list')).status, 200)
    await query(`UPDATE api_token SET revoked_at = now() WHERE id = $1`, [owner.apiId])
    assert.equal((await modern(owner, 'tools/list')).status, 401)
  })

  test('★ 다른 출처의 Origin 은 403 · GET · DELETE 는 405 + Allow: POST', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member } = await workspace('MCP 출처')
    const r = await send(member, { jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'https://evil.example' })
    assert.equal(r.status, 403)
    assert.equal((await send(member, { jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'http://localhost' })).status, 200)
    const no = mcpMethodNotAllowed()
    assert.equal(no.status, 405)
    assert.equal(no.headers.get('allow'), 'POST')
  })

  test('★ 잘못된 JSON → 400 -32700(id null) · 객체가 아니다 → 400 -32600 · 본문 상한 → 413', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member } = await workspace('MCP 본문')
    const broken = await send(member, '{"jsonrpc":')
    assert.equal(broken.status, 400)
    assert.deepEqual([broken.body.error.code, broken.body.id], [-32700, null])
    for (const bad of [[], 42, '"x"', { id: 1, method: 'ping' }]) {
      const r = await send(member, typeof bad === 'string' ? bad : JSON.stringify(bad))
      assert.equal(r.status, 400, JSON.stringify(bad))
      assert.equal(r.body.error.code, -32600)
    }
    const big = await send(member, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'x'.repeat(600 * 1024) } } }))
    assert.equal(big.status, 413)
  })
})

describe('MCP 의 판', () => {
  test('★ 최신 판 — server/discover · tools/list(결정적 순서 · 읽기 전용 표지 · 영어 설명 · inputSchema)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member } = await workspace('MCP 최신')
    const d = await modern(member, 'server/discover')
    assert.equal(d.status, 200)
    assert.equal(d.body.result.resultType, 'complete')
    assert.deepEqual(d.body.result.supportedVersions, ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26'])
    assert.deepEqual(d.body.result.capabilities, { tools: { listChanged: false } })
    assert.ok(d.body.result._meta['io.modelcontextprotocol/serverInfo'].name)
    assert.equal(typeof d.body.result.ttlMs, 'number')
    assert.ok(['public', 'private'].includes(d.body.result.cacheScope))
    assert.equal(d.headers.get('mcp-session-id'), null)

    const l = await modern(member, 'tools/list')
    assert.equal(l.body.result.resultType, 'complete')
    const tools = l.body.result.tools as { name: string; description: string; inputSchema: { type: string; required: string[] }; annotations: { readOnlyHint: boolean } }[]
    // 읽기 둘 · 질의 하나(MC-3) 다음 쓰기 셋(MC-2 — 쓰기 도구의 시험은 mcp-write.db.test.ts)
    assert.deepEqual(tools.map((x) => x.name), ['search', 'fetch', 'search-skills', 'query-data-source', 'create-pages', 'update-page', 'create-comment'])
    for (const x of tools) {
      assert.equal(x.annotations.readOnlyHint, x.name === 'search' || x.name === 'fetch' || x.name === 'search-skills' || x.name === 'query-data-source')
      assert.equal(x.inputSchema.type, 'object')
      assert.match(x.description, /^[\x20-\x7e]+$/, '영어 설명')
    }
    assert.deepEqual(tools.map((x) => x.inputSchema.required), [['query'], ['id'], undefined, undefined, ['parent', 'pages'], ['page_id'], ['page_id', 'text']])
    assert.deepEqual((await modern(member, 'tools/list')).body.result.tools, l.body.result.tools)
  })

  test('★ 앞 판 — initialize → notifications/initialized(202) → tools/list · ping · 세션 없이도 · 판 협상', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member } = await workspace('MCP 앞 판')
    for (const [asked, got] of [['2025-11-25', '2025-11-25'], ['2025-06-18', '2025-06-18'], ['2025-03-26', '2025-03-26'], ['2024-11-05', '2025-11-25']]) {
      const init = await legacy(member, 'initialize', { protocolVersion: asked, capabilities: {}, clientInfo: { name: 't', version: '1' } }, null)
      assert.equal(init.status, 200)
      assert.equal(init.body.result.protocolVersion, got)
      assert.deepEqual(init.body.result.capabilities, { tools: { listChanged: false } })
      assert.equal(init.body.result.resultType, undefined)
      assert.equal(init.headers.get('mcp-session-id'), null)
    }
    const note = await send(member, { jsonrpc: '2.0', method: 'notifications/initialized' }, { 'mcp-protocol-version': '2025-11-25' })
    assert.equal(note.status, 202)
    assert.equal(note.body, null)
    for (const v of ['2025-11-25', '2025-06-18', '2025-03-26', null]) {
      const l = await legacy(member, 'tools/list', undefined, v)
      assert.equal(l.status, 200, String(v))
      assert.deepEqual(l.body.result.tools.map((x: { name: string }) => x.name), ['search', 'fetch', 'search-skills', 'query-data-source', 'create-pages', 'update-page', 'create-comment'])
      assert.equal(l.body.result.resultType, undefined)
    }
    const ping = await legacy(member, 'ping', undefined)
    assert.deepEqual(ping.body, { jsonrpc: '2.0', id: 7, result: {} })
  })

  test('★ 판 오류 — 모르는 판 400 -32022(+supported) · 머리와 본문 불일치 400 -32020 · _meta 없음 400 -32602 · 머리 없음 400 -32020', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member } = await workspace('MCP 판 오류')
    const unknown = await send(member, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { 'mcp-protocol-version': '1900-01-01' })
    assert.equal(unknown.status, 400)
    assert.equal(unknown.body.error.code, -32022)
    assert.deepEqual(unknown.body.error.data, { supported: ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26'], requested: '1900-01-01' })
    assert.equal(unknown.body.id, 1)

    const mismatch = await send(member, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2025-11-25' } } }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/list' })
    assert.deepEqual([mismatch.status, mismatch.body.error.code], [400, -32020])
    const noMeta = await send(member, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/list' })
    assert.deepEqual([noMeta.status, noMeta.body.error.code], [400, -32602])
    const noHeader = await send(member, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } })
    assert.deepEqual([noHeader.status, noHeader.body.error.code], [400, -32020])
    const noMethodHeader = await send(member, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }, { 'mcp-protocol-version': '2026-07-28' })
    assert.deepEqual([noMethodHeader.status, noMethodHeader.body.error.code], [400, -32020])
    const nameMismatch = await send(member, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'x' }, _meta: META } }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'fetch' })
    assert.deepEqual([nameMismatch.status, nameMismatch.body.error.code], [400, -32020])
  })

  test('★ 모르는 메서드 -32601 (최신 판은 404 · 앞 판은 200) · 최신 판에는 initialize · ping 이 없다 · 모르는 도구 -32602', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member } = await workspace('MCP 메서드')
    for (const method of ['resources/list', 'initialize', 'ping', 'prompts/list']) {
      const r = await modern(member, method)
      assert.deepEqual([r.status, r.body.error.code], [404, -32601], method)
    }
    const old = await legacy(member, 'resources/list', undefined)
    assert.deepEqual([old.status, old.body.error.code], [200, -32601])
    const unknownTool = await modern(member, 'tools/call', { name: 'nope', arguments: {} })
    assert.deepEqual([unknownTool.status, unknownTool.body.error.code], [200, -32602])
    const badParams = await send(member, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: [] } }, { 'mcp-protocol-version': '2025-11-25' })
    assert.equal(badParams.body.error.code, -32602)
  })

  test('★ 알림은 202 · 빈 본문(최신 판도) · 클라이언트의 응답은 앞 판 202 · 최신 판 400 · 배치는 2025-03-26 만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member } = await workspace('MCP 알림')
    const n1 = await send(member, { jsonrpc: '2.0', method: 'notifications/anything' }, { 'mcp-protocol-version': '2026-07-28' })
    assert.deepEqual([n1.status, n1.body], [202, null])
    assert.equal((await send(member, { jsonrpc: '2.0', id: 3, result: {} }, { 'mcp-protocol-version': '2025-11-25' })).status, 202)
    assert.equal((await send(member, { jsonrpc: '2.0', id: 3, result: {} }, { 'mcp-protocol-version': '2026-07-28' })).status, 400)

    const batch = [
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    ]
    const ok = await send(member, batch, { 'mcp-protocol-version': '2025-03-26' })
    assert.equal(ok.status, 200)
    assert.deepEqual(ok.body.map((x: { id: number }) => x.id), [1, 2])
    assert.equal((await send(member, batch)).status, 200, '머리가 없으면 2025-03-26')
    for (const v of ['2025-06-18', '2025-11-25', '2026-07-28']) {
      const r = await send(member, batch, { 'mcp-protocol-version': v })
      assert.deepEqual([r.status, r.body.error.code], [400, -32600], v)
    }
    assert.equal((await send(member, [{ jsonrpc: '2.0', method: 'notifications/initialized' }], { 'mcp-protocol-version': '2025-03-26' })).status, 202)
  })
})

// ── search ─────────────────────────────────────────────────────

describe('search', () => {
  test('★ 볼 수 있는 것만 찾는다 — 개인 페이지 · 개인 표는 멤버의 결과에 없다(두 판 모두) · 결과 한 줄 = 제목 · id · 종류 · 경로 · 시각', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MCP 검색')
    const top = await createPage(owner.ctx, { title: [textRun('감마 보고서')] })
    const child = await createPage(owner.ctx, { title: [textRun('감마 하위')], parentPageId: top.id })
    const secret = await createPage(owner.ctx, { title: [textRun('감마 비밀')], privateTop: true })
    const table = must(await createDatabase(owner.ctx, { name: '감마 표' }), '표')
    must(await createDatabase(owner.ctx, { name: '감마 개인 표', privateTop: true }), '개인 표')
    const schema = must(await getSchema(owner.ctx, table.dataSourceId), '스키마')
    const rowTitle = schema.properties.find((p) => p.type === 'title')!.id
    const row = must(await createRow(owner.ctx, table.dataSourceId, { cells: [{ propertyId: rowTitle, value: { type: 'title', title: [textRun('감마 행')] } }] }), '행')

    for (const era of ['modern', 'legacy'] as const) {
      const text = textOf(await call(member, 'search', { query: '감마' }, era))
      assert.match(text, /^Found 4 results for "감마"/)
      assert.ok(text.includes(top.id) && text.includes(child.id) && text.includes(table.id) && text.includes(row.id), text)
      assert.ok(!text.includes(secret.id) && !text.includes('감마 비밀') && !text.includes('감마 개인 표'), text)
      assert.match(text, new RegExp(`\\*\\*감마 하위\\*\\* \\(page\\) — id: ${child.id}\\n   Path: 감마 보고서\\n   Last edited: \\d{4}-\\d\\d-\\d\\dT`))
      assert.match(text, new RegExp(`\\*\\*감마 표\\*\\* \\(database\\) — id: ${table.id}`))
      assert.match(text, new RegExp(`\\*\\*감마 행\\*\\* \\(row\\) — id: ${row.id}`))
      assert.match(text, /Path: \(top level\)/)
    }
    const all = textOf(await call(owner, 'search', { query: '감마' }))
    assert.ok(all.includes(secret.id) && all.includes('감마 개인 표'), '소유자는 자기 개인 페이지를 본다')
    const reply = await call(member, 'search', { query: '감마' })
    assert.equal(reply.body.result.isError, false)
    assert.equal(reply.body.result.resultType, 'complete')
  })

  test('★ 0건은 빈 목록이 아니라 명시적 문장 · limit 가 결과 수를 자른다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MCP 0건')
    for (const n of ['하나', '둘', '셋']) await createPage(owner.ctx, { title: [textRun(`델타 ${n}`)] })
    const none = await call(owner, 'search', { query: '존재하지않는말xyz' })
    assert.equal(textOf(none), 'No results for "존재하지않는말xyz". Try different keywords.')
    assert.equal(none.body.result.isError, false)
    const two = textOf(await call(owner, 'search', { query: '델타', limit: 2 }))
    assert.match(two, /^Found 2 results/)
    assert.match(textOf(await call(owner, 'search', { query: '델타' })), /^Found 3 results/)
  })

  test('★ 인자가 틀리면 JSON-RPC 오류가 아니라 isError 결과(명세) — 모델이 고칠 수 있는 글', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MCP 인자')
    for (const args of [{}, { query: '' }, { query: 'a', limit: 99 }, { query: 'a', limit: 'x' }, { query: 7 }]) {
      const r = await call(owner, 'search', args)
      assert.equal(r.status, 200)
      assert.equal(r.body.error, undefined)
      assert.equal(r.body.result.isError, true, JSON.stringify(args))
      assert.match(r.body.result.content[0].text, /^Invalid arguments/)
    }
    const short = await call(owner, 'search', { query: 'a' })
    assert.equal(short.body.result.isError, true)
    assert.match(short.body.result.content[0].text, /too short/)
  })
})

// ── fetch ──────────────────────────────────────────────────────

describe('fetch', () => {
  test('★ 페이지 — 머리(제목 · id · 주소 · 경로) + 본문 Markdown + 하위 페이지 id · 앱 주소로도 읽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MCP 페이지')
    const parent = await createPage(owner.ctx, { title: [textRun('엡실론 부모')] })
    const page = await createPage(owner.ctx, { title: [textRun('엡실론 본문')], parentPageId: parent.id })
    const sub = await createPage(owner.ctx, { title: [textRun('엡실론 아래')], parentPageId: page.id })
    const body = await loadPageBody(owner.ctx, page.id as never)
    assert.ok(body !== null)
    const ref = body.doc.blocks.find((b) => b.id === sub.id)
    assert.ok(ref !== undefined)
    await setBody(owner, page.id, [
      { id: randomUUID(), type: 'heading_2', title: [textRun('소제목')] } as EditorBlock,
      para('첫 문단 **그대로** 본다'),
      ref,
    ])

    for (const era of ['modern', 'legacy'] as const) {
      const text = textOf(await call(member, 'fetch', { id: page.id }, era))
      assert.match(text, /^Page: 엡실론 본문\nID: /)
      assert.ok(text.includes(`ID: ${page.id}`) && text.includes('Path: 엡실론 부모') && text.includes(`/w/${ws}/${page.id}`), text)
      assert.ok(text.includes('# 엡실론 본문') && text.includes('## 소제목') && text.includes('첫 문단'), text)
      assert.ok(text.includes(`엡실론 아래 — id: ${sub.id}`), '하위 페이지의 id')
      assert.ok(text.includes(`](http://localhost/w/${ws}/${sub.id})`), '본문 안의 하위 페이지 링크에 id 가 든다')
    }
    // 앱 주소 · 대시 없는 id 로도 같은 페이지
    const byUrl = textOf(await call(member, 'fetch', { id: `http://localhost:3000/w/${ws}/${page.id}` }))
    assert.ok(byUrl.startsWith('Page: 엡실론 본문'))
    assert.ok(textOf(await call(member, 'fetch', { id: page.id.replaceAll('-', '') })).startsWith('Page: 엡실론 본문'))
  })

  test('★ 볼 수 없는 페이지 · 없는 페이지 · 휴지통에 없는 uuid 는 같은 글(있는지 새지 않는다) + isError', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MCP 숨김')
    const secret = await createPage(owner.ctx, { title: [textRun('제타 비밀')], privateTop: true })
    await setBody(owner, secret.id, [para('비밀 본문 zz9')])
    const hidden = await call(member, 'fetch', { id: secret.id })
    const missing = await call(member, 'fetch', { id: randomUUID() })
    for (const r of [hidden, missing]) {
      assert.equal(r.body.result.isError, true)
      assert.equal(r.body.result.content[0].text, "Page not found or you don't have access. Use search to find it again.")
    }
    assert.equal(hidden.body.result.content[0].text, missing.body.result.content[0].text)
    assert.ok(!JSON.stringify(hidden.body).includes('제타') && !JSON.stringify(hidden.body).includes('zz9'))
    // 소유자는 읽는다
    assert.match(textOf(await call(owner, 'fetch', { id: secret.id })), /비밀 본문 zz9/)
    // 모양이 틀린 id · 빈 인자는 인자 오류
    const bad = await call(member, 'fetch', { id: 'hello' })
    assert.equal(bad.body.result.isError, true)
    assert.match(bad.body.result.content[0].text, /^Invalid id/)
    assert.match((await call(member, 'fetch', {})).body.result.content[0].text, /^Invalid arguments/)
  })

  test('★ self — 지금 사용자(이름 · id)와 워크스페이스(이름 · id)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, member } = await workspace('MCP 나')
    const text = textOf(await call(member, 'fetch', { id: 'self' }))
    assert.ok(text.includes(`User id: ${member.userId}`) && text.includes(`Workspace id: ${ws}`), text)
    assert.match(text, /Workspace: MCP 나/)
    assert.match(text, /User: MCP 나 멤버/)
  })

  test('★ 데이터베이스 — 제목 · id · 데이터 소스의 스키마 · 뷰 · 행 수 · 앞 행의 제목과 id / 행 — 속성이 머리에 · 본문', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MCP 표')
    const table = must(await createDatabase(owner.ctx, { name: '에타 표' }), '표')
    const schema = must(await getSchema(owner.ctx, table.dataSourceId), '스키마')
    const titleId = schema.properties.find((p) => p.type === 'title')!.id
    const rows: string[] = []
    for (const n of ['가', '나', '다']) {
      rows.push(must(await createRow(owner.ctx, table.dataSourceId, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(`에타 행 ${n}`)] } }] }), '행').id)
    }
    await setBody(owner, rows[0], [para('행 본문 에타')])

    const db = textOf(await call(member, 'fetch', { id: table.id }))
    assert.match(db, /^Database: 에타 표\nID: /)
    assert.ok(db.includes(table.id) && db.includes(table.dataSourceId), db)
    assert.match(db, /Properties:\n- .*\(title\)/)
    assert.match(db, /Rows: 3\n/)
    for (const n of ['가', '나', '다']) assert.ok(rows.some((r) => db.includes(`에타 행 ${n} — id: ${r}`)), db)
    assert.match(db, /Views:\n- /)

    const row = textOf(await call(member, 'fetch', { id: rows[0] }))
    assert.match(row, /^Page: 에타 행 /)
    assert.match(row, /행 본문 에타/)
    assert.ok(row.includes(`ID: ${rows[0]}`))

    // 개인 표는 멤버에게 없는 것과 같다
    const secretTable = must(await createDatabase(owner.ctx, { name: '에타 개인', privateTop: true }), '개인 표')
    const hidden = await call(member, 'fetch', { id: secretTable.id })
    assert.equal(hidden.body.result.isError, true)
    assert.match(hidden.body.result.content[0].text, /^Page not found/)
  })

  test('★ 그 페이지의 본문만 읽는다 — 하위 페이지까지 합하면 상한을 넘어도 자기 본문이 맞으면 성공 · 하위의 제목 · id 는 보이고 본문 글은 안 보인다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MCP 얕게')
    const parent = await createPage(owner.ctx, { title: [textRun('얕은 부모')] })
    const child = await createPage(owner.ctx, { title: [textRun('얕은 자식')], parentPageId: parent.id })
    const grand = await createPage(owner.ctx, { title: [textRun('얕은 손자')], parentPageId: child.id })
    const childBody = await loadPageBody(owner.ctx, child.id as never)
    assert.ok(childBody !== null)
    const grandRef = childBody.doc.blocks.find((b) => b.id === grand.id)
    assert.ok(grandRef !== undefined)
    await setBody(owner, child.id, [...Array.from({ length: 12 }, (_, i) => para(`자식 본문 ${i} 아주깊은글`)), grandRef])
    const body = await loadPageBody(owner.ctx, parent.id as never)
    assert.ok(body !== null)
    const ref = body.doc.blocks.find((b) => b.id === child.id)
    assert.ok(ref !== undefined)
    await setBody(owner, parent.id, [para('부모 본문 하나'), para('부모 본문 둘'), ref])

    const small = { fetchMaxBlocks: 6 }
    for (const who of [owner, member]) {
      const text = textOf(await call(who, 'fetch', { id: parent.id }, 'modern', small))
      assert.match(text, /^Page: 얕은 부모/)
      assert.ok(text.includes('부모 본문 하나') && text.includes('부모 본문 둘'), text)
      assert.ok(text.includes(`얕은 자식 — id: ${child.id}`), '하위 페이지의 제목 · id')
      assert.ok(text.includes(`/w/${owner.ws}/${child.id}`), '본문 안의 링크')
      assert.ok(!text.includes('아주깊은글') && !text.includes('얕은 손자') && !text.includes(grand.id), '하위의 본문 · 손자는 읽지 않는다')
    }
    // 자식을 직접 읽으면 자기 본문 열두 개(상한 6 을 넘는다 — 자기 본문이 크면 거절)
    const big = await call(owner, 'fetch', { id: child.id }, 'modern', small)
    assert.equal(big.body.result.isError, true)
    assert.match(big.body.result.content[0].text, /too large/)
    assert.match(textOf(await call(owner, 'fetch', { id: child.id })), /아주깊은글/)
  })

  test('★ 긴 본문은 자르고 끝에 잘렸다는 표시와 다음 행동을 적는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MCP 자르기')
    const page = await createPage(owner.ctx, { title: [textRun('긴 페이지')] })
    // 한 런은 2000자까지 — 문단마다 두 런(합쳐 3500자)
    await setBody(
      owner,
      page.id,
      Array.from({ length: 40 }, (_, i): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(`${i}번 ${'가'.repeat(1750)}`), textRun('나'.repeat(1750))] })),
    )
    const text = textOf(await call(owner, 'fetch', { id: page.id }))
    assert.match(text, /\[Truncated: this page is longer than 100,000 characters/)
    assert.match(text, /fetch it by id/)
    assert.ok(text.length < 100_000 + 2000, String(text.length))
    assert.ok(text.includes('0번'))
    assert.ok(!text.includes('39번'))
  })
})

// ── 제한 · 기록 · 정책 ─────────────────────────────────────────────

describe('분당 상한', () => {
  test('★ 요청 상한을 넘으면 HTTP 429 + Retry-After · search 는 따로 — 도구 안에서 isError(rate_limited 로 남는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MCP 제한')
    const small: McpOptions = { rate: { limit: 4, windowSeconds: 60 }, searchRate: { limit: 2, windowSeconds: 60 } }
    await reset(MCP_RATE_NAMESPACE, owner.apiId)
    await reset(MCP_SEARCH_RATE_NAMESPACE, owner.apiId)
    // 첫 두 번의 search 는 되고(요청 1 · 2) 셋째는 search 한도(요청 3) — 도구 안의 오류
    assert.equal((await call(owner, 'search', { query: '아무거나있나' }, 'modern', small, false)).body.result.isError, false)
    assert.equal((await call(owner, 'search', { query: '아무거나있나' }, 'modern', small, false)).body.result.isError, false)
    const limited = await call(owner, 'search', { query: '아무거나있나' }, 'modern', small, false)
    assert.equal(limited.status, 200)
    assert.equal(limited.body.result.isError, true)
    assert.match(limited.body.result.content[0].text, /Search rate limit reached \(2 searches per minute\)\. Wait \d+ seconds/)
    // 요청 4 는 아직 되고(search 가 아니다) 5 번째는 HTTP 429
    assert.equal((await modern(owner, 'tools/list', {}, small, false)).status, 200)
    const over = await modern(owner, 'tools/list', {}, small, false)
    assert.equal(over.status, 429)
    assert.match(over.headers.get('retry-after') ?? '', /^[1-9]\d*$/)
    assert.equal(over.body.error.code, 429)
    // 한도에 걸린 tools/call 도 기록이 남는다
    const over2 = await call(owner, 'fetch', { id: 'self' }, 'modern', small, false)
    assert.equal(over2.status, 429)
    const log = await callRows(owner.apiId)
    assert.deepEqual(log.map((r) => [r.tool, r.status]), [['search', 'ok'], ['search', 'ok'], ['search', 'rate_limited'], ['fetch', 'rate_limited']])
  })
})

describe('호출 기록', () => {
  test('★ tools/call 만 남는다 · 인자 원문 · 검색어 · 결과가 없다 · digest 는 64자 hex · 대상 id · 상태', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MCP 기록')
    const page = await createPage(owner.ctx, { title: [textRun('세타 문서')] })
    const secret = await createPage(owner.ctx, { title: [textRun('세타 비밀')], privateTop: true })

    await modern(member, 'tools/list')
    await modern(member, 'server/discover')
    await legacy(member, 'ping', undefined)
    await call(member, 'search', { query: '매우비밀스러운검색어' })
    await call(member, 'search', { query: '' })
    await call(member, 'fetch', { id: page.id })
    await call(member, 'fetch', { id: secret.id })
    await call(member, 'fetch', { id: 'self' })

    const log = await callRows(member.apiId)
    assert.deepEqual(log.map((r) => [r.tool, r.status]), [['search', 'ok'], ['search', 'error'], ['fetch', 'ok'], ['fetch', 'denied'], ['fetch', 'ok']])
    for (const r of log) {
      assert.match(r.args_digest, /^[0-9a-f]{64}$/)
      assert.ok(r.duration_ms >= 0)
    }
    assert.equal(log[2].target_id, page.id)
    assert.equal(log[3].target_id, null, '볼 수 없는 것의 id 는 남기지 않는다')
    assert.equal(log[0].target_id, null)
    // 원문이 어디에도 없다 — 행 전체를 글로 펴서 본다
    const dump = JSON.stringify(await query(`SELECT * FROM mcp_tool_call WHERE api_token_id = $1`, [member.apiId]))
    assert.ok(!dump.includes('매우비밀스러운검색어'), '기록에 검색어 원문이 있다')
    assert.ok(!dump.includes('세타'), '기록에 제목 · 결과가 있다')
    // 같은 인자는 같은 digest
    await call(member, 'search', { query: '매우비밀스러운검색어' })
    const again = await callRows(member.apiId)
    assert.equal(again.at(-1)!.args_digest, log[0].args_digest)
    // 소유자의 것과 섞이지 않는다
    assert.equal((await callRows(owner.apiId)).length, 0)
  })
})

describe('내보내기 정책', () => {
  test('★ 정책이 꺼지면 멤버 토큰의 읽기는 거부(search · fetch — self 는 내용이 아니다) · 소유자는 읽는다 · 기록은 denied', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MCP 정책')
    const page = await createPage(owner.ctx, { title: [textRun('입실론 공개')] })
    await withTransaction((tx) => writeExportPolicyIn(tx, ws, false))
    try {
      const s = await call(member, 'search', { query: '입실론' })
      const f = await call(member, 'fetch', { id: page.id })
      for (const r of [s, f]) {
        assert.equal(r.body.result.isError, true)
        assert.match(r.body.result.content[0].text, /^Reading is turned off for members/)
        assert.ok(!JSON.stringify(r.body).includes('입실론 공개'))
      }
      assert.equal((await call(member, 'fetch', { id: 'self' })).body.result.isError, false)
      assert.match(textOf(await call(owner, 'search', { query: '입실론' })), /^Found 1 result/)
      assert.match(textOf(await call(owner, 'fetch', { id: page.id })), /^Page: 입실론 공개/)
      assert.deepEqual((await callRows(member.apiId)).map((r) => r.status), ['denied', 'denied', 'ok'])
    } finally {
      await withTransaction((tx) => writeExportPolicyIn(tx, ws, true))
    }
    assert.match(textOf(await call(member, 'search', { query: '입실론' })), /^Found 1 result/)
  })
})

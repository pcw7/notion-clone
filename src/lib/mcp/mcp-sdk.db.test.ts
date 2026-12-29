/**
 * MCP 서버 — 공식 SDK 클라이언트 호환 검사 (MC-SDK · F-09-19 · DB · Valkey)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-1] ⑦
 *
 * `@modelcontextprotocol/sdk`(devDependency)의 `Client` + Streamable HTTP 트랜스포트가 우리 서버(`handleMcpPost`)에 실제로 붙는다.
 * 시험 안에서 node `http` 서버를 127.0.0.1 의 빈 포트에 띄워 들어온 요청을 `Request` 로 바꿔 넘긴다 — 외부 주소에 나가지 않는다.
 *
 *   ★ connect — SDK 가 고른 프로토콜 판(2025-11-25)으로 협상 · 틀린 토큰이면 connect 가 실패(401)
 *   ★ listTools — 이름 · 읽기 전용 표지 · inputSchema 가 SDK 의 스키마 검증을 지난다
 *   ★ search · fetch · query-data-source · create-pages(→ fetch 로 다시 읽기) · update-page(append) · create-comment
 *   ★ 볼 수 없는 페이지의 fetch 는 예외가 아니라 isError 결과
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js'

import { createApiToken } from '../api/api-token.ts'
import { createPage } from '../block/page.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow } from '../database/row.ts'
import { reset } from '../rate-limit.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { MCP_RATE_NAMESPACE, MCP_SEARCH_RATE_NAMESPACE, handleMcpPost, mcpMethodNotAllowed } from './server.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let server: Server
let url: URL

/** 읽는 쪽 도우미 — 요청 본문을 모아 `Request` 로 */
function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

before(async () => {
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
    return
  }
  server = createServer((req, res) => {
    void (async () => {
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
      const method = req.method ?? 'GET'
      const body = method === 'POST' ? await readBody(req) : undefined
      const request = new Request(`http://${req.headers.host}/mcp`, { method, headers, ...(body === undefined ? {} : { body: new Uint8Array(body) }) })
      const response = method === 'POST' ? await handleMcpPost(request) : mcpMethodNotAllowed()
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    })().catch((e: unknown) => {
      res.writeHead(500)
      res.end(String(e))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`)
})

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  const { closePool } = await import('../db/pool.ts')
  await closePool()
  const { closeValkey } = await import('../valkey.ts')
  await closeValkey()
})

// ── 준비 ────────────────────────────────────────────────────

type Caller = Actor & { readonly api: string; readonly apiId: string }

async function withToken(actor: Actor): Promise<Caller> {
  const made = await createApiToken(actor.ctx, { name: 'SDK 시험' })
  if (!made.ok) throw new Error(made.reason)
  return { ...actor, api: made.value.token, apiId: made.value.summary.id }
}

const must = <T>(r: { ok: boolean; value?: T; reason?: string }, what: string): T => {
  if (!r.ok) throw new Error(`${what} 준비 실패: ${r.reason}`)
  return r.value as T
}

async function connect(token: string): Promise<Client> {
  const client = new Client({ name: 'sdk-compat-test', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } })
  await client.connect(transport)
  assert.equal(transport.protocolVersion, LATEST_PROTOCOL_VERSION, '협상된 프로토콜 판')
  return client
}

/** 호출 직전에 분당 상한을 비운다 — 이 시험은 상한이 아니라 호환을 본다. */
async function callTool(client: Client, who: Caller, name: string, args: Record<string, unknown>) {
  await reset(MCP_RATE_NAMESPACE, who.apiId)
  await reset(MCP_SEARCH_RATE_NAMESPACE, who.apiId)
  return client.callTool({ name, arguments: args })
}

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = result.content as { type: string; text?: string }[]
  assert.equal(content[0]?.type, 'text')
  return content[0]!.text as string
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/

// ── 시험 ────────────────────────────────────────────────────

describe(`공식 SDK 클라이언트 → /mcp (SDK 가 고르는 판 ${LATEST_PROTOCOL_VERSION})`, () => {
  test(`★ connect — 프로토콜 ${LATEST_PROTOCOL_VERSION} 로 협상 · listTools 가 SDK 스키마 검증을 지난다`, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const ws = await createBareWorkspace('SDK 연결')
    const owner = await withToken(await joinAs(ws, await createUser('SDK 소유자'), 'owner'))
    const client = await connect(owner.api)
    try {
      assert.equal(LATEST_PROTOCOL_VERSION, '2025-11-25')
      assert.equal(client.getServerVersion() !== undefined, true)
      assert.ok(client.getServerCapabilities()?.tools !== undefined, '서버가 tools 능력을 알린다')
      const { tools } = await client.listTools()
      assert.deepEqual(tools.map((x) => x.name), ['search', 'fetch', 'search-skills', 'query-data-source', 'create-pages', 'update-page', 'create-comment'])
      const by = Object.fromEntries(tools.map((x) => [x.name, x]))
      for (const name of ['search', 'fetch', 'search-skills', 'query-data-source']) assert.equal(by[name]!.annotations?.readOnlyHint, true, name)
      for (const name of ['create-pages', 'update-page', 'create-comment']) assert.equal(by[name]!.annotations?.readOnlyHint, false, name)
      for (const tool of tools) assert.equal(tool.inputSchema.type, 'object', tool.name)
      assert.deepEqual(by['create-pages']!.inputSchema.required, ['parent', 'pages'])
    } finally {
      await client.close()
    }
  })

  test('★ 틀린 토큰이면 connect 가 실패한다(401)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    await assert.rejects(connect(`ntn_${'x'.repeat(40)}`), (e: Error & { code?: number }) => e.code === 401 || /401|Unauthorized/i.test(e.message))
  })

  test('★ 읽기 — search · fetch · query-data-source · 볼 수 없는 페이지는 isError 결과(예외 아님)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const ws = await createBareWorkspace('SDK 읽기')
    const owner = await withToken(await joinAs(ws, await createUser('SDK 읽기 소유자'), 'owner'))
    const member = await withToken(await joinAs(ws, await createUser('SDK 읽기 멤버'), 'member'))
    const open = await createPage(owner.ctx, { title: [textRun('델타 공개글')] })
    const secret = await createPage(owner.ctx, { title: [textRun('델타 비밀글')], privateTop: true })
    const table = must(await createDatabase(owner.ctx, { name: '델타 표' }), '표')
    const schema = must(await getSchema(owner.ctx, table.dataSourceId), '스키마')
    const titleId = schema.properties.find((p) => p.type === 'title')!.id
    const row = must(await createRow(owner.ctx, table.dataSourceId, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('델타 행')] } }] }), '행')

    const client = await connect(member.api)
    try {
      const found = await callTool(client, member, 'search', { query: '델타' })
      assert.notEqual(found.isError, true)
      const text = textOf(found)
      assert.ok(text.includes(open.id) && text.includes(table.id) && text.includes(row.id), text)
      assert.ok(!text.includes(secret.id) && !text.includes('델타 비밀글'), '볼 수 없는 것은 결과에 없다')

      const fetched = await callTool(client, member, 'fetch', { id: open.id })
      assert.notEqual(fetched.isError, true)
      assert.ok(textOf(fetched).includes('델타 공개글'))

      const hidden = await callTool(client, member, 'fetch', { id: secret.id })
      assert.equal(hidden.isError, true, '예외가 아니라 isError 결과')

      const rows = await callTool(client, member, 'query-data-source', { data_source_id: table.dataSourceId })
      assert.notEqual(rows.isError, true)
      assert.ok(textOf(rows).includes('델타 행') && textOf(rows).includes(row.id), textOf(rows))
    } finally {
      await client.close()
    }
  })

  test('★ 쓰기 — create-pages → fetch 로 다시 읽기 · update-page(append) · create-comment', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const ws = await createBareWorkspace('SDK 쓰기')
    const owner = await withToken(await joinAs(ws, await createUser('SDK 쓰기 소유자'), 'owner'))
    const parent = await createPage(owner.ctx, { title: [textRun('엡실론 부모')] })

    const client = await connect(owner.api)
    try {
      const made = await callTool(client, owner, 'create-pages', { parent: { page_id: parent.id }, pages: [{ title: '엡실론 새 글', content: '첫 문단입니다' }] })
      assert.notEqual(made.isError, true, textOf(made))
      const created = UUID.exec(textOf(made).replace(parent.id, ''))?.[0]
      assert.ok(created !== undefined, textOf(made))

      const read = textOf(await callTool(client, owner, 'fetch', { id: created }))
      assert.ok(read.includes('엡실론 새 글') && read.includes('첫 문단입니다'), read)

      const updated = await callTool(client, owner, 'update-page', { page_id: created, content: [{ op: 'append', markdown: '덧붙인 문단입니다' }] })
      assert.notEqual(updated.isError, true, textOf(updated))
      const after = textOf(await callTool(client, owner, 'fetch', { id: created }))
      assert.ok(after.includes('첫 문단입니다') && after.includes('덧붙인 문단입니다'), after)

      // MD-4 — Markdown 엔진의 `update` · `insert`(공식 SDK 가 입력 스키마를 통과시킨다)
      const rewritten = await callTool(client, owner, 'update-page', {
        page_id: created,
        content: [
          { op: 'update', old_str: '덧붙인 문단입니다', new_str: '**고친** 문단입니다' },
          { op: 'insert', markdown: '끼운 문단입니다', position: 'start' },
        ],
      })
      assert.notEqual(rewritten.isError, true, textOf(rewritten))
      const engine = textOf(await callTool(client, owner, 'fetch', { id: created }))
      assert.ok(engine.includes('**고친** 문단입니다') && engine.includes('끼운 문단입니다') && engine.includes('첫 문단입니다') && !engine.includes('덧붙인'), engine)

      const comment = await callTool(client, owner, 'create-comment', { page_id: created, text: 'SDK 에서 단 댓글' })
      assert.notEqual(comment.isError, true, textOf(comment))
    } finally {
      await client.close()
    }
  })
})

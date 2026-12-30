/**
 * 토큰마다 능력 — 읽기 전용 토큰 (MC-4 · F-09-02 · F-09-19 "프롬프트 인젝션" · DB · Valkey)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 API-1] ⑮ · 마이그레이션 0178
 *
 *   ① ★ `/v1` 의 문 — 읽기 전용 토큰은 GET · 질의 · 검색이 되고 쓰기 주소는 403 restricted_resource(노션의 글) · 기본(전부)은 그대로 ·
 *      사용자 읽기가 없으면 사용자 주소 403 인데 자기 자신(me)은 된다 · 이메일은 read_user_emails 가 있을 때만
 *   ② ★ MCP — 읽기 전용 토큰의 tools/list 에 쓰기 도구가 없다 · 불러도 isError(고칠 수 있는 글) · 기록은 denied · update-page 는 연산별
 *   ③ ★ 웹훅 — 받을 수 없는 이벤트는 구독을 거부 · 만든 뒤에 능력이 줄면 코멘트 이벤트는 배달하지 않는다(capability_missing)
 *   ④ ★ 능력 고치기 — 세션만(토큰 컨텍스트는 forbidden) · 곧바로 듣는다 · 감사에 전 · 후(값 없이) · 모르는 값 거부
 */

process.env.AUTH_SECRET ??= 'test-secret-for-capabilities-0123456789'

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { createDiscussion } from '../comment/discussion.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import { reset } from '../rate-limit.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { MCP_RATE_NAMESPACE, MCP_SEARCH_RATE_NAMESPACE, handleMcpPost } from '../mcp/server.ts'
import { createApiToken, listApiTokens, updateApiTokenCapabilities } from './api-token.ts'
import { resolveApiTokenContext } from './api-door.ts'
import { appendBlockChildren, deleteApiBlock, retrieveBlock, updateApiBlock } from './blocks.ts'
import { createApiComment, listApiComments } from './comments.ts'
import { createApiPage, retrievePage, updateApiPage } from './pages.ts'
import { searchApi } from './search.ts'
import { ALL_CAPABILITIES, MISSING_CAPABILITY_MESSAGE, READ_ONLY_CAPABILITIES, type TokenCapability } from './token-capabilities.ts'
import { listApiUsers, usersMe } from './users.ts'
import { v1Route } from './v1.ts'
import { API_RATE_NAMESPACE, NOTION_VERSION } from './v1-protocol.ts'
import { runApiWebhookDelivery } from './webhook-deliver.ts'
import { createApiWebhook, verifyApiWebhook, type ApiWebhookSender } from './webhooks.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

before(async () => {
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
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

// ── 부르기 ──────────────────────────────────────────────────

type Caller = { readonly actor: Actor; readonly api: string; readonly apiId: string }

async function tokenFor(actor: Actor, capabilities?: readonly TokenCapability[]): Promise<Caller> {
  const made = await createApiToken(actor.ctx, { name: `능력 시험 ${randomUUID().slice(0, 6)}`, ...(capabilities === undefined ? {} : { capabilities }) })
  if (!made.ok) throw new Error(made.reason)
  return { actor, api: made.value.token, apiId: made.value.summary.id }
}

async function team(name: string) {
  const ws = await createBareWorkspace(name)
  await joinAs(ws, await createUser(`${name} 대표`), 'owner')
  const me = await joinAs(ws, await createUser(`${name} 멤버`), 'member')
  const page = await createPage(me.ctx, { title: titleFromPlainText('내 페이지') })
  return { ws, me, page }
}

const ROUTES = {
  getPage: v1Route(retrievePage),
  postPage: v1Route(createApiPage),
  patchPage: v1Route(updateApiPage),
  search: v1Route(searchApi),
  getBlock: v1Route(retrieveBlock),
  patchBlock: v1Route(updateApiBlock),
  deleteBlock: v1Route(deleteApiBlock),
  appendChildren: v1Route(appendBlockChildren),
  listComments: v1Route(listApiComments),
  postComment: v1Route(createApiComment),
  usersMe: v1Route(usersMe),
  listUsers: v1Route(listApiUsers),
}

type Reply = { readonly status: number; readonly body: Record<string, unknown> }

async function v1(who: Caller, route: keyof typeof ROUTES, method: string, path: string, params: Record<string, string> = {}, body?: unknown): Promise<Reply> {
  await reset(API_RATE_NAMESPACE, who.apiId)
  const headers: Record<string, string> = { authorization: `Bearer ${who.api}`, 'notion-version': NOTION_VERSION }
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await ROUTES[route](new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), {
    params: Promise.resolve(params),
  })
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

function assertRestricted(r: Reply) {
  assert.equal(r.status, 403, JSON.stringify(r.body))
  assert.equal(r.body.code, 'restricted_resource')
  assert.equal(r.body.message, MISSING_CAPABILITY_MESSAGE)
  assert.equal(r.body.message, 'Insufficient permissions for this endpoint.')
}

const title = (text: string) => ({ title: [{ text: { content: text } }] })

// ── ① /v1 ───────────────────────────────────────────────────

describe('① /v1 의 문', () => {
  test('★ 읽기 전용 토큰 — 읽기 · 검색은 되고 쓰기 주소는 403 restricted_resource · 아무것도 바뀌지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { me, page } = await team('읽기 전용')
    const ro = await tokenFor(me, READ_ONLY_CAPABILITIES)
    const block = page.id

    assert.equal((await v1(ro, 'getPage', 'GET', `/v1/pages/${page.id}`, { page_id: page.id })).status, 200)
    assert.equal((await v1(ro, 'getBlock', 'GET', `/v1/blocks/${block}`, { block_id: block })).status, 200)
    assert.equal((await v1(ro, 'search', 'POST', '/v1/search', {}, { query: '내' })).status, 200, '검색(POST)은 읽기다')
    assert.notEqual((await v1(ro, 'listComments', 'GET', `/v1/comments?block_id=${page.id}`)).status, 403, '코멘트 읽기는 능력 안이다')

    assertRestricted(await v1(ro, 'postPage', 'POST', '/v1/pages', {}, { parent: { page_id: page.id }, properties: title('몰래 만든 것') }))
    assertRestricted(await v1(ro, 'patchPage', 'PATCH', `/v1/pages/${page.id}`, { page_id: page.id }, { properties: title('바꿈') }))
    assertRestricted(await v1(ro, 'patchBlock', 'PATCH', `/v1/blocks/${block}`, { block_id: block }, { paragraph: { rich_text: [] } }))
    assertRestricted(await v1(ro, 'deleteBlock', 'DELETE', `/v1/blocks/${block}`, { block_id: block }))
    assertRestricted(
      await v1(ro, 'appendChildren', 'PATCH', `/v1/blocks/${page.id}/children`, { block_id: page.id }, { children: [{ type: 'paragraph', paragraph: { rich_text: [] } }] }),
    )
    assertRestricted(await v1(ro, 'postComment', 'POST', '/v1/comments', {}, { parent: { page_id: page.id }, rich_text: [{ text: { content: '댓글' } }] }))

    const after = await query<{ n: number }>(`SELECT count(*)::int AS n FROM block WHERE workspace_id = $1 AND type = 'page'`, [me.ctx.workspaceId])
    assert.equal(after[0]!.n, 1, '읽기 전용 토큰이 페이지를 만들지 못했다')
  })

  test('★ 기본(전부)은 지금과 같다 — 쓰기가 되고 · 목록의 능력은 전부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { me, page } = await team('기본')
    const all = await tokenFor(me)
    const made = await v1(all, 'postPage', 'POST', '/v1/pages', {}, { parent: { page_id: page.id }, properties: title('만든 페이지') })
    assert.equal(made.status, 200, JSON.stringify(made.body))
    const listed = await listApiTokens(me.ctx)
    assert.ok(listed.ok)
    assert.deepEqual(listed.value.find((x) => x.id === all.apiId)?.capabilities, [...ALL_CAPABILITIES])
    // 기존 토큰의 기본 — 컬럼의 DEFAULT 가 일곱 모두다
    const row = await query<{ capabilities: string[] }>(`SELECT capabilities FROM api_token WHERE id = $1`, [all.apiId])
    assert.deepEqual(row[0]!.capabilities, [...ALL_CAPABILITIES])
  })

  test('★ 넣기만 · 읽기만 — 능력은 서로 대신하지 못한다(넣기만 있으면 읽지 못한다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { me, page } = await team('넣기만')
    const insertOnly = await tokenFor(me, ['insert_content'])
    assertRestricted(await v1(insertOnly, 'getPage', 'GET', `/v1/pages/${page.id}`, { page_id: page.id }))
    assertRestricted(await v1(insertOnly, 'search', 'POST', '/v1/search', {}, {}))
    assertRestricted(await v1(insertOnly, 'patchPage', 'PATCH', `/v1/pages/${page.id}`, { page_id: page.id }, { properties: title('x') }))
    const made = await v1(insertOnly, 'postPage', 'POST', '/v1/pages', {}, { parent: { page_id: page.id }, properties: title('넣기') })
    assert.equal(made.status, 200, JSON.stringify(made.body))

    const updateOnly = await tokenFor(me, ['update_content'])
    assert.equal((await v1(updateOnly, 'patchPage', 'PATCH', `/v1/pages/${page.id}`, { page_id: page.id }, { properties: title('고침') })).status, 200)
    assertRestricted(await v1(updateOnly, 'postPage', 'POST', '/v1/pages', {}, { parent: { page_id: page.id }, properties: title('x') }))
  })

  test('★ 사용자 — read_users 가 없으면 목록 403 · me 는 어느 토큰이든 · 이메일은 read_user_emails 가 있을 때만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { me } = await team('사용자')
    const noUsers = await tokenFor(me, ['read_content'])
    assertRestricted(await v1(noUsers, 'listUsers', 'GET', '/v1/users'))
    const self = await v1(noUsers, 'usersMe', 'GET', '/v1/users/me')
    assert.equal(self.status, 200, 'users/me 는 능력이 필요 없다')
    assert.deepEqual(self.body.person, {}, '이메일 없이')

    const noEmail = await tokenFor(me, READ_ONLY_CAPABILITIES)
    const list = await v1(noEmail, 'listUsers', 'GET', '/v1/users')
    assert.equal(list.status, 200)
    const results = list.body.results as { person: Record<string, unknown> }[]
    assert.ok(results.length >= 2)
    assert.ok(results.every((u) => !('email' in u.person)), '이메일이 새지 않는다')

    const withEmail = await tokenFor(me, ['read_users', 'read_user_emails'])
    const full = await v1(withEmail, 'listUsers', 'GET', '/v1/users')
    assert.equal(full.status, 200)
    assert.ok((full.body.results as { person: { email?: unknown } }[]).some((u) => typeof u.person.email === 'string'))
    assert.equal(typeof (await v1(withEmail, 'usersMe', 'GET', '/v1/users/me')).body.person, 'object')
  })
})

// ── ② MCP ───────────────────────────────────────────────────

const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }

async function mcp(who: Caller, method: string, params: Record<string, unknown> = {}): Promise<{ status: number; body: any }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  await reset(MCP_RATE_NAMESPACE, who.apiId)
  await reset(MCP_SEARCH_RATE_NAMESPACE, who.apiId)
  const name: Record<string, string> = typeof params.name === 'string' ? { 'mcp-name': params.name } : {}
  const res = await handleMcpPost(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${who.api}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': method,
        ...name,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }),
    }),
  )
  const text = await res.text()
  return { status: res.status, body: text === '' ? null : JSON.parse(text) }
}

const tools = async (who: Caller): Promise<string[]> => {
  const r = await mcp(who, 'tools/list')
  assert.equal(r.status, 200)
  return (r.body.result.tools as { name: string }[]).map((x) => x.name)
}

async function callTool(who: Caller, name: string, args: unknown): Promise<{ text: string; isError: boolean }> {
  const r = await mcp(who, 'tools/call', { name, arguments: args })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return { text: r.body.result.content[0].text as string, isError: r.body.result.isError === true }
}

const callRows = (tokenId: string) =>
  query<{ tool: string; status: string }>(`SELECT tool, status FROM mcp_tool_call WHERE api_token_id = $1 ORDER BY created_at, id`, [tokenId])

describe('② MCP', () => {
  test('★ tools/list — 읽기 전용 토큰은 읽는 도구만 보인다 · 전부는 여섯 · 넣기만 있으면 create-pages · update-page', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { me } = await team('MCP 목록')
    assert.deepEqual(await tools(await tokenFor(me, READ_ONLY_CAPABILITIES)), ['search', 'fetch', 'search-skills', 'query-data-source'])
    assert.deepEqual(await tools(await tokenFor(me)), ['search', 'fetch', 'search-skills', 'query-data-source', 'create-pages', 'update-page', 'create-comment'])
    assert.deepEqual(await tools(await tokenFor(me, ['insert_content'])), ['create-pages', 'update-page'])
    assert.deepEqual(await tools(await tokenFor(me, ['read_content', 'insert_comments'])), ['search', 'fetch', 'search-skills', 'query-data-source', 'create-comment'])
  })

  test('★ 불러도 isError — 고칠 수 있는 글 · 기록은 denied · 아무것도 쓰이지 않는다 · 읽기는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { me, page } = await team('MCP 거부')
    const ro = await tokenFor(me, READ_ONLY_CAPABILITIES)

    const created = await callTool(ro, 'create-pages', { parent: { page_id: page.id }, pages: [{ title: '몰래' }] })
    assert.equal(created.isError, true)
    assert.equal(created.text, `This token can't create pages. Ask the token owner to enable "Insert content" in Settings → API tokens.`)
    const commented = await callTool(ro, 'create-comment', { page_id: page.id, text: '댓글' })
    assert.equal(commented.isError, true)
    assert.match(commented.text, /enable "Insert comments" in Settings → API tokens\.$/)

    // update-page 는 연산별 — 붙이기는 insert_content · 제목 · 속성 · replace_text 는 update_content · 한 호출에 필요한 것을 모두
    const append = await callTool(ro, 'update-page', { page_id: page.id, content: [{ op: 'append', markdown: '붙임' }] })
    assert.match(append.text, /enable "Insert content" in Settings/)
    const rename = await callTool(ro, 'update-page', { page_id: page.id, title: '새 제목' })
    assert.match(rename.text, /enable "Update content" in Settings/)
    const both = await callTool(ro, 'update-page', { page_id: page.id, title: '새 제목', content: [{ op: 'append', markdown: '붙임' }] })
    assert.match(both.text, /enable "Update content" and "Insert content" in Settings/)

    const rows = await callRows(ro.apiId)
    assert.deepEqual(rows.map((r) => [r.tool, r.status]), [
      ['create-pages', 'denied'],
      ['create-comment', 'denied'],
      ['update-page', 'denied'],
      ['update-page', 'denied'],
      ['update-page', 'denied'],
    ])
    const count = await query<{ n: number }>(`SELECT count(*)::int AS n FROM block WHERE workspace_id = $1 AND type = 'page'`, [me.ctx.workspaceId])
    assert.equal(count[0]!.n, 1)

    // 읽기는 된다 · fetch "self" 는 어느 토큰이든
    const fetched = await callTool(ro, 'fetch', { id: page.id })
    assert.equal(fetched.isError, false, fetched.text)
    const insertOnly = await tokenFor(me, ['insert_content'])
    assert.equal((await callTool(insertOnly, 'fetch', { id: 'self' })).isError, false)
    const blocked = await callTool(insertOnly, 'fetch', { id: page.id })
    assert.equal(blocked.isError, true)
    assert.match(blocked.text, /enable "Read content"/)
  })

  test('★ 능력이 있으면 쓰기가 된다 — 넣기 + 고치기 + 코멘트(곱: 사람의 권한이 있는 곳에서)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { me, page } = await team('MCP 허용')
    const writer = await tokenFor(me)
    const made = await callTool(writer, 'create-pages', { parent: { page_id: page.id }, pages: [{ title: '허용된 것' }] })
    assert.equal(made.isError, false, made.text)
    const updated = await callTool(writer, 'update-page', { page_id: page.id, title: '새 제목', content: [{ op: 'append', markdown: '붙임' }] })
    assert.equal(updated.isError, false, updated.text)
    assert.equal((await callTool(writer, 'create-comment', { page_id: page.id, text: '댓글' })).isError, false)
    assert.ok((await callRows(writer.apiId)).every((r) => r.status === 'ok'))
  })
})

// ── ③ 웹훅 ──────────────────────────────────────────────────

const HOOK = 'https://hooks.example.com/notion/events'

function receiver(): { send: ApiWebhookSender; got: string[] } {
  const got: string[] = []
  return { got, send: async (_url, json) => (got.push(json), { ok: true, status: 200 }) }
}

async function subscribeWith(who: Actor, capabilities: readonly TokenCapability[], eventTypes: string[]) {
  const token = await tokenFor(who, capabilities)
  const r = receiver()
  const made = await createApiWebhook(who.ctx, token.apiId, { url: HOOK, eventTypes }, { send: r.send })
  if (!made.ok) return { token, made, id: '' }
  const secret = (JSON.parse(r.got[0]!) as { verification_token: string }).verification_token
  const verified = await verifyApiWebhook(who.ctx, token.apiId, made.value.id, secret)
  if (!verified.ok) throw new Error(`확인: ${verified.reason}`)
  return { token, made, id: made.value.id }
}

describe('③ 웹훅', () => {
  test('★ 받을 수 없는 이벤트는 구독을 거부한다 — 내용은 read_content · 코멘트는 read_comments', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { me } = await team('웹훅 거부')
    const noComments = await subscribeWith(me, ['read_content'], ['page.created', 'comment.created'])
    assert.deepEqual(noComments.made, { ok: false, reason: 'events_not_allowed' })
    const commentsOnly = await subscribeWith(me, ['read_comments'], ['page.created'])
    assert.deepEqual(commentsOnly.made, { ok: false, reason: 'events_not_allowed' })
    const fine = await subscribeWith(me, ['read_content'], ['page.created', 'data_source.content_updated'])
    assert.ok(fine.made.ok)
  })

  test('★ 만든 뒤에 능력이 줄면 코멘트 이벤트는 배달하지 않는다(capability_missing) · 내용 이벤트는 그대로 간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, me } = await team('웹훅 건너뜀')
    const hook = await subscribeWith(me, ALL_CAPABILITIES, ['page.created', 'comment.created'])
    assert.ok(hook.made.ok)
    // 능력을 줄인다 — 읽기 전용에서 코멘트 읽기를 뺀다
    const cut = await updateApiTokenCapabilities(me.ctx, hook.token.apiId, ['read_content'])
    assert.ok(cut.ok)

    const page = await createPage(me.ctx, { title: titleFromPlainText('이벤트') })
    const said = await createDiscussion(me.ctx, { pageId: page.id, richText: [textRun('코멘트')] })
    assert.ok(said.ok)

    const r = receiver()
    await runApiWebhookDelivery(new Date(Date.now() + 60_000), { workspaces: [ws], send: r.send })
    const rows = await query<{ type: string; status: string; skip_reason: string | null }>(
      `SELECT type, status, skip_reason FROM api_webhook_event WHERE subscription_id = $1 AND type IN ('page.created', 'comment.created') ORDER BY seq`,
      [hook.id],
    )
    assert.deepEqual(rows.find((x) => x.type === 'comment.created'), { type: 'comment.created', status: 'skipped', skip_reason: 'capability_missing' })
    assert.equal(rows.find((x) => x.type === 'page.created')?.status, 'delivered')
    assert.ok(r.got.every((j) => !j.includes('comment.created')), '코멘트 이벤트는 밖으로 나가지 않았다')
  })
})

// ── ④ 능력 고치기 ───────────────────────────────────────────

describe('④ 능력 고치기', () => {
  test('★ 세션만 · 자기 것만 · 곧바로 듣는다 · 모르는 값 거부 · 감사에 전 · 후(값 없이)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, me, page } = await team('능력 고치기')
    const other = await joinAs(ws, await createUser('다른 멤버'), 'member')
    const who = await tokenFor(me, READ_ONLY_CAPABILITIES)

    assertRestricted(await v1(who, 'postPage', 'POST', '/v1/pages', {}, { parent: { page_id: page.id }, properties: title('아직') }))

    // 토큰의 컨텍스트로는 못 고친다 — 토큰이 자기 능력을 넓히지 못한다
    const tokenCtx = await resolveApiTokenContext(who.api)
    assert.ok(tokenCtx !== null)
    assert.deepEqual(await updateApiTokenCapabilities(tokenCtx, who.apiId, [...ALL_CAPABILITIES]), { ok: false, reason: 'forbidden' })
    // 남의 것 · 모르는 id · 모르는 값 · 빈 목록 · 이메일만
    assert.deepEqual(await updateApiTokenCapabilities(other.ctx, who.apiId, [...ALL_CAPABILITIES]), { ok: false, reason: 'not_found' })
    assert.deepEqual(await updateApiTokenCapabilities(me.ctx, 'nope', [...ALL_CAPABILITIES]), { ok: false, reason: 'not_found' })
    assert.deepEqual(await updateApiTokenCapabilities(me.ctx, who.apiId, ['read_content', 'sudo']), { ok: false, reason: 'invalid_capabilities' })
    assert.deepEqual(await updateApiTokenCapabilities(me.ctx, who.apiId, []), { ok: false, reason: 'invalid_capabilities' })
    assert.deepEqual(await updateApiTokenCapabilities(me.ctx, who.apiId, ['read_content', 'read_user_emails']), { ok: false, reason: 'invalid_capabilities' })
    assertRestricted(await v1(who, 'postPage', 'POST', '/v1/pages', {}, { parent: { page_id: page.id }, properties: title('아직') }))

    // 고친다 — 곧바로 듣는다
    const next = ['read_content', 'insert_content'] as const
    const changed = await updateApiTokenCapabilities(me.ctx, who.apiId, [...next])
    assert.ok(changed.ok)
    assert.deepEqual(changed.value.capabilities, [...next])
    assert.equal((await v1(who, 'postPage', 'POST', '/v1/pages', {}, { parent: { page_id: page.id }, properties: title('이제') })).status, 200)
    assertRestricted(await v1(who, 'patchPage', 'PATCH', `/v1/pages/${page.id}`, { page_id: page.id }, { properties: title('못 고침') }))

    const audit = await query<{ metadata: Record<string, unknown> }>(
      `SELECT metadata FROM audit_event WHERE actor_user_id = $1 AND event_type = 'account.security_changed' AND metadata->>'change' = 'api_token_capabilities_changed'`,
      [me.userId],
    )
    assert.equal(audit.length, 1)
    assert.equal(audit[0]!.metadata.tokenId, who.apiId)
    assert.deepEqual(audit[0]!.metadata.from, [...READ_ONLY_CAPABILITIES])
    assert.deepEqual(audit[0]!.metadata.to, [...next])
    assert.ok(!JSON.stringify(audit).includes(who.api.slice(4)), '감사에 토큰 값이 없다')
  })

  test('만들 때의 능력 — 모르는 값은 invalid_capabilities · 감사의 만들기에 능력이 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { me } = await team('만들 때')
    assert.deepEqual(await createApiToken(me.ctx, { name: 'x', capabilities: ['nope'] }), { ok: false, reason: 'invalid_capabilities' })
    assert.deepEqual(await createApiToken(me.ctx, { name: 'x', capabilities: [] }), { ok: false, reason: 'invalid_capabilities' })
    const made = await tokenFor(me, READ_ONLY_CAPABILITIES)
    const audit = await query<{ metadata: Record<string, unknown> }>(
      `SELECT metadata FROM audit_event WHERE actor_user_id = $1 AND metadata->>'change' = 'api_token_created' AND metadata->>'tokenId' = $2`,
      [me.userId, made.apiId],
    )
    assert.deepEqual(audit[0]?.metadata.capabilities, [...READ_ONLY_CAPABILITIES])
  })
})

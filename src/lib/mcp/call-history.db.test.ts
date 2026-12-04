/**
 * 내 MCP 호출 기록 읽기 (MC-3 · F-09-19 · DB · Valkey)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-3]
 *
 *   ★ 남의 토큰 기록은 안 보인다(not_found) · 토큰 컨텍스트로 부르면 forbidden
 *   ★ 대상 제목은 지금 볼 수 있을 때만 — 못 보면 "볼 수 없는 페이지" · 지웠으면 "지운 페이지"
 *   ★ 최근 순 · 50개 상한
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { resolveApiTokenContext } from '../api/api-door.ts'
import { createApiToken } from '../api/api-token.ts'
import { createPage } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { query } from '../db/pool.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { reset } from '../rate-limit.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { listMyMcpCalls } from './call-history.ts'
import { MCP_DELETED_TARGET, MCP_HIDDEN_TARGET, mcpTargetText } from './call-history-format.ts'
import { MCP_RATE_NAMESPACE, MCP_SEARCH_RATE_NAMESPACE, handleMcpPost } from './server.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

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
  }
})

after(async () => {
  const { closePool } = await import('../db/pool.ts')
  await closePool()
  const { closeValkey } = await import('../valkey.ts')
  await closeValkey()
})

type Caller = Actor & { readonly api: string; readonly apiId: string }

async function withToken(actor: Actor): Promise<Caller> {
  const made = await createApiToken(actor.ctx, { name: 'MC3 기록' })
  if (!made.ok) throw new Error(made.reason)
  return { ...actor, api: made.value.token, apiId: made.value.summary.id }
}

const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }

async function fetchTool(who: Caller, id: string): Promise<void> {
  await reset(MCP_RATE_NAMESPACE, who.apiId)
  await reset(MCP_SEARCH_RATE_NAMESPACE, who.apiId)
  const res = await handleMcpPost(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${who.api}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': 'fetch',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fetch', arguments: { id }, _meta: META } }),
    }),
  )
  assert.equal(res.status, 200)
}

async function world() {
  const ws = await createBareWorkspace('MC3 기록')
  const owner = await withToken(await joinAs(ws, await createUser('대표'), 'owner'))
  const member = await withToken(await joinAs(ws, await createUser('멤버'), 'member'))
  return { ws, owner, member }
}

const must = <T>(r: { ok: boolean; value?: T; reason?: string }, what: string): T => {
  if (!r.ok) throw new Error(`${what} 준비 실패: ${r.reason}`)
  return r.value as T
}

describe('내 MCP 호출 기록', () => {
  test('★ 최근 순 · 내 토큰의 것만 · 남의 토큰 id 는 not_found · 토큰 컨텍스트는 forbidden', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await world()
    const page = await createPage(owner.ctx, { title: [textRun('기록 페이지')] })
    await fetchTool(owner, page.id)
    await fetchTool(owner, page.id)
    await fetchTool(member, 'self')

    const mine = await listMyMcpCalls(owner.ctx, owner.apiId)
    assert.ok(mine.ok)
    if (!mine.ok) return
    assert.equal(mine.value.length, 2)
    assert.ok(mine.value[0].at >= mine.value[1].at, '최근 순')
    assert.deepEqual(new Set(mine.value.map((c) => c.tool)), new Set(['fetch']))
    assert.equal(mcpTargetText(mine.value[0]), '기록 페이지')

    assert.deepEqual(await listMyMcpCalls(member.ctx, owner.apiId), { ok: false, reason: 'not_found' }, '남의 토큰')
    assert.deepEqual(await listMyMcpCalls(owner.ctx, member.apiId), { ok: false, reason: 'not_found' })
    const asToken = await resolveApiTokenContext(owner.api)
    assert.ok(asToken)
    if (asToken === null) return
    assert.deepEqual(await listMyMcpCalls(asToken, owner.apiId), { ok: false, reason: 'forbidden' }, '토큰으로 온 컨텍스트')
  })

  test('★ 대상 제목은 지금 볼 수 있을 때만 — 못 보게 되면 "볼 수 없는 페이지" · 지웠으면 "지운 페이지"', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await world()
    const db = must(await createDatabase(owner.ctx, { name: '비밀 표', privateTop: true }), '표')
    assert.ok((await grantAccess(owner.ctx, db.id, { type: 'user', id: member.userId }, 'view')).ok)
    await fetchTool(member, db.id)
    const visible = await listMyMcpCalls(member.ctx, member.apiId)
    assert.ok(visible.ok)
    assert.equal(visible.ok && mcpTargetText(visible.value[0]), '비밀 표')

    assert.ok((await stopInheriting(owner.ctx, db.id)).ok)
    assert.ok((await revokeAccess(owner.ctx, db.id, { type: 'user', id: member.userId })).ok)
    const hidden = await listMyMcpCalls(member.ctx, member.apiId)
    assert.ok(hidden.ok)
    if (!hidden.ok) return
    assert.equal(hidden.value[0].targetState, 'hidden')
    assert.equal(hidden.value[0].targetTitle, null)
    assert.equal(mcpTargetText(hidden.value[0]), MCP_HIDDEN_TARGET)
    assert.ok(!JSON.stringify(hidden.value).includes('비밀 표'), '제목이 새지 않는다')

    // 지운 것 — 내가 볼 수 있던 페이지를 휴지통으로
    const page = await createPage(owner.ctx, { title: [textRun('곧 지울 글')] })
    await fetchTool(owner, page.id)
    await trashPage(owner.ctx, asBlockId(page.id))
    const gone = await listMyMcpCalls(owner.ctx, owner.apiId)
    assert.ok(gone.ok)
    if (!gone.ok) return
    assert.equal(mcpTargetText(gone.value[0]), MCP_DELETED_TARGET)
    assert.ok(!JSON.stringify(gone.value).includes('곧 지울 글'))
  })

  test('대상이 없는 호출은 "—" · 50개까지만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    await fetchTool(owner, 'self')
    const one = await listMyMcpCalls(owner.ctx, owner.apiId)
    assert.ok(one.ok)
    assert.equal(one.ok && mcpTargetText(one.value[0]), '—')
    await query(
      `INSERT INTO mcp_tool_call (workspace_id, user_id, api_token_id, tool, status, args_digest, duration_ms)
       SELECT workspace_id, user_id, id, 'search', 'ok', repeat('a', 64), 1 FROM api_token, generate_series(1, 60) WHERE id = $1`,
      [owner.apiId],
    )
    const many = await listMyMcpCalls(owner.ctx, owner.apiId)
    assert.ok(many.ok)
    assert.equal(many.ok && many.value.length, 50)
  })
})

/**
 * 페이지 링크 블록 — F-02-13 (LB-1 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 LB-1]
 *
 *   ★ 저장 → `link_edge` · 백링크 → 지우면 빠진다
 *   ★ 볼 수 없는 대상의 이름이 어느 응답에도 없다 — 이름 지도 · API 블록 · Markdown · 내보내기 · 공개 읽기
 *   ★ 휴지통의 대상 · 데이터베이스 대상
 *   ★ 복제 — 사본 안의 대상은 사본으로
 *   ★ 공개 API — 붙이기는 볼 수 있는 대상만 · 고치기는 400 · Markdown 고치기가 블록을 잃지 않는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createApiToken } from '../api/api-token.ts'
import { appendBlockChildren, retrieveBlockChildren, updateApiBlock } from '../api/blocks.ts'
import { updatePageMarkdown } from '../api/page-markdown.ts'
import { v1Route } from '../api/v1.ts'
import { API_RATE_NAMESPACE, NOTION_VERSION } from '../api/v1-protocol.ts'
import type { EditorBlock } from '../editor/document.ts'
import { createDatabase } from '../database/database.ts'
import { resolveExportMentions } from '../export/download.ts'
import { readPageMarkdown } from '../export/page-markdown.ts'
import { readExportSnapshot } from '../export/snapshot.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { publishPage } from '../publish/public-link.ts'
import { readPublicPage } from '../publish/public-read.ts'
import { reset } from '../rate-limit.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { duplicatePage } from './duplicate.ts'
import { listBacklinks } from './link-edges.ts'
import { linkedPageIdOf } from './link-to-page-block.ts'
import { loadMentionLabels, mentionIdsOf } from './mention-candidates.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { loadPageBody, savePageBody } from './save-page-body.ts'
import { trashPage } from './trash.ts'
import { query } from '../db/pool.ts'
import { withReadTransaction } from '../db/tx.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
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

const SECRET = '몰래둔제목LB1'

const link = (pageId: string, id: string = randomUUID()): EditorBlock => ({ id, type: 'link_to_page', title: [], properties: { page_id: pageId }, format: {}, children: [] })

const mk = async (actor: Actor, title: string, parentPageId: string | null = null): Promise<string> =>
  (await createPage(actor.ctx, { parentPageId: parentPageId as never, title: titleFromPlainText(title) })).id

async function save(actor: Actor, pageId: string, blocks: readonly EditorBlock[]): Promise<void> {
  const body = await loadPageBody(actor.ctx, pageId as never)
  assert.ok(body !== null)
  const saved = await savePageBody(actor.ctx, pageId as never, { blocks: [...blocks] }, { expectedVersion: body.version })
  assert.equal(saved.ok, true, JSON.stringify(saved))
}

const bodyOf = async (actor: Actor, pageId: string): Promise<EditorBlock[]> => {
  const body = await loadPageBody(actor.ctx, pageId as never)
  assert.ok(body !== null)
  return [...body.doc.blocks]
}

const edgesOf = async (pageId: string): Promise<string[]> =>
  (await query<{ target_id: string }>(`SELECT target_id FROM link_edge WHERE source_page_id = $1 AND target_kind = 'page' ORDER BY target_id`, [pageId])).map((r) => r.target_id)

async function onlyOwner(owner: Actor, pageId: string): Promise<void> {
  assert.equal((await stopInheriting(owner.ctx, pageId)).ok, true)
  assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
}

// ── API ──────────────────────────────────────────────────────────────

const routes = { children: v1Route(retrieveBlockChildren), append: v1Route(appendBlockChildren), patch: v1Route(updateApiBlock), markdown: v1Route(updatePageMarkdown) }

async function tokenOf(actor: Actor) {
  const made = await createApiToken(actor.ctx, { name: 'LB-1 시험' })
  if (!made.ok) throw new Error(made.reason)
  return { api: made.value.token, apiId: made.value.summary.id }
}

async function call(who: { api: string; apiId: string }, route: keyof typeof routes, method: string, path: string, params: Record<string, string>, body?: unknown) {
  await reset(API_RATE_NAMESPACE, who.apiId)
  const res = await routes[route](
    new Request(`http://localhost${path}`, {
      method,
      headers: { authorization: `Bearer ${who.api}`, 'notion-version': NOTION_VERSION, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve(params) },
  )
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

const LINKS = { origin: 'https://app.test', pageUrl: (id: string) => `https://app.test/p/${id}`, fileUrl: (id: string) => ({ url: `https://app.test/f/${id}`, expiry_time: new Date(0).toISOString() }) }

async function world() {
  const ws = await createBareWorkspace('페이지 링크')
  const owner = await joinAs(ws, await createUser('LB 소유자'), 'owner')
  const member = await joinAs(ws, await createUser('LB 멤버'), 'member')
  return { ws, owner, member }
}

describe('페이지 링크 블록 (DB)', () => {
  test('★ 저장하면 백링크 엣지가 서고 지우면 빠진다 · 데이터베이스 대상도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const target = await mk(owner, '대상')
    const made = await createDatabase(owner.ctx, { name: '대상 표' })
    assert.ok(made.ok, JSON.stringify(made))
    const source = await mk(owner, '원본')
    await save(owner, source, [link(target), link(made.value.id)])
    assert.deepEqual(await edgesOf(source), [target, made.value.id].sort())
    const back = await withReadTransaction((tx) => listBacklinks(tx, owner.ctx, target))
    assert.deepEqual(back.map((b) => b.pageId), [source])
    await save(owner, source, [])
    assert.deepEqual(await edgesOf(source), [])
  })

  test('★ 볼 수 없는 · 휴지통의 대상 — 이름이 어느 응답에도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await world()
    const secret = await mk(owner, SECRET)
    await onlyOwner(owner, secret)
    const gone = await mk(owner, `${SECRET}휴지통`)
    const source = await mk(owner, '원본')
    await save(owner, source, [link(secret), link(gone)])
    assert.equal((await trashPage(owner.ctx, gone as never)).pageId, gone)

    const blocks = await bodyOf(member, source)
    assert.deepEqual(blocks.slice(0, 2).map((b) => linkedPageIdOf(b.properties)), [secret, gone])
    const ids = mentionIdsOf({ blocks })
    const labels = await loadMentionLabels(member.ctx, ids)
    assert.ok(!JSON.stringify(labels).includes(SECRET), JSON.stringify(labels))
    // 같은 지도를 소유자가 물으면 이름이 있다 — 위의 "없다" 가 빈 지도 때문이 아니다
    assert.ok(JSON.stringify(await loadMentionLabels(owner.ctx, ids)).includes(SECRET))

    const token = await tokenOf(member)
    const api = await call(token, 'children', 'GET', `/v1/blocks/${source}/children`, { block_id: source })
    assert.equal(api.status, 200, JSON.stringify(api.body))
    assert.ok(!JSON.stringify(api.body).includes(SECRET))

    const md = await readPageMarkdown(member.ctx, source, LINKS, { heading: false, truncate: false })
    assert.ok(md.ok)
    assert.ok(!md.markdown.includes(SECRET), md.markdown)
    assert.ok(md.markdown.includes('(inaccessible page)'), md.markdown)

    const snapshot = await readExportSnapshot(member.ctx, { kind: 'page', rootId: source })
    assert.ok(snapshot.ok)
    const resolved = await resolveExportMentions(member.ctx, snapshot.value)
    const root = resolved.nodes.get(source)
    assert.ok(root?.kind === 'page')
    assert.ok(!JSON.stringify(root.doc).includes(SECRET))
    assert.ok(JSON.stringify(root.doc).includes('(inaccessible page)'))

    const published = await publishPage(owner.ctx, source)
    assert.ok(published.ok, JSON.stringify(published))
    const view = await readPublicPage(published.value.token!)
    assert.ok(view.ok)
    // 게시하지 않은 대상 — 제목이 실리지 않는다
    assert.ok(!JSON.stringify(view.value, (_k, v) => (v instanceof Map ? [...v] : v)).includes(SECRET))
  })

  test('★ 복제 — 사본 안의 대상은 사본을 · 바깥 대상은 원본을 가리킨다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const outside = await mk(owner, '바깥')
    const root = await mk(owner, '뿌리')
    const child = await mk(owner, '아이', root)
    const before = await bodyOf(owner, root)
    await save(owner, root, [...before, link(child), link(outside)])

    const copied = await duplicatePage(owner.ctx, root as never)
    const blocks = await bodyOf(owner, copied.page.id)
    const copyChild = blocks.find((b) => b.type === 'page')?.id
    assert.ok(copyChild !== undefined && copyChild !== child)
    assert.deepEqual(blocks.filter((b) => b.type === 'link_to_page').map((b) => linkedPageIdOf(b.properties)), [copyChild, outside])
  })

  test('★ API — 붙이기는 볼 수 있는 대상만 · 고치기는 400 · Markdown 고치기가 블록을 지킨다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await world()
    const secret = await mk(owner, SECRET)
    await onlyOwner(owner, secret)
    const open = await mk(owner, '열린 대상')
    const made = await createDatabase(owner.ctx, { name: '열린 표' })
    assert.ok(made.ok)
    const source = await mk(owner, '원본')
    const token = await tokenOf(member)
    const append = (payload: unknown) => call(token, 'append', 'PATCH', `/v1/blocks/${source}/children`, { block_id: source }, { children: [{ type: 'link_to_page', link_to_page: payload }] })

    const hidden = await append({ type: 'page_id', page_id: secret })
    const missing = await append({ type: 'page_id', page_id: randomUUID() })
    assert.equal(hidden.status, 400, JSON.stringify(hidden.body))
    assert.equal(missing.status, 400)
    const shape = (reply: { body: Record<string, unknown> }) => String(reply.body.message).replace(/[0-9a-f-]{36}/g, '<id>')
    assert.equal(shape(hidden), shape(missing), '볼 수 없는 것과 없는 것의 답이 같다')
    assert.equal((await append({ type: 'database_id', database_id: open })).status, 400, '종류가 다르면 거절')

    const first = await append({ type: 'page_id', page_id: open })
    assert.equal(first.status, 200, JSON.stringify(first.body))
    const second = await append({ type: 'database_id', database_id: made.value.id })
    assert.equal(second.status, 200, JSON.stringify(second.body))
    const listed = await call(token, 'children', 'GET', `/v1/blocks/${source}/children`, { block_id: source })
    const results = (listed.body.results as Record<string, unknown>[]).filter((r) => r.type === 'link_to_page')
    assert.deepEqual(results.map((r) => r.link_to_page), [{ type: 'page_id', page_id: open }, { type: 'database_id', database_id: made.value.id }])

    const id = String(results[0]!.id)
    const updated = await call(token, 'patch', 'PATCH', `/v1/blocks/${id}`, { block_id: id }, { link_to_page: { type: 'page_id', page_id: made.value.id } })
    assert.equal(updated.status, 400, JSON.stringify(updated.body))

    // Markdown 고치기 — 손대지 않은 링크 줄(볼 수 없게 된 것 포함)은 블록이 그대로다
    await onlyOwner(owner, open)
    const linksBefore = (await bodyOf(owner, source)).filter((b) => b.type === 'link_to_page').map((b) => [b.id, linkedPageIdOf(b.properties)])
    const patched = await call(token, 'markdown', 'PATCH', `/v1/pages/${source}/markdown`, { page_id: source }, { type: 'insert_content', insert_content: { content: '덧붙인 줄', position: { type: 'end' } } })
    assert.equal(patched.status, 200, JSON.stringify(patched.body))
    const linksAfter = (await bodyOf(owner, source)).filter((b) => b.type === 'link_to_page').map((b) => [b.id, linkedPageIdOf(b.properties)])
    assert.deepEqual(linksAfter, linksBefore)
  })
})

/**
 * 사이드바 구역의 마지막 수정순 — `loadSidebarLive(ctx, 쿠키)` (SS-2 · F-02-03 · DB)
 *
 * 정본: 00-canonical-data-model.md [보강 SS-2]
 *
 *   ① ★ 시각의 출처 — 본문을 고치면 · 제목을 바꾸면 `block.last_edited_at` 이 늦어지고 그 줄이 맨 위로 · 검색 색인의 시각과 같다
 *   ② ★ 하위 페이지는 본문 순서 · 켠 구역이 없으면 값이 전과 같다
 *   ③ ★ 권한 — 못 보는 페이지는 늘어놓아도 드러나지 않는다 · 시각은 값에 싣지 않는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { asBlockId, type BlockId } from '../ids.ts'
import { createPage, renamePage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { addFavorite } from './recent.ts'
import { loadSidebarLive } from './sidebar-data.ts'
import { query } from '../db/pool.ts'
import { randomUUID } from 'node:crypto'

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
  }
})

/** 워크스페이스 구역을 마지막 수정순으로(쿠키의 값). */
const EDITED = 'ftspwer'

async function world() {
  const workspaceId = await createBareWorkspace('사이드바 정렬')
  const owner: Actor = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const member: Actor = await joinAs(workspaceId, await createUser('김멤버'), 'member')
  const mk = async (title: string, parentPageId: BlockId | null = null): Promise<BlockId> =>
    (await createPage(owner.ctx, { parentPageId, title: titleFromPlainText(title) })).id
  const order = async (actor: Actor, cookie = EDITED) => (await loadSidebarLive(actor.ctx, cookie)).tree.map((n) => n.id)
  const stamps = async (id: string) =>
    (
      await query<{ block: string; search: string }>(
        `SELECT b.last_edited_at::text AS block, s.last_edited_at::text AS search FROM block b JOIN search_document s ON s.doc_id = b.id WHERE b.id = $1`,
        [id],
      )
    )[0]!
  return { owner, member, mk, order, stamps }
}

const paragraph = (text: string) => ({
  blocks: [{ id: randomUUID(), type: 'paragraph', title: titleFromPlainText(text), props: {}, format: {}, children: [] }],
})

describe('사이드바의 마지막 수정순 (SS-2)', () => {
  test('★ ① 본문 고치기 · 제목 바꾸기가 그 줄을 맨 위로 — 시각은 block.last_edited_at(검색 색인과 같다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const [a, b, c] = [await w.mk('가'), await w.mk('나'), await w.mk('다')]
    assert.deepEqual(await w.order(w.owner, ''), [a, b, c], '전제 — 직접 정한 차례')
    assert.deepEqual(await w.order(w.owner), [c, b, a], '늦게 만든 것부터')
    const before = (await w.stamps(b)).block
    assert.equal((await savePageBody(w.owner.ctx, asBlockId(b), paragraph('본문') as never)).ok, true)
    const edited = await w.stamps(b)
    assert.notEqual(edited.block, before)
    assert.equal(edited.search, edited.block)
    assert.deepEqual(await w.order(w.owner), [b, c, a])
    await renamePage(w.owner.ctx, asBlockId(a), titleFromPlainText('가 새 이름'))
    assert.deepEqual(await w.order(w.owner), [a, b, c])
    assert.deepEqual(await w.order(w.owner, ''), [a, b, c])
  })

  test('★ ② 하위 페이지는 본문 순서 · 켠 구역이 없으면 전과 같은 값 · 즐겨찾기도 늘어놓는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const parent = await w.mk('윗글')
    const [x, y] = [await w.mk('아랫글 하나', parent), await w.mk('아랫글 둘', parent)]
    const other = await w.mk('다른 글')
    await addFavorite(w.owner.ctx, other)
    await addFavorite(w.owner.ctx, y)
    await renamePage(w.owner.ctx, asBlockId(y), titleFromPlainText('아랫글 둘 새 이름'))
    const sorted = await loadSidebarLive(w.owner.ctx, 'fetspwer')
    assert.deepEqual(sorted.tree.find((n) => n.id === parent)?.children.map((n) => n.id), [x, y])
    assert.deepEqual(sorted.favorites.map((r) => r.id), [y, other])
    const plain = await loadSidebarLive(w.owner.ctx)
    assert.deepEqual(plain.favorites.map((r) => r.id), [other, y])
    assert.deepEqual({ ...(await loadSidebarLive(w.owner.ctx, 'ftcspwr')), at: 0 }, { ...plain, at: 0 })
  })

  test('★ ③ 못 보는 페이지는 늘어놓아도 없다 · 시각은 값에 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const [a, secret, b] = [await w.mk('열린 하나'), await w.mk('숨긴 글'), await w.mk('열린 둘')]
    assert.equal((await stopInheriting(w.owner.ctx, secret)).ok, true)
    assert.equal((await grantAccess(w.owner.ctx, secret, { type: 'user', id: w.owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(w.owner.ctx, secret, { type: 'workspace_everyone' })).ok, true)
    await renamePage(w.owner.ctx, asBlockId(secret), titleFromPlainText('숨긴 글 새 이름'))
    const theirs = await loadSidebarLive(w.member.ctx, EDITED)
    assert.deepEqual(theirs.tree.map((n) => n.id), [b, a])
    assert.equal(JSON.stringify(theirs).includes(secret), false)
    assert.deepEqual(Object.keys(theirs.tree[0]!).sort(), ['canAddChild', 'children', 'hasChildren', 'icon', 'id', 'kind', 'title'])
    assert.deepEqual(await w.order(w.owner), [secret, b, a])
  })
})

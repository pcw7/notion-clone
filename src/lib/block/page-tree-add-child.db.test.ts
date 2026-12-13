/**
 * 사이드바 트리의 `canAddChild` — [보강 SB-1]
 *
 * 화면(`+` 를 세운다)과 서버의 문(`createPage` 의 `lockParent`)이 같은 답을 내야 한다. 그래서 시험마다 마지막에
 * "참인 노드에서 하위 페이지 만들기가 성공하고, 거짓인 노드에서는 거부된다"를 실제로 해 본다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { grantAccess } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { addTeamspaceMember, createTeamspace, updateTeamspace } from '../workspace/teamspace.ts'
import { createPage, PageError, titleFromPlainText } from './page.ts'
import { listPageTree, type PageTreeNode } from './page-tree.ts'
import { createDatabase } from '../database/database.ts'
import { MAX_TREE_DEPTH } from './types.ts'
import type { BlockId } from '../ids.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

let seq = 0
const unique = (name: string): string => `${name} ${(seq += 1)}`
const title = (name: string) => titleFromPlainText(unique(name))

const member = async (name: string, role: Parameters<typeof joinAs>[2] = 'member'): Promise<Actor> =>
  joinAs(fx.workspaceId, await createUser(name), role)

async function newTeamspace(): Promise<string> {
  const created = await createTeamspace(fx.owner.ctx, { name: unique('팀'), visibility: 'closed' })
  assert.ok(created.ok, JSON.stringify(created))
  return created.value.id
}

const find = (nodes: readonly PageTreeNode[], id: string): PageTreeNode | null => {
  for (const node of nodes) {
    if (node.id === id) return node
    const inner = find(node.children, id)
    if (inner !== null) return inner
  }
  return null
}

/** 그 사람의 트리에서 이 노드의 `canAddChild` — 노드가 없으면 실패한다. */
async function flag(actor: Actor, id: string): Promise<boolean> {
  const node = find(await listPageTree(actor.ctx, { scope: 'sidebar' }), id)
  assert.ok(node, '트리에 노드가 없다')
  return node.canAddChild
}

/** 같은 답인가 — 참이면 만들어지고, 거짓이면 거부된다. */
async function assertDoorAgrees(actor: Actor, id: string, expected: boolean): Promise<void> {
  assert.equal(await flag(actor, id), expected, '화면의 판정이 기대와 다르다')
  const attempt = createPage(actor.ctx, { parentPageId: id as BlockId, title: title('하위') })
  if (expected) {
    const child = await attempt
    assert.equal(child.parentPageId, id)
  } else {
    await assert.rejects(attempt, PageError)
  }
}

describe('listPageTree canAddChild — SB-1', () => {
  test('ⓐ 읽기 레벨 teamspace 멤버는 거짓 · 소유자는 참 · 레벨을 올리면 참(하위 노드도 같다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const teamspace = await newTeamspace()
    const alice = await member('읽기 앨리스')
    assert.ok((await addTeamspaceMember(fx.owner.ctx, teamspace, { type: 'user', id: alice.userId })).ok)
    const top = (await createPage(fx.owner.ctx, { teamspaceId: teamspace, title: title('최상위') })).id
    const sub = (await createPage(fx.owner.ctx, { parentPageId: top, title: title('하위') })).id

    assert.deepEqual(await updateTeamspace(fx.owner.ctx, teamspace, { memberLevel: 'view' }), { ok: true })
    for (const id of [top, sub]) {
      await assertDoorAgrees(alice, id, false)
      await assertDoorAgrees(fx.owner, id, true)
    }

    assert.deepEqual(await updateTeamspace(fx.owner.ctx, teamspace, { memberLevel: 'edit' }), { ok: true })
    for (const id of [top, sub]) await assertDoorAgrees(alice, id, true)
  })

  test('ⓑ 읽기로 공유받은 페이지는 거짓 · 편집으로 올리면 참 · 같은 줄의 하위 페이지도 따라간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const sam = await member('샘')
    const mine = (await createPage(fx.owner.ctx, { privateTop: true, title: title('내 개인 페이지') })).id
    const inner = (await createPage(fx.owner.ctx, { parentPageId: mine, title: title('안쪽') })).id
    assert.ok((await grantAccess(fx.owner.ctx, mine, { type: 'user', id: sam.userId }, 'view')).ok)

    await assertDoorAgrees(sam, mine, false)
    await assertDoorAgrees(sam, inner, false)

    // 안쪽만 편집으로 따로 준다 — 스코프가 갈라지므로 위는 거짓 · 안쪽은 참이다
    assert.ok((await grantAccess(fx.owner.ctx, inner, { type: 'user', id: sam.userId }, 'edit')).ok)
    await assertDoorAgrees(sam, mine, false)
    await assertDoorAgrees(sam, inner, true)

    assert.ok((await grantAccess(fx.owner.ctx, mine, { type: 'user', id: sam.userId }, 'edit')).ok)
    await assertDoorAgrees(sam, mine, true)
  })

  test('ⓒ 잠긴 페이지도 참이다 — 하위 페이지 만들기는 잠금이 막지 않는 트리 연산이다(정본 [보강] 잠금 ③)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = (await createPage(fx.owner.ctx, { privateTop: true, title: title('잠글 페이지') })).id
    assert.ok((await setPageLock(fx.owner.ctx, page, true)).ok)
    await assertDoorAgrees(fx.owner, page, true)
  })

  test('ⓔ 풀페이지 데이터베이스 노드는 거짓이고 그것을 부모로 한 하위 페이지 만들기는 거부된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const created = await createDatabase(fx.owner.ctx, { name: unique('표'), privateTop: true })
    assert.ok(created.ok, JSON.stringify(created))
    const id = created.value.id
    const node = find(await listPageTree(fx.owner.ctx, { scope: 'sidebar' }), id)
    assert.ok(node && node.kind === 'database', '트리에 데이터베이스 노드가 없다')
    await assertDoorAgrees(fx.owner, id, false)
  })

  test('ⓕ 깊이 상한에 닿은 노드는 거짓이고 그 아래 만들기는 거부된다 — 바로 위 노드는 참이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    let parent = (await createPage(fx.owner.ctx, { privateTop: true, title: title('깊이 0') })).id
    const chain: BlockId[] = [parent]
    for (let depth = 1; depth < MAX_TREE_DEPTH; depth += 1) {
      parent = (await createPage(fx.owner.ctx, { parentPageId: parent, title: title(`깊이 ${depth}`) })).id
      chain.push(parent)
    }
    assert.equal(chain.length, MAX_TREE_DEPTH)
    await assertDoorAgrees(fx.owner, chain[MAX_TREE_DEPTH - 1], false)
    assert.equal(await flag(fx.owner, chain[MAX_TREE_DEPTH - 2]), true)
  })

  test('ⓓ 코멘트만 가진 게스트도 거짓이고 서버가 거부한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const guest = await member('게스트', 'guest')
    const page = (await createPage(fx.owner.ctx, { privateTop: true, title: title('게스트에게 보일 페이지') })).id
    assert.ok((await grantAccess(fx.owner.ctx, page, { type: 'user', id: guest.userId }, 'comment')).ok)
    await assertDoorAgrees(guest, page, false)
  })
})

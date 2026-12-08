/**
 * 사이드바 범위 트리 — [보강 ST-1]
 *
 * `listPageTree(ctx, { scope: 'sidebar' })` 는 멤버가 아닌 open teamspace 의 서브트리를 처음부터 싣지 않는다.
 * 그 거르기는 `groupSidebarRoots` 가 버리는 규칙을 SQL 로 옮긴 것이라, 이 파일의 핵심 불변식은 하나다:
 *
 *   groupSidebarRoots(listPageTree(ctx), 내 teamspace) ≡ groupSidebarRoots(listPageTree(ctx, { scope: 'sidebar' }), 내 teamspace)
 *
 *   ⓐ 멤버가 아닌 open teamspace 는 켜면 안 실리고 · 끄면 실린다
 *   ⓑ 멤버인 open · closed · 멤버가 아닌 closed(공유됨) · 개인 · 워크스페이스 · 따로 공유받은 페이지는 둘 다 실린다
 *   ⓒ 그룹을 통해 멤버인 open teamspace 도 실린다
 *   ⓓ 같음 검사 — 여러 모양의 데이터 · 여러 역할(owner · member · 외부 · 게스트 · 제한 멤버)에서 가르기 결과가 같다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { grantAccess } from '../permissions/acl.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { addGroupMember, createGroup } from '../workspace/group.ts'
import { addTeamspaceMember, archiveTeamspace, createTeamspace, listMyTeamspaces } from '../workspace/teamspace.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { groupSidebarRoots, listPageTree, type PageTreeNode } from './page-tree.ts'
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

const member = async (name: string, role: Parameters<typeof joinAs>[2] = 'member'): Promise<Actor> =>
  joinAs(fx.workspaceId, await createUser(name), role)

async function newTeamspace(visibility: 'open' | 'closed'): Promise<string> {
  const created = await createTeamspace(fx.owner.ctx, { name: unique('팀'), visibility })
  assert.ok(created.ok, JSON.stringify(created))
  return created.value.id
}

const topPage = async (teamspaceId: string, title: string): Promise<BlockId> =>
  (await createPage(fx.owner.ctx, { teamspaceId, title: titleFromPlainText(unique(title)) })).id

const flatten = (nodes: readonly PageTreeNode[]): string[] => nodes.flatMap((n) => [n.id, ...flatten(n.children)])

const loaded = async (actor: Actor, scope: 'all' | 'sidebar'): Promise<string[]> =>
  flatten(await listPageTree(actor.ctx, scope === 'sidebar' ? { scope: 'sidebar' } : undefined))

async function sections(actor: Actor, scope: 'all' | 'sidebar') {
  const tree = await listPageTree(actor.ctx, scope === 'sidebar' ? { scope: 'sidebar' } : undefined)
  return groupSidebarRoots(tree, await listMyTeamspaces(actor.ctx))
}

describe('listPageTree scope sidebar — ST-1', () => {
  test('ⓐ 멤버가 아닌 open teamspace 의 서브트리는 켜면 안 실리고 끄면 실린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const stranger = await member('참여 안 한 사람')
    const open = await newTeamspace('open')
    const page = await topPage(open, '남의 팀 문서')
    const child = (await createPage(fx.owner.ctx, { parentPageId: page, title: titleFromPlainText(unique('하위')) })).id

    const all = await loaded(stranger, 'all')
    assert.ok(all.includes(page) && all.includes(child), '끈 쪽(기본)은 지금처럼 싣는다')
    const slim = await loaded(stranger, 'sidebar')
    assert.ok(!slim.includes(page) && !slim.includes(child), '켠 쪽에 멤버가 아닌 open 의 노드가 실렸다')
  })

  test('ⓑ 멤버인 open · closed · 멤버 아닌 closed · 개인 · 워크스페이스 · 따로 공유받은 페이지는 둘 다 실린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const sam = await member('샘')
    const memberOpen = await newTeamspace('open')
    const memberClosed = await newTeamspace('closed')
    const strangerClosed = await newTeamspace('closed')
    for (const ts of [memberOpen, memberClosed]) assert.ok((await addTeamspaceMember(fx.owner.ctx, ts, { type: 'user', id: sam.userId })).ok)
    const a = await topPage(memberOpen, '멤버 open')
    const b = await topPage(memberClosed, '멤버 closed')
    const c = await topPage(strangerClosed, '멤버 아닌 closed')
    // 멤버 아닌 closed 는 따로 줘야 보인다 — 그 페이지가 공유됨으로 선다
    assert.ok((await grantAccess(fx.owner.ctx, c, { type: 'user', id: sam.userId }, 'view')).ok)
    const mine = (await createPage(sam.ctx, { privateTop: true, title: titleFromPlainText(unique('내 메모')) })).id
    const ws = (await createPage(fx.owner.ctx, { parentPageId: null, title: titleFromPlainText(unique('공용')) })).id
    const sharedTop = (await createPage(fx.owner.ctx, { privateTop: true, title: titleFromPlainText(unique('남의 개인')) })).id
    assert.ok((await grantAccess(fx.owner.ctx, sharedTop, { type: 'user', id: sam.userId }, 'view')).ok)

    for (const scope of ['all', 'sidebar'] as const) {
      const ids = await loaded(sam, scope)
      for (const [name, id] of Object.entries({ a, b, c, mine, ws, sharedTop })) assert.ok(ids.includes(id), `${scope}: ${name} 가 안 실렸다`)
    }
  })

  test('ⓒ 그룹을 통해 멤버인 open teamspace 는 켜도 실린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const bob = await member('밥')
    const group = await createGroup(fx.owner.ctx, unique('그룹'))
    assert.ok(group.ok)
    assert.ok((await addGroupMember(fx.owner.ctx, group.value.id, bob.userId)).ok)
    const open = await newTeamspace('open')
    assert.ok((await addTeamspaceMember(fx.owner.ctx, open, { type: 'group', id: group.value.id })).ok)
    const page = await topPage(open, '그룹 팀 문서')

    assert.ok((await loaded(bob, 'sidebar')).includes(page), '그룹 멤버의 사이드바 범위에 안 실렸다')
    assert.deepEqual(await sections(bob, 'sidebar'), await sections(bob, 'all'))
  })

  test('ⓓ 같음 — 여러 모양의 데이터 · 여러 역할에서 가르기 결과가 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const actors: Actor[] = [
      fx.owner,
      await member('멤버'),
      await member('외부 멤버'),
      await member('손님', 'guest'),
      await member('제한', 'restricted_member'),
      await member('그룹원'),
    ]
    const joiner = actors[1]
    const grouped = actors[5]
    const group = await createGroup(fx.owner.ctx, unique('그룹'))
    assert.ok(group.ok)
    assert.ok((await addGroupMember(fx.owner.ctx, group.value.id, grouped.userId)).ok)

    const open1 = await newTeamspace('open')
    const open2 = await newTeamspace('open')
    const closed1 = await newTeamspace('closed')
    const archivedOpen = await newTeamspace('open')
    assert.ok((await addTeamspaceMember(fx.owner.ctx, open1, { type: 'user', id: joiner.userId })).ok)
    assert.ok((await addTeamspaceMember(fx.owner.ctx, open2, { type: 'group', id: group.value.id })).ok)
    assert.ok((await addTeamspaceMember(fx.owner.ctx, closed1, { type: 'user', id: joiner.userId })).ok)
    assert.ok((await addTeamspaceMember(fx.owner.ctx, archivedOpen, { type: 'user', id: joiner.userId })).ok)
    const pages = [
      await topPage(open1, 'o1'),
      await topPage(open2, 'o2'),
      await topPage(closed1, 'c1'),
      await topPage(archivedOpen, 'a1'),
    ]
    for (const p of pages) await createPage(fx.owner.ctx, { parentPageId: p, title: titleFromPlainText(unique('하위')) })
    assert.ok((await archiveTeamspace(fx.owner.ctx, archivedOpen)).ok)
    await createPage(fx.owner.ctx, { parentPageId: null, title: titleFromPlainText(unique('공용')) })
    await createPage(joiner.ctx, { privateTop: true, title: titleFromPlainText(unique('개인')) })
    const shared = (await createPage(fx.owner.ctx, { privateTop: true, title: titleFromPlainText(unique('따로 공유')) })).id
    assert.ok((await grantAccess(fx.owner.ctx, shared, { type: 'user', id: joiner.userId }, 'view')).ok)

    for (const actor of actors) {
      const full = await sections(actor, 'all')
      const slim = await sections(actor, 'sidebar')
      assert.deepEqual(slim, full, `${actor.userId} 의 가르기 결과가 다르다`)
      // 켠 쪽은 끈 쪽의 부분집합이다(권한을 넓히지 않는다)
      const allIds = new Set(await loaded(actor, 'all'))
      for (const id of await loaded(actor, 'sidebar')) assert.ok(allIds.has(id), '켠 쪽이 더 많이 실었다')
    }
  })
})

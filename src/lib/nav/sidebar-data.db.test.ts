/**
 * 사이드바 데이터의 공용 읽기 — `loadSidebarLive` (ST-4 · F-07-16 · DB)
 *
 * 서버 레이아웃과 트리 묻기(`GET /api/workspaces/[id]/tree/changes`)가 같은 함수를 부른다 — 그래서 이 시험이 두 길 모두의 모양 · 권한을 묶는다.
 *
 *   ① 섹션이 갈린다 — 워크스페이스 · 개인 · 즐겨찾기 · 휴지통이 각자 자리에 선다
 *   ② 권한으로 거른다 — 멤버가 볼 수 없는 페이지는 어느 칸에도 없다(트리 · 즐겨찾기 · 최근)
 *   ③ `at` 은 읽기 전의 서버 시각(ms)이다 — 읽는 동안 바뀐 것은 다음 신호가 챙긴다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { asBlockId, type BlockId } from '../ids.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { addFavorite, recordVisit } from './recent.ts'
import { loadSidebarBranches, loadSidebarLive, type SidebarLive } from './sidebar-data.ts'
import { SIDEBAR_FULL_LIMIT } from './sidebar-branches.ts'
import { createTeamspace } from '../workspace/teamspace.ts'
import { query } from '../db/pool.ts'
import type { SidebarNode } from '@/app/w/[workspaceId]/sidebar'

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

async function workspace(): Promise<{ owner: Actor; member: Actor }> {
  const workspaceId = await createBareWorkspace('사이드바 데이터')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const member = await joinAs(workspaceId, await createUser('김멤버'), 'member')
  return { owner, member }
}

const mk = async (actor: Actor, title: string, parentPageId: BlockId | null = null): Promise<BlockId> =>
  (await createPage(actor.ctx, { parentPageId, title: titleFromPlainText(title) })).id

const idsOf = (nodes: readonly SidebarNode[]): string[] => nodes.flatMap((n) => [n.id, ...idsOf(n.children)])
const everyTreeId = (data: SidebarLive): string[] => [
  ...idsOf(data.tree),
  ...idsOf(data.privatePages),
  ...idsOf(data.shared),
  ...data.teamspaces.flatMap((t) => idsOf(t.pages)),
]

describe('loadSidebarLive', () => {
  test('트리 · 즐겨찾기 · 최근 · 휴지통이 각자 자리에 서고, 읽기 전의 시각을 싣는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const before = Date.now()
    const parent = await mk(owner, '윗글')
    const child = await mk(owner, '아랫글', parent)
    const fav = await mk(owner, '즐겨찾는 글')
    const gone = await mk(owner, '지울 글')
    await addFavorite(owner.ctx, fav)
    await recordVisit(owner.ctx, child)
    await trashPage(owner.ctx, asBlockId(gone))

    const data = await loadSidebarLive(owner.ctx)
    const top = data.tree.find((n) => n.id === parent)
    assert.ok(top, '윗글이 워크스페이스 섹션에 선다')
    assert.deepEqual(top.children.map((n) => n.id), [child])
    assert.equal(top.hasChildren, true)
    assert.deepEqual(data.favorites.map((e) => e.id), [fav])
    assert.equal(data.recent.some((e) => e.id === child), true)
    // 휴지통은 수만 싣는다(TF-1) — 제목은 서버가 준 값 어디에도 없다
    assert.equal(data.trashCount, 1)
    assert.equal(JSON.stringify(data).includes('지울 글'), false)
    assert.equal(everyTreeId(data).includes(gone), false, '휴지통의 글은 트리에 없다')
    assert.equal(typeof data.at, 'number')
    assert.ok(data.at >= before && data.at <= Date.now())
    // 화면으로 가는 값이라 JSON 으로 직렬화돼도 모양이 같다(날짜는 문자열)
    assert.deepEqual(JSON.parse(JSON.stringify(data)), data)
  })

  test('멤버가 볼 수 없는 페이지는 어느 칸에도 없다 · 소유자는 본다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace()
    const open = await mk(owner, '모두의 글')
    const secret = await mk(owner, '숨긴 글')
    assert.equal((await stopInheriting(owner.ctx, secret)).ok, true)
    assert.equal((await grantAccess(owner.ctx, secret, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, secret, { type: 'workspace_everyone' })).ok, true)
    await addFavorite(owner.ctx, secret)
    await recordVisit(owner.ctx, secret)

    const forMember = await loadSidebarLive(member.ctx)
    assert.equal(everyTreeId(forMember).includes(open), true)
    assert.equal(everyTreeId(forMember).includes(secret), false)
    assert.equal(forMember.favorites.some((e) => e.id === secret), false)
    assert.equal(forMember.recent.some((e) => e.id === secret), false)

    const forOwner = await loadSidebarLive(owner.ctx)
    assert.equal(everyTreeId(forOwner).includes(secret), true)
    assert.equal(forOwner.favorites.some((e) => e.id === secret), true)
  })

  test('개인 페이지는 만든 사람의 개인 섹션에만 선다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace()
    const own = (await createPage(owner.ctx, { parentPageId: null, title: titleFromPlainText('내 개인 글'), privateTop: true })).id
    const mine = await loadSidebarLive(owner.ctx)
    assert.equal(idsOf(mine.privatePages).includes(own), true)
    const theirs = await loadSidebarLive(member.ctx)
    assert.equal(everyTreeId(theirs).includes(own), false)
  })
})

/** 부모 밑에 페이지를 문장 하나로 많이 만든다 — 문턱을 넘기는 용도(본문 · 이력 없음). */
const bulkChildren = async (parentId: string, count: number): Promise<void> => {
  await query(
    `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, ancestor_path, perm_scope_id, order_key, properties, created_by, created_at, last_edited_by, last_edited_at)
     SELECT gen_random_uuid(), p.workspace_id, 'page', 'block', p.id, p.ancestor_path || p.id, p.perm_scope_id, 'zz' || lpad(g::text, 6, '0'), '{}'::jsonb, p.created_by, now(), p.created_by, now()
       FROM block p, generate_series(1, $2::int) g WHERE p.id = $1`,
    [parentId, count],
  )
}

describe('큰 워크스페이스의 가지 (SL-3)', () => {
  test('문턱을 넘으면 뿌리만 싣고, 가지는 한 층씩 온다 — 볼 수 없는 부모는 답에서 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace()
    const big = await mk(owner, '큰 가지')
    const child = await mk(owner, '아랫글', big)
    const grand = await mk(owner, '손자 글', child)

    const small = await loadSidebarLive(member.ctx)
    assert.equal('lazy' in small, false)
    assert.equal(everyTreeId(small).includes(grand), true)

    // 남의 개인 페이지 · 볼 수 없는 하위 · 멤버가 아닌 open · closed teamspace
    const own = (await createPage(owner.ctx, { parentPageId: null, title: titleFromPlainText('남의 개인'), privateTop: true })).id
    await mk(owner, '남의 개인의 하위', own)
    const secret = await mk(owner, '숨긴 하위', big)
    await mk(owner, '숨긴 것의 하위', secret)
    assert.equal((await stopInheriting(owner.ctx, secret)).ok, true)
    assert.equal((await grantAccess(owner.ctx, secret, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, secret, { type: 'workspace_everyone' })).ok, true)
    const teamRoot = async (visibility: 'open' | 'closed'): Promise<string> => {
      const made = await createTeamspace(owner.ctx, { name: `${visibility} 팀`, visibility })
      assert.ok(made.ok)
      const root = (await createPage(owner.ctx, { teamspaceId: made.value.id, title: titleFromPlainText(`${visibility} 뿌리`) })).id
      await mk(owner, `${visibility} 하위`, root)
      return root
    }
    const openTeam = await teamRoot('open')
    const closedTeam = await teamRoot('closed')
    await bulkChildren(big, SIDEBAR_FULL_LIMIT)

    const data = await loadSidebarLive(member.ctx)
    assert.equal(data.lazy, true)
    const top = data.tree.find((n) => n.id === big)
    assert.ok(top)
    assert.equal(top.more, true)
    assert.deepEqual(top.children, [])
    assert.equal(everyTreeId(data).includes(child), false)

    const asked = [big, child, own, secret, openTeam, closedTeam, randomUUID()]
    const forMember = await loadSidebarBranches(member.ctx, asked)
    assert.equal(typeof forMember.at, 'number')
    assert.deepEqual(Object.keys(forMember.branches).sort(), [big, child].sort())
    assert.equal(forMember.branches[big].length, SIDEBAR_FULL_LIMIT + 1, '숨긴 하위는 빠지고 한 층만')
    assert.equal(forMember.branches[big].some((n) => n.id === secret || n.id === grand), false)
    const first = forMember.branches[big].find((n) => n.id === child)
    assert.deepEqual([first?.more, first?.children.length], [true, 0])
    assert.deepEqual(forMember.branches[child].map((n) => n.id), [grand])

    // 소유자는 자기 개인 · 숨긴 것 · 자기 teamspace 를 모두 펼친다
    const forOwner = await loadSidebarBranches(owner.ctx, asked)
    assert.deepEqual(Object.keys(forOwner.branches).sort(), [big, child, own, secret, openTeam, closedTeam].sort())
  })
})

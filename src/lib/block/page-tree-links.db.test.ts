/**
 * 사이드바에 서는 페이지 링크 — F-02-13 (LB-2 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 LB-2] · 마이그레이션 0234.
 *
 *   ★ 볼 수 없는 대상(남만 보는 페이지 · 닫힌 teamspace)은 줄 자체가 없다
 *   ★ 휴지통의 대상은 빠지고 되살리면 돌아온다 · 휴지통에 든 하위 페이지 안의 링크가 위로 올라오지 않는다
 *   ★ 표의 행이 대상 · 휴지통에 든 data source 의 행은 빠진다 · 게스트
 *   ★ 토글 안의 링크 차례 · 100개 상한
 *   ★ 링크 블록에서만 트리 신호가 온다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { openChangeFeed, TREE_CHANNEL, type ChangeFeed, type CollabSignal } from '../collab/change-feed.ts'
import { textRun } from '../contracts/rich-text.ts'
import { addDataSource, trashDataSource } from '../database/data-source.ts'
import { createDatabase } from '../database/database.ts'
import { createRow } from '../database/row.ts'
import type { EditorBlock } from '../editor/document.ts'
import type { BlockId } from '../ids.ts'
import { loadSidebarLive } from '../nav/sidebar-data.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { createTeamspace } from '../workspace/teamspace.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { listPageTree, MAX_SIDEBAR_LINKS, type PageTreeNode } from './page-tree.ts'
import { loadPageBody, savePageBody } from './save-page-body.ts'
import { restorePage, trashPage } from './trash.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let feed: ChangeFeed | null = null
const signals: string[] = []

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  feed = await openChangeFeed(
    {
      onSignal: (s: CollabSignal) => {
        if (s.kind === 'tree') signals.push(s.workspaceId)
      },
      onResync: () => undefined,
    },
    { channels: [TREE_CHANNEL] },
  )
})

after(async () => {
  await feed?.close()
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

const SECRET = '몰래둔제목LB2'

const link = (pageId: string, id: string = randomUUID()): EditorBlock => ({ id, type: 'link_to_page', title: [], properties: { page_id: pageId }, format: {}, children: [] })
const paragraph = (text: string, id: string = randomUUID()): EditorBlock => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })

const mk = async (actor: Actor, title: string, parentPageId: string | null = null): Promise<BlockId> =>
  (await createPage(actor.ctx, { parentPageId: parentPageId as BlockId | null, title: titleFromPlainText(title) })).id

const bodyOf = async (actor: Actor, pageId: string): Promise<EditorBlock[]> => {
  const body = await loadPageBody(actor.ctx, pageId as never)
  assert.ok(body !== null)
  return [...body.doc.blocks]
}

async function save(actor: Actor, pageId: string, blocks: readonly EditorBlock[]): Promise<void> {
  const body = await loadPageBody(actor.ctx, pageId as never)
  assert.ok(body !== null)
  const saved = await savePageBody(actor.ctx, pageId as never, { blocks: [...blocks] }, { expectedVersion: body.version })
  assert.equal(saved.ok, true, JSON.stringify(saved))
}

/** 본문 끝에 링크를 붙인다 — 하위 페이지 참조 블록은 지킨다. */
const linkAtEnd = async (actor: Actor, pageId: string, ...targets: string[]): Promise<void> =>
  save(actor, pageId, [...(await bodyOf(actor, pageId)), ...targets.map((id) => link(id))])

async function onlyOwner(owner: Actor, pageId: string): Promise<void> {
  assert.equal((await stopInheriting(owner.ctx, pageId)).ok, true)
  assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
}

const find = (nodes: readonly PageTreeNode[], id: string): PageTreeNode | null => {
  for (const node of nodes) {
    if (node.id === id) return node
    const found = find(node.children, id)
    if (found) return found
  }
  return null
}

const treeOf = (actor: Actor) => listPageTree(actor.ctx, { scope: 'sidebar', links: true })

/** 그 페이지 줄 아래의 링크 — `[대상 id, at]`. 페이지가 트리에 없으면 실패. */
async function linksOf(actor: Actor, pageId: string): Promise<[string, number][]> {
  const node = find(await treeOf(actor), pageId)
  assert.ok(node !== null, '든 페이지가 트리에 없다')
  return (node.links ?? []).map((l) => [l.pageId, l.at])
}
const targetsOf = async (actor: Actor, pageId: string): Promise<string[]> => (await linksOf(actor, pageId)).map(([id]) => id)

async function world() {
  const ws = await createBareWorkspace('사이드바 링크')
  const owner = await joinAs(ws, await createUser('LB2 소유자'), 'owner')
  const member = await joinAs(ws, await createUser('LB2 멤버'), 'member')
  return { ws, owner, member }
}

describe('사이드바의 페이지 링크 (DB)', () => {
  test('★ 든 페이지 아래에 서고 · 볼 수 없는 대상은 줄 자체가 없다(남만 보는 페이지 · 닫힌 teamspace)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await world()
    const open = await mk(owner, '보이는 대상')
    const secret = await mk(owner, `${SECRET} 개인`)
    await onlyOwner(owner, secret)
    const team = await createTeamspace(owner.ctx, { name: `${SECRET} 팀`, visibility: 'closed' })
    assert.ok(team.ok, JSON.stringify(team))
    const closed = (await createPage(owner.ctx, { teamspaceId: team.value.id, title: titleFromPlainText(`${SECRET} 팀 문서`) })).id
    const source = await mk(owner, '원본')
    await linkAtEnd(owner, source, secret, closed, open)

    assert.deepEqual(await targetsOf(owner, source), [secret, closed, open])
    assert.deepEqual(await targetsOf(member, source), [open])
    const live = JSON.stringify(await loadSidebarLive(member.ctx))
    assert.ok(!live.includes(SECRET), '볼 수 없는 대상의 이름이 응답에 있다')
    assert.ok(!live.includes(secret) && !live.includes(closed), '볼 수 없는 대상의 id 가 응답에 있다')
    // 링크가 있다고 대상이 보이게 되지 않는다
    assert.equal(find(await treeOf(member), secret), null)
  })

  test('★ 링크가 없는 워크스페이스의 응답에는 links 칸이 없다 · 링크 밖의 범위에는 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const target = await mk(owner, '대상')
    const source = await mk(owner, '원본')
    await save(owner, source, [paragraph('글만')])
    assert.ok(!JSON.stringify(await loadSidebarLive(owner.ctx)).includes('"links"'))
    await linkAtEnd(owner, source, target)
    assert.ok(JSON.stringify(await loadSidebarLive(owner.ctx)).includes('"links"'))
    for (const options of [undefined, { scope: 'sidebar' as const }, { links: true }]) {
      assert.ok(!JSON.stringify(await listPageTree(owner.ctx, options)).includes('"links"'), JSON.stringify(options))
    }
  })

  test('★ 대상이 휴지통에 가면 빠지고 되살리면 돌아온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const target = await mk(owner, '대상')
    const source = await mk(owner, '원본')
    await linkAtEnd(owner, source, target)
    assert.deepEqual(await targetsOf(owner, source), [target])
    await trashPage(owner.ctx, target)
    assert.deepEqual(await targetsOf(owner, source), [])
    await restorePage(owner.ctx, target)
    assert.deepEqual(await targetsOf(owner, source), [target])
  })

  test('★ 휴지통에 든 하위 페이지 안의 링크가 그 위 페이지의 것으로 올라오지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const target = await mk(owner, '대상')
    const source = await mk(owner, '원본')
    const child = await mk(owner, '하위', source)
    await linkAtEnd(owner, child, target)
    assert.deepEqual(await targetsOf(owner, child), [target])
    assert.deepEqual(await targetsOf(owner, source), [])
    await trashPage(owner.ctx, child)
    assert.deepEqual(await targetsOf(owner, source), [])
  })

  test('★ 자식 사이의 차례(토글 안 포함) · 자기 자신 · 직속 자식 · 같은 대상의 둘째는 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const a = await mk(owner, '가 대상')
    const b = await mk(owner, '나 대상')
    const c = await mk(owner, '다 대상')
    const source = await mk(owner, '원본')
    const first = await mk(owner, '첫째', source)
    const second = await mk(owner, '둘째', source)
    const [firstRef, secondRef] = await bodyOf(owner, source).then((blocks) => blocks.filter((x) => x.type === 'page'))
    assert.deepEqual([firstRef.id, secondRef.id], [first, second])
    const toggle: EditorBlock = { id: randomUUID(), type: 'toggle', title: [textRun('접기')], properties: {}, format: {}, children: [link(b)] }
    await save(owner, source, [link(a), link(source), firstRef, toggle, link(first), secondRef, link(c), link(a)])
    assert.deepEqual(await linksOf(owner, source), [
      [a, 0],
      [b, 1],
      [c, 2],
    ])
    assert.equal(find(await treeOf(owner), source)?.hasChildren, true)
    // 링크만 있는 페이지는 자식이 없다
    const only = await mk(owner, '링크만')
    await linkAtEnd(owner, only, a)
    assert.equal(find(await treeOf(owner), only)?.hasChildren, false)
  })

  test('★ 표의 행이 대상 · data source 가 휴지통에 들면 그 행은 빠진다 · 데이터베이스가 대상', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const made = await createDatabase(owner.ctx, { name: '대상 표' })
    assert.ok(made.ok, JSON.stringify(made))
    const added = await addDataSource(owner.ctx, made.value.id, {})
    assert.ok(added.ok, JSON.stringify(added))
    const row = await createRow(owner.ctx, added.value.dataSource.id, { cells: [] })
    assert.ok(row.ok, JSON.stringify(row))
    const source = await mk(owner, '원본')
    await linkAtEnd(owner, source, row.value.id, made.value.id)
    assert.deepEqual(await targetsOf(owner, source), [row.value.id, made.value.id])
    assert.deepEqual(find(await treeOf(owner), source)?.links?.map((l) => l.kind), ['page', 'database'])
    const trashed = await trashDataSource(owner.ctx, added.value.dataSource.id)
    assert.ok(trashed.ok, JSON.stringify(trashed))
    assert.deepEqual(await targetsOf(owner, source), [made.value.id])
  })

  test('★ 게스트 — 든 페이지가 보이고 대상이 읽힐 때만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await world()
    const guest = await joinAs(ws, await createUser('LB2 게스트'), 'guest')
    const shared = await mk(owner, '받은 대상')
    const hidden = await mk(owner, `${SECRET} 안 받은 대상`)
    const source = await mk(owner, '받은 원본')
    await linkAtEnd(owner, source, hidden, shared)
    for (const id of [source, shared]) assert.equal((await grantAccess(owner.ctx, id, { type: 'user', id: guest.userId }, 'view')).ok, true)
    assert.deepEqual(await targetsOf(guest, source), [shared])
    assert.ok(!JSON.stringify(await loadSidebarLive(guest.ctx)).includes(SECRET))
  })

  test('★ 한 페이지에 100개까지 — 본문 차례로 앞에서', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const targets: string[] = []
    for (let i = 0; i < MAX_SIDEBAR_LINKS + 3; i += 1) targets.push(await mk(owner, `대상 ${i}`))
    const source = await mk(owner, '원본')
    const order = [...targets].reverse()
    await linkAtEnd(owner, source, ...order)
    assert.deepEqual(await targetsOf(owner, source), order.slice(0, MAX_SIDEBAR_LINKS))
  })

  test('★ 트리 신호 — 링크 블록의 만들기 · 대상 바꾸기 · 옮기기 · 지우기에서만 온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await world()
    const a = await mk(owner, '가')
    const b = await mk(owner, '나')
    const source = await mk(owner, '원본')
    const text = paragraph('글')
    const signalsDuring = async (action: () => Promise<unknown>): Promise<number> => {
      await new Promise((r) => setTimeout(r, 200))
      signals.length = 0
      await action()
      await new Promise((r) => setTimeout(r, 400))
      return signals.filter((id) => id === ws).length
    }
    assert.equal(await signalsDuring(() => save(owner, source, [text])), 0, '문단 넣기')
    assert.equal(await signalsDuring(() => save(owner, source, [{ ...text, title: [textRun('고친 글')] }])), 0, '글 고치기')
    const blockId = randomUUID()
    assert.equal(await signalsDuring(() => save(owner, source, [text, link(a, blockId)])), 1, '링크 넣기')
    assert.equal(await signalsDuring(() => save(owner, source, [{ ...text, title: [textRun('또')] }, link(a, blockId)])), 0, '링크가 있는 본문의 글 고치기')
    assert.equal(await signalsDuring(() => save(owner, source, [text, link(b, blockId)])), 1, '대상 바꾸기')
    assert.equal(await signalsDuring(() => save(owner, source, [link(b, blockId), text])), 1, '차례 바꾸기')
    assert.equal(await signalsDuring(() => save(owner, source, [text])), 1, '링크 지우기')
    assert.equal(await signalsDuring(() => save(owner, source, [])), 0, '문단 지우기')
  })
})

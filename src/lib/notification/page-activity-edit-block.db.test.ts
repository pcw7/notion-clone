/**
 * 편집 활동(`block.updated`)이 바뀐 블록을 가리킨다 — UP-2 · F-11-04 (DB 필요)
 *
 * 정본 §3.8 [보강 UP-1] ⑦ 끝의 [보강 UP-2].
 *
 *   ★ 본문 블록을 고치면 `block.updated` 가 그 블록의 id 를 싣는다(열 `block_id` + payload) — 협업 길 · 공개 API 길
 *   ★ 문서 순서로 첫 바뀐 블록이다(둘을 고치면 앞의 것)
 *   ★ 접힌(5분 안의 두 번째) 편집은 새 이벤트가 없다 — 이미 있는 이벤트는 그대로
 *   ★ 그 블록을 지우면 패널의 `blockId` 는 null · 다른 페이지의 블록 id 도 null
 *   ★ 제목만 고치면 `block_id` 가 없다
 *   · 지우기만 한 편집은 가리킬 블록이 없어 싣지 않는다(`firstChangedBlockId`)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { Transaction } from '@tiptap/pm/state'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { query } from '../db/pool.ts'
import { loadDocState } from '../collab/doc-store.ts'
import { textRun } from '../contracts/rich-text.ts'
import { docToPm } from '../editor/pm-adapter.ts'
import type { EditorBlock } from '../editor/document.ts'
import { changesSince, edit, peer } from '../testing/collab-peers.ts'
import { appendDocUpdate } from '../block/body-write.ts'
import { createPage, renamePage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { firstChangedBlockId } from '../block/changed-block.ts'
import { createApiToken } from '../api/api-token.ts'
import { updateApiBlock } from '../api/blocks.ts'
import { v1Route } from '../api/v1.ts'
import { API_RATE_NAMESPACE, NOTION_VERSION } from '../api/v1-protocol.ts'
import { reset } from '../rate-limit.ts'
import { listPageActivity } from './page-activity.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
let mate: Actor
let clients = 700

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  mate = await joinAs(fx.workspaceId, await createUser('함께 보는 사람'), 'member')
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

const para = (id: string, text: string): EditorBlock => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })
const make = async (title: string) => (await createPage(fx.owner.ctx, { parentPageId: null, title: titleFromPlainText(title) })).id
const seed = async (pageId: string, blocks: EditorBlock[]) => {
  const saved = await savePageBody(fx.owner.ctx, pageId as never, { blocks })
  assert.equal(saved.ok, true, JSON.stringify(saved))
}
/** 참여자가 본문을 이 블록들로 바꾼 update 를 협업 서버의 길로 쌓는다(에디터 출처). */
async function typeBlocks(pageId: string, blocks: EditorBlock[]): Promise<void> {
  const state = await loadDocState(fx.owner.ctx, pageId)
  if (!state.ok) throw new Error('본문을 읽지 못했다')
  const base = state.value.ydoc
  const client = peer(base, clients++)
  const next = docToPm({ blocks })
  edit(client, (tr: Transaction) => {
    tr.replaceWith(0, tr.doc.content.size, next.content)
  })
  const appended = await appendDocUpdate(fx.owner.ctx, pageId, changesSince(client, base), { origin: 'editor' })
  assert.ok(appended.ok && appended.appended, JSON.stringify(appended))
}
type Ev = { block_id: string | null; payload: Record<string, string>; via_api: boolean }
const editEvents = (pageId: string) =>
  query<Ev>(`SELECT block_id, payload, via_api FROM activity_event WHERE page_id = $1 AND type = 'block.updated' ORDER BY created_at, id`, [pageId])
const age = (pageId: string) => query(`UPDATE activity_event SET created_at = created_at - interval '6 minutes' WHERE page_id = $1`, [pageId])
const panelBlockIds = async (pageId: string) => {
  const listed = await listPageActivity(mate.ctx, pageId)
  assert.ok(listed.ok, JSON.stringify(listed))
  return listed.items.filter((i) => i.type === 'block.updated').map((i) => i.blockId)
}

describe('UP-2 편집 활동이 바뀐 블록을 가리킨다', () => {
  test('firstChangedBlockId — 새 블록 · 바뀐 블록 · 문서 순서 · 지우기만 하면 null', () => {
    const a = para(randomUUID(), '가')
    const b = para(randomUUID(), '나')
    const c = para(randomUUID(), '다')
    assert.equal(firstChangedBlockId({ blocks: [a, b] }, { blocks: [a, b] }), null)
    assert.equal(firstChangedBlockId({ blocks: [a, b] }, { blocks: [a, para(b.id, '나2')] }), b.id)
    assert.equal(firstChangedBlockId({ blocks: [a, b] }, { blocks: [para(a.id, '가2'), para(b.id, '나2')] }), a.id, '문서 순서로 첫 블록')
    assert.equal(firstChangedBlockId({ blocks: [a, b] }, { blocks: [a, b, c] }), c.id)
    assert.equal(firstChangedBlockId({ blocks: [a, b, c] }, { blocks: [a, c] }), null, '지우기만 — 가리킬 블록이 없다')
    assert.equal(firstChangedBlockId({ blocks: [a, b, c] }, { blocks: [c, b, a] }), null, '순서만 — 내용이 같다')
    const inner = para(randomUUID(), '안')
    const parent: EditorBlock = { ...para(randomUUID(), '부모'), type: 'toggle', children: [inner] }
    assert.equal(firstChangedBlockId({ blocks: [parent] }, { blocks: [{ ...parent, children: [para(inner.id, '안2')] }] }), inner.id, '자식의 바뀜은 자식의 것')
  })

  test('★ 본문 블록을 고치면 block_id 가 그 블록 · 접힌 두 번째 편집은 새 이벤트가 없다 · 지우면 패널 blockId 는 null', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await make('편집 활동')
    const a = para(randomUUID(), '가')
    const b = para(randomUUID(), '나')
    await seed(pageId, [a, b])
    assert.deepEqual(await editEvents(pageId), [], '명령의 본문 쓰기는 활동이 아니다')

    await typeBlocks(pageId, [a, para(b.id, '나 고침')])
    const first = await editEvents(pageId)
    assert.equal(first.length, 1)
    assert.equal(first[0].block_id, b.id)
    assert.deepEqual(first[0].payload, { block_id: b.id })
    assert.deepEqual(await panelBlockIds(pageId), [b.id], '패널은 그 블록으로 보낸다')

    // 5분 안의 두 번째 편집(다른 블록) — 접힌다: 새 이벤트도 없고 이미 있는 이벤트도 그대로
    await typeBlocks(pageId, [para(a.id, '가 고침'), para(b.id, '나 고침')])
    assert.deepEqual(await editEvents(pageId), first)

    // 창이 지난 뒤 — 새 이벤트는 그때 바뀐 첫 블록(a)
    await age(pageId)
    await typeBlocks(pageId, [para(a.id, '가 또 고침'), para(b.id, '나 고침')])
    const third = await editEvents(pageId)
    assert.deepEqual(third.map((e) => e.block_id), [b.id, a.id])

    // b 를 지우면(명령) 그 항목의 blockId 는 null — 지워진 블록으로 보내지 않는다
    await seed(pageId, [para(a.id, '가 또 고침')])
    assert.deepEqual(await panelBlockIds(pageId), [a.id, null])
  })

  test('★ 다른 페이지의 블록 id 는 blockId 가 되지 않는다 · 지우기만 한 편집은 block_id 가 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await make('엉뚱한 블록')
    const other = await make('다른 페이지')
    const o = para(randomUUID(), '남의 블록')
    await seed(other, [o])
    const x = para(randomUUID(), '지울 것')
    const y = para(randomUUID(), '남길 것')
    await seed(pageId, [x, y])
    await query(
      `INSERT INTO activity_event (id, workspace_id, page_id, block_id, actor_id, type, payload, created_at) VALUES ($1, $2, $3, $4, $5, 'block.updated', '{}'::jsonb, now())`,
      [randomUUID(), fx.workspaceId, pageId, o.id, fx.owner.userId],
    )
    assert.deepEqual(await panelBlockIds(pageId), [null])

    const clean = await make('지우기만')
    const keep = para(randomUUID(), '하나')
    await seed(clean, [keep, para(randomUUID(), '둘')])
    await typeBlocks(clean, [keep])
    const events = await editEvents(clean)
    assert.equal(events.length, 1)
    assert.equal(events[0].block_id, null)
    assert.deepEqual(events[0].payload, {})
  })

  test('★ 제목만 고치면 block_id 가 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await make('제목 편집')
    await renamePage(fx.owner.ctx, pageId as never, titleFromPlainText('새 제목'))
    const events = await editEvents(pageId)
    assert.equal(events.length, 1)
    assert.equal(events[0].block_id, null)
    assert.deepEqual(events[0].payload, {})
    assert.deepEqual(await panelBlockIds(pageId), [null])
  })

  test('★ 공개 API 로 고쳐도 block_id 가 실린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const pageId = await make('API 편집')
    const a = para(randomUUID(), '가')
    const b = para(randomUUID(), '나')
    await seed(pageId, [a, b])
    const made = await createApiToken(fx.owner.ctx, { name: 'UP-2 시험' })
    if (!made.ok) throw new Error(made.reason)
    await reset(API_RATE_NAMESPACE, made.value.summary.id)
    const res = await v1Route(updateApiBlock)(
      new Request(`http://localhost/v1/blocks/${b.id}`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${made.value.token}`, 'notion-version': NOTION_VERSION, 'content-type': 'application/json' },
        body: JSON.stringify({ paragraph: { rich_text: [{ text: { content: '나 API 로' } }] } }),
      }),
      { params: Promise.resolve({ block_id: b.id }) },
    )
    assert.equal(res.status, 200, JSON.stringify(await res.json()))
    const events = await editEvents(pageId)
    assert.equal(events.length, 1)
    assert.equal(events[0].block_id, b.id)
    assert.equal(events[0].via_api, true)
    assert.deepEqual(await panelBlockIds(pageId), [b.id])
  })
})

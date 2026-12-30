/**
 * 블록을 다른 페이지로 옮기기 — MV-1 (F-01-08, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 MV-1]
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ id 그대로 · 자식까지 · 문서 순서 · 조상과 자손이 함께 오면 조상만 · 행과 Y.Doc 이 양쪽 다 같다
 *   ② ★ 버튼의 액션이 산다 · 눌린다 · 코멘트(해결된 것 · 글자 범위)가 받는 페이지에 · 리마인더 · 백링크 · 동기화 원본 · 검색 색인
 *   ③ ★ 거절 전부에서 두 본문이 그대로 — 가운데(받는 쪽)에서 실패해도
 *   ④ ★ A→B · B→A 동시 — 교착 없이 둘 다 선다
 *   ⑤ 밀린 편집 · 받는 페이지를 고치는 중 · 되돌리기의 자리 · 옮긴 블록을 옛 페이지에서 되살려도 투영이 선다
 *   ⑥ 고르개 — 고칠 수 있는 페이지만
 *
 * 반사실: 블록 행을 먼저 옮기지 않으면 ②(버튼), 코멘트의 페이지를 안 바꾸면 ②(코멘트), 페이지를 원본 먼저 잠그면 ④ 가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Transaction } from '@tiptap/pm/state'
import type { Node as PmNode } from '@tiptap/pm/model'

import { probeDatabase, createBareWorkspace, createUser, joinAs, type Actor } from '../testing/db-fixtures.ts'
import { changesSince, edit, findBlock, peer } from '../testing/collab-peers.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { query } from '../db/pool.ts'
import { loadDocState, overrideMaxDocBytes } from '../collab/doc-store.ts'
import { textRangeAnchor } from '../comment/anchor.ts'
import { createDiscussion, listDiscussions, setDiscussionResolved } from '../comment/discussion.ts'
import { dateMentionRun, textRun, userMentionRun, pageMentionRun, type RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { createDatabase } from '../database/database.ts'
import { createRow } from '../database/row.ts'
import { pressButtonBlock, setButtonBlockActions } from '../automation/button-block.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { appendDocUpdate } from './body-write.ts'
import { locateBlock, MAX_MOVE_BLOCKS, moveBlocksToPage, searchBlockMoveTargets } from './move-blocks.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { loadPageBody, savePageBody } from './save-page-body.ts'
import { resolveSyncedBlock } from './synced-block-resolve.ts'
import { trashPage } from './trash.ts'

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

// ── 도우미 ────────────────────────────────────────────────────────────

const blk = (type: string, text = '', extra: Partial<EditorBlock> = {}): EditorBlock => ({
  id: randomUUID(),
  type: type as EditorBlock['type'],
  title: text === '' ? [] : [textRun(text)],
  properties: {},
  format: {},
  children: [],
  ...extra,
})
const para = (text: string, extra: Partial<EditorBlock> = {}) => blk('paragraph', text, extra)

async function world(): Promise<{ owner: Actor; other: Actor }> {
  const workspaceId = await createBareWorkspace('블록 옮기기')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const other = await joinAs(workspaceId, await createUser('동료'), 'member')
  return { owner, other }
}

async function page(actor: Actor, title: string, blocks: EditorBlock[] = []): Promise<string> {
  const id = (await createPage(actor.ctx, { title: titleFromPlainText(title) })).id as string
  if (blocks.length > 0) {
    const saved = await savePageBody(actor.ctx, id as never, { blocks })
    assert.equal(saved.ok, true, JSON.stringify(saved))
  }
  return id
}

type Shape = [string, string, Shape[]]
const shape = (blocks: readonly EditorBlock[]): Shape[] =>
  blocks.map((b) => [b.id, (b.title ?? []).map((r) => r.plain_text ?? r.text?.content ?? '').join(''), shape(b.children ?? [])])

async function bodyOf(actor: Actor, pageId: string): Promise<readonly EditorBlock[]> {
  const loaded = await loadPageBody(actor.ctx, pageId as never)
  assert.ok(loaded)
  return loaded.doc.blocks
}

/** 행 · Y.Doc 양쪽이 그대로인가를 재는 지문. */
async function snapshot(pageIds: readonly string[]): Promise<string> {
  const rows = await query(
    `SELECT id, parent_id, order_key, ancestor_path::text, type, properties::text, version FROM block
      WHERE ancestor_path && $1::uuid[] OR id = ANY($1::uuid[]) ORDER BY id`,
    [pageIds],
  )
  const logs = await query(`SELECT page_id, max(seq)::text AS seq FROM doc_update WHERE page_id = ANY($1::uuid[]) GROUP BY page_id ORDER BY page_id`, [pageIds])
  return JSON.stringify([rows, logs])
}

const move = (actor: Actor, from: string, to: string, blockIds: string[], places?: Parameters<typeof moveBlocksToPage>[2]['places']) =>
  moveBlocksToPage(actor.ctx, from, { blockIds, toPageId: to, places })

async function ydocOf(actor: Actor, pageId: string) {
  const state = await loadDocState(actor.ctx, pageId)
  assert.ok(state.ok)
  return state.value.ydoc
}

const insertAfter =
  (anchorId: string, id: string, text: string) =>
  (tr: Transaction, doc: PmNode): void => {
    const { pos, node } = findBlock(doc, anchorId)
    const schema = doc.type.schema
    tr.insert(pos + node.nodeSize, schema.nodes.blockContainer.create({ blockId: id }, [schema.nodes.paragraph.create({ props: {}, format: {} }, schema.text(text))]))
  }

// ── ① ────────────────────────────────────────────────────────────────

describe('① 옮기기', () => {
  test('★ id 그대로 · 자식까지 · 문서 순서 · 조상만 · 맨 뒤 · 행과 Y.Doc 이 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const child = para('자식')
    const grand = para('손주')
    Object.assign(child, { children: [grand] })
    const parent = blk('toggle', '부모', { children: [child] })
    const first = para('첫째')
    const stay = para('남는 것')
    const last = para('마지막')
    const a = await page(owner, '원본', [first, parent, stay, last])
    const there = para('받는 글')
    const b = await page(owner, '받는 곳', [there])

    // 문서 순서와 거꾸로 · 자손을 함께 준다
    const result = await move(owner, a, b, [last.id, grand.id, parent.id, first.id])
    assert.ok(result.ok, JSON.stringify(result))
    assert.equal(result.value.title, '받는 곳')
    assert.deepEqual(result.value.places, [
      { id: first.id, parentId: a, afterId: null },
      { id: parent.id, parentId: a, afterId: first.id },
      { id: last.id, parentId: a, afterId: stay.id },
    ])
    assert.deepEqual(shape(await bodyOf(owner, a)), [[stay.id, '남는 것', []]])
    assert.deepEqual(shape(await bodyOf(owner, b)), [
      [there.id, '받는 글', []],
      [first.id, '첫째', []],
      [parent.id, '부모', [[child.id, '자식', [[grand.id, '손주', []]]]]],
      [last.id, '마지막', []],
    ])
    await assertBodyMatchesYDoc(owner.ctx, a)
    await assertBodyMatchesYDoc(owner.ctx, b)
    const rows = await query<{ ancestor_path: string[]; perm_scope_id: string }>(`SELECT ancestor_path, perm_scope_id FROM block WHERE id = $1`, [grand.id])
    assert.deepEqual(rows[0].ancestor_path.slice(-3), [b, parent.id, child.id])
    const hits = await query<{ doc_id: string; body: string }>(`SELECT doc_id, to_jsonb(s)::text AS body FROM search_document s WHERE doc_id = ANY($1::uuid[])`, [[a, b]])
    const textOf = (id: string) => hits.find((h) => h.doc_id === id)!.body
    assert.ok(textOf(b).includes('손주'), '받는 페이지의 색인')
    assert.ok(!textOf(a).includes('손주'), '원본의 색인')
    assert.ok(textOf(a).includes('남는 것'))
  })

  test('전부 옮기면 원본에 빈 자리만 · 두 페이지의 version 이 오른다 · 빈 페이지는 대체한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const one = para('하나')
    const a = await page(owner, '원본', [one])
    const b = await page(owner, '빈 곳')
    const versions = async () => (await query<{ id: string; version: string }>(`SELECT id, version FROM block WHERE id = ANY($1::uuid[]) ORDER BY id`, [[a, b]])).map((r) => `${r.id}:${r.version}`)
    const beforeIt = await versions()
    assert.ok((await move(owner, a, b, [one.id])).ok)
    assert.deepEqual(await bodyOf(owner, a), [])
    assert.deepEqual(shape(await bodyOf(owner, b)), [[one.id, '하나', []]])
    const afterIt = await versions()
    assert.equal(afterIt.filter((v, i) => v !== beforeIt[i]).length, 2)
  })
})

// ── ② ────────────────────────────────────────────────────────────────

describe('② 따라가는 것', () => {
  test('★ 버튼의 액션이 산다 · 옮긴 뒤 눌린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const button = blk('button', '', { properties: { label: '누르기' } })
    const toggle = blk('toggle', '틀', { children: [button] })
    const a = await page(owner, '원본', [toggle])
    const b = await page(owner, '받는 곳')
    const added = para('버튼이 넣은 글')
    const set = await setButtonBlockActions(owner.ctx, a, button.id, [{ type: 'insert_blocks', config: { v: 1, position: 'bottom', blocks: [added] } }])
    assert.ok(set.ok, JSON.stringify(set))
    const automations = () => query<{ id: string }>(`SELECT id FROM automation WHERE host_page_id = $1 AND kind = 'button_block'`, [button.id])
    const was = await automations()
    assert.equal(was.length, 1)

    assert.ok((await move(owner, a, b, [toggle.id])).ok)
    assert.deepEqual(await automations(), was, '같은 automation 이 남는다')
    const pressed = await pressButtonBlock(owner.ctx, b, button.id, randomUUID())
    assert.ok(pressed.ok, JSON.stringify(pressed))
    assert.equal(pressed.value.status, 'success', JSON.stringify(pressed.value))
  })

  test('★ 코멘트의 페이지 · 글자 범위 · 해결된 것', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const target = para('가나다라마바사')
    const done = para('끝난 이야기')
    const a = await page(owner, '원본', [target, done])
    const b = await page(owner, '받는 곳', [para('기존')])
    const anchor = textRangeAnchor(await ydocOf(owner, a), target.id, 2, 5)
    assert.ok(anchor)
    const says = [textRun('말')]
    const open = await createDiscussion(owner.ctx, { pageId: a, blockId: target.id, anchor, richText: says })
    const closed = await createDiscussion(owner.ctx, { pageId: a, blockId: done.id, richText: says })
    assert.ok(open.ok && closed.ok)
    assert.ok((await setDiscussionResolved(owner.ctx, closed.discussionId, true)).ok)

    assert.ok((await move(owner, a, b, [target.id, done.id])).ok)
    const listed = await listDiscussions(owner.ctx, b, {})
    assert.ok(listed.ok)
    assert.deepEqual(listed.discussions.map((d) => d.id).sort(), [open.discussionId, closed.discussionId].sort())
    const inline = listed.discussions.find((d) => d.id === open.discussionId)!
    assert.equal(inline.orphaned, false)
    assert.deepEqual([inline.anchor?.range?.start, inline.anchor?.range?.end, inline.anchor?.range?.text], [2, 5, '다라마'])
    const gone = await listDiscussions(owner.ctx, a, {})
    assert.ok(gone.ok)
    assert.equal(gone.discussions.length, 0)
  })

  test('★ 리마인더 · 백링크는 행이 그대로 옮겨 간다 — 알림이 다시 가지 않는다 · 동기화 원본의 사본이 읽힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, other } = await world()
    const mentioned = await page(owner, '가리켜지는 곳')
    const date = dateMentionRun({ start: '2099-06-15' })
    const chip: RichTextRun = { ...date, mention: { ...date.mention!, reminder: { lead_minutes: 0, time_zone: 'Asia/Seoul' } } }
    const note = para('', { title: [chip, pageMentionRun(mentioned), userMentionRun(other.userId)] })
    const source = blk('synced_block', '', { children: [para('원본 글')] })
    const a = await page(owner, '원본', [note, source])
    const copy = blk('synced_block', '', { properties: { synced_from: source.id } })
    await page(owner, '사본 페이지', [copy])
    const b = await page(owner, '받는 곳')

    const reminders = () => query<{ id: string; page_id: string; created_by: string }>(`SELECT id, page_id, created_by FROM reminder WHERE block_id = $1`, [note.id])
    const edges = () => query<{ source_page_id: string; target_kind: string }>(`SELECT source_page_id, target_kind FROM link_edge WHERE source_block_id = $1 ORDER BY target_kind`, [note.id])
    const notices = async () => (await query<{ n: string }>(`SELECT count(*) AS n FROM notification WHERE recipient_id = $1`, [other.userId]))[0].n
    const [reminder] = await reminders()
    assert.equal(reminder.page_id, a)
    const noticed = await notices()

    assert.ok((await move(owner, a, b, [note.id, source.id])).ok)
    assert.deepEqual(await reminders(), [{ ...reminder, page_id: b }])
    assert.deepEqual((await edges()).map((e) => [e.source_page_id, e.target_kind]), [[b, 'page'], [b, 'user']])
    assert.equal(await notices(), noticed)
    assert.deepEqual(await resolveSyncedBlock(owner.ctx, source.id), { state: 'ok', pageId: b })
  })
})

// ── ③ ────────────────────────────────────────────────────────────────

describe('③ 거절 — 아무것도 바뀌지 않는다', () => {
  test('★ 같은 페이지 · 없는 블록 · 하위 페이지 · 제안 · 잠금 · 휴지통 · 권한 · 개수', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, other } = await world()
    const one = para('하나')
    const holder = blk('toggle', '틀', { children: [] })
    const a = await page(owner, '원본', [one, holder])
    const b = await page(owner, '받는 곳', [para('기존')])
    const sub = (await createPage(owner.ctx, { parentPageId: a as never, title: titleFromPlainText('하위') })).id as string
    const reject = async (actor: Actor, from: string, to: string, ids: string[], reason: string) => {
      const beforeIt = await snapshot([a, b])
      const result = await move(actor, from, to, ids)
      assert.equal(result.ok, false, `${reason}: ${JSON.stringify(result)}`)
      if (!result.ok) assert.equal(result.reason, reason)
      assert.equal(await snapshot([a, b]), beforeIt, `${reason} — 그대로여야 한다`)
    }
    await reject(owner, a, a, [one.id], 'same_page')
    await reject(owner, a, b, [randomUUID()], 'not_found')
    await reject(owner, a, b, [one.id, randomUUID()], 'not_found')
    await reject(owner, a, b, [sub], 'has_page')
    await reject(owner, a, b, [], 'invalid')
    await reject(owner, a, b, Array.from({ length: MAX_MOVE_BLOCKS + 1 }, () => randomUUID()), 'invalid')

    await stopInheriting(owner.ctx, a)
    await grantAccess(owner.ctx, a, { type: 'user', id: owner.userId }, 'full_access')
    await revokeAccess(owner.ctx, a, { type: 'workspace_everyone' })
    await reject(other, a, b, [one.id], 'not_found')
    await grantAccess(owner.ctx, a, { type: 'user', id: other.userId }, 'view')
    await reject(other, a, b, [one.id], 'forbidden')
    await grantAccess(owner.ctx, a, { type: 'user', id: other.userId }, 'edit')
    await reject(other, b, a, [randomUUID()], 'not_found')
    await stopInheriting(owner.ctx, b)
    await grantAccess(owner.ctx, b, { type: 'user', id: owner.userId }, 'full_access')
    await revokeAccess(owner.ctx, b, { type: 'workspace_everyone' })
    await reject(other, a, b, [one.id], 'not_found')
    await grantAccess(owner.ctx, b, { type: 'user', id: other.userId }, 'view')
    await reject(other, a, b, [one.id], 'forbidden')

    await setPageLock(owner.ctx, b, true)
    await reject(owner, a, b, [one.id], 'locked')
    await setPageLock(owner.ctx, b, false)
    await setPageLock(owner.ctx, a, true)
    await reject(owner, a, b, [one.id], 'locked')
    await setPageLock(owner.ctx, a, false)

    // 열린 제안이 든 블록
    const ydoc = await ydocOf(owner, a)
    const client = peer(ydoc, 777)
    edit(client, (tr, doc) => {
      const { pos } = findBlock(doc, one.id)
      tr.insert(pos + 2, doc.type.schema.text('제안', [doc.type.schema.marks.suggestion_insert.create({ sid: randomUUID(), author_id: owner.userId })]))
    })
    assert.ok((await appendDocUpdate(owner.ctx, a, changesSince(client, ydoc), { origin: 'editor' })).ok)
    await reject(owner, a, b, [one.id], 'suggestion')

    const trashed = await page(owner, '버릴 곳')
    await trashPage(owner.ctx, trashed as never)
    await reject(owner, a, trashed, [holder.id], 'not_found')
  })

  test('★ 가운데(받는 쪽)에서 실패하면 원본도 · 행도 · 코멘트도 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const big = para('큰 글 '.repeat(400))
    const a = await page(owner, '원본', [big])
    const b = await page(owner, '받는 곳', [para('기존')])
    assert.ok((await createDiscussion(owner.ctx, { pageId: a, blockId: big.id, richText: [textRun('말')] })).ok)
    const beforeIt = await snapshot([a, b])
    const restore = overrideMaxDocBytes(2000)
    try {
      const result = await move(owner, a, b, [big.id])
      assert.deepEqual([result.ok, !result.ok && result.reason], [false, 'too_large'])
    } finally {
      restore()
    }
    assert.equal(await snapshot([a, b]), beforeIt)
    const threads = await query<{ page_id: string }>(`SELECT page_id FROM discussion WHERE parent_block_id = $1`, [big.id])
    assert.deepEqual(threads, [{ page_id: a }])
  })
})

// ── ④ ────────────────────────────────────────────────────────────────

describe('④ 동시', () => {
  test('★ A→B 와 B→A 를 함께 — 교착 없이 둘 다 선다(여러 번)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const fromA = Array.from({ length: 8 }, (_, i) => para(`a${i}`))
    const fromB = Array.from({ length: 8 }, (_, i) => para(`b${i}`))
    const a = await page(owner, 'A', fromA)
    const b = await page(owner, 'B', fromB)
    for (let i = 0; i < 8; i += 1) {
      const [x, y] = await Promise.all([move(owner, a, b, [fromA[i].id]), move(owner, b, a, [fromB[i].id])])
      assert.ok(x.ok && y.ok, JSON.stringify([x, y]))
    }
    assert.deepEqual(shape(await bodyOf(owner, a)).map((s) => s[1]), fromB.map((_, i) => `b${i}`))
    assert.deepEqual(shape(await bodyOf(owner, b)).map((s) => s[1]), fromA.map((_, i) => `a${i}`))
    await assertBodyMatchesYDoc(owner.ctx, a)
    await assertBodyMatchesYDoc(owner.ctx, b)
  })
})

// ── ⑤ ────────────────────────────────────────────────────────────────

describe('⑤ 밀린 편집 · 되돌리기 · 되살아남', () => {
  test('★ 투영이 밀린 편집(새 블록 · 들여쓰기)도 빠짐없이 옮겨진다 · 받는 쪽의 밀린 편집은 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, other } = await world()
    const root = blk('toggle', '틀')
    const a = await page(owner, '원본', [root])
    const there = para('기존')
    const b = await page(owner, '받는 곳', [there])
    const fresh = randomUUID()
    const theirs = randomUUID()
    for (const [pageId, change] of [
      [a, (tr: Transaction, doc: PmNode) => {
        const { pos, node } = findBlock(doc, root.id)
        const schema = doc.type.schema
        const added = schema.nodes.blockContainer.create({ blockId: fresh }, [schema.nodes.paragraph.create({ props: {}, format: {} }, schema.text('방금'))])
        tr.insert(pos + node.nodeSize - 1, schema.nodes.blockGroup.create(null, [added]))
      }],
      [b, insertAfter(there.id, theirs, '동료가 치는 중')],
    ] as const) {
      const ydoc = await ydocOf(other, pageId)
      const client = peer(ydoc, 900)
      edit(client, change)
      assert.ok((await appendDocUpdate(other.ctx, pageId, changesSince(client, ydoc), { origin: 'editor', projection: 'deferred' })).ok)
    }
    assert.ok((await move(owner, a, b, [root.id])).ok)
    assert.deepEqual(shape(await bodyOf(owner, b)), [[there.id, '기존', []], [theirs, '동료가 치는 중', []], [root.id, '틀', [[fresh, '방금', []]]]])
    assert.deepEqual(await bodyOf(owner, a), [])
    await assertBodyMatchesYDoc(owner.ctx, b)
  })

  test('★ 되돌리기 — 옛 자리(부모 · 앞 형제)로 · 자리가 사라졌으면 맨 뒤', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const inner = para('안')
    const inner2 = para('안 둘')
    const box = blk('toggle', '상자', { children: [inner, inner2] })
    const head = para('머리')
    const tail = para('꼬리')
    const original = [head, box, tail]
    const a = await page(owner, '원본', original)
    const b = await page(owner, '받는 곳', [para('기존')])
    const gone = await move(owner, a, b, [head.id, inner2.id, tail.id])
    assert.ok(gone.ok)
    const back = await move(owner, b, a, gone.value.places.map((p) => p.id), gone.value.places)
    assert.ok(back.ok, JSON.stringify(back))
    assert.deepEqual(shape(await bodyOf(owner, a)), shape(original))
    await assertBodyMatchesYDoc(owner.ctx, a)

    // 전부 옮겨 비운 뒤 되돌리면 그대로 · 부모가 사라졌으면 맨 뒤
    const all = await move(owner, a, b, [head.id, box.id, tail.id])
    assert.ok(all.ok)
    assert.ok((await move(owner, b, a, all.value.places.map((p) => p.id), all.value.places)).ok)
    assert.deepEqual(shape(await bodyOf(owner, a)), shape(original))
    const one = await move(owner, a, b, [inner.id])
    assert.ok(one.ok)
    assert.ok((await move(owner, a, b, [box.id])).ok)
    assert.ok((await move(owner, b, a, [inner.id], one.value.places)).ok)
    assert.deepEqual(shape(await bodyOf(owner, a)).map((s) => s[1]), ['머리', '꼬리', '안'])
  })

  test('★ 옮긴 블록을 옛 페이지의 참여자가 되살려도(밀린 편집) 투영이 선다 — 새 id 를 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, other } = await world()
    const first = para('첫째')
    const moving = para('옮길 것')
    const a = await page(owner, '원본', [first, moving])
    const b = await page(owner, '받는 곳')
    const ydoc = await ydocOf(other, a)
    const client = peer(ydoc, 901)
    // 끌어서 맨 앞으로 — y-prosemirror 는 지우고 새로 넣는다(같은 blockId)
    edit(client, (tr, doc) => {
      const found = findBlock(doc, moving.id)
      tr.delete(found.pos, found.pos + found.node.nodeSize)
      tr.insert(1, found.node)
    })
    const update = changesSince(client, ydoc)
    assert.ok((await move(owner, a, b, [moving.id])).ok)
    const appended = await appendDocUpdate(other.ctx, a, update, { origin: 'editor' })
    assert.ok(appended.ok, JSON.stringify(appended))
    assert.deepEqual(shape(await bodyOf(owner, b)).map((s) => s[0]), [moving.id])
    assert.ok(!shape(await bodyOf(owner, a)).some((s) => s[0] === moving.id))
    await assertBodyMatchesYDoc(owner.ctx, a)
    assert.ok((await savePageBody(owner.ctx, a as never, { blocks: [...(await bodyOf(owner, a))] })).ok)
  })
})

// ── ⑥ ────────────────────────────────────────────────────────────────

describe('⑦ 옛 블록 링크', () => {
  test('★ 옮긴 블록이 지금 든 페이지를 안다 — 볼 수 없는 사람 · 없는 블록 · 휴지통은 null', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, other } = await world()
    const block = para('옮길 줄')
    const a = await page(owner, '원본', [block, para('남는 줄')])
    const b = (await createPage(owner.ctx, { title: titleFromPlainText('나만'), privateTop: true })).id as string
    assert.equal(await locateBlock(owner.ctx, block.id), a)
    assert.ok((await move(owner, a, b, [block.id])).ok)
    assert.equal(await locateBlock(owner.ctx, block.id), b)
    assert.equal(await locateBlock(other.ctx, block.id), null)
    assert.equal(await locateBlock(owner.ctx, randomUUID()), null)
    await trashPage(owner.ctx, b as never)
    assert.equal(await locateBlock(owner.ctx, block.id), null)
  })
})

describe('⑥ 고르개', () => {
  test('★ 고칠 수 있는 페이지만 — 지금 페이지 · 보기만 · 잠긴 곳은 없다 · DB 행 페이지는 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, other } = await world()
    const a = await page(owner, '원본')
    const open = await page(owner, '열린 곳')
    const viewOnly = await page(owner, '보기만')
    const locked = await page(owner, '잠긴 곳')
    await setPageLock(owner.ctx, locked, true)
    await stopInheriting(owner.ctx, viewOnly)
    await grantAccess(owner.ctx, viewOnly, { type: 'user', id: owner.userId }, 'full_access')
    await grantAccess(owner.ctx, viewOnly, { type: 'user', id: other.userId }, 'view')
    await revokeAccess(owner.ctx, viewOnly, { type: 'workspace_everyone' })
    const db = await createDatabase(owner.ctx, { name: '표' })
    assert.ok(db.ok)
    const row = await createRow(owner.ctx, db.value.dataSourceId, { title: '행 하나' } as never)
    assert.ok(row.ok, JSON.stringify(row))

    const found = await searchBlockMoveTargets(other.ctx, a, '')
    assert.ok(found.ok)
    const ids = found.targets.map((p) => p.id)
    assert.ok(ids.includes(open))
    assert.ok(ids.includes(row.value.id), '행 페이지')
    for (const hidden of [a, viewOnly, locked]) assert.ok(!ids.includes(hidden))
    const typed = await searchBlockMoveTargets(other.ctx, a, '열린')
    assert.ok(typed.ok)
    assert.deepEqual(typed.targets.map((p) => p.id), [open])
    assert.deepEqual(await searchBlockMoveTargets(other.ctx, viewOnly, ''), { ok: false, reason: 'forbidden' })
  })
})

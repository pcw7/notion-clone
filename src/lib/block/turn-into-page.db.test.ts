/**
 * 블록을 그 자리의 하위 페이지로 — MV-2 (F-01-06, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 MV-2]
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 글 → 제목 · 자식 → 새 페이지의 본문(id 그대로) · 자리 → 참조 · 행과 Y.Doc 이 같다 · 여러 개 · 고른 것 안의 고른 것
 *   ② ★ 블록의 코멘트 → 페이지 코멘트 · 자식의 앵커 · 버튼의 동작 · 멘션 알림 0건 · 검색 색인 · 권한 상속
 *   ③ ★ 거절 전부에서 본문이 그대로 · 둘째에서 실패하면 첫째도 없다
 *
 * 반사실: 자식을 안 옮기면 ①, 코멘트를 안 옮기면 ②, 블록마다 따로 트랜잭션이면 ③(가운데서 실패)이 떨어진다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { probeDatabase, createBareWorkspace, createUser, joinAs, type Actor } from '../testing/db-fixtures.ts'
import { changesSince, edit, findBlock, peer } from '../testing/collab-peers.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { query } from '../db/pool.ts'
import { loadDocState } from '../collab/doc-store.ts'
import { textRangeAnchor, anchorFromStored, resolveTextRangeAnchor } from '../comment/anchor.ts'
import { createDiscussion, listDiscussions, setDiscussionResolved } from '../comment/discussion.ts'
import { textRun, userMentionRun, type RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { createDatabase } from '../database/database.ts'
import { createRow } from '../database/row.ts'
import { pressButtonBlock, setButtonBlockActions } from '../automation/button-block.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { appendDocUpdate } from './body-write.ts'
import { createPage, getPage, titleFromPlainText } from './page.ts'
import { loadPageBody, savePageBody } from './save-page-body.ts'
import { turnBlocksIntoPages } from './turn-into-page.ts'
import { MAX_TURN_INTO_PAGE_BLOCKS } from './types.ts'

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
  const workspaceId = await createBareWorkspace('페이지로 바꾸기')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const other = await joinAs(workspaceId, await createUser('동료'), 'member')
  return { owner, other }
}

async function page(actor: Actor, title: string, blocks: EditorBlock[] = [], parentPageId?: string): Promise<string> {
  const id = (await createPage(actor.ctx, { title: titleFromPlainText(title), ...(parentPageId ? { parentPageId: parentPageId as never } : {}) })).id as string
  if (blocks.length > 0) {
    const saved = await savePageBody(actor.ctx, id as never, { blocks })
    assert.equal(saved.ok, true, JSON.stringify(saved))
  }
  return id
}

type Shape = [string, string, string, Shape[]]
const textOf = (runs: readonly RichTextRun[] | undefined) => (runs ?? []).map((r) => r.plain_text ?? r.text?.content ?? '').join('')
const shape = (blocks: readonly EditorBlock[]): Shape[] => blocks.map((b) => [b.id, b.type, textOf(b.title), shape(b.children ?? [])])

async function bodyOf(actor: Actor, pageId: string): Promise<readonly EditorBlock[]> {
  const loaded = await loadPageBody(actor.ctx, pageId as never)
  assert.ok(loaded)
  return loaded.doc.blocks
}

async function ydocOf(actor: Actor, pageId: string) {
  const state = await loadDocState(actor.ctx, pageId)
  assert.ok(state.ok)
  return state.value.ydoc
}

/** 그 페이지 밑 전부의 행 · 본문 로그 — 거절 뒤에 그대로인가. */
async function snapshot(pageId: string): Promise<string> {
  const rows = await query(
    `SELECT id, parent_id, order_key, ancestor_path::text, type, properties::text, version FROM block
      WHERE ancestor_path @> ARRAY[$1]::uuid[] OR id = $1 ORDER BY id`,
    [pageId],
  )
  const logs = await query(`SELECT max(seq)::text AS seq FROM doc_update WHERE page_id = $1`, [pageId])
  const threads = await query(`SELECT id, page_id, parent_block_id, anchor::text FROM discussion WHERE page_id = $1 ORDER BY id`, [pageId])
  return JSON.stringify([rows, logs, threads])
}

const turn = (actor: Actor, pageId: string, ids: string[]) => turnBlocksIntoPages(actor.ctx, pageId, ids)

async function turned(actor: Actor, pageId: string, ids: string[]) {
  const result = await turn(actor, pageId, ids)
  assert.ok(result.ok, JSON.stringify(result))
  return result.value.pages
}

async function reject(actor: Actor, pageId: string, ids: string[], reason: string, watch = pageId): Promise<void> {
  const before = await snapshot(watch)
  const result = await turn(actor, pageId, ids)
  assert.deepEqual([result.ok, !result.ok && result.reason], [false, reason], JSON.stringify(result))
  assert.equal(await snapshot(watch), before, `거절(${reason}) 뒤에 바뀐 것이 있다`)
}

const searchText = async (docId: string): Promise<string> =>
  JSON.stringify(await query(`SELECT to_jsonb(s) AS body FROM search_document s WHERE doc_id = $1`, [docId]))

// ── ① ────────────────────────────────────────────────────────────────

describe('① 바꾸기', () => {
  test('★ 글만 — 제목 · 그 자리의 참조 · 빈 본문', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const head = para('머리')
    const target = para('새 페이지 제목')
    const tail = para('꼬리')
    const a = await page(owner, '원본', [head, target, tail])
    const [made] = await turned(owner, a, [target.id])
    assert.equal(made.blockId, target.id)
    assert.notEqual(made.pageId, target.id)
    assert.equal(made.title, '새 페이지 제목')
    assert.deepEqual(shape(await bodyOf(owner, a)), [
      [head.id, 'paragraph', '머리', []],
      [made.pageId, 'page', '', []],
      [tail.id, 'paragraph', '꼬리', []],
    ])
    assert.equal((await getPage(owner.ctx, made.pageId as never))?.plainTitle, '새 페이지 제목')
    assert.deepEqual(await bodyOf(owner, made.pageId), [])
    assert.equal((await query(`SELECT 1 FROM block WHERE id = $1`, [target.id])).length, 0)
    await assertBodyMatchesYDoc(owner.ctx, a)
    await assertBodyMatchesYDoc(owner.ctx, made.pageId)
  })

  test('★ 자식이 있는 토글(3단) — id 그대로 새 본문으로 · 경로 · 권한 스코프 · 검색 색인', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const grand = para('손주 낱말')
    const child = blk('toggle', '자식', { children: [grand] })
    const second = para('둘째 자식')
    const toggle = blk('toggle', '토글 제목', { children: [child, second] })
    const tail = para('꼬리')
    const a = await page(owner, '원본', [toggle, tail])
    const [made] = await turned(owner, a, [toggle.id])
    assert.deepEqual(shape(await bodyOf(owner, a)), [[made.pageId, 'page', '', []], [tail.id, 'paragraph', '꼬리', []]])
    assert.deepEqual(shape(await bodyOf(owner, made.pageId)), [
      [child.id, 'toggle', '자식', [[grand.id, 'paragraph', '손주 낱말', []]]],
      [second.id, 'paragraph', '둘째 자식', []],
    ])
    const rows = await query<{ ancestor_path: string[]; perm_scope_id: string }>(`SELECT ancestor_path, perm_scope_id FROM block WHERE id = $1`, [grand.id])
    assert.deepEqual(rows[0].ancestor_path, [a, made.pageId, child.id])
    assert.equal(rows[0].perm_scope_id, a, '부모의 권한을 물려받는다')
    assert.equal((await query(`SELECT 1 FROM block WHERE id = $1`, [toggle.id])).length, 0)
    const found = await searchText(made.pageId)
    assert.ok(found.includes('토글 제목') && found.includes('손주 낱말'), found)
    assert.ok(!(await searchText(a)).includes('손주 낱말'))
    await assertBodyMatchesYDoc(owner.ctx, a)
    await assertBodyMatchesYDoc(owner.ctx, made.pageId)
  })

  test('★ 여러 개 — 문서 순서 · 고른 것 안의 고른 것은 자식으로 · 빈 글 · 코드의 줄바꿈 · 깊은 곳(콜아웃 안)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const inner = para('안에 고른 것')
    const list = blk('bulleted_list_item', '목록', { children: [inner] })
    const empty = para('')
    const code = blk('code', '한 줄\n두 줄')
    const deep = para('깊은 줄')
    const box = blk('callout', '상자', { children: [deep] })
    const noTitle = blk('toggle', '', { children: [para('제목 없는 것의 본문')] })
    const a = await page(owner, '원본', [list, empty, code, box, noTitle])
    const made = await turned(owner, a, [noTitle.id, deep.id, code.id, inner.id, empty.id, list.id])
    assert.deepEqual(made.map((m) => [m.blockId, m.title]), [
      [list.id, '목록'],
      [empty.id, ''],
      [code.id, '한 줄 두 줄'],
      [deep.id, '깊은 줄'],
      [noTitle.id, ''],
    ])
    assert.deepEqual(shape(await bodyOf(owner, a)), [
      [made[0].pageId, 'page', '', []],
      [made[1].pageId, 'page', '', []],
      [made[2].pageId, 'page', '', []],
      [box.id, 'callout', '상자', [[made[3].pageId, 'page', '', []]]],
      [made[4].pageId, 'page', '', []],
    ])
    assert.deepEqual(shape(await bodyOf(owner, made[0].pageId)), [[inner.id, 'paragraph', '안에 고른 것', []]])
    assert.equal(textOf((await bodyOf(owner, made[4].pageId))[0]?.title), '제목 없는 것의 본문')
    await assertBodyMatchesYDoc(owner.ctx, a)
  })

  test('★ 토글 제목 · 열(column) 안의 블록 — 열의 틀은 그대로 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const under = para('제목 밑')
    const heading = blk('heading_2', '접는 제목', { properties: { is_toggleable: true }, children: [under] })
    const inColumn = blk('toggle', '열 속 토글', { children: [para('열 속의 속')] })
    const only = para('혼자 있는 줄')
    const left = blk('column', '', { children: [inColumn] })
    const right = blk('column', '', { children: [only] })
    const list = blk('column_list', '', { children: [left, right] })
    const a = await page(owner, '원본', [heading, list])
    const made = await turned(owner, a, [heading.id, inColumn.id, only.id])
    assert.deepEqual(made.map((m) => m.title), ['접는 제목', '열 속 토글', '혼자 있는 줄'])
    assert.deepEqual(shape(await bodyOf(owner, a)), [
      [made[0].pageId, 'page', '', []],
      [list.id, 'column_list', '', [
        [left.id, 'column', '', [[made[1].pageId, 'page', '', []]]],
        [right.id, 'column', '', [[made[2].pageId, 'page', '', []]]],
      ]],
    ])
    assert.deepEqual(shape(await bodyOf(owner, made[0].pageId)), [[under.id, 'paragraph', '제목 밑', []]])
    assert.equal(textOf((await bodyOf(owner, made[1].pageId))[0]?.title), '열 속의 속')
    await assertBodyMatchesYDoc(owner.ctx, a)
  })

  test('★ 상한(50개)을 한꺼번에 — 순서 그대로 · 걸린 시간은 적기만 한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const many = Array.from({ length: MAX_TURN_INTO_PAGE_BLOCKS }, (_, i) => blk('toggle', `항목 ${i}`, { children: [para(`속 ${i}`)] }))
    const a = await page(owner, '원본', [...many, para('꼬리')])
    const from = performance.now()
    const made = await turned(owner, a, many.map((b) => b.id))
    t.diagnostic(`${MAX_TURN_INTO_PAGE_BLOCKS}개 ${Math.round(performance.now() - from)}ms`)
    assert.deepEqual(made.map((m) => m.title), many.map((_, i) => `항목 ${i}`))
    assert.deepEqual((await bodyOf(owner, a)).slice(0, -1).map((b) => b.id), made.map((m) => m.pageId))
  })

  test('★ 행 페이지의 본문에서도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const db = await createDatabase(owner.ctx, { name: '표' })
    assert.ok(db.ok)
    const row = await createRow(owner.ctx, db.value.dataSourceId, { title: '행 하나' } as never)
    assert.ok(row.ok)
    const block = blk('toggle', '행 속 토글', { children: [para('속')] })
    const saved = await savePageBody(owner.ctx, row.value.id as never, { blocks: [block] })
    assert.ok(saved.ok, JSON.stringify(saved))
    const [made] = await turned(owner, row.value.id as string, [block.id])
    assert.deepEqual(shape(await bodyOf(owner, row.value.id as string)), [[made.pageId, 'page', '', []]])
    assert.equal(textOf((await bodyOf(owner, made.pageId))[0]?.title), '속')
  })
})

// ── ② ────────────────────────────────────────────────────────────────

describe('② 따라가는 것', () => {
  test('★ 블록의 코멘트는 페이지 코멘트로 · 자식의 코멘트 앵커는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const child = para('가나다라마바사')
    const toggle = blk('toggle', '틀의 글', { children: [child] })
    const a = await page(owner, '원본', [toggle])
    const says = [textRun('말')]
    const onBlock = await createDiscussion(owner.ctx, {
      pageId: a,
      blockId: toggle.id,
      anchor: textRangeAnchor(await ydocOf(owner, a), toggle.id, 0, 2)!,
      richText: says,
    })
    const done = await createDiscussion(owner.ctx, { pageId: a, blockId: toggle.id, richText: says })
    const onChild = await createDiscussion(owner.ctx, {
      pageId: a,
      blockId: child.id,
      anchor: textRangeAnchor(await ydocOf(owner, a), child.id, 2, 5)!,
      richText: says,
    })
    assert.ok(onBlock.ok && done.ok && onChild.ok)
    assert.ok((await setDiscussionResolved(owner.ctx, done.discussionId, true)).ok)

    const [made] = await turned(owner, a, [toggle.id])
    const rows = await query<{ id: string; page_id: string; parent_block_id: string; anchor: unknown }>(
      `SELECT id, page_id, parent_block_id, anchor FROM discussion WHERE page_id = $1`,
      [made.pageId],
    )
    const of = (id: string) => rows.find((r) => r.id === id)!
    assert.equal(rows.length, 3)
    for (const id of [onBlock.discussionId, done.discussionId]) {
      assert.equal(of(id).parent_block_id, made.pageId, '페이지 코멘트')
      assert.equal(of(id).anchor, null)
    }
    assert.equal(of(onChild.discussionId).parent_block_id, child.id)
    const range = resolveTextRangeAnchor(await ydocOf(owner, made.pageId), child.id, anchorFromStored(of(onChild.discussionId).anchor)!)
    assert.deepEqual(range && [range.start, range.end], [2, 5])
    const listed = await listDiscussions(owner.ctx, made.pageId, {})
    assert.ok(listed.ok, JSON.stringify(listed))
    const left = await listDiscussions(owner.ctx, a, {})
    assert.ok(left.ok)
    assert.equal((await query(`SELECT 1 FROM discussion WHERE page_id = $1`, [a])).length, 0)
  })

  test('★ 버튼의 액션이 산다 · 새 페이지에서 눌린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const button = blk('button', '', { properties: { label: '누르기' } })
    const toggle = blk('toggle', '틀', { children: [button] })
    const a = await page(owner, '원본', [toggle])
    const set = await setButtonBlockActions(owner.ctx, a, button.id, [{ type: 'insert_blocks', config: { v: 1, position: 'bottom', blocks: [para('넣은 글')] } }])
    assert.ok(set.ok, JSON.stringify(set))
    const automations = () => query<{ id: string }>(`SELECT id FROM automation WHERE host_page_id = $1 AND kind = 'button_block'`, [button.id])
    const was = await automations()
    assert.equal(was.length, 1)
    const [made] = await turned(owner, a, [toggle.id])
    assert.deepEqual(await automations(), was)
    const pressed = await pressButtonBlock(owner.ctx, made.pageId, button.id, randomUUID())
    assert.ok(pressed.ok, JSON.stringify(pressed))
    assert.equal(pressed.value.status, 'success', JSON.stringify(pressed.value))
  })

  test('★ 서식 · 멘션은 제목에 그대로 · 멘션 알림은 다시 가지 않는다 · 사라진 블록의 백링크 출처는 정리된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, other } = await world()
    const mention = userMentionRun(other.userId)
    const bold: RichTextRun = { ...textRun('굵게 '), annotations: { ...textRun('').annotations, bold: true } }
    const target = para('', { title: [bold, mention] })
    const childMention = para('', { title: [userMentionRun(other.userId)] })
    Object.assign(target, { children: [childMention] })
    const a = await page(owner, '원본', [target])
    const count = async () => (await query(`SELECT 1 FROM notification WHERE recipient_id = $1 AND kind = 'mention'`, [other.userId])).length
    const before = await count()
    assert.equal((await query(`SELECT 1 FROM link_edge WHERE source_block_id = $1`, [target.id])).length, 1)
    const [made] = await turned(owner, a, [target.id])
    assert.equal(await count(), before, '알림이 늘지 않는다')
    const detail = await getPage(owner.ctx, made.pageId as never)
    assert.equal(detail?.title[0]?.annotations.bold, true)
    assert.equal(detail?.title[1]?.type, 'mention')
    assert.equal((await query(`SELECT 1 FROM link_edge WHERE source_block_id = $1`, [target.id])).length, 0)
    const moved = await query<{ source_page_id: string }>(`SELECT source_page_id FROM link_edge WHERE source_block_id = $1`, [childMention.id])
    assert.deepEqual(moved, [{ source_page_id: made.pageId }])
  })
})

// ── ③ ────────────────────────────────────────────────────────────────

describe('③ 거절', () => {
  test('★ 글 없는 블록 · 하위 페이지 · 동기화 안 · 제안 · 긴 글 · 상한 · 없는 것 · 잠금', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const one = para('하나')
    const divider = blk('divider')
    const inside = para('동기화 안')
    const synced = blk('synced_block', '', { children: [inside] })
    const holder = blk('toggle', '하위 페이지가 든 틀')
    // 런 하나는 2,000자까지다 — 서식이 다른 두 런으로 2,001자
    const long = para('', { title: [textRun('가'.repeat(2000)), { ...textRun('나'), annotations: { ...textRun('').annotations, bold: true } }] })
    const a = await page(owner, '원본', [one, divider, synced, holder, long])
    const sub = (await createPage(owner.ctx, { parentPageId: a as never, title: titleFromPlainText('자식 페이지'), at: holder.id as never })).id as string
    // 하위 페이지를 틀 안으로
    const moved = await bodyOf(owner, a)
    const ref = moved.find((b) => b.id === sub)!
    const next = moved.filter((b) => b.id !== sub).map((b) => (b.id === holder.id ? { ...b, children: [ref] } : b))
    assert.ok((await savePageBody(owner.ctx, a as never, { blocks: next })).ok)

    await reject(owner, a, [divider.id], 'not_text')
    await reject(owner, a, [one.id, divider.id], 'not_text')
    await reject(owner, a, [synced.id], 'not_text')
    await reject(owner, a, [inside.id], 'synced')
    await reject(owner, a, [holder.id], 'has_page')
    await reject(owner, a, [sub], 'not_text')
    await reject(owner, a, [long.id], 'too_long')
    await reject(owner, a, [one.id, long.id], 'too_long')
    await reject(owner, a, [], 'invalid')
    await reject(owner, a, Array.from({ length: MAX_TURN_INTO_PAGE_BLOCKS + 1 }, () => randomUUID()), 'invalid')
    await reject(owner, a, [randomUUID()], 'not_found')

    await setPageLock(owner.ctx, a, true)
    await reject(owner, a, [one.id], 'locked')
    await setPageLock(owner.ctx, a, false)

    const ydoc = await ydocOf(owner, a)
    const client = peer(ydoc, 777)
    edit(client, (tr, doc) => {
      const { pos } = findBlock(doc, one.id)
      tr.insert(pos + 2, doc.type.schema.text('제안', [doc.type.schema.marks.suggestion_insert.create({ sid: randomUUID(), author_id: owner.userId })]))
    })
    assert.ok((await appendDocUpdate(owner.ctx, a, changesSince(client, ydoc), { origin: 'editor' })).ok)
    await reject(owner, a, [one.id], 'suggestion')
  })

  test('★ 권한 — 못 보면 not_found · 보기만 · 코멘트만이면 forbidden · 다른 워크스페이스', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, other } = await world()
    const one = para('하나')
    const a = await page(owner, '원본', [one])
    const stranger = (await world()).owner
    await reject(stranger, a, [one.id], 'not_found')
    await stopInheriting(owner.ctx, a)
    await grantAccess(owner.ctx, a, { type: 'user', id: owner.userId }, 'full_access')
    await revokeAccess(owner.ctx, a, { type: 'workspace_everyone' })
    await reject(other, a, [one.id], 'not_found')
    await grantAccess(owner.ctx, a, { type: 'user', id: other.userId }, 'view')
    await reject(other, a, [one.id], 'forbidden')
    // 페이지의 레벨에서 본문을 고치는 것(`edit`)은 하위 페이지 만들기를 함께 준다(정본 매트릭스) — 고칠 수 있는데 못 만드는 레벨은 페이지에 없다
    await grantAccess(owner.ctx, a, { type: 'user', id: other.userId }, 'comment')
    await reject(other, a, [one.id], 'forbidden')
    await grantAccess(owner.ctx, a, { type: 'user', id: other.userId }, 'edit')
    const [made] = await turned(other, a, [one.id])
    const rows = await query<{ perm_scope_id: string }>(`SELECT perm_scope_id FROM block WHERE id = $1`, [made.pageId])
    assert.equal(rows[0].perm_scope_id, a, '새 페이지는 부모의 권한을 물려받는다')
  })

  test('★ 둘째에서 실패하면 첫째도 없다(깊이 상한)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await world()
    const root = await page(owner, '위')
    const first = para('첫째')
    let deep = para('가장 깊은 줄')
    const target = deep
    for (let i = 0; i < 98; i += 1) deep = blk('toggle', `틀 ${i}`, { children: [deep] })
    const a = await page(owner, '원본', [first, deep], root)
    assert.ok((await createDiscussion(owner.ctx, { pageId: a, blockId: first.id, richText: [textRun('말')] })).ok)
    await reject(owner, a, [first.id, target.id], 'too_deep')
    assert.equal((await query(`SELECT 1 FROM block WHERE parent_id = $1 AND type = 'page'`, [a])).length, 0)
  })
})

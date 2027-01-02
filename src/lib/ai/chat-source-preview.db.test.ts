/**
 * AI 답의 출처에 올려놓으면 보이는 구절 (SC-1 · F-10-06 · DB · 진짜 공급자를 부르지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SC-1]
 *
 *   ① 구절 고르기(순수) — 출처의 블록과 앞뒤 한 블록 · 400자 안 · 출처의 블록은 늘 남는다 · 없으면 null
 *   ② 주인이 지금 볼 수 있을 때만 — 남의 대화 · 볼 수 없게 된 페이지 · 휴지통 · 없는 번호 · 파일의 출처 번호 · 질문은 null(라우트의 404)
 *   ③ 지워진 블록 — 제목은 주고 구절은 "지워짐" · 지금의 글을 읽는다(고친 글이 보인다)
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { trashPage } from '../block/trash.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock } from '../editor/document.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { CHAT_PREVIEW_MAX, previewExcerpt, readChatSourcePreview } from './chat-source-preview.ts'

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

const line = (blockId: string, text: string) => ({ blockId, text })

describe('① 구절 고르기', () => {
  test('★ 출처의 블록과 앞뒤 한 블록 — 더 먼 줄은 아니다', () => {
    const lines = ['가', '나', '다', '라', '마'].map((t) => line(t, `${t} 줄`))
    assert.equal(previewExcerpt(lines, '다'), '나 줄\n다 줄\n라 줄')
    assert.equal(previewExcerpt(lines, '가'), '가 줄\n나 줄')
    assert.equal(previewExcerpt(lines, '마'), '라 줄\n마 줄')
    assert.equal(previewExcerpt(lines, '없음'), null)
  })

  test('★ 400자 안 — 앞이 길어도 출처의 블록은 통째로 남는다(앞은 끝부분 · 뒤는 머리부터)', () => {
    const got = previewExcerpt([line('a', `${'앞'.repeat(900)}끝`), line('b', '근거의 줄'), line('c', `머리${'뒤'.repeat(900)}`)], 'b')!
    const [prev, own, next] = got.split('\n')
    assert.ok(got.length <= CHAT_PREVIEW_MAX, String(got.length))
    assert.equal(own, '근거의 줄')
    assert.ok(prev!.startsWith('…') && prev!.endsWith('끝'), prev)
    assert.ok(next!.startsWith('머리') && next!.endsWith('…'), next)
    const long = previewExcerpt([line('a', '앞'), line('b', '긴'.repeat(900)), line('c', '뒤')], 'b')!
    assert.equal(long.length, CHAT_PREVIEW_MAX)
    assert.ok(long.startsWith('긴') && long.endsWith('…'), long.slice(0, 20))
  })

  test('한 블록을 가리키는 여러 줄(동기화 사본)은 함께 싣는다', () => {
    const lines = [line('x', '위'), line('s', '원본 하나'), line('s', '원본 둘'), line('y', '아래'), line('z', '더 아래')]
    assert.equal(previewExcerpt(lines, 's'), '위\n원본 하나\n원본 둘\n아래')
  })
})

const block = (text: string, id: string = randomUUID()): EditorBlock => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })

async function pageWith(who: Actor, title: string, blocks: EditorBlock[]): Promise<string> {
  const id = (await createPage(who.ctx, { title: titleFromPlainText(title) })).id
  const saved = await savePageBody(who.ctx, id, { blocks })
  assert.ok(saved.ok, JSON.stringify(saved))
  return id
}

/** 저장된 답 하나 — 출처를 손으로 적는다(턴이 적는 모양 그대로). */
async function answerWith(who: Actor, sources: unknown[]): Promise<{ question: string; answer: string }> {
  const [session, question, answer] = [randomUUID(), randomUUID(), randomUUID()]
  await query(`INSERT INTO ai_chat_session (id, workspace_id, user_id, title) VALUES ($1, $2, $3, '출처')`, [session, who.ctx.workspaceId, who.userId])
  await query(`INSERT INTO ai_chat_message (id, session_id, role, content) VALUES ($1, $2, 'user', '질문')`, [question, session])
  const usage = randomUUID()
  await query(
    `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at) VALUES ($1, $2, $3, 'chat', 'completed', 'trial', 'fake-model', now(), now())`,
    [usage, who.ctx.workspaceId, who.userId],
  )
  await query(`INSERT INTO ai_chat_message (id, session_id, role, content, status, sources, usage_id) VALUES ($1, $2, 'assistant', '답 [1]', 'completed', $3::jsonb, $4)`, [
    answer,
    session,
    JSON.stringify(sources),
    usage,
  ])
  return { question, answer }
}

async function setup() {
  const fx = await makeFixture()
  const member = await joinAs(fx.workspaceId, await createUser('출처 멤버'), 'member')
  const hit = randomUUID()
  const page = await pageWith(fx.owner, '일정 표', [block('첫 줄'), block('앞 줄'), block('출시는 금요일', hit), block('뒤 줄'), block('끝 줄')])
  const sources = [
    { n: 1, pageId: page, title: '일정 표', blockId: hit, cited: true },
    { n: 2, pageId: page, title: '일정 표', cited: false },
    { n: 3, attachmentId: randomUUID(), title: '파일.txt', at: 0, cited: false },
  ]
  const { question, answer } = await answerWith(member, sources)
  return { owner: fx.owner, member, page, hit, question, answer }
}

describe('② · ③ 지금의 글 — 주인이 지금 볼 수 있을 때만', () => {
  test('★ 제목 · 앞뒤 한 블록 · 블록 없는 출처는 구절 없이 · 남의 대화 · 없는 번호 · 파일의 번호 · 질문은 null', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, page, question, answer } = await setup()
    assert.deepEqual(await readChatSourcePreview(member.ctx, answer, 1), { title: '일정 표', icon: null, excerpt: '앞 줄\n출시는 금요일\n뒤 줄', gone: false })
    assert.deepEqual(await readChatSourcePreview(member.ctx, answer, 2), { title: '일정 표', icon: null, excerpt: null, gone: false })
    await query(`UPDATE block SET format = format || '{"page_icon":{"type":"emoji","emoji":"🌱"}}'::jsonb WHERE id = $1`, [page])
    assert.deepEqual((await readChatSourcePreview(member.ctx, answer, 1))?.icon, { type: 'emoji', emoji: '🌱' })
    assert.equal(await readChatSourcePreview(owner.ctx, answer, 1), null, '워크스페이스 소유자라도 남의 대화')
    assert.equal(await readChatSourcePreview(member.ctx, answer, 3), null, '파일의 출처')
    assert.equal(await readChatSourcePreview(member.ctx, answer, 4), null, '없는 번호')
    assert.equal(await readChatSourcePreview(member.ctx, question, 1), null, '질문')
    assert.equal(await readChatSourcePreview(member.ctx, randomUUID(), 1), null)
    assert.equal(await readChatSourcePreview(member.ctx, '아님', 1), null)
  })

  test('★ 지금의 글을 읽는다 — 고친 글이 보이고, 지워진 블록은 gone', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, page, hit, answer } = await setup()
    const edited = await savePageBody(owner.ctx, asBlockId(page), { blocks: [block('출시는 월요일로 옮겼다', hit)] })
    assert.ok(edited.ok, JSON.stringify(edited))
    assert.equal((await readChatSourcePreview(member.ctx, answer, 1))?.excerpt, '출시는 월요일로 옮겼다')
    const removed = await savePageBody(owner.ctx, asBlockId(page), { blocks: [block('남은 줄')] })
    assert.ok(removed.ok, JSON.stringify(removed))
    assert.deepEqual(await readChatSourcePreview(member.ctx, answer, 1), { title: '일정 표', icon: null, excerpt: null, gone: true })
  })

  test('★ 볼 수 없게 된 페이지 · 휴지통의 페이지는 null(제목도 주지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member, page, answer } = await setup()
    const stopped = await stopInheriting(owner.ctx, page)
    assert.ok(stopped.ok, JSON.stringify(stopped))
    assert.ok((await grantAccess(owner.ctx, page, { type: 'user', id: owner.userId }, 'full_access')).ok)
    const revoked = await revokeAccess(owner.ctx, page, { type: 'workspace_everyone' })
    assert.ok(revoked.ok, JSON.stringify(revoked))
    assert.equal(await readChatSourcePreview(member.ctx, answer, 1), null)

    const other = await setup()
    assert.ok((await readChatSourcePreview(other.member.ctx, other.answer, 1)) !== null)
    await trashPage(other.owner.ctx, asBlockId(other.page))
    assert.equal(await readChatSourcePreview(other.member.ctx, other.answer, 1), null)
  })
})

/**
 * 운영 조치를 워크스페이스에 알린다 — 80번 트랙 MN-1 (F-17-09 · F-11-12)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 MN-1]
 *
 * ① 테이크다운 → 받는 사람 = 접근 요청의 승인자(공유 관리자) · 활동 payload 는 까닭 코드뿐 · 운영자 이름 · 메모가 어디에도 없다 · 감사 한 줄
 * ② 되살리기도 같다 ③ 기각 · 거부된 조치는 알림 · 감사를 더 만들지 않는다 ④ 권한을 잃은 사람에게는 안 간다
 * ⑤ 게시 차단 · 풀기는 감사만 ⑥ 페이지 활동 목록에 섞이지 않는다
 */

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { query, queryOne } from '../db/pool.ts'
import type { BlockId } from '../ids.ts'
import { listInbox } from '../notification/inbox.ts'
import { listPageActivity } from '../notification/page-activity.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { publishPage } from '../publish/public-link.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { blockWorkspacePublishing, dismissCase, reinstatePage, takeDownPage, unblockWorkspacePublishing } from './operator.ts'
import { submitReport } from '../testing/public-page.ts'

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

// ── 도우미 ────────────────────────────────────────────────────────────

/** 운영자의 이름 · 메모 — 워크스페이스 쪽 어디에도 나타나면 안 되는 글(표지가 되게 눈에 띄게 적었다). */
const OP = { actor: '비밀운영자이름', note: '비밀운영메모 신고자는 철수' }

async function office() {
  const ws = await createBareWorkspace('운영 조치 알림')
  const boss = await joinAs(ws, await createUser('대표'), 'owner')
  const person = async (name: string): Promise<Actor> => joinAs(ws, await createUser(name), 'member')
  return { ws, boss, person }
}

const topPage = async (by: Actor, title: string): Promise<BlockId> =>
  (await createPage(by.ctx, { privateTop: true, title: titleFromPlainText(title) })).id

const sorted = (ids: readonly string[]): string[] => [...ids].sort()

const notified = async (pageId: string, kind: string): Promise<string[]> =>
  sorted((await query<{ recipient_id: string }>(`SELECT recipient_id FROM notification WHERE page_id = $1 AND kind = $2`, [pageId, kind])).map((r) => r.recipient_id))

const eventsOf = (pageId: string, type: string) =>
  query<{ actor_id: string | null; payload: Record<string, unknown> }>(`SELECT actor_id, payload FROM activity_event WHERE page_id = $1 AND type = $2`, [pageId, type])

const auditOf = (workspaceId: string, type: string) =>
  query<{ actor_user_id: string | null; actor_name: string | null; target_type: string | null; target_id: string | null; metadata: Record<string, unknown> }>(
    `SELECT actor_user_id, actor_name, target_type, target_id, metadata FROM audit_event WHERE workspace_id = $1 AND event_type = $2 ORDER BY occurred_at`,
    [workspaceId, type],
  )

/** 이 워크스페이스의 활동 · 알림 · 감사 행을 글자로 펼쳐 운영자의 이름 · 메모가 있는지 센다. */
async function leaks(workspaceId: string): Promise<number> {
  const row = await queryOne<{ n: number }>(
    `SELECT (
        (SELECT count(*) FROM activity_event WHERE workspace_id = $1 AND (payload::text LIKE '%비밀운영%' OR payload::text LIKE '%철수%'))
      + (SELECT count(*) FROM notification WHERE workspace_id = $1 AND (group_key LIKE '%비밀운영%' OR kind LIKE '%비밀운영%'))
      + (SELECT count(*) FROM audit_event WHERE workspace_id = $1
           AND (metadata::text LIKE '%비밀운영%' OR metadata::text LIKE '%철수%' OR coalesce(actor_name, '') LIKE '%비밀운영%'))
      )::int AS n`,
    [workspaceId],
  )
  return row.n
}

// ── ① 테이크다운 ──────────────────────────────────────────────────────

describe('① ★ 테이크다운의 알림 · 감사', () => {
  test('승인자에게만 한 통씩 · 활동 payload 는 까닭 코드뿐 · 운영자 이름 · 메모는 어디에도 없다 · 감사 행(행위자 없음 · 대상 페이지)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const helper = await person('공동 관리자')
    const viewer = await person('보기만')
    const doc = await topPage(boss, '내릴 페이지')
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: helper.userId }, 'full_access')).ok)
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: viewer.userId }, 'view')).ok)

    assert.ok((await takeDownPage(doc, 'phishing', OP)).ok)

    assert.deepEqual(await notified(doc, 'page_taken_down'), sorted([boss.userId, helper.userId]), '공유할 수 있는 사람에게만')
    const events = await eventsOf(doc, 'moderation.taken_down')
    assert.deepEqual(events, [{ actor_id: null, payload: { reason: 'phishing' } }], '활동은 하나 · 행위자 없음 · 까닭 코드만')
    const audit = await auditOf(ws, 'moderation.page_taken_down')
    assert.deepEqual(audit, [{ actor_user_id: null, actor_name: null, target_type: 'page', target_id: doc, metadata: { reason: 'phishing' } }])
    assert.equal(await leaks(ws), 0, '운영자 이름 · 메모 · 신고자는 어디에도 없다')

    // 소유자의 인박스에 그 알림 — 까닭 코드 · 행위자 없음
    const line = (await listInbox(boss.ctx)).find((i) => i.pageId === doc && i.kind === 'page_taken_down')
    assert.ok(line, '인박스에 알림이 없다')
    assert.deepEqual(line.moderation, { reason: 'phishing' })
    assert.equal(line.actorId, null)
    assert.equal(line.unreadCount, 1)
    assert.equal((await listInbox(viewer.ctx)).some((i) => i.kind === 'page_taken_down'), false, '볼 수만 있는 사람에게는 없다')

    // 이미 내려져 있어 거부된 두 번째 조치는 알림 · 활동 · 감사를 더 만들지 않는다
    assert.deepEqual(await takeDownPage(doc, 'spam', OP), { ok: false, reason: 'already' })
    assert.equal((await notified(doc, 'page_taken_down')).length, 2)
    assert.equal((await eventsOf(doc, 'moderation.taken_down')).length, 1)
    assert.equal((await auditOf(ws, 'moderation.page_taken_down')).length, 1)
  })

  test('받을 사람이 manage_perm 을 잃었으면 안 간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const helper = await person('물러난 관리자')
    const writer = await person('편집만 하는 사람')
    const doc = await topPage(boss, '권한 회수')
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: helper.userId }, 'full_access')).ok)
    assert.ok((await revokeAccess(boss.ctx, doc, { type: 'user', id: helper.userId })).ok)
    // 만든 사람(후보)이지만 편집 권한뿐이라 공유할 수 없다 — 후보에 있어도 `manage_perm` 거르기가 뺀다
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: writer.userId }, 'edit')).ok)
    const sub = (await createPage(writer.ctx, { parentPageId: doc, title: titleFromPlainText('편집자가 만든 하위') })).id

    assert.ok((await takeDownPage(doc, 'other', OP)).ok)
    assert.deepEqual(await notified(doc, 'page_taken_down'), [boss.userId])
    assert.equal((await eventsOf(doc, 'moderation.taken_down')).length, 1)
    assert.ok((await takeDownPage(sub, 'other', OP)).ok)
    assert.deepEqual(await notified(sub, 'page_taken_down'), [boss.userId])
    assert.equal(await leaks(ws), 0)
  })
})

// ── ② 되살리기 ────────────────────────────────────────────────────────

describe('② ★ 되살리기의 알림 · 감사', () => {
  test('같은 사람들에게 · 활동 payload 는 비었다 · 감사 행 · 거부된 되살리기는 아무것도 더 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss, person } = await office()
    const helper = await person('공동 관리자')
    const doc = await topPage(boss, '되살릴 페이지')
    assert.ok((await grantAccess(boss.ctx, doc, { type: 'user', id: helper.userId }, 'full_access')).ok)

    assert.deepEqual(await reinstatePage(doc, OP), { ok: false, reason: 'not_moderated' })
    assert.equal((await notified(doc, 'page_reinstated')).length, 0)
    assert.equal((await auditOf(ws, 'moderation.page_reinstated')).length, 0)

    assert.ok((await takeDownPage(doc, 'copyright', OP)).ok)
    assert.ok((await reinstatePage(doc, OP)).ok)

    assert.deepEqual(await notified(doc, 'page_reinstated'), sorted([boss.userId, helper.userId]))
    assert.deepEqual(await eventsOf(doc, 'moderation.reinstated'), [{ actor_id: null, payload: {} }])
    assert.deepEqual(await auditOf(ws, 'moderation.page_reinstated'), [
      { actor_user_id: null, actor_name: null, target_type: 'page', target_id: doc, metadata: {} },
    ])
    assert.equal(await leaks(ws), 0)
    const line = (await listInbox(boss.ctx)).find((i) => i.pageId === doc && i.kind === 'page_reinstated')
    assert.deepEqual(line?.moderation, { reason: null })
    // 내림과 되살림은 따로 선다(다른 일이다)
    assert.equal((await listInbox(boss.ctx)).filter((i) => i.pageId === doc).length, 2)
  })
})

// ── ③ 기각 ────────────────────────────────────────────────────────────

describe('③ 기각은 알리지 않는다', () => {
  test('알림 · 활동 · 감사가 없다(워크스페이스에 바뀐 것이 없다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const doc = await topPage(boss, '기각될 페이지')
    const published = await publishPage(boss.ctx, doc)
    assert.ok(published.ok)
    const report = await submitReport({ token: published.value.token!, reason: 'phishing_spam', detail: '가짜', reporter: { ip: null, userAgent: `UA ${Date.now()}` } })
    assert.ok(report.ok, JSON.stringify(report))

    assert.ok((await dismissCase(report.value.caseId, OP)).ok)
    const mine = await query<{ n: number }>(
      `SELECT ((SELECT count(*) FROM notification WHERE workspace_id = $1 AND kind IN ('page_taken_down', 'page_reinstated'))
             + (SELECT count(*) FROM activity_event WHERE workspace_id = $1 AND type LIKE 'moderation.%')
             + (SELECT count(*) FROM audit_event WHERE workspace_id = $1 AND event_type LIKE 'moderation.%'))::int AS n`,
      [ws],
    )
    assert.equal(mine[0]!.n, 0)
  })
})

// ── ④ 게시 차단 · 풀기 ─────────────────────────────────────────────────

describe('④ ★ 게시 차단 · 풀기는 감사만', () => {
  test('감사 행(행위자 없음 · 대상 워크스페이스 · 내린 수) · 알림 없음 · already 는 더 쓰지 않는다 · 풀기 행', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const doc = await topPage(boss, '게시한 페이지')
    assert.ok((await publishPage(boss.ctx, doc)).ok)

    const blocked = await blockWorkspacePublishing(ws, 'illegal', OP)
    assert.ok(blocked.ok, JSON.stringify(blocked))
    assert.deepEqual(await auditOf(ws, 'moderation.publishing_blocked'), [
      { actor_user_id: null, actor_name: null, target_type: 'workspace', target_id: ws, metadata: { reason: 'illegal', unpublishedPages: 1, closedForms: 0 } },
    ])
    assert.deepEqual(await blockWorkspacePublishing(ws, 'spam', OP), { ok: false, reason: 'already' })
    assert.equal((await auditOf(ws, 'moderation.publishing_blocked')).length, 1)

    assert.ok((await unblockWorkspacePublishing(ws, OP)).ok)
    assert.deepEqual(await auditOf(ws, 'moderation.publishing_unblocked'), [
      { actor_user_id: null, actor_name: null, target_type: 'workspace', target_id: ws, metadata: {} },
    ])
    assert.deepEqual(await unblockWorkspacePublishing(ws, OP), { ok: false, reason: 'not_blocked' })
    assert.equal((await auditOf(ws, 'moderation.publishing_unblocked')).length, 1)

    const notes = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM notification WHERE workspace_id = $1`, [ws])
    assert.equal(notes.n, 0, '워크스페이스 단위 일은 인박스 알림이 아니다')
    assert.equal(await leaks(ws), 0)
  })
})

// ── ⑤ 섞이지 않는 목록 ─────────────────────────────────────────────────

describe('⑤ ★ 페이지 활동 목록에 섞이지 않는다', () => {
  test('내림 · 되살림 이벤트가 있어도 Updates 목록(허용 목록)에는 나오지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const doc = await topPage(boss, '활동 목록')
    assert.ok((await takeDownPage(doc, 'other', OP)).ok)
    assert.ok((await reinstatePage(doc, OP)).ok)
    assert.equal((await eventsOf(doc, 'moderation.taken_down')).length + (await eventsOf(doc, 'moderation.reinstated')).length, 2, '이벤트는 남았다')

    const activity = await listPageActivity(boss.ctx, doc)
    assert.ok(activity.ok)
    assert.equal(activity.items.some((i) => String(i.type).startsWith('moderation.')), false)
  })
})

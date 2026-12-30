/**
 * 조회 분석 — 조회 기록 · 게이트 셋 · 페이지마다 나만 끄기 · 페이지 분석 읽기 (61번 트랙 조회 분석 VA-1 · F-17-02 · F-17-03 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0]
 *
 * 이 파일이 지키는 것.
 *
 *   ① 멤버가 새로 연 한 번은 조회 하나 — 60초 안은 접히고 그 뒤는 센다 · 새로 연 알림은 최근 방문을 건드리지 않는다(서버 렌더가 남겼다)
 *   ② 게이트 셋 — 워크스페이스 · 계정 · 페이지 중 하나라도 끄면 **행이 없다**(나머지 둘은 켠 채) · 페이지 끄기는 그 페이지 · 그 사람만
 *   ③ 공개 화면의 익명 방문 — 방문자 해시로 · 같은 쿠키는 접히고 · 쿠키가 없으면 볼 때마다 새 고유 · 워크스페이스 층만 본다
 *   ④ API 토큰 · 위임 컨텍스트는 남기지 않는다 · 페이지 끄기 · 수집 스위치도 못 바꾼다
 *   ⑤ 읽기 — 날마다 총 · 고유 · 기간의 고유 · 조회자 · 볼 수만(코멘트만) 있으면 forbidden · 볼 수 없으면 not_found · 껐으면 비운다 ·
 *      권한을 잃은 사람의 조회는 남는다 · 휴지통이면 not_found
 *   ⑥ [VA-2] 분석 탭이 읽는 모양 — 익명 방문자는 서로 다른 수로만(목록에 한 명씩 서지 않는다) · 탭을 세우는 판정(기록 단추와 같은 문)과
 *      읽기의 문이 레벨마다 같다 · 만든 · 고친 사람의 "API 로"(사람마다 마지막으로 든 버전) · 기간 밖 · 만료된 버전은 빠진다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { query, queryOne } from '../db/pool.ts'
import { canViewPageHistory } from '../history/version.ts'
import { asBlockId, type BlockId } from '../ids.ts'
import { recordVisitIfViewable } from '../nav/return-visit.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { publishPage } from '../publish/public-link.ts'
import { readPublicPage } from '../publish/public-read.ts'
import { updateSetting } from '../settings/settings.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { PAGE_VIEW_MERGE_SECONDS, readPageAnalytics, readPageViewHistory, recordPageView, recordPublicPageView, setPageViewHistory } from './page-view.ts'
import { newVisitorKey, visitorHash } from './visitor.ts'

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

/** 워크스페이스 하나 · 소유자 · 멤버 둘 — 테스트마다 따로(수집 스위치가 서로를 건드리지 않게). */
const team = async (name: string) => {
  const ws = await createBareWorkspace(`조회 분석 ${name}`)
  const owner = await joinAs(ws, await createUser(`${name} 소유자`), 'owner')
  const ann = await joinAs(ws, await createUser(`${name} 앤`), 'member')
  const bob = await joinAs(ws, await createUser(`${name} 밥`), 'member')
  return { ws, owner, ann, bob }
}
const newPage = async (who: Actor, title = `문서 ${randomUUID().slice(0, 6)}`): Promise<BlockId> =>
  (await createPage(who.ctx, { title: titleFromPlainText(title) })).id as BlockId
/** 화면이 새로 연 것을 알린다(`POST …/visit { fresh: true }`). */
const open = (who: Actor | SessionContext, pageId: BlockId) => recordVisitIfViewable('ctx' in who ? who.ctx : who, pageId, { fresh: true })
const viewsOf = async (pageId: string, userId?: string) =>
  (await queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM page_view WHERE page_id = $1 AND ($2::uuid IS NULL OR user_id = $2::uuid)`,
    [pageId, userId ?? null],
  )).n
/** 이 페이지의 조회를 모두 겹침 간격 밖으로 민다(다시 열면 새 조회가 되게). */
const ageViews = (pageId: string) =>
  query(`UPDATE page_view SET viewed_at = viewed_at - make_interval(secs => $2) WHERE page_id = $1`, [pageId, PAGE_VIEW_MERGE_SECONDS + 1])
const notHuman = (ctx: SessionContext) =>
  [
    { ...ctx, apiToken: { tokenId: randomUUID() } },
    { ...ctx, delegation: { automationId: randomUUID() } },
  ] as SessionContext[]
const WEEK = { days: 7, timeZone: 'UTC' }

describe('① 새로 연 한 번 = 조회 하나', () => {
  test('★ 멤버가 연 것은 조회 하나 — 60초 안은 접히고 · 그 뒤는 센다 · 새로 연 알림은 최근 방문을 건드리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, ann } = await team('하나')
    const page = await newPage(owner)

    assert.equal(await open(ann, page), true)
    assert.equal(await viewsOf(page, ann.userId), 1, '새로 연 한 번은 조회 하나')
    const row = await queryOne<{ user_id: string | null; visitor_hash: string | null; workspace_id: string }>(
      `SELECT user_id, visitor_hash, workspace_id FROM page_view WHERE page_id = $1`,
      [page],
    )
    assert.deepEqual(row, { user_id: ann.userId, visitor_hash: null, workspace_id: ann.ctx.workspaceId }, '사람의 조회 — 방문자 해시 없음')
    const recent = await query(`SELECT 1 FROM recent_visit WHERE user_id = $1 AND block_id = $2`, [ann.userId, page])
    assert.equal(recent.length, 0, '새로 연 알림은 조회만 — 최근 방문은 서버 렌더가 남긴다')

    assert.equal(await open(ann, page), true, '볼 수 있으니 true')
    assert.equal(await viewsOf(page, ann.userId), 1, '60초 안의 다시 열기는 접힌다')
    await recordVisitIfViewable(ann.ctx, page) // 되돌아간 열기 — 방문 + 조회(조회는 접힌다)
    assert.equal(await viewsOf(page, ann.userId), 1)
    assert.equal((await query(`SELECT 1 FROM recent_visit WHERE user_id = $1 AND block_id = $2`, [ann.userId, page])).length, 1, '되돌아간 열기는 방문도 남긴다')

    await ageViews(page)
    await open(ann, page)
    assert.equal(await viewsOf(page, ann.userId), 2, '간격 밖의 다시 열기는 센다')
  })

  test('볼 수 없는 페이지 · 없는 페이지에는 남기지 않는다(getPage 를 지난 뒤에만)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, ann } = await team('못 봄')
    const page = await newPage(owner)
    assert.equal((await grantAccess(owner.ctx, page, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, page, { type: 'workspace_everyone', id: null })).ok, true)
    assert.equal(await open(ann, page), false)
    assert.equal(await open(ann, asBlockId(randomUUID())), false)
    assert.equal(await viewsOf(page), 0)
  })
})

describe('② 게이트 셋 — 하나라도 끄면 행이 없다', () => {
  test('★ 워크스페이스 층을 끄면(계정 · 페이지는 켠 채) 아무의 조회도 남지 않는다 · 다시 켜면 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, ann } = await team('워크스페이스')
    const page = await newPage(owner)
    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.analytics_enabled', false), { ok: true, value: false })
    assert.deepEqual(await readPageViewHistory(ann.ctx, page), { ok: true, value: { record: true, blockedBy: 'workspace' } }, '계정 · 페이지 층은 켜져 있다')

    await open(ann, page)
    await open(owner, page)
    assert.equal(await viewsOf(page), 0, '워크스페이스 층이 꺼졌다 — 행이 없다(이름 없는 행도 아니다)')

    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.analytics_enabled', true), { ok: true, value: true })
    await open(ann, page)
    assert.equal(await viewsOf(page, ann.userId), 1, '다시 켜면 그 뒤의 조회는 남는다')
  })

  test('★ 계정 층을 끈 사람(워크스페이스 · 페이지는 켠 채)의 조회는 어느 페이지에도 없다 · 다른 사람은 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, ann, bob } = await team('계정')
    const page = await newPage(owner)
    const other = await newPage(owner)
    assert.deepEqual(await updateSetting(ann.ctx, 'account.show_view_history', false), { ok: true, value: false })
    assert.deepEqual(await readPageViewHistory(ann.ctx, page), { ok: true, value: { record: true, blockedBy: 'account' } })

    await open(ann, page)
    await open(ann, other)
    await open(bob, page)
    assert.equal(await viewsOf(page, ann.userId), 0, '계정 층이 꺼진 사람 — 이 페이지')
    assert.equal(await viewsOf(other, ann.userId), 0, '계정 층이 꺼진 사람 — 다른 페이지도')
    assert.equal(await viewsOf(page, bob.userId), 1, '다른 사람은 남는다(워크스페이스 층은 켜져 있다)')
    await updateSetting(ann.ctx, 'account.show_view_history', true)
  })

  test('★ 페이지 층 — 끈 그 페이지 · 그 사람만 남지 않는다 · 다시 켜면 남는다 · 볼 수만 있는 사람도 끈다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, ann, bob } = await team('페이지')
    const page = await newPage(owner)
    const other = await newPage(owner)
    assert.deepEqual(await setPageViewHistory(ann.ctx, page, false), { ok: true, value: { record: false, blockedBy: 'page' } })
    assert.deepEqual(await readPageViewHistory(ann.ctx, other), { ok: true, value: { record: true, blockedBy: null } }, '다른 페이지는 그대로')

    await open(ann, page)
    await open(ann, other)
    await open(bob, page)
    assert.equal(await viewsOf(page, ann.userId), 0, '끈 페이지 · 끈 사람 — 행이 없다')
    assert.equal(await viewsOf(other, ann.userId), 1, '그 사람의 다른 페이지는 남는다')
    assert.equal(await viewsOf(page, bob.userId), 1, '그 페이지의 다른 사람은 남는다')

    assert.deepEqual(await setPageViewHistory(ann.ctx, page, false), { ok: true, value: { record: false, blockedBy: 'page' } }, '두 번 꺼도 같다')
    assert.deepEqual(await setPageViewHistory(ann.ctx, page, true), { ok: true, value: { record: true, blockedBy: null } })
    await open(ann, page)
    assert.equal(await viewsOf(page, ann.userId), 1, '다시 켜면 남는다')

    // 볼 수만 있는 사람도 자기 조회를 끈다(자기 흔적의 일 — 편집 권한을 묻지 않는다) · 볼 수 없는 사람에게는 없는 페이지
    const shared = await newPage(owner)
    assert.equal((await grantAccess(owner.ctx, shared, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, shared, { type: 'workspace_everyone', id: null })).ok, true)
    assert.equal((await grantAccess(owner.ctx, shared, { type: 'user', id: ann.userId }, 'view')).ok, true)
    assert.deepEqual(await setPageViewHistory(ann.ctx, shared, false), { ok: true, value: { record: false, blockedBy: 'page' } })
    assert.deepEqual(await setPageViewHistory(bob.ctx, shared, false), { ok: false, reason: 'not_found' })
    assert.deepEqual(await readPageViewHistory(bob.ctx, shared), { ok: false, reason: 'not_found' })
  })
})

describe('③ 공개 화면의 익명 방문', () => {
  test('★ 방문자 해시로 남는다 · 같은 쿠키는 접히고 · 쿠키가 없으면 볼 때마다 새 고유 · 계정 층은 상관없고 워크스페이스 층은 막는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await team('공개')
    const page = await newPage(owner)
    const published = await publishPage(owner.ctx, page)
    assert.equal(published.ok, true)
    const token = published.ok ? published.value.token : null
    const read = await readPublicPage(token ?? '')
    assert.equal(read.ok, true)
    if (!read.ok) return
    const target = read.value.target

    const key = newVisitorKey()
    assert.equal(await recordPublicPageView(target, key), true)
    const rows = await query<{ user_id: string | null; visitor_hash: string }>(`SELECT user_id, visitor_hash FROM page_view WHERE page_id = $1`, [page])
    assert.deepEqual(rows, [{ user_id: null, visitor_hash: visitorHash(ws, key) }], '쿠키 값이 아니라 워크스페이스별 해시만')
    assert.notEqual(visitorHash(ws, key), visitorHash(randomUUID(), key), '워크스페이스가 다르면 해시도 다르다')
    assert.equal(await recordPublicPageView(target, key), false, '같은 방문자의 60초 안은 접힌다')

    assert.equal(await recordPublicPageView(target, null), true)
    assert.equal(await recordPublicPageView(target, undefined), true)
    assert.equal(await recordPublicPageView(target, 'not-our-shape'), true, '모양이 틀린 쿠키는 없는 것과 같다 — 새 방문자')
    assert.equal(await viewsOf(page), 4)
    const analytics = await readPageAnalytics(owner.ctx, page, WEEK)
    assert.equal(analytics.ok, true)
    if (!analytics.ok) return
    assert.equal(analytics.value.total, 4)
    assert.equal(analytics.value.unique, 4, '쿠키 없는 방문은 볼 때마다 새 고유 조회자')
    assert.deepEqual(analytics.value.viewers, [], '익명 방문자는 수에만 — 조회자 목록에 없다')

    // 소유자가 계정 층을 꺼도 익명 방문과는 상관없다(사람의 층이 없다) · 워크스페이스 층은 막는다
    await updateSetting(owner.ctx, 'account.show_view_history', false)
    assert.equal(await recordPublicPageView(target, newVisitorKey()), true)
    await updateSetting(owner.ctx, 'workspace.analytics_enabled', false)
    assert.equal(await recordPublicPageView(target, newVisitorKey()), false, '워크스페이스 층이 꺼지면 익명 방문도 남지 않는다')
    assert.equal(await viewsOf(page), 5)
  })
})

describe('④ 사람이 연 것만', () => {
  test('★ API 토큰 · 위임 컨텍스트는 조회를 남기지 않고 · 페이지 끄기와 수집 스위치를 바꾸지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, ann } = await team('토큰')
    const page = await newPage(owner)
    for (const ctx of [...notHuman(ann.ctx), ...notHuman(owner.ctx)]) {
      assert.equal(await open(ctx, page), true, '볼 수는 있다(getPage 는 지난다)')
      assert.equal(await recordPageView(ctx, page), false)
      assert.deepEqual(await setPageViewHistory(ctx, page, false), { ok: false, reason: 'session_required' })
    }
    assert.equal(await viewsOf(page), 0, '토큰 · 위임의 열기는 조회가 아니다')
    for (const ctx of notHuman(owner.ctx)) {
      assert.deepEqual(await updateSetting(ctx, 'workspace.analytics_enabled', false), { ok: false, reason: 'forbidden' }, '모두의 수집 스위치는 사람 전용')
    }
    assert.equal((await queryOne<{ enabled: boolean }>(`SELECT analytics_enabled AS enabled FROM workspace WHERE id = $1`, [owner.ctx.workspaceId])).enabled, true)
    assert.equal((await query(`SELECT 1 FROM page_view_opt_out WHERE page_id = $1`, [page])).length, 0)
  })

  test('멤버는 수집 스위치를 보지도 바꾸지도 못한다(소유자만 — 설정 레지스트리)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ann } = await team('스위치')
    assert.deepEqual(await updateSetting(ann.ctx, 'workspace.analytics_enabled', false), { ok: false, reason: 'forbidden' })
  })
})

describe('⑤ 읽기 — 고칠 수 있는 사람만', () => {
  test('★ 날마다 총 · 고유 · 기간의 고유 · 조회자 — 볼 수만 · 코멘트만 있으면 forbidden · 볼 수 없으면 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('읽기')
    const viewer = await joinAs(ws, await createUser('읽기 보기만'), 'member')
    const commenter = await joinAs(ws, await createUser('읽기 코멘트만'), 'member')
    const stranger = await joinAs(ws, await createUser('읽기 못 봄'), 'member')
    const page = await newPage(owner)
    assert.equal((await grantAccess(owner.ctx, page, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, page, { type: 'workspace_everyone', id: null })).ok, true)
    // 페이지의 레벨 — `edit_content` 는 데이터베이스의 것이라 페이지에는 줄 수 없다(앤 = 편집 · 밥 = 전체 권한)
    for (const [who, level] of [[ann, 'edit'], [bob, 'full_access'], [viewer, 'view'], [commenter, 'comment']] as const) {
      assert.equal((await grantAccess(owner.ctx, page, { type: 'user', id: who.userId }, level)).ok, true)
    }

    // 어제 앤 한 번 · 오늘 앤 · 밥 · 보기만 하는 사람 한 번씩
    await query(
      `INSERT INTO page_view (workspace_id, page_id, user_id, viewed_at) VALUES ($1, $2, $3, date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '12 hours')`,
      [ws, page, ann.userId],
    )
    for (const who of [ann, bob, viewer]) assert.equal(await recordPageView(who.ctx, page), true)

    const read = await readPageAnalytics(owner.ctx, page, WEEK)
    assert.equal(read.ok, true)
    if (!read.ok) return
    const a = read.value
    assert.equal(a.enabled, true)
    assert.equal(a.days.length, 7, '0 인 날도 채운다')
    assert.equal(a.range.to, a.days[6]?.day)
    assert.deepEqual(a.days.slice(5).map((d) => [d.total, d.unique]), [[1, 1], [3, 3]], '어제 1 · 오늘 3')
    assert.deepEqual(a.days.slice(0, 5).map((d) => d.total), [0, 0, 0, 0, 0])
    assert.equal(a.total, 4, '총 = 날의 합')
    assert.equal(a.unique, 3, '기간의 고유 = 서로 다른 사람(앤은 두 날에 있어도 하나) — 날의 고유를 더한 4 가 아니다')
    assert.deepEqual(new Set(a.viewers.map((v) => v.userId)), new Set([ann.userId, bob.userId, viewer.userId]))
    assert.equal(a.viewers.find((v) => v.userId === ann.userId)?.views, 2)
    assert.equal(a.created.by?.userId, owner.userId)
    assert.deepEqual(a.mine, { record: true, blockedBy: null })

    // 고칠 수 있는 사람(편집 · 전체 권한)은 읽는다 · 볼 수만 · 코멘트만은 forbidden · 볼 수 없으면 not_found(존재를 알리지 않는다)
    assert.equal((await readPageAnalytics(ann.ctx, page, WEEK)).ok, true)
    assert.equal((await readPageAnalytics(bob.ctx, page, WEEK)).ok, true)
    assert.deepEqual(await readPageAnalytics(viewer.ctx, page, WEEK), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await readPageAnalytics(commenter.ctx, page, WEEK), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await readPageAnalytics(stranger.ctx, page, WEEK), { ok: false, reason: 'not_found' })
    assert.deepEqual(await readPageAnalytics(owner.ctx, asBlockId(randomUUID()), WEEK), { ok: false, reason: 'not_found' })

    // 기간 · 시간대
    const seoul = await readPageAnalytics(owner.ctx, page, { days: 30, timeZone: 'Asia/Seoul' })
    assert.equal(seoul.ok && seoul.value.days.length, 30)
    assert.equal(seoul.ok && seoul.value.total, 4, '시간대가 달라도 기간 안의 조회는 같다')
    assert.deepEqual(await readPageAnalytics(owner.ctx, page, { days: 0, timeZone: 'UTC' }), { ok: false, reason: 'invalid_range' })
    assert.deepEqual(await readPageAnalytics(owner.ctx, page, { days: 366, timeZone: 'UTC' }), { ok: false, reason: 'invalid_range' })
    assert.deepEqual(await readPageAnalytics(owner.ctx, page, { days: 7, timeZone: 'Mars/Olympus' }), { ok: false, reason: 'invalid_range' })

    // 권한을 잃은 사람의 조회는 남고 수에도 든다(그때 볼 수 있었다)
    assert.equal((await revokeAccess(owner.ctx, page, { type: 'user', id: viewer.userId })).ok, true)
    const after = await readPageAnalytics(owner.ctx, page, WEEK)
    assert.equal(after.ok && after.value.total, 4)
    assert.equal(after.ok && after.value.viewers.some((v) => v.userId === viewer.userId), true)

    // 워크스페이스가 끄면 조회는 비운다(행은 남는다 — 다시 켜면 돌아온다)
    await updateSetting(owner.ctx, 'workspace.analytics_enabled', false)
    const off = await readPageAnalytics(owner.ctx, page, WEEK)
    assert.equal(off.ok, true)
    if (!off.ok) return
    assert.deepEqual([off.value.enabled, off.value.days, off.value.total, off.value.unique, off.value.viewers], [false, [], 0, 0, []])
    assert.equal(off.value.created.by?.userId, owner.userId, '만든 사람 · 고친 사람은 조회가 아니다 — 그대로')
    assert.equal(await viewsOf(page), 4, '행은 남는다')
    await updateSetting(owner.ctx, 'workspace.analytics_enabled', true)
    const on = await readPageAnalytics(owner.ctx, page, WEEK)
    assert.equal(on.ok && on.value.total, 4, '다시 켜면 돌아온다')

    // 휴지통이면 읽기는 없는 페이지 — 행은 남는다
    assert.equal((await trashPage(owner.ctx, page)).pageId, page)
    assert.deepEqual(await readPageAnalytics(owner.ctx, page, WEEK), { ok: false, reason: 'not_found' })
    assert.equal(await viewsOf(page), 4)
  })
})

describe('⑥ [VA-2] 분석 탭이 읽는 모양', () => {
  test('★ 익명 방문자는 서로 다른 수로만 — 조회자 목록에 한 명씩 서지 않고 해시도 나가지 않는다 · 본 사람 = 고유 - 익명', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann } = await team('익명')
    const page = await newPage(owner)
    const published = await publishPage(owner.ctx, page)
    const read = await readPublicPage(published.ok ? published.value.token! : '')
    assert.equal(read.ok, true)
    if (!read.ok) return
    const k1 = newVisitorKey()
    const k2 = newVisitorKey()
    assert.equal(await recordPublicPageView(read.value.target, k1), true)
    assert.equal(await recordPublicPageView(read.value.target, k2), true)
    await ageViews(page)
    assert.equal(await recordPublicPageView(read.value.target, k1), true, '같은 방문자가 간격 뒤에 다시 — 조회는 늘고 방문자는 그대로')
    assert.equal(await open(ann, page), true)

    const a = await readPageAnalytics(owner.ctx, page, WEEK)
    assert.equal(a.ok, true)
    if (!a.ok) return
    assert.equal(a.value.total, 4)
    assert.equal(a.value.unique, 3, '방문자 둘 + 앤')
    assert.equal(a.value.anonymous, 2, '서로 다른 방문자 둘(같은 쿠키의 두 번은 하나)')
    assert.deepEqual(a.value.viewers.map((v) => v.userId), [ann.userId], '목록은 사람만 — 익명 방문자는 한 명씩 서지 않는다')
    assert.equal(a.value.unique - a.value.anonymous, a.value.viewers.length, '본 사람의 수 = 고유 - 익명')
    const body = JSON.stringify(a.value)
    for (const key of [k1, k2]) {
      assert.equal(body.includes(visitorHash(ws, key)), false, '방문자 해시가 응답에 없다')
      assert.equal(body.includes(key), false, '쿠키 값도 없다')
    }

    // 워크스페이스가 껐으면 익명의 수도 비운다(조회와 같다)
    await updateSetting(owner.ctx, 'workspace.analytics_enabled', false)
    const off = await readPageAnalytics(owner.ctx, page, WEEK)
    assert.equal(off.ok && off.value.anonymous, 0)
    await updateSetting(owner.ctx, 'workspace.analytics_enabled', true)
  })

  test('★ 탭을 세우는 판정(기록 단추와 같은 문 — `canViewPageHistory`)은 읽기의 문과 같다 — 코멘트만 · 보기만 · 못 봄은 둘 다 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('탭')
    const viewer = await joinAs(ws, await createUser('탭 보기만'), 'member')
    const commenter = await joinAs(ws, await createUser('탭 코멘트만'), 'member')
    const stranger = await joinAs(ws, await createUser('탭 못 봄'), 'member')
    const page = await newPage(owner)
    assert.equal((await grantAccess(owner.ctx, page, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, page, { type: 'workspace_everyone', id: null })).ok, true)
    for (const [who, level] of [[ann, 'edit'], [bob, 'full_access'], [viewer, 'view'], [commenter, 'comment']] as const) {
      assert.equal((await grantAccess(owner.ctx, page, { type: 'user', id: who.userId }, level)).ok, true)
    }
    const cases = [
      ['소유자(전체 권한)', owner, true],
      ['편집', ann, true],
      ['전체 권한', bob, true],
      ['보기만', viewer, false],
      ['코멘트만', commenter, false],
      ['못 봄', stranger, false],
    ] as const
    for (const [name, who, expected] of cases) {
      const tab = await canViewPageHistory(who.ctx, page)
      const readable = (await readPageAnalytics(who.ctx, page, WEEK)).ok
      assert.equal(tab, expected, `${name} — 탭`)
      assert.equal(readable, tab, `${name} — 탭이 서면 읽기도 되고 · 안 서면 읽기도 안 된다`)
    }
  })

  test('★ 만든 · 고친 사람의 "API 로" — 블록의 표지 · 사람마다 마지막으로 든 버전의 표지 · 기간 밖 · 만료된 버전은 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('API')
    const carol = await joinAs(ws, await createUser('API 캐럴'), 'member')
    const page = await newPage(owner)
    // 표지를 만드는 길(토큰 · DB 트리거)은 AC-4 의 테스트가 본다 — 여기는 읽기가 그것을 싣는지만
    await query(`UPDATE block SET created_via_api = true, last_edited_via_api = true WHERE id = $1`, [page])
    let seq = 0
    const version = (editors: readonly string[], api: readonly string[], ago: string, expired = false) =>
      query(
        `INSERT INTO page_version (id, page_id, state_ref, state_vector, byte_size, editor_ids, api_editor_ids, reason, through_seq, created_at, expires_at)
         VALUES (gen_random_uuid(), $1, 'va2-test', $2, 1, $3::uuid[], $4::uuid[], 'interval', $7, now() - $5::interval,
                 CASE WHEN $6::boolean THEN now() - interval '1 second' ELSE 'infinity'::timestamptz END)`,
        [page, Buffer.from([0]), editors, api, ago, expired, ++seq],
      )
    await version([ann.userId], [ann.userId], '3 hours') // 앤 — API 로
    await version([ann.userId, bob.userId], [bob.userId], '1 hour') // 앤 — 앱에서(앤의 마지막) · 밥 — API 로
    await version([carol.userId], [], '8 days') // 기간(7일) 밖
    await version([carol.userId], [], '2 hours', true) // 만료된 버전

    const a = await readPageAnalytics(owner.ctx, page, WEEK)
    assert.equal(a.ok, true)
    if (!a.ok) return
    assert.deepEqual([a.value.created.by?.userId, a.value.created.viaApi], [owner.userId, true])
    assert.equal(a.value.lastEdited.viaApi, true)
    assert.deepEqual(
      new Map(a.value.editors.map((e) => [e.userId, e.viaApi])),
      new Map([
        [ann.userId, false],
        [bob.userId, true],
      ]),
      '앤은 마지막으로 든 버전이 앱 — 표지 없음 · 밥은 API 로 · 캐럴은 기간 밖 · 만료라 없다',
    )
    assert.ok(a.value.editors.every((e) => Date.parse(e.lastEditedAt) > Date.now() - 2 * 3600_000), '마지막으로 고친 때 = 그 사람이 든 마지막 버전')
  })
})

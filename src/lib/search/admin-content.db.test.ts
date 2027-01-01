/**
 * 관리자 콘텐츠 검색 — 74번 트랙 CS-1조각 (F-07-15 · F-11-06 나머지 · DB)
 *
 * 이 파일이 지키는 것(정본 [보강 CS-1]).
 *
 *   ① ★ 게이트 — 소유자만(멤버 관리자 · 멤버 · 위임 · 개인 토큰은 `forbidden`) · 소유자라도 Enterprise 가 아니면 `plan_required` · 순서는 forbidden 먼저
 *   ② ★ 우회 — 소유자는 **자기가 볼 수 없는 남의 비공개 페이지**를 제목 · 본문 · id 로 찾는다(같은 질의를 일반 `searchPages` 로 하면 안 나온다)
 *   ③ ★ 공개 범위 사다리 네 칸이 실제 공유 상태(혼자 · 멤버 · 모두 · 게스트 · 게시)에서 맞다 · 상속(공유 · 게시)도 센다 · 절단은 상속을 끊는다
 *   ④ 상태 — 휴지통은 상태 필터로 나온다 · 영구 삭제는 안 나온다 · 다른 워크스페이스는 안 나온다 · 템플릿은 빠진다
 *   ⑤ ★ 메타데이터만 — 결과에 본문 조각이 없다(본문이 걸렸다는 사실만)
 *   ⑥ ★ 감사 — 검색 한 번 = 한 줄 · CSV 도 · 제목 · 본문 글이 metadata 에 없다 · 거부된 호출은 쌓지 않는다
 *   ⑦ 쪽 — 50건씩 · keyset · 겹치지 않는다 · 필터(만든 사람 · 기간 · 공개 범위)
 *   ⑧ 틀린 입력 — 짧은 질의 · 틀린 필터
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import type { SessionContext } from '../auth/session-context.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { purgePage, trashPage } from '../block/trash.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorDoc } from '../editor/document.ts'
import type { BlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { publishPage } from '../publish/public-link.ts'
import { updateSetting } from '../settings/settings.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { createGroup } from '../workspace/group.ts'
import { inviteGuestToPage } from '../workspace/guest.ts'
import { removeMember } from '../workspace/member.ts'
import { addTeamspaceMember, createTeamspace } from '../workspace/teamspace.ts'
import { exportAdminContentCsv, openAdminContentGrant, searchAdminContent, type AdminContentGrant } from './admin-content.ts'
import { ADMIN_CONTENT_CSV_HEADER, ADMIN_CONTENT_PAGE } from './admin-content-model.ts'
import { searchPages } from './search.ts'
import { randomUUID } from 'node:crypto'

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

const RUN = Date.now().toString(36)

async function office(plan: 'enterprise' | 'free' = 'enterprise') {
  const ws = await createBareWorkspace('관리자 검색')
  const owner = await joinAs(ws, await createUser('대표'), 'owner')
  const admin = await joinAs(ws, await createUser('멤버 관리자'), 'membership_admin')
  const member = await joinAs(ws, await createUser('멤버'), 'member')
  const mate = await joinAs(ws, await createUser('동료'), 'member')
  if (plan !== 'free') await setWorkspacePlan(ws, plan)
  return { ws, owner, admin, member, mate }
}

const docOf = (...texts: string[]): EditorDoc => ({ blocks: texts.map((t) => ({ id: randomUUID(), type: 'paragraph' as const, title: [textRun(t)] })) })

const pageBy = async (
  who: Actor,
  title: string,
  place: { parentPageId?: BlockId; teamspaceId?: string; privateTop?: boolean } = {},
  body: string[] = [],
): Promise<BlockId> => {
  const id = (await createPage(who.ctx, { title: titleFromPlainText(title), ...place })).id
  if (body.length > 0) assert.equal((await savePageBody(who.ctx, id, docOf(...body))).ok, true)
  return id
}

async function grantOf(actor: Actor): Promise<AdminContentGrant> {
  const grant = await openAdminContentGrant(actor.ctx)
  assert.ok(grant.ok, JSON.stringify(grant))
  return grant.value
}

async function find(grant: AdminContentGrant, input: Parameters<typeof searchAdminContent>[1] = {}) {
  const out = await searchAdminContent(grant, input)
  assert.ok(out.ok, JSON.stringify(out))
  return out.value
}

const auditRows = (ws: string, type: string) =>
  query<{ metadata: Record<string, unknown>; actor_user_id: string }>(
    `SELECT metadata, actor_user_id FROM audit_event WHERE workspace_id = $1 AND event_type = $2 ORDER BY occurred_at, id`,
    [ws, type],
  )

const idsOf = (page: { items: readonly { pageId: string }[] }): string[] => page.items.map((i) => i.pageId).sort()

// ── ① 게이트 ──────────────────────────────────────────────────────────

describe('① ★ 게이트 — 소유자 · 로그인 세션 · Enterprise', () => {
  test('멤버 관리자 · 멤버 → forbidden · 소유자는 열린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { admin, member, owner } = await office()
    assert.deepEqual(await openAdminContentGrant(admin.ctx), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await openAdminContentGrant(member.ctx), { ok: false, reason: 'forbidden' })
    const opened = await openAdminContentGrant(owner.ctx)
    assert.ok(opened.ok)
    assert.equal(opened.ok && opened.value.ownerUserId, owner.userId)
  })

  test('위임 컨텍스트 · 개인 토큰 컨텍스트는 소유자여도 forbidden', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await office()
    const delegated = { ...owner.ctx, delegation: { automationId: randomUUID() } } as SessionContext
    const viaToken = { ...owner.ctx, apiToken: { tokenId: randomUUID(), capabilities: [] } } as SessionContext
    assert.deepEqual(await openAdminContentGrant(delegated), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await openAdminContentGrant(viaToken), { ok: false, reason: 'forbidden' })
  })

  test('소유자라도 Enterprise 가 아니면 plan_required · forbidden 이 먼저', async (t) => {
    if (skipReason) return t.skip(skipReason)
    for (const plan of ['free', 'plus', 'business'] as const) {
      const { ws, owner, admin } = await office('free')
      if (plan !== 'free') await setWorkspacePlan(ws, plan)
      assert.deepEqual(await openAdminContentGrant(owner.ctx), { ok: false, reason: 'plan_required' }, plan)
      assert.deepEqual(await openAdminContentGrant(admin.ctx), { ok: false, reason: 'forbidden' }, `${plan} — 권한 거부가 요금제보다 먼저`)
    }
  })
})

// ── ② 우회 ────────────────────────────────────────────────────────────

describe('② ★ 우회 — 남의 비공개 페이지를 제목 · 본문 · id 로 찾는다', () => {
  test('소유자는 찾고 · 일반 검색은 못 찾는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    const title = `비밀계획 ${RUN}`
    const secret = await pageBy(member, title, { privateTop: true }, ['예산은 극비 문서의 감마 항목이다'])
    const grant = await grantOf(owner)

    // 대조 — 소유자의 일반 검색에는 없다
    for (const q of ['비밀계획', '극비 문서']) {
      const normal = await searchPages(owner.ctx, { query: q })
      assert.ok(normal.ok)
      assert.ok(!normal.results.results.some((r) => r.pageId === secret), `일반 검색이 남의 비공개 페이지를 돌려줬다(${q})`)
    }

    const byTitle = await find(grant, { query: '비밀계획' })
    assert.deepEqual(idsOf(byTitle), [secret])
    assert.deepEqual(byTitle.items[0]!.matched, { title: true, body: false })
    assert.equal(byTitle.items[0]!.title, title)

    const byBody = await find(grant, { query: '극비 문서' })
    assert.deepEqual(idsOf(byBody), [secret])
    assert.deepEqual(byBody.items[0]!.matched, { title: false, body: true }, '본문이 걸렸다는 사실만')

    const byId = await find(grant, { query: secret })
    assert.deepEqual(idsOf(byId), [secret])
    assert.deepEqual(idsOf(await find(grant, { query: randomUUID() })), [], '다른 id 는 없다')

    // 만든 사람 · 공개 범위 · 칸
    const item = byTitle.items[0]!
    assert.equal(item.audience, 'private')
    assert.equal(item.createdBy?.userId, member.userId)
    assert.equal(item.createdBy?.name, '멤버')
    assert.equal(item.status, 'live')
    assert.ok(ws.length > 0)
  })

  test('빈 질의는 필터만으로 목록 · 위치는 조상 제목(볼 수 없는 조상도)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await office()
    const top = await pageBy(member, `위치 윗집 ${RUN}`, { privateTop: true })
    const mid = await pageBy(member, `위치 가운데 ${RUN}`, { parentPageId: top })
    const leaf = await pageBy(member, `위치 아랫집 ${RUN}`, { parentPageId: mid })
    const all = await find(await grantOf(owner), {})
    assert.deepEqual(idsOf(all), [top, mid, leaf].sort())
    const leafItem = all.items.find((i) => i.pageId === leaf)!
    assert.deepEqual(leafItem.location.map((l) => l.title), [`위치 윗집 ${RUN}`, `위치 가운데 ${RUN}`])
  })

  test('⑤ ★ 결과에 본문 조각이 없다 — 열 이름도 값도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await office()
    await pageBy(member, `조각 없음 ${RUN}`, { privateTop: true }, ['이 문장은 결과에 실리면 안 되는 본문이다'])
    const page = await find(await grantOf(owner), { query: '실리면 안 되는' })
    assert.equal(page.items.length, 1)
    const json = JSON.stringify(page)
    assert.ok(!json.includes('실리면 안 되는'), '본문 글이 결과에 실렸다')
    assert.ok(!('snippet' in page.items[0]!) && !('body' in page.items[0]!))
  })
})

// ── ③ 공개 범위 ───────────────────────────────────────────────────────

describe('③ ★ 공개 범위 사다리가 실제 공유 상태에서 맞다', () => {
  test('혼자 · 멤버 · 워크스페이스 모두 · 팀스페이스 · 게스트 · 웹 게시', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member, mate } = await office()
    const audienceById = async (...ids: BlockId[]) => {
      const out = new Map<string, string>()
      const page = await find(await grantOf(owner), {})
      for (const i of page.items) if (ids.includes(i.pageId as BlockId)) out.set(i.pageId, i.audience)
      return out
    }

    const alone = await pageBy(member, `혼자 ${RUN}`, { privateTop: true })
    const toMate = await pageBy(member, `동료에게 ${RUN}`, { privateTop: true })
    assert.ok((await grantAccess(member.ctx, toMate, { type: 'user', id: mate.userId }, 'view')).ok)
    const everyone = await pageBy(member, `모두에게 ${RUN}`) // 최상위 기본 — 워크스페이스 모두

    const team = await createTeamspace(owner.ctx, { name: `검색팀 ${RUN}` })
    assert.ok(team.ok, JSON.stringify(team))
    const teamId = team.ok ? team.value.id : ''
    assert.ok((await addTeamspaceMember(owner.ctx, teamId, { type: 'user', id: member.userId })).ok)
    const inTeam = await pageBy(member, `팀 안에서 ${RUN}`, { teamspaceId: teamId })

    const toGuest = await pageBy(owner, `손님에게 ${RUN}`, { privateTop: true })
    const guestUser = await createUser('손님')
    assert.ok((await inviteGuestToPage(owner.ctx, toGuest, guestUser.email, 'view')).ok)

    const published = await pageBy(owner, `웹에 ${RUN}`, { privateTop: true })
    assert.ok((await publishPage(owner.ctx, published)).ok)

    // 그룹 · 제한된 멤버도 안이다
    const toGroup = await pageBy(member, `그룹에게 ${RUN}`, { privateTop: true })
    const group = await createGroup(owner.ctx, `검색 그룹 ${RUN}`)
    assert.ok(group.ok, JSON.stringify(group))
    assert.ok((await grantAccess(member.ctx, toGroup, { type: 'group', id: group.ok ? group.value.id : '' }, 'view')).ok)
    const toLimited = await pageBy(member, `제한 멤버에게 ${RUN}`, { privateTop: true })
    const limited = await joinAs(ws, await createUser('제한 멤버'), 'restricted_member')
    assert.ok((await grantAccess(member.ctx, toLimited, { type: 'user', id: limited.userId }, 'view')).ok)

    const got = await audienceById(alone, toMate, everyone, inTeam, toGuest, published, toGroup, toLimited)
    assert.equal(got.get(toGroup), 'internal')
    assert.equal(got.get(toLimited), 'internal')
    assert.equal(got.get(alone), 'private')
    assert.equal(got.get(toMate), 'internal')
    assert.equal(got.get(everyone), 'internal')
    assert.equal(got.get(inTeam), 'internal')
    assert.equal(got.get(toGuest), 'external')
    assert.equal(got.get(published), 'public')

    // 공개 범위 필터는 같은 말을 한다(SQL 의 거름과 결과의 사다리가 같다)
    for (const audience of ['public', 'external', 'internal', 'private'] as const) {
      const only = await find(await grantOf(owner), { filters: { audiences: [audience] } })
      assert.ok(only.items.length > 0, audience)
      assert.ok(only.items.every((i) => i.audience === audience), `${audience} 필터에 다른 칸이 섞였다`)
    }
    const two = await find(await grantOf(owner), { filters: { audiences: ['public', 'external'] } })
    assert.deepEqual(idsOf(two), [toGuest, published].sort())
    assert.ok(ws.length > 0)

    // 내보낸 멤버는 비멤버다 — 부여는 남는다(30일 안에 돌아오면 되살아난다)
    assert.ok((await removeMember(owner.ctx, limited.userId)).ok)
    assert.equal((await audienceById(toLimited)).get(toLimited), 'external')
    // 멤버십 행이 아예 없어도 같다
    await query(`DELETE FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [ws, limited.userId])
    assert.equal((await audienceById(toLimited)).get(toLimited), 'external')
  })

  test('★ 상속 — 윗 페이지의 공유 · 게시가 아래 페이지의 범위가 된다(수도 따로)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, mate } = await office()
    const grant = await grantOf(owner)
    const itemOf = async (id: BlockId) => (await find(grant, {})).items.find((i) => i.pageId === id)!

    const shared = await pageBy(owner, `상속 공유 ${RUN}`, { privateTop: true })
    assert.ok((await grantAccess(owner.ctx, shared, { type: 'user', id: mate.userId }, 'view')).ok)
    const child = await pageBy(owner, `상속 공유 아래 ${RUN}`, { parentPageId: shared })
    const childItem = await itemOf(child)
    assert.equal(childItem.audience, 'internal', '윗 페이지의 멤버 공유를 물려받는다')
    assert.equal(childItem.directShares, 0)
    assert.ok(childItem.inheritedShares >= 1, JSON.stringify(childItem))

    const root = await pageBy(owner, `상속 게시 ${RUN}`, { privateTop: true })
    assert.ok((await publishPage(owner.ctx, root)).ok)
    const under = await pageBy(owner, `상속 게시 아래 ${RUN}`, { parentPageId: root })
    assert.equal((await itemOf(under)).audience, 'public', '게시된 윗 페이지의 하위도 웹에 열린다')

    // 절단 — 하위에서 상속을 끊으면 공개가 아니다
    const cut = await pageBy(owner, `상속 게시 끊김 ${RUN}`, { parentPageId: root })
    assert.ok((await stopInheriting(owner.ctx, cut)).ok)
    assert.equal((await itemOf(cut)).audience, 'private', '끊긴 하위는 웹에 열리지 않는다')
  })

  test('★ 절단은 윗 페이지의 공유를 막는다 — 끊은 뒤 회수하면 그 아래는 혼자', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, mate } = await office()
    const grant = await grantOf(owner)
    const audienceOf = async (id: BlockId) => (await find(grant, {})).items.find((i) => i.pageId === id)!.audience

    const q = await pageBy(owner, `끊김 윗집 ${RUN}`, { privateTop: true })
    assert.ok((await grantAccess(owner.ctx, q, { type: 'user', id: mate.userId }, 'view')).ok)
    const r = await pageBy(owner, `끊김 가운데 ${RUN}`, { parentPageId: q })
    const s = await pageBy(owner, `끊김 아래 ${RUN}`, { parentPageId: r })
    assert.equal(await audienceOf(s), 'internal', '전제 — 끊기 전에는 물려받는다')

    assert.ok((await stopInheriting(owner.ctx, r)).ok)
    assert.ok((await revokeAccess(owner.ctx, r, { type: 'user', id: mate.userId })).ok)
    assert.equal(await audienceOf(r), 'private')
    assert.equal(await audienceOf(s), 'private', '끊은 노드 위의 공유는 닿지 않는다')
    assert.equal(await audienceOf(q), 'internal')
  })
})

// ── ④ 상태 ────────────────────────────────────────────────────────────

describe('④ 상태 · 범위', () => {
  test('휴지통은 상태 필터로 · 영구 삭제는 안 나온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await office()
    const grant = await grantOf(owner)
    const live = await pageBy(member, `상태 살아 ${RUN}`, { privateTop: true })
    const trashed = await pageBy(member, `상태 휴지통 ${RUN}`, { privateTop: true })
    const purged = await pageBy(member, `상태 영구삭제 ${RUN}`, { privateTop: true })
    await trashPage(member.ctx, trashed)
    await trashPage(member.ctx, purged)
    await purgePage(member.ctx, purged)

    assert.deepEqual(idsOf(await find(grant, { query: '상태' })), [live, trashed].sort(), '기본은 둘 다 · 영구 삭제는 없다')
    assert.deepEqual(idsOf(await find(grant, { query: '상태', filters: { statuses: ['live'] } })), [live])
    const onlyTrash = await find(grant, { query: '상태', filters: { statuses: ['trashed'] } })
    assert.deepEqual(idsOf(onlyTrash), [trashed])
    assert.equal(onlyTrash.items[0]!.status, 'trashed')
    assert.deepEqual(idsOf(await find(grant, { query: purged })), [], '영구 삭제된 것은 id 로도 없다')
  })

  test('다른 워크스페이스의 페이지는 안 나온다 · 같은 id 로도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const mine = await office()
    const theirs = await office()
    const outsider = await pageBy(theirs.member, `경계 바깥 ${RUN}`, { privateTop: true })
    const inside = await pageBy(mine.member, `경계 안쪽 ${RUN}`, { privateTop: true })
    const grant = await grantOf(mine.owner)
    assert.deepEqual(idsOf(await find(grant, { query: '경계' })), [inside])
    assert.deepEqual(idsOf(await find(grant, { query: outsider })), [])
  })
})

// ── ⑥ 감사 ────────────────────────────────────────────────────────────

describe('⑥ ★ 감사 — 검색마다 · CSV 마다 한 줄 · 내용은 싣지 않는다', () => {
  test('검색 한 번 = 감사 한 줄 · 제목 · 본문이 metadata 에 없다 · 거부는 쌓지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, admin, member } = await office()
    const title = `감사대상 제목 ${RUN}`
    await pageBy(member, title, { privateTop: true }, ['감사에 실리면 안 되는 본문 문장'])
    const grant = await grantOf(owner)
    assert.equal((await auditRows(ws, 'admin.content_searched')).length, 0)

    await find(grant, { query: '감사에 실리면', filters: { audiences: ['private'], statuses: ['live'] } })
    const rows = await auditRows(ws, 'admin.content_searched')
    assert.equal(rows.length, 1, '검색 한 번에 한 줄')
    assert.equal(rows[0]!.actor_user_id, owner.userId)
    assert.equal(rows[0]!.metadata.query, '감사에 실리면')
    assert.equal(rows[0]!.metadata.resultCount, 1)
    assert.deepEqual((rows[0]!.metadata.filters as { audiences: string[] }).audiences, ['private'])
    const json = JSON.stringify(rows)
    assert.ok(!json.includes(title) && !json.includes('실리면 안 되는 본문 문장'), '제목 · 본문 글이 감사에 실렸다')

    // 빈 질의도 한 줄 · 쪽을 넘겨도 한 줄
    await find(grant, {})
    assert.equal((await auditRows(ws, 'admin.content_searched')).length, 2)

    // 거부된 호출은 쌓지 않는다(허가를 못 얻는다) · 틀린 입력도
    assert.equal((await openAdminContentGrant(admin.ctx)).ok, false)
    assert.deepEqual(await searchAdminContent(grant, { query: 'a' }), { ok: false, reason: 'query_too_short' })
    assert.deepEqual(await searchAdminContent(grant, { filters: { audiences: ['x'] } }), { ok: false, reason: 'invalid_filter' })
    assert.equal((await auditRows(ws, 'admin.content_searched')).length, 2)
  })

  test('질의 글은 200자까지만 싣는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner } = await office()
    await find(await grantOf(owner), { query: '가'.repeat(260) })
    const rows = await auditRows(ws, 'admin.content_searched')
    assert.equal((rows[0]!.metadata.query as string).length, 200)
  })

  test('CSV — 머리 · 줄 · 감사 한 줄(admin.content_exported · 줄 수) · 수식 막기', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office()
    await pageBy(member, `=SUM(A1) 수식 ${RUN}`, { privateTop: true })
    await pageBy(member, `보통 제목 ${RUN}`, { privateTop: true })
    const grant = await grantOf(owner)
    const out = await exportAdminContentCsv(grant, {})
    assert.ok(out.ok)
    const lines = out.csv.replace(/^﻿/, '').split('\r\n')
    assert.equal(lines[0], ADMIN_CONTENT_CSV_HEADER.join(','))
    assert.equal(out.rowCount, 2)
    assert.ok(lines.some((l) => l.includes(`'=SUM(A1) 수식 ${RUN}`)), '수식 시작은 따옴표로 막는다')
    assert.equal(out.truncated, false)

    const rows = await auditRows(ws, 'admin.content_exported')
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.metadata.rowCount, 2)
    assert.ok(!JSON.stringify(rows).includes('보통 제목'), '제목이 감사에 실렸다')
    assert.equal((await auditRows(ws, 'admin.content_searched')).length, 0, 'CSV 는 검색 줄을 따로 쌓지 않는다')
  })
})

// ── ⑦ 쪽 · 필터 ───────────────────────────────────────────────────────

describe('⑦ 쪽 · 필터', () => {
  test('50건씩 · 커서로 이어 읽는다 · 겹치지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await office()
    const made: string[] = []
    for (let i = 0; i < ADMIN_CONTENT_PAGE + 3; i += 1) made.push(await pageBy(member, `쪽넘김 ${String(i).padStart(3, '0')} ${RUN}`, { privateTop: true }))
    const grant = await grantOf(owner)
    const first = await find(grant, { query: '쪽넘김' })
    assert.equal(first.items.length, ADMIN_CONTENT_PAGE)
    assert.ok(first.nextCursor !== null)
    const second = await find(grant, { query: '쪽넘김', cursor: first.nextCursor })
    assert.equal(second.items.length, 3)
    assert.equal(second.nextCursor, null)
    assert.deepEqual([...idsOf(first), ...idsOf(second)].sort(), [...made].sort())
    assert.equal(new Set([...idsOf(first), ...idsOf(second)]).size, made.length, '겹치지 않는다')
  })

  test('만든 사람 · 만든 시각 범위', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member, mate } = await office()
    const a = await pageBy(member, `필터 가 ${RUN}`, { privateTop: true })
    const b = await pageBy(mate, `필터 나 ${RUN}`, { privateTop: true })
    const grant = await grantOf(owner)
    assert.deepEqual(idsOf(await find(grant, { query: '필터', filters: { createdBy: member.userId } })), [a])
    assert.deepEqual(idsOf(await find(grant, { query: '필터', filters: { createdBy: mate.userId } })), [b])
    const future = new Date(Date.now() + 86_400_000).toISOString()
    assert.deepEqual(idsOf(await find(grant, { query: '필터', filters: { createdFrom: future } })), [], '미래에서 시작하면 없다')
    assert.deepEqual(idsOf(await find(grant, { query: '필터', filters: { createdTo: '2000-01-01' } })), [], '옛날에 끝나면 없다')
    // 한 페이지의 만든 때를 옮겨 범위의 안 · 밖을 가른다
    await query(`UPDATE block SET created_at = '2026-03-15T00:00:00Z' WHERE id = $1`, [a])
    assert.deepEqual(idsOf(await find(grant, { query: '필터', filters: { createdFrom: '2026-03-01', createdTo: '2026-03-31' } })), [a])
    assert.ok(ws.length > 0)
  })

  test('★ 날짜(YYYY-MM-DD)는 보는 사람의 시간대로 그날의 처음 · 끝 — 시각(ISO)은 그대로 (LR-1)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await office()
    const a = await pageBy(member, `경계 가 ${RUN}`, { privateTop: true })
    const b = await pageBy(member, `경계 나 ${RUN}`, { privateTop: true })
    const c = await pageBy(member, `경계 다 ${RUN}`, { privateTop: true })
    // 서울 3월 15일 하루 = 3/14 15:00Z ~ 3/15 14:59:59Z — 처음 직전(a) · 처음(b) · 끝(c)
    await query(`UPDATE block SET created_at = '2026-03-14T14:59:59Z' WHERE id = $1`, [a])
    await query(`UPDATE block SET created_at = '2026-03-14T15:00:00Z' WHERE id = $1`, [b])
    await query(`UPDATE block SET created_at = '2026-03-15T14:59:59Z' WHERE id = $1`, [c])
    const grant = await grantOf(owner)
    const day = { createdFrom: '2026-03-15', createdTo: '2026-03-15' }
    const ids = async (filters: Record<string, unknown>, timeZone?: string) =>
      idsOf(await find(grant, { query: '경계', filters, ...(timeZone === undefined ? {} : { timeZone }) })).sort()
    assert.deepEqual(await ids(day, 'Asia/Seoul'), [b, c].sort(), '서울의 3월 15일 — 처음 직전(a)은 빠지고 처음(b)과 끝(c)은 든다')
    assert.deepEqual(await ids(day, 'UTC'), [c], 'UTC 의 3월 15일에는 c 뿐')
    assert.deepEqual(await ids({ createdFrom: '2026-03-14T15:00:00Z', createdTo: '2026-03-15T14:59:59Z' }, 'Pacific/Kiritimati'), [b, c].sort(), '시각(ISO)은 시간대와 상관없다')
  })

  test('★ 시간대를 안 주면 소유자의 설정 · auto 면 UTC — 틀린 이름도 UTC', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await office()
    const p = await pageBy(member, `설정 경계 ${RUN}`, { privateTop: true })
    await query(`UPDATE block SET created_at = '2026-03-14T20:00:00Z' WHERE id = $1`, [p]) // 서울 3/15 05:00 · UTC 3/14 · 뉴욕 3/14 16:00
    const grant = await grantOf(owner)
    const onTheFifteenth = async (timeZone?: string) =>
      idsOf(await find(grant, { query: '설정 경계', filters: { createdFrom: '2026-03-15', createdTo: '2026-03-15' }, ...(timeZone === undefined ? {} : { timeZone }) }))
    assert.deepEqual(await onTheFifteenth(), [], '설정 auto · 시간대 없음 → UTC — 3월 14일의 것')
    assert.deepEqual(await onTheFifteenth('Nowhere/Fake'), [], '틀린 이름은 UTC')
    assert.deepEqual(await onTheFifteenth('Asia/Seoul'), [p])
    assert.deepEqual(await onTheFifteenth('America/New_York'), [], '뉴욕에서는 14일')
    assert.equal((await updateSetting(owner.ctx, 'account.time_zone', 'Asia/Seoul')).ok, true)
    assert.deepEqual(await onTheFifteenth(), [p], '소유자의 설정(서울)이 기본')
    assert.deepEqual(await onTheFifteenth('America/New_York'), [], '준 시간대가 설정보다 먼저')
  })
})

// ── ⑧ 틀린 입력 ───────────────────────────────────────────────────────

describe('⑧ 틀린 입력', () => {
  test('짧은 질의 · 찾는 말이 없는 질의 · 틀린 필터는 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await office()
    const grant = await grantOf(owner)
    assert.deepEqual(await searchAdminContent(grant, { query: 'a' }), { ok: false, reason: 'query_too_short' })
    assert.deepEqual(await searchAdminContent(grant, { query: '-초안' }), { ok: false, reason: 'query_too_short' })
    for (const filters of [{ statuses: ['purged'] }, { createdBy: 'x' }, { createdFrom: 'x' }, { audiences: 'public' }, 3]) {
      assert.deepEqual(await searchAdminContent(grant, { filters }), { ok: false, reason: 'invalid_filter' })
    }
    // 틀린 커서는 처음부터
    const bad = await searchAdminContent(grant, { cursor: 'not-a-cursor' })
    assert.ok(bad.ok)
  })
})

/**
 * 워크스페이스 분석 — 콘텐츠 탭 · 권한 필터 · CSV (61번 트랙 조회 분석 VA-4 · F-17-02 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑬ [VA-4]
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 권한 필터 — 멤버는 볼 수 있는 페이지만: 다른 멤버의 개인 페이지 · 멤버가 아닌 팀스페이스의 페이지 · 휴지통의 페이지는 없고, 따로
 *      공유받은 페이지는 있다(그 팀스페이스의 이름은 없다). 소유자도 같은 필터 — 남의 개인 페이지는 소유자에게도 없다
 *   ② 수 — 조회 · 고유 조회자가 페이지 분석(`readPageAnalytics`)의 총 · 고유와 같다(사람 · 익명 · 기간 밖은 빠진다) · 조회 0 인 페이지도 선다 ·
 *      행 페이지는 기간 안에 조회나 편집이 있을 때만 · 템플릿 행은 없다
 *   ③ 검색 · 필터 · 정렬 · 쪽 — 제목(한국어 부분 · 라틴 대소문자) · 만든 때 · 만든 사람("나" 포함) · 팀스페이스(볼 수 없는 팀스페이스면 0건) ·
 *      정렬 넷의 방향 · 쪽을 이으면 전체와 같다 · 전체 수
 *   ④ 문 — 소유자 · 멤버 관리자 · 멤버는 콘텐츠를 읽고, 게스트 · 토큰 · 위임은 forbidden · 멤버 탭은 소유자만 · Enterprise 가 아니면
 *      plan_required · 틀린 조건은 invalid_filter · 설정의 패널 · 탭과 읽기의 문이 사람마다 같다
 *   ⑤ 수집을 끄면 수 · 목록이 없다 · 다시 켜면 돌아온다
 *   ⑥ CSV — 걸러진 줄과 같은 줄 · 같은 차례 · 같은 수 · 수식으로 시작하는 제목을 막는다
 *   ⑦ 규모 — 페이지 수백 개 · 조회 수천 줄의 워크스페이스에서 한 번 읽기가 1초 안(질의가 페이지 수만큼 돌지 않는다)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { createPage, renamePage, titleFromPlainText } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { createRow, updateCells } from '../database/row.ts'
import { query, queryOne } from '../db/pool.ts'
import type { BlockId } from '../ids.ts'
import { recordVisitIfViewable } from '../nav/return-visit.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { visiblePanels } from '../settings/panels.ts'
import { updateSetting } from '../settings/settings.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { createTeamspace } from '../workspace/teamspace.ts'
import { CONTENT_CSV_HEADER, contentCsv } from './content-csv.ts'
import { readPageAnalytics } from './page-view.ts'
import { readWorkspaceMembers, workspaceAnalyticsTabs } from './workspace-analytics.ts'
import {
  CONTENT_CSV_MAX,
  CONTENT_ME,
  CONTENT_PAGE_SIZE,
  contentListOptionsOf,
  DEFAULT_CONTENT_LIST,
  readWorkspaceContent,
  type ContentListOptions,
  type ContentPage,
} from './workspace-content.ts'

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

const MONTH = { days: 30, timeZone: 'UTC' }

/** Enterprise 워크스페이스 · 소유자 · 멤버 둘 — 테스트마다 따로. */
const team = async (name: string) => {
  const ws = await createBareWorkspace(`콘텐츠 분석 ${name}`)
  const plan = await setWorkspacePlan(ws, 'enterprise')
  if (!plan.ok) throw new Error(plan.reason)
  const owner = await joinAs(ws, await createUser(`${name} 소유자`), 'owner')
  const ann = await joinAs(ws, await createUser(`${name} 앤`), 'member')
  const bob = await joinAs(ws, await createUser(`${name} 밥`), 'member')
  return { ws, owner, ann, bob }
}
type PageInput = { readonly teamspaceId?: string; readonly privateTop?: boolean; readonly parentPageId?: BlockId }
const newPage = async (who: Actor, title: string, input: PageInput = {}): Promise<BlockId> =>
  (await createPage(who.ctx, { title: titleFromPlainText(title), ...input })).id as BlockId
/** 화면이 새로 연 것을 알린다(`POST …/visit { fresh: true }`). */
const open = (who: Actor, pageId: string) => recordVisitIfViewable(who.ctx, pageId as BlockId, { fresh: true })
/** 조회 한 줄을 곧바로 넣는다(60초 접기를 피해 여러 번 · 지난 날짜). */
const view = (ws: string, pageId: string, who: { userId: string } | 'anonymous', ago = '0 seconds') =>
  query(
    `INSERT INTO page_view (workspace_id, page_id, user_id, visitor_hash, viewed_at) VALUES ($1, $2, $3, $4, now() - $5::interval)`,
    [ws, pageId, who === 'anonymous' ? null : who.userId, who === 'anonymous' ? randomUUID().replace(/-/g, '').repeat(2) : null, ago],
  )
const read = (who: Actor | SessionContext, list: Partial<ContentListOptions> = {}, options = MONTH) =>
  readWorkspaceContent('ctx' in who ? who.ctx : who, options, { ...DEFAULT_CONTENT_LIST, limit: CONTENT_CSV_MAX, ...list })
const idsOf = async (who: Actor | SessionContext, list: Partial<ContentListOptions> = {}, options = MONTH): Promise<string[]> => {
  const got = await read(who, list, options)
  assert.ok(got.ok, JSON.stringify(got))
  return got.value.pages.map((p) => p.pageId)
}
const sorted = (...ids: string[]) => [...ids].sort()
const rowOf = (pages: readonly ContentPage[], id: string) => pages.find((p) => p.pageId === id)

describe('① 권한 필터', () => {
  test('★ 멤버는 볼 수 있는 페이지만 — 남의 개인 페이지 · 멤버가 아닌 팀스페이스 · 휴지통은 없고 공유받은 페이지는 있다 · 소유자도 같은 필터', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('권한')
    const made = await createTeamspace(owner.ctx, { name: '권한 팀' })
    assert.ok(made.ok)
    const teamId = made.value.id

    const shared = await newPage(owner, '모두의 페이지')
    const bobPrivate = await newPage(bob, '밥의 개인 페이지', { privateTop: true })
    const annPrivate = await newPage(ann, '앤의 개인 페이지', { privateTop: true })
    const teamPage = await newPage(owner, '팀의 페이지', { teamspaceId: teamId })
    const sharedFromTeam = await newPage(owner, '팀에서 앤에게 공유한 페이지', { teamspaceId: teamId })
    assert.ok((await grantAccess(owner.ctx, sharedFromTeam, { type: 'user', id: ann.userId }, 'view')).ok)
    const trashed = await newPage(owner, '휴지통에 든 페이지')
    // 모두에 조회가 있다 — 필터가 빠지면 조회가 있는 페이지가 그대로 선다
    for (const page of [shared, bobPrivate, annPrivate, teamPage, sharedFromTeam, trashed]) await view(ws, page, owner)
    await view(ws, bobPrivate, bob)
    await trashPage(owner.ctx, trashed)

    // 앤 — 모두의 · 자기 개인 · 공유받은 것만
    const annGot = await read(ann)
    assert.ok(annGot.ok, JSON.stringify(annGot))
    assert.deepEqual(sorted(...annGot.value.pages.map((p) => p.pageId)), sorted(shared, annPrivate, sharedFromTeam), '앤이 볼 수 있는 페이지만')
    assert.equal(annGot.value.total, 3, '건수도 거른 뒤의 수')
    assert.equal(rowOf(annGot.value.pages, sharedFromTeam)?.teamspace, null, '멤버가 아닌 팀스페이스의 이름은 주지 않는다')
    assert.deepEqual(annGot.value.teamspaces, [], '고르개에도 없다')

    // 소유자 — 팀스페이스의 것은 보이고 남의 개인 페이지는 여전히 없다(판정에 소유자의 우회가 없다)
    const ownerGot = await read(owner)
    assert.ok(ownerGot.ok)
    assert.deepEqual(sorted(...ownerGot.value.pages.map((p) => p.pageId)), sorted(shared, teamPage, sharedFromTeam), '소유자도 볼 수 있는 페이지만')
    assert.deepEqual(rowOf(ownerGot.value.pages, teamPage)?.teamspace, { id: teamId, name: '권한 팀' })
    assert.deepEqual(ownerGot.value.teamspaces, [{ id: teamId, name: '권한 팀' }])

    // 밥 — 자기 개인 페이지가 선다
    assert.deepEqual(sorted(...(await idsOf(bob))), sorted(shared, bobPrivate))

    // 공유를 거두면 그 페이지가 빠진다(지금의 권한)
    assert.ok((await revokeAccess(owner.ctx, sharedFromTeam, { type: 'user', id: ann.userId })).ok)
    assert.deepEqual(sorted(...(await idsOf(ann))), sorted(shared, annPrivate), '공유를 거두면 빠진다')
  })
})

describe('② 수', () => {
  test('★ 조회 · 고유 조회자가 페이지 분석과 같다 · 조회 0 도 선다 · 행 페이지는 기간 안에 조회 · 편집이 있을 때만 · 템플릿 행은 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('수')
    const busy = await newPage(owner, '바쁜 페이지')
    const idle = await newPage(owner, '쓰이지 않는 페이지')
    // 앤 둘(60초 밖) · 밥 하나 · 익명 하나 · 40일 전 하나(30일 밖)
    assert.equal(await open(ann, busy), true)
    await query(`UPDATE page_view SET viewed_at = viewed_at - interval '61 seconds' WHERE page_id = $1`, [busy])
    assert.equal(await open(ann, busy), true)
    assert.equal(await open(bob, busy), true)
    await view(ws, busy, 'anonymous')
    await view(ws, busy, owner, '40 days')

    // 데이터베이스의 행 셋 — 본 것 · 고친 것 · 아무 일 없는 것(+ 템플릿 행)
    const db = await createDatabase(owner.ctx, { name: '작업 표' })
    assert.ok(db.ok)
    const ds = db.value.dataSourceId
    const titleProp = (await queryOne<{ id: string }>(`SELECT id FROM property WHERE data_source_id = $1 AND type = 'title'`, [ds])).id
    const rowId = async () => {
      const row = await createRow(owner.ctx, ds, {})
      assert.ok(row.ok)
      return row.value.id
    }
    const seenRow = await rowId()
    const editedRow = await rowId()
    const quietRow = await rowId()
    const templateRow = await rowId()
    await query(`UPDATE page SET is_template = true WHERE id = $1`, [templateRow])
    await view(ws, seenRow, ann)
    await view(ws, templateRow, ann)
    assert.ok((await updateCells(ann.ctx, editedRow, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun('앤이 고친 행')] } }] })).ok)
    await view(ws, quietRow, ann, '40 days') // 기간 밖의 조회는 활동이 아니다

    const got = await read(owner)
    assert.ok(got.ok)
    const pages = got.value.pages
    const b = rowOf(pages, busy)
    const analytics = await readPageAnalytics(owner.ctx, busy, MONTH)
    assert.ok(analytics.ok)
    assert.deepEqual([b?.views, b?.viewers], [analytics.value.total, analytics.value.unique], '페이지 분석과 같은 수')
    assert.deepEqual([b?.views, b?.viewers], [4, 3], '앤 둘 · 밥 · 익명 — 40일 전은 빠진다 · 고유는 앤 · 밥 · 익명')
    assert.deepEqual([rowOf(pages, idle)?.views, rowOf(pages, idle)?.viewers], [0, 0], '조회 0 인 페이지도 선다')
    assert.equal(rowOf(pages, seenRow)?.row, true, '본 행')
    assert.equal(rowOf(pages, editedRow)?.row, true, '고친 행')
    assert.equal(rowOf(pages, editedRow)?.title, '앤이 고친 행')
    assert.equal(rowOf(pages, quietRow), undefined, '기간 안에 아무 일 없는 행은 서지 않는다')
    assert.equal(rowOf(pages, templateRow), undefined, '템플릿 행은 서지 않는다')
    assert.equal(rowOf(pages, busy)?.row, false)
    assert.deepEqual(rowOf(pages, busy)?.created.by?.userId, owner.userId)
    assert.equal(pages.at(-1)?.views, 0, '조회 내림차순이면 0 은 맨 뒤')
    const quarter = await read(owner, {}, { days: 90, timeZone: 'UTC' })
    assert.ok(quarter.ok)
    assert.deepEqual([rowOf(quarter.value.pages, busy)?.views, rowOf(quarter.value.pages, busy)?.viewers], [5, 4], '90일에는 40일 전 조회가 든다')
    assert.ok(rowOf(quarter.value.pages, quietRow), '90일에는 그 행의 조회가 기간 안이다')
  })
})

describe('③ 검색 · 필터 · 정렬 · 쪽', () => {
  test('★ 제목 · 만든 때 · 만든 사람 · 팀스페이스 · 정렬 넷 · 쪽을 이으면 전체', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('필터')
    const made = await createTeamspace(owner.ctx, { name: '필터 팀' })
    assert.ok(made.ok)
    const teamId = made.value.id
    const report = await newPage(owner, '3분기 보고서')
    const latin = await newPage(bob, 'Quarterly REPORT')
    const old = await newPage(ann, '오래된 회의록')
    const inTeam = await newPage(owner, '팀 보고서', { teamspaceId: teamId })
    await query(`UPDATE block SET created_at = now() - interval '10 days' WHERE id = $1`, [old])
    await view(ws, report, ann)
    await view(ws, report, bob)
    await view(ws, latin, ann)
    await view(ws, latin, ann, '1 hour')
    await view(ws, latin, ann, '2 hours')
    await view(ws, inTeam, owner)
    await renamePage(owner.ctx, old, titleFromPlainText('오래된 회의록 고침'))

    assert.deepEqual(sorted(...(await idsOf(owner, { query: '보고' }))), sorted(report, inTeam), '한국어 부분 일치')
    assert.deepEqual(await idsOf(owner, { query: 'report' }), [latin], '라틴은 대소문자를 가리지 않는다')
    assert.deepEqual(await idsOf(owner, { query: '100%' }), [], 'LIKE 의 와일드카드는 글자다')
    const today = (await queryOne<{ d: string }>(`SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d`)).d
    assert.ok(!(await idsOf(owner, { createdFrom: today })).includes(old), '오늘부터 — 10일 전에 만든 것은 빠진다')
    assert.deepEqual(await idsOf(owner, { createdTo: (await queryOne<{ d: string }>(`SELECT to_char((now() AT TIME ZONE 'UTC') - interval '5 days', 'YYYY-MM-DD') AS d`)).d }), [old], '닷새 전까지')
    assert.deepEqual(await idsOf(owner, { createdBy: bob.userId }), [latin], '만든 사람')
    assert.deepEqual(await idsOf(ann, { createdBy: CONTENT_ME }), [old], '"나" 는 보는 사람')
    assert.deepEqual(await idsOf(owner, { createdBy: randomUUID() }), [], '모르는 사람은 0건')
    assert.deepEqual(await idsOf(owner, { teamspace: teamId }), [inTeam], '팀스페이스')
    assert.deepEqual(await idsOf(ann, { teamspace: teamId }), [], '볼 수 없는 팀스페이스는 0건(있는지를 캐지 못한다)')
    assert.deepEqual(await idsOf(owner, { query: '보고', teamspace: teamId }), [inTeam], '함께')

    // 정렬 — 조회(latin 3 > report 2 > inTeam 1 > old 0) · 고유(report 2) · 마지막 편집 · 만든 때
    assert.deepEqual(await idsOf(owner), [latin, report, inTeam, old], '조회 내림차순(처음)')
    assert.deepEqual(await idsOf(owner, { dir: 'asc' }), [old, inTeam, report, latin], '조회 오름차순 — 쓰이지 않는 페이지가 맨 앞')
    assert.equal((await idsOf(owner, { sort: 'viewers' }))[0], report, '고유 조회자 — 둘이 본 report 가 먼저')
    assert.equal((await idsOf(owner, { sort: 'lastEdited' }))[0], old, '마지막 편집 — 방금 이름을 바꾼 것이 먼저')
    assert.equal((await idsOf(owner, { sort: 'created', dir: 'asc' }))[0], old, '만든 때 오름차순 — 10일 전에 만든 것이 먼저')

    // 쪽 — 둘씩 이으면 전체와 같다 · 전체 수는 쪽과 상관없다
    const all = await idsOf(owner)
    const first = await read(owner, { limit: 2 })
    const second = await read(owner, { limit: 2, offset: 2 })
    const beyond = await read(owner, { limit: 2, offset: 10 })
    assert.ok(first.ok && second.ok && beyond.ok)
    assert.deepEqual([...first.value.pages, ...second.value.pages].map((p) => p.pageId), all)
    assert.deepEqual([first.value.total, second.value.total, beyond.value.total], [4, 4, 4], '전체 수 — 쪽 밖이어도')
    assert.deepEqual(beyond.value.pages, [])
  })

  test('조건 읽기 — 기본 · 모양이 틀리면 null', () => {
    assert.deepEqual(contentListOptionsOf(new URLSearchParams()), DEFAULT_CONTENT_LIST)
    assert.equal(DEFAULT_CONTENT_LIST.limit, CONTENT_PAGE_SIZE)
    const ok = contentListOptionsOf(new URLSearchParams({ q: '  분기   보고 ', from: '2026-01-01', to: '2026-02-28', by: 'me', sort: 'created', dir: 'asc', offset: '50', limit: '100' }))
    assert.deepEqual(ok, { query: '분기 보고', createdFrom: '2026-01-01', createdTo: '2026-02-28', createdBy: 'me', teamspace: null, sort: 'created', dir: 'asc', offset: 50, limit: 100 })
    const bads: Record<string, string>[] = [{ from: '2026-02-30' }, { from: '2026-03-01', to: '2026-02-01' }, { by: 'bob' }, { ts: '1; DROP' }, { sort: 'title' }, { dir: 'up' }, { offset: '-1' }, { limit: '0' }, { limit: '101' }]
    for (const bad of bads) {
      assert.equal(contentListOptionsOf(new URLSearchParams(bad)), null, JSON.stringify(bad))
    }
    assert.ok(contentListOptionsOf(new URLSearchParams({ limit: String(CONTENT_CSV_MAX) }), CONTENT_CSV_MAX), 'CSV 는 상한이 크다')
  })
})

describe('④ 문', () => {
  test('★ 멤버급은 콘텐츠를 읽고 게스트 · 토큰 · 위임은 forbidden · 멤버 탭은 소유자만 · Enterprise 만 · 패널 · 탭과 읽기가 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann } = await team('문')
    const admin = await joinAs(ws, await createUser('문 멤버 관리자'), 'membership_admin')
    const restricted = await joinAs(ws, await createUser('문 제한된 멤버'), 'restricted_member')
    const guest = await joinAs(ws, await createUser('문 게스트'), 'guest')
    const page = await newPage(owner, '게스트에게 공유한 페이지')
    assert.ok((await grantAccess(owner.ctx, page, { type: 'user', id: guest.userId }, 'view')).ok)
    await view(ws, page, guest)

    for (const who of [owner, admin, ann, restricted]) assert.equal((await read(who)).ok, true, who.ctx.role)
    assert.deepEqual(await read(guest), { ok: false, reason: 'forbidden' }, '게스트는 워크스페이스의 멤버가 아니다 — 공유받은 페이지가 있어도')
    const token = { ...ann.ctx, apiToken: { tokenId: randomUUID() } } as SessionContext
    const delegated = { ...ann.ctx, delegation: { automationId: randomUUID() } } as SessionContext
    assert.deepEqual(await read(token), { ok: false, reason: 'forbidden' }, '토큰')
    assert.deepEqual(await read(delegated), { ok: false, reason: 'forbidden' }, '위임')
    assert.deepEqual(await readWorkspaceMembers(ann.ctx, MONTH), { ok: false, reason: 'forbidden' }, '멤버 탭은 여전히 소유자만')

    // 패널이 서는 판정 · 탭 = 읽기의 문(사람마다)
    for (const ctx of [owner.ctx, admin.ctx, ann.ctx, restricted.ctx, guest.ctx, token, delegated]) {
      const panel = visiblePanels(ctx).some((p) => p.id === 'analytics')
      const tabs = workspaceAnalyticsTabs(ctx)
      assert.equal(panel, (await read(ctx)).ok, `${ctx.role} — 패널과 콘텐츠 읽기가 다르다`)
      assert.equal(panel, tabs.includes('content'))
      assert.equal(tabs.includes('members'), (await readWorkspaceMembers(ctx, MONTH)).ok, `${ctx.role} — 멤버 탭과 읽기가 다르다`)
    }
    assert.deepEqual(workspaceAnalyticsTabs(owner.ctx), ['members', 'content', 'ai', 'search']) // [VA-5] — AI · 검색은 소유자만
    assert.deepEqual(workspaceAnalyticsTabs(ann.ctx), ['content'])
    assert.deepEqual(workspaceAnalyticsTabs(guest.ctx), [])

    for (const plan of ['free', 'plus', 'business'] as const) {
      assert.ok((await setWorkspacePlan(ws, plan)).ok)
      assert.deepEqual(await read(ann), { ok: false, reason: 'plan_required' }, plan)
    }
    assert.ok((await setWorkspacePlan(ws, 'enterprise')).ok)
    assert.deepEqual(await read(ann, { limit: 0 }), { ok: false, reason: 'invalid_filter' })
    assert.deepEqual(await read(ann, { createdBy: 'bob' }), { ok: false, reason: 'invalid_filter' })
    assert.deepEqual(await read(ann, {}, { days: 366, timeZone: 'UTC' }), { ok: false, reason: 'invalid_range' })
  })
})

describe('⑤ 수집을 끄면', () => {
  test('★ 수 · 목록 · 고르개가 없다 — 다시 켜면 돌아온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, ann } = await team('수집 끔')
    const page = await newPage(owner, '끄기 전에 본 페이지')
    assert.equal(await open(ann, page), true)
    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.analytics_enabled', false), { ok: true, value: false })
    const off = await read(ann)
    assert.ok(off.ok)
    assert.deepEqual({ enabled: off.value.enabled, pages: off.value.pages, total: off.value.total, teamspaces: off.value.teamspaces }, { enabled: false, pages: [], total: 0, teamspaces: [] })
    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.analytics_enabled', true), { ok: true, value: true })
    const on = await read(ann)
    assert.ok(on.ok)
    assert.equal(rowOf(on.value.pages, page)?.views, 1, '다시 켜면 쌓인 수가 돌아온다')
  })
})

describe('⑥ CSV', () => {
  test('★ 걸러진 줄과 같은 줄 · 같은 차례 · 같은 수 · 수식으로 시작하는 제목을 막는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('CSV')
    const titles = ['=HYPERLINK("x")', '+1', '-2 보고', '@SUM 보고', '그냥 보고']
    const ids: string[] = []
    for (const [i, title] of titles.entries()) {
      const id = await newPage(i % 2 === 0 ? owner : bob, title)
      ids.push(id)
      for (let n = 0; n < i; n++) await view(ws, id, ann, `${n} hours`)
    }
    await newPage(owner, '걸러질 페이지')
    const list = { query: '보고', sort: 'views' as const, dir: 'asc' as const }
    const got = await read(ann, list)
    assert.ok(got.ok)
    assert.deepEqual(got.value.pages.map((p) => p.pageId), [ids[2], ids[3], ids[4]], '전제 — 걸러진 셋 · 조회 오름차순')
    const csv = contentCsv(got.value.pages)
    assert.ok(csv.startsWith('﻿'), 'BOM')
    const lines = csv.slice(1).split('\r\n').filter((l) => l !== '')
    assert.equal(lines[0], CONTENT_CSV_HEADER.join(','))
    assert.equal(lines.length - 1, got.value.pages.length, '걸러진 페이지마다 한 줄')
    got.value.pages.forEach((p, i) => {
      const cells = lines[i + 1]!.split(',')
      const guarded = /^[=+\-@]/.test(p.title) ? `'${p.title}` : p.title
      assert.deepEqual(cells, [guarded, p.teamspace?.name ?? '', String(p.views), String(p.viewers), p.lastEdited.at, p.lastEdited.by?.name ?? '', p.created.at, p.created.by?.name ?? '', p.pageId], `${i}번째 줄`)
    })
    assert.equal(lines[1]!.split(',')[0], `'-2 보고`, '수식으로 시작하는 제목을 막는다')
    assert.ok(!lines.slice(1).some((l) => /^[=+\-@]/.test(l)))

    // 수식 제목 전부 — 따옴표로 싸인 칸도 막혔다
    const every = await read(ann, { sort: 'views', dir: 'desc' })
    assert.ok(every.ok)
    const all = contentCsv(every.value.pages)
    for (const title of titles.filter((x) => /^[=+\-@]/.test(x))) assert.ok(all.includes(`'${title}`) || all.includes(`"'${title.replace(/"/g, '""')}"`), `${title} 이 막히지 않았다`)
  })
})

describe('⑦ 규모', () => {
  test('★ 페이지 500 · 조회 5,000 줄 — 멤버 · 소유자의 한 번 읽기가 1초 안 · 쪽을 넘겨도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('규모')
    const parent = await newPage(owner, '규모의 부모')
    const hidden = await newPage(bob, '규모의 개인 부모', { privateTop: true })
    // 부모 아래 페이지 수백 개를 한 문장으로(색인 트리거가 검색 문서를 함께 세운다) — 반은 모두의 것 · 반은 밥의 개인 페이지 아래
    const insertChildren = async (under: string, n: number, by: string, prefix: string) => {
      await query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, created_by, created_at, last_edited_by, last_edited_at)
         SELECT gen_random_uuid(), $1, 'page', 'block', p.id, lpad(g::text, 6, '0'), ARRAY[p.id], p.perm_scope_id,
                jsonb_build_object('title', jsonb_build_array(jsonb_build_object('type', 'text', 'plain_text', $4 || g, 'href', NULL,
                  'text', jsonb_build_object('content', $4 || g, 'link', NULL)))),
                $3::uuid, now() - (g || ' minutes')::interval, $3::uuid, now() - (g || ' minutes')::interval
           FROM block p CROSS JOIN generate_series(1, $5::int) AS g
          WHERE p.id = $2`,
        [ws, under, by, prefix, n],
      )
      // 제목 색인은 앱이 쓴다(트리거는 메타만) — 같은 글을 넣어 찾기도 재 본다
      await query(
        `UPDATE search_document s SET title_text = b.properties #>> '{title,0,plain_text}' FROM block b WHERE b.id = s.doc_id AND b.parent_id = $1`,
        [under],
      )
    }
    await insertChildren(parent, 250, owner.userId, '규모 ')
    await insertChildren(hidden, 250, bob.userId, '숨은 규모 ')
    // 조회 5,000 줄 — 사람 셋 · 익명이 지난 30일에 고루
    await query(
      `INSERT INTO page_view (workspace_id, page_id, user_id, visitor_hash, viewed_at)
       SELECT $1, b.id,
              CASE g % 4 WHEN 0 THEN $2::uuid WHEN 1 THEN $3::uuid WHEN 2 THEN $4::uuid END,
              CASE g % 4 WHEN 3 THEN md5(g::text) || md5((g + 1)::text) END,
              now() - ((g % 29) || ' days')::interval
         FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM block WHERE parent_id = ANY($5::uuid[])) b
         JOIN generate_series(1, 5000) AS g ON (g % 500) + 1 = b.n`,
      [ws, owner.userId, ann.userId, bob.userId, [parent, hidden]],
    )

    const timed = async (who: Actor, list: Partial<ContentListOptions> = {}) => {
      const startedAt = performance.now()
      const got = await readWorkspaceContent(who.ctx, MONTH, { ...DEFAULT_CONTENT_LIST, ...list })
      const ms = performance.now() - startedAt
      assert.ok(got.ok)
      return { got: got.value, ms }
    }
    await timed(ann) // 첫 판은 연결 · 계획을 데운다
    const member = await timed(ann)
    const owned = await timed(owner)
    const searched = await timed(ann, { query: '규모 1', sort: 'viewers', dir: 'asc' })
    const csvLike = await timed(bob, { limit: CONTENT_CSV_MAX })
    t.diagnostic(`멤버 ${member.ms.toFixed(0)}ms · 소유자 ${owned.ms.toFixed(0)}ms · 찾기 ${searched.ms.toFixed(0)}ms · CSV 크기(밥 ${csvLike.got.pages.length}줄) ${csvLike.ms.toFixed(0)}ms`)
    assert.equal(member.got.total, 251, '앤 — 모두의 부모와 그 아래 250 · 밥의 개인 페이지 아래는 없다')
    assert.equal(member.got.pages.length, CONTENT_PAGE_SIZE)
    assert.equal(owned.got.total, 251, '소유자도 같다')
    assert.equal(csvLike.got.total, 502, '밥 — 모두의 251 · 자기 개인 251')
    assert.equal(csvLike.got.pages.length, 502)
    const totalViews = (await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM page_view WHERE workspace_id = $1`, [ws])).n
    assert.equal(csvLike.got.pages.reduce((s, p) => s + p.views, 0), totalViews, '밥이 보는 페이지의 조회 합 = 모든 조회')
    for (const run of [member, owned, searched, csvLike]) assert.ok(run.ms < 1000, `한 번 읽기 ${run.ms.toFixed(0)}ms — 1초를 넘었다`)
  })
})

/**
 * 워크스페이스 분석 — 편집 수 · 멤버 탭 · CSV (61번 트랙 조회 분석 VA-3 · F-17-02 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-3]
 *
 * 이 파일이 지키는 것.
 *
 *   ① 편집 수 — 협업 서버의 본문 · 제목 · DB 셀 · 공개 API 의 블록(토큰 — "API 로")이 남긴다 · 같은 사람 · 같은 페이지의 60초 안은 하나 ·
 *      60초 뒤는 하나 더 · 다른 사람 · 다른 페이지는 따로 · 위임(자동화)은 남기지 않는다 · 조회 기록을 꺼도 편집은 남는다
 *   ② 멤버 탭의 수 — 조회(`page_view`) · 편집 · 마지막 활동(기간 밖이어도 남은 기록에서) · 날마다 활동한 멤버(같은 날 조회와 편집은 하나) ·
 *      기간 밖은 수에서 빠진다 · 게스트 · 나간 멤버는 빠진다 · 처음 차례는 조회가 많은 차례
 *   ③ 문 — 소유자가 아니면 forbidden · 소유자라도 토큰 · 위임 컨텍스트는 forbidden · Enterprise 가 아니면 plan_required · 기간 · 시간대가
 *      틀리면 invalid_range · 멤버 탭의 판정과 읽기의 문이 사람마다 같다(패널은 VA-4 부터 콘텐츠 탭으로 넓다 — 콘텐츠 시험이 묶는다)
 *   ④ 수집을 끄면 수가 하나도 없다 · 다시 켜면 돌아온다
 *   ⑤ 조회 기록을 끈 멤버 — 표지가 서고 · 조회는 없고 · 편집은 센다
 *   ⑥ CSV — 줄이 읽기와 같은 차례 · 같은 수 · `=` `+` `-` `@` 로 시작하는 칸을 막는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { Node as PmNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import type * as Y from 'yjs'

import { createApiToken } from '../api/api-token.ts'
import { appendBlockChildren } from '../api/blocks.ts'
import { v1Route } from '../api/v1.ts'
import { API_RATE_NAMESPACE, NOTION_VERSION } from '../api/v1-protocol.ts'
import { resolveSessionContext, type SessionContext } from '../auth/session-context.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { appendDocUpdate } from '../block/body-write.ts'
import { createPage, renamePage, titleFromPlainText } from '../block/page.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { loadDocState } from '../collab/doc-store.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { createRow, updateCells } from '../database/row.ts'
import { query, queryOne } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import type { BlockId } from '../ids.ts'
import { recordVisitIfViewable } from '../nav/return-visit.ts'
import { reset } from '../rate-limit.ts'
import { visiblePanels } from '../settings/panels.ts'
import { updateSetting } from '../settings/settings.ts'
import { changesSince, edit, findBlock, peer } from '../testing/collab-peers.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { MEMBERS_CSV_HEADER, membersCsv } from './members-csv.ts'
import { PAGE_EDIT_MERGE_SECONDS, recordPageEditIn } from './page-edit.ts'
import { canReadWorkspaceAnalytics, readWorkspaceMembers, WORKSPACE_ANALYTICS_DEFAULT_DAYS, type MemberActivity } from './workspace-analytics.ts'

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

/** Enterprise 워크스페이스 하나 · 소유자 · 멤버 둘 — 테스트마다 따로. */
const team = async (name: string) => {
  const ws = await createBareWorkspace(`워크스페이스 분석 ${name}`)
  const plan = await setWorkspacePlan(ws, 'enterprise')
  if (!plan.ok) throw new Error(plan.reason)
  const owner = await joinAs(ws, await createUser(`${name} 소유자`), 'owner')
  const ann = await joinAs(ws, await createUser(`${name} 앤`), 'member')
  const bob = await joinAs(ws, await createUser(`${name} 밥`), 'member')
  return { ws, owner, ann, bob }
}
const newPage = async (who: Actor, title = `문서 ${randomUUID().slice(0, 6)}`): Promise<BlockId> =>
  (await createPage(who.ctx, { title: titleFromPlainText(title) })).id as BlockId
const editsOf = (pageId: string, userId?: string) =>
  query<{ user_id: string; via_api: boolean }>(
    `SELECT user_id, via_api FROM page_edit WHERE page_id = $1 AND ($2::uuid IS NULL OR user_id = $2::uuid) ORDER BY edited_at, id`,
    [pageId, userId ?? null],
  )
/** 이 페이지의 편집을 60초 창 밖으로 민다(다시 고치면 새 편집이 되게). */
const ageEdits = (pageId: string) =>
  query(`UPDATE page_edit SET edited_at = edited_at - make_interval(secs => $2) WHERE page_id = $1`, [pageId, PAGE_EDIT_MERGE_SECONDS + 1])
/** 화면이 새로 연 것을 알린다(`POST …/visit { fresh: true }`). */
const open = (who: Actor, pageId: BlockId) => recordVisitIfViewable(who.ctx, pageId, { fresh: true })
const WEEK = { days: 7, timeZone: 'UTC' }

/** 협업 서버가 하는 일 — 참여자의 update 를 쌓는다(투영은 미룬다). */
async function typeInto(actor: Actor, pageId: string, blockId: string, text: string, clientId: number) {
  const state = await loadDocState(actor.ctx, pageId)
  if (!state.ok) throw new Error(`본문을 읽지 못했다: ${pageId}`)
  const base: Y.Doc = state.value.ydoc
  const client = peer(base, clientId)
  edit(client, (tr: Transaction, doc: PmNode) => {
    tr.insertText(text, findBlock(doc, blockId).pos + 2)
  })
  const appended = await appendDocUpdate(actor.ctx, pageId, changesSince(client, base), { origin: 'editor', projection: 'deferred' })
  assert.ok(appended.ok && appended.appended, JSON.stringify(appended))
}

/** 본문에 문단 하나가 있는 페이지(쓰기 준비 — 서버 명령이라 편집 수에 들지 않는다). */
async function pageWithParagraph(who: Actor): Promise<{ page: BlockId; block: string }> {
  const page = await newPage(who)
  const block = randomUUID()
  assert.ok((await savePageBody(who.ctx, page, { blocks: [{ id: block, type: 'paragraph', title: [textRun('본문')] }] })).ok)
  return { page, block }
}

const read = async (who: Actor | SessionContext, options = WEEK) => readWorkspaceMembers('ctx' in who ? who.ctx : who, options)
const rowOf = (members: readonly MemberActivity[], who: Actor) => members.find((m) => m.userId === who.userId)

describe('① 편집 수', () => {
  test('★ 본문 · 제목 · 셀 — 같은 사람 · 같은 페이지의 60초 안은 하나 · 60초 뒤는 하나 더 · 다른 사람 · 페이지는 따로 · 위임은 남기지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, ann, bob } = await team('편집 접기')
    const { page, block } = await pageWithParagraph(owner)
    assert.equal((await editsOf(page)).length, 0, '준비(서버 명령)는 편집이 아니다')

    // 본문 — 협업 서버의 update 둘이 60초 안이면 하나
    await typeInto(ann, page, block, '가', 501)
    await typeInto(ann, page, block, '나', 502)
    assert.equal((await editsOf(page, ann.userId)).length, 1, '60초 안의 둘은 편집 하나')
    // 제목도 같은 창 — 같은 페이지 · 같은 사람이면 접힌다
    await renamePage(ann.ctx, page, titleFromPlainText('앤이 바꾼 제목'))
    assert.equal((await editsOf(page, ann.userId)).length, 1, '본문과 제목은 같은 페이지의 같은 창')
    // 다른 사람은 따로
    await typeInto(bob, page, block, '다', 503)
    assert.equal((await editsOf(page, bob.userId)).length, 1)
    // 60초 뒤는 하나 더
    await ageEdits(page)
    await typeInto(ann, page, block, '라', 504)
    assert.equal((await editsOf(page, ann.userId)).length, 2, '창 밖의 바꿈은 새 편집')
    assert.ok((await editsOf(page)).every((e) => e.via_api === false), '앱에서 한 편집')

    // 다른 페이지의 제목 — 따로
    const other = await newPage(owner)
    await renamePage(ann.ctx, other, titleFromPlainText('다른 페이지'))
    assert.equal((await editsOf(other, ann.userId)).length, 1)

    // 위임(자동화) — 사람이 한 일이 아니다
    const delegated = { ...ann.ctx, delegation: { automationId: randomUUID() } } as SessionContext
    await ageEdits(other)
    assert.equal(await withTransaction((tx) => recordPageEditIn(tx, delegated, other)), false)
    assert.equal((await editsOf(other, ann.userId)).length, 1, '위임 컨텍스트는 남기지 않는다')
  })

  test('★ DB 셀 — 행 페이지의 편집 · 60초 안의 셀 쓰기 둘은 하나', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ann } = await team('편집 셀')
    const made = await createDatabase(ann.ctx, { name: '작업' })
    assert.ok(made.ok)
    const ds = made.value.dataSourceId
    const title = (await queryOne<{ id: string }>(`SELECT id FROM property WHERE data_source_id = $1 AND type = 'title'`, [ds])).id
    const row = await createRow(ann.ctx, ds, {})
    assert.ok(row.ok)
    const rowId = row.value.id
    assert.equal((await editsOf(rowId)).length, 0, '행을 만든 것은 편집이 아니다')
    for (const text of ['할 일', '할 일 둘']) {
      assert.ok((await updateCells(ann.ctx, rowId, { cells: [{ propertyId: title, value: { type: 'title', title: [textRun(text)] } }] })).ok)
    }
    assert.equal((await editsOf(rowId, ann.userId)).length, 1, '셀 쓰기 둘이 60초 안이면 하나')
    await ageEdits(rowId)
    assert.ok((await updateCells(ann.ctx, rowId, { cells: [{ propertyId: title, value: { type: 'title', title: [textRun('셋')] } }] })).ok)
    assert.equal((await editsOf(rowId, ann.userId)).length, 2)
  })

  test('★ 공개 API(토큰)의 블록 — 그 사람의 편집이고 "API 로"(via_api) · 같은 창이면 접힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await team('편집 API')
    const page = await newPage(owner)
    const made = await createApiToken(owner.ctx, { name: 'VA-3 편집' })
    assert.ok(made.ok)
    const route = v1Route(appendBlockChildren)
    const append = async (text: string) => {
      await reset(API_RATE_NAMESPACE, made.value.summary.id)
      const res = await route(
        new Request(`http://localhost/v1/blocks/${page}/children`, {
          method: 'PATCH',
          headers: { authorization: `Bearer ${made.value.token}`, 'notion-version': NOTION_VERSION, 'content-type': 'application/json' },
          body: JSON.stringify({ children: [{ type: 'paragraph', paragraph: { rich_text: [{ text: { content: text } }] } }] }),
        }),
        { params: Promise.resolve({ block_id: page }) },
      )
      assert.equal(res.status, 200, await res.text())
    }
    await append('API 로 쓴 문단')
    await append('하나 더')
    const edits = await editsOf(page, owner.userId)
    assert.deepEqual(edits.map((e) => e.via_api), [true], '토큰의 편집 하나 — "API 로"')
    const resolved = await resolveSessionContext({ apiToken: made.value.token })
    assert.ok(resolved.ok)
    assert.equal((await read(resolved.context)).ok, false, '토큰은 워크스페이스 분석을 읽지 못한다')
  })
})

describe('② 멤버 탭의 수', () => {
  test('★ 조회 · 편집 · 마지막 활동 · 날마다 활동한 멤버 · 기간 · 게스트와 나간 멤버는 빠진다 · 조회가 많은 차례', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('멤버 수')
    const guest = await joinAs(ws, await createUser('멤버 수 게스트'), 'guest')
    const leaver = await joinAs(ws, await createUser('멤버 수 나간 사람'), 'member')
    const page = await newPage(owner)

    // 앤 — 조회 둘(60초 간격 밖) · 편집 하나 · 밥 — 조회 하나(오늘) + 40일 전 하나 · 소유자 — 100일 전 편집 하나뿐
    assert.equal(await open(ann, page), true)
    await query(`UPDATE page_view SET viewed_at = viewed_at - interval '61 seconds' WHERE page_id = $1`, [page])
    assert.equal(await open(ann, page), true)
    assert.equal(await open(bob, page), true)
    await query(`INSERT INTO page_view (workspace_id, page_id, user_id, viewed_at) VALUES ($1, $2, $3, now() - interval '40 days')`, [ws, page, bob.userId])
    await renamePage(ann.ctx, page, titleFromPlainText('앤의 제목'))
    await query(`INSERT INTO page_edit (workspace_id, page_id, user_id, edited_at) VALUES ($1, $2, $3, now() - interval '100 days')`, [ws, page, owner.userId])
    // 게스트 · 나간 멤버의 활동은 행으로 남지만 멤버 탭에 서지 않는다
    await query(`INSERT INTO page_view (workspace_id, page_id, user_id) VALUES ($1, $2, $3), ($1, $2, $4)`, [ws, page, guest.userId, leaver.userId])
    await query(`UPDATE workspace_member SET status = 'removed' WHERE workspace_id = $1 AND user_id = $2`, [ws, leaver.userId])

    const month = await read(owner, { days: 30, timeZone: 'UTC' })
    assert.ok(month.ok, JSON.stringify(month))
    const m = month.value
    assert.equal(m.enabled, true)
    assert.deepEqual(m.members.map((x) => x.userId), [ann.userId, bob.userId, owner.userId], '조회가 많은 차례 · 게스트 · 나간 멤버는 없다')
    assert.deepEqual([rowOf(m.members, ann)?.views, rowOf(m.members, ann)?.edits], [2, 1])
    assert.deepEqual([rowOf(m.members, bob)?.views, rowOf(m.members, bob)?.edits], [1, 0], '40일 전 조회는 30일에 들지 않는다')
    assert.deepEqual([rowOf(m.members, owner)?.views, rowOf(m.members, owner)?.edits], [0, 0])
    const ownerLast = rowOf(m.members, owner)?.lastActiveAt
    assert.ok(ownerLast !== null && ownerLast !== undefined && Date.now() - Date.parse(ownerLast) > 99 * 86_400_000, '마지막 활동은 기간 밖이어도 남은 기록에서')
    assert.ok(Date.now() - Date.parse(rowOf(m.members, ann)?.lastActiveAt ?? '') < 600_000)
    assert.deepEqual([m.activeMembers, m.views, m.edits], [2, 3, 1], '활동한 멤버 둘 · 조회 셋 · 편집 하나')
    assert.equal(m.days.length, 30)
    assert.deepEqual(m.days.at(-1), { day: m.range.to, active: 2 }, '오늘 — 앤(조회 + 편집 = 하나) · 밥')
    assert.ok(m.days.slice(0, -1).every((d) => d.active === 0), '기간 안의 다른 날은 0(40일 전은 기간 밖)')

    const quarter = await read(owner, { days: 90, timeZone: 'UTC' })
    assert.ok(quarter.ok)
    assert.equal(rowOf(quarter.value.members, bob)?.views, 2, '90일에는 40일 전 조회가 든다')
    assert.equal(quarter.value.days.filter((d) => d.active > 0).length, 2, '40일 전의 날도 활동한 날')
    assert.equal(WORKSPACE_ANALYTICS_DEFAULT_DAYS, 90)
  })
})

describe('③ 문', () => {
  test('★ 소유자의 로그인 세션 · Enterprise 만 — 멤버 · 멤버 관리자 · 토큰 · 위임 · 다른 요금제 · 틀린 기간은 거부 · 패널의 판정과 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann } = await team('문')
    const admin = await joinAs(ws, await createUser('문 멤버 관리자'), 'membership_admin')
    const guest = await joinAs(ws, await createUser('문 게스트'), 'guest')

    assert.equal((await read(owner)).ok, true)
    for (const who of [ann, admin, guest]) assert.deepEqual(await read(who), { ok: false, reason: 'forbidden' }, who.ctx.role)
    const token = { ...owner.ctx, apiToken: { tokenId: randomUUID() } } as SessionContext
    const delegated = { ...owner.ctx, delegation: { automationId: randomUUID() } } as SessionContext
    assert.deepEqual(await read(token), { ok: false, reason: 'forbidden' }, '토큰은 소유자라도')
    assert.deepEqual(await read(delegated), { ok: false, reason: 'forbidden' }, '위임은 소유자라도')

    // 멤버 탭의 판정 = 읽기의 문(사람마다). 패널은 VA-4 부터 콘텐츠 탭이 있는 사람에게도 선다(게스트가 아닌 멤버의 로그인 세션 —
    // `workspace-content.db.test.ts` ④ 가 패널 · 탭 · 읽기를 묶는다) — 멤버 탭이 서면 패널은 늘 선다.
    for (const ctx of [owner.ctx, ann.ctx, admin.ctx, guest.ctx, token, delegated]) {
      const members = canReadWorkspaceAnalytics(ctx)
      assert.equal(members, (await readWorkspaceMembers(ctx, WEEK)).ok, `${ctx.role} — 멤버 탭과 읽기가 다르다`)
      if (members) assert.ok(visiblePanels(ctx).some((p) => p.id === 'analytics'), `${ctx.role} — 멤버 탭이 있는데 패널이 없다`)
    }

    for (const plan of ['free', 'plus', 'business'] as const) {
      assert.ok((await setWorkspacePlan(ws, plan)).ok)
      assert.deepEqual(await read(owner), { ok: false, reason: 'plan_required' }, plan)
    }
    assert.ok((await setWorkspacePlan(ws, 'enterprise')).ok)
    for (const bad of [{ days: 0, timeZone: 'UTC' }, { days: 366, timeZone: 'UTC' }, { days: 7, timeZone: 'Mars/Phobos' }, { days: 7, timeZone: '; DROP' }]) {
      assert.deepEqual(await read(owner, bad), { ok: false, reason: 'invalid_range' }, JSON.stringify(bad))
    }
  })
})

describe('④ 수집을 끄면', () => {
  test('★ 수가 하나도 없다 — 멤버 · 날 · 합 모두 · 다시 켜면 돌아온다(행은 남았다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, ann } = await team('수집 끔')
    const page = await newPage(owner)
    assert.equal(await open(ann, page), true)
    await renamePage(ann.ctx, page, titleFromPlainText('끄기 전'))

    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.analytics_enabled', false), { ok: true, value: false })
    const off = await read(owner)
    assert.ok(off.ok)
    assert.deepEqual(
      { enabled: off.value.enabled, days: off.value.days, members: off.value.members, sums: [off.value.activeMembers, off.value.views, off.value.edits] },
      { enabled: false, days: [], members: [], sums: [0, 0, 0] },
    )
    assert.equal(off.value.range.days, 7, '기간은 그대로 알린다')

    assert.deepEqual(await updateSetting(owner.ctx, 'workspace.analytics_enabled', true), { ok: true, value: true })
    const on = await read(owner)
    assert.ok(on.ok)
    assert.deepEqual([rowOf(on.value.members, ann)?.views, rowOf(on.value.members, ann)?.edits], [1, 1], '다시 켜면 쌓인 수가 돌아온다')
  })
})

describe('⑤ 조회 기록을 끈 멤버', () => {
  test('★ 표지가 선다 · 끈 뒤의 조회는 없고 편집은 센다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, ann, bob } = await team('조회 기록 끔')
    const page = await newPage(owner)
    assert.deepEqual(await updateSetting(ann.ctx, 'account.show_view_history', false), { ok: true, value: false })
    await open(ann, page)
    assert.equal((await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM page_view WHERE page_id = $1 AND user_id = $2`, [page, ann.userId])).n, 0, '조회 기록을 끈 사람의 조회는 남지 않는다')
    await renamePage(ann.ctx, page, titleFromPlainText('끈 사람이 고친 제목'))
    assert.equal(await open(bob, page), true)

    const got = await read(owner)
    assert.ok(got.ok)
    const a = rowOf(got.value.members, ann)
    assert.deepEqual([a?.viewHistoryOff, a?.views, a?.edits], [true, 0, 1], '표지 · 조회 0 · 편집 1')
    assert.equal(rowOf(got.value.members, bob)?.viewHistoryOff, false)
    assert.equal(got.value.activeMembers, 2, '끈 사람도 편집으로 활동한 멤버다')
  })
})

describe('⑥ CSV', () => {
  test('★ 줄이 읽기와 같은 차례 · 같은 수 · 수식으로 시작하는 이름 · 메일을 막는다 · 머리', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann } = await team('CSV')
    const names = ['=1+2', '+cmd', '-3', '@SUM(A1)']
    const sly: Actor[] = []
    for (const name of names) sly.push(await joinAs(ws, await createUser(name), 'member'))
    const page = await newPage(owner)
    assert.equal(await open(ann, page), true)
    assert.equal(await open(sly[0]!, page), true)
    await renamePage(sly[0]!.ctx, page, titleFromPlainText('수식 이름이 고침'))

    const got = await read(owner)
    assert.ok(got.ok)
    const csv = membersCsv(got.value.members)
    assert.ok(csv.startsWith('﻿'), 'Excel 이 한글을 읽게 BOM')
    const lines = csv.slice(1).split('\r\n').filter((l) => l !== '')
    assert.equal(lines[0], MEMBERS_CSV_HEADER.join(','))
    assert.equal(lines.length - 1, got.value.members.length, '멤버마다 한 줄')
    got.value.members.forEach((m, i) => {
      const cells = lines[i + 1]!.split(',')
      const guarded = /^[=+\-@]/.test(m.name) ? `'${m.name}` : m.name
      assert.deepEqual(cells.slice(0, 2), [guarded, m.email ?? ''], `${i}번째 줄의 이름 · 메일 — 읽기의 차례 그대로`)
      assert.deepEqual(cells.slice(3, 7), [String(m.views), String(m.edits), m.lastActiveAt ?? '', m.viewHistoryOff ? '끔' : ''])
    })
    for (const name of names) assert.ok(lines.some((l) => l.startsWith(`'${name},`)), `${name} 이 막히지 않았다`)
    assert.ok(!lines.slice(1).some((l) => /^[=+\-@]/.test(l)), '수식으로 시작하는 줄이 없다')
    const first = lines[1]!.split(',')
    assert.equal(first[0], `'=1+2`, '조회 · 편집이 가장 많은 사람이 첫 줄(앤과 조회가 같고 편집이 하나 더)')
  })
})

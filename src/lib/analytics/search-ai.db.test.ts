/**
 * 워크스페이스 분석 — 검색의 기록 · 검색 탭 · AI 탭 · 365일 보존 (61번 트랙 조회 분석 VA-5 · F-17-02 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] · ⑨ · 마이그레이션 0163
 *
 * 이 파일이 지키는 것.
 *
 *   ① 기록 — 검색 하나는 한 행(같은 id 를 다시 보내도) · 결과를 열면 같은 행에 한 번 · 말은 정규화(공백 · 대소문자 · NFC) · 두 글자 미만은
 *      없다 · 남의 id 로는 바뀌지 않는다 · 토큰 · 위임 · 게스트 · 수집을 끈 워크스페이스는 남기지 않는다 · 조회 기록의 옵트아웃은 막지 않는다 ·
 *      사람의 id 를 저장하지 않는다
 *   ② 기준 — 한 사람이 다섯 번 찾은 말 · 두 사람이 한 번씩 찾은 말은 없다 · 두 사람이 두 번씩 찾은 말은 선다(합 · 클릭률) · 기간 밖은 빠진다 ·
 *      CSV 도 같은 줄 · 수식 막기
 *   ③ AI 탭 — 원장(`ai_usage`)의 실패를 뺀 줄 · 사람마다 · 날마다 · 수집 스위치와 상관없다
 *   ④ 문 — 검색 · AI 탭은 소유자의 로그인 세션 · Enterprise 만(탭의 판정 = 읽기의 문)
 *   ⑤ 보존 — 365일이 지난 조회 · 편집 수 · 검색만 지운다(하루 젊은 행은 남는다) · 한 판씩
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { query, queryOne } from '../db/pool.ts'
import { runDataRetention, ANALYTICS_RETENTION_DAYS } from '../notification/retention.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { SEARCH_CSV_HEADER, searchCsv } from './search-csv.ts'
import { readWorkspaceSearches, recordSearch, searcherHash } from './search-log.ts'
import { readWorkspaceAi } from './workspace-ai.ts'
import { canReadWorkspaceAnalytics } from './workspace-analytics.ts'

process.env.AUTH_SECRET ??= 'test-secret-only-for-unit-tests'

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
  const ws = await createBareWorkspace(`검색 · AI 분석 ${name}`)
  const plan = await setWorkspacePlan(ws, 'enterprise')
  if (!plan.ok) throw new Error(plan.reason)
  const owner = await joinAs(ws, await createUser(`${name} 소유자`), 'owner')
  const ann = await joinAs(ws, await createUser(`${name} 앤`), 'member')
  const bob = await joinAs(ws, await createUser(`${name} 밥`), 'member')
  return { ws, owner, ann, bob }
}
const WEEK = { days: 7, timeZone: 'UTC' }
/** 새 검색 하나(새 id) — 열었으면 그 행에 열기도. */
const search = async (who: Actor | SessionContext, q: string, opened = false) => {
  const ctx = 'ctx' in who ? who.ctx : who
  const id = randomUUID()
  const made = await recordSearch(ctx, { id, query: q, opened: false })
  if (opened) await recordSearch(ctx, { id, query: q, opened: true })
  return { id, made }
}
const rowsOf = (ws: string) =>
  query<{ id: string; query: string; searcher_hash: string; opened: boolean }>(
    `SELECT id, query, searcher_hash, opened_at IS NOT NULL AS opened FROM search_query WHERE workspace_id = $1 ORDER BY searched_at, id`,
    [ws],
  )

describe('① 검색의 기록', () => {
  test('★ 검색 하나는 한 행 — 같은 id 를 다시 보내도 · 열기는 같은 행에 한 번 · 말은 정규화 · 사람 id 는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, ann, bob } = await team('기록')
    const id = randomUUID()
    assert.equal(await recordSearch(ann.ctx, { id, query: '  Q3   회의록\tPLAN ', opened: false }), true, '멈춘 검색')
    assert.equal(await recordSearch(ann.ctx, { id, query: 'q3 회의록 plan', opened: false }), false, '같은 검색을 다시(정렬을 바꿨다) — 한 행')
    // 남의 id — 밥이 앤의 검색을 "열었다" 고 보내도 바뀌지 않는다(사람 해시가 다르다)
    assert.equal(await recordSearch(bob.ctx, { id, query: 'q3 회의록 plan', opened: true }), false, '남의 id')
    assert.deepEqual((await rowsOf(ws)).map((r) => r.opened), [false])
    assert.equal(await recordSearch(ann.ctx, { id, query: 'Q3 회의록 Plan', opened: true }), true, '결과를 열었다')
    assert.equal(await recordSearch(ann.ctx, { id, query: 'q3 회의록 plan', opened: true }), false, '두 번 연 것은 하나')

    const rows = await rowsOf(ws)
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.query, 'q3 회의록 plan')
    assert.equal(rows[0]!.opened, true)
    assert.equal(rows[0]!.searcher_hash, searcherHash(ws, ann.userId))
    assert.notEqual(rows[0]!.searcher_hash, searcherHash(ws, bob.userId))
    assert.match(rows[0]!.searcher_hash, /^[0-9a-f]{64}$/)
    assert.ok(!JSON.stringify(rows).includes(ann.userId), '사람의 id 를 저장하지 않는다')

    // 풀어 쓴 한글(NFD)은 모아 쓴 말과 같은 줄 · 두 글자 미만 · 빈 말 · 틀린 id 는 없다
    await search(ann, '회의록'.normalize('NFD'))
    for (const bad of [
      { id: randomUUID(), query: '회', opened: false },
      { id: randomUUID(), query: '  a  ', opened: false },
      { id: randomUUID(), query: '', opened: false },
      { id: 'not-a-uuid', query: '회의록', opened: false },
      { id: randomUUID(), query: 42, opened: false },
    ]) {
      assert.equal(await recordSearch(ann.ctx, bad), false, JSON.stringify(bad))
    }
    assert.deepEqual((await rowsOf(ws)).map((r) => r.query), ['q3 회의록 plan', '회의록'])
  })

  test('★ 토큰 · 위임 · 게스트 · 수집을 끈 워크스페이스는 남기지 않는다 — 조회 기록의 옵트아웃은 막지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann } = await team('게이트')
    const guest = await joinAs(ws, await createUser('게이트 게스트'), 'guest')
    const token = { ...owner.ctx, apiToken: { tokenId: randomUUID() } } as SessionContext
    const delegated = { ...owner.ctx, delegation: { automationId: randomUUID() } } as SessionContext
    for (const ctx of [token, delegated, guest.ctx]) {
      assert.equal((await search(ctx, '분기 보고서', true)).made, false, ctx.role)
    }
    assert.equal((await rowsOf(ws)).length, 0)

    // 계정에서 조회 기록을 꺼도 검색은 남는다(옵트아웃은 조회의 일)
    await query(`UPDATE "user" SET analytics_opt_out = true WHERE id = $1`, [ann.userId])
    assert.equal((await search(ann, '분기 보고서')).made, true)

    // 수집을 끄면 새 검색도 · 열기도 없다(같은 문장이 스위치를 읽는다)
    const before = await search(ann, '회고 문서')
    await query(`UPDATE workspace SET analytics_enabled = false WHERE id = $1`, [ws])
    assert.equal((await search(ann, '로드맵')).made, false, '꺼진 뒤의 검색')
    assert.equal(await recordSearch(ann.ctx, { id: before.id, query: '회고 문서', opened: true }), false, '꺼진 뒤의 열기')
    assert.deepEqual(
      (await rowsOf(ws)).map((r) => [r.query, r.opened]),
      [
        ['분기 보고서', false],
        ['회고 문서', false],
      ],
    )
  })
})

describe('② 검색 탭 · 기준', () => {
  test('★ 두 사람이 각자 두 번 이상 찾은 말만 — 한 사람 다섯 번 · 두 사람 한 번씩은 없다 · 합 · 클릭률 · 기간 밖 · CSV', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('기준')
    for (let i = 0; i < 5; i += 1) await search(ann, '앤만 찾는 말', i === 0)
    await search(ann, '한 번씩 찾은 말')
    await search(bob, '한 번씩 찾은 말')
    await search(ann, '둘이 찾은 말', true)
    await search(ann, '둘이 찾은 말')
    await search(bob, '둘이 찾은 말', true)
    await search(bob, '둘이 찾은 말')
    await search(owner, '둘이 찾은 말') // 한 번만 찾은 사람도 검색한 사람으로 든다(기준은 넘었다)
    // 수식으로 시작하는 말 — 기준을 넘으면 CSV 에서 막힌다
    for (const who of [ann, ann, bob, bob]) await search(who, '=sum(a1)')
    // 기간 밖(8일 전) — 수에도 표에도 없다
    const old = await search(ann, '옛날 말')
    const old2 = await search(ann, '옛날 말')
    const old3 = await search(bob, '옛날 말')
    const old4 = await search(bob, '옛날 말')
    await query(`UPDATE search_query SET searched_at = now() - interval '8 days' WHERE id = ANY($1::uuid[])`, [[old.id, old2.id, old3.id, old4.id]])

    const read = await readWorkspaceSearches(owner.ctx, WEEK)
    assert.ok(read.ok, JSON.stringify(read))
    const value = read.value
    assert.equal(value.enabled, true)
    assert.deepEqual(
      value.queries.map((q) => [q.query, q.searches, q.searchers, q.opened]),
      [
        ['둘이 찾은 말', 5, 3, 2],
        ['=sum(a1)', 4, 2, 0],
      ],
    )
    // 합은 기간의 모든 검색(기준에 못 미친 말도 — 말은 보이지 않는다) · 서로 다른 사람 · 연 검색
    assert.deepEqual([value.searches, value.searchers, value.opened], [5 + 2 + 5 + 4, 3, 3])

    const csv = searchCsv(value.queries)
    const lines = csv.replace(/^﻿/, '').split('\r\n').filter((l) => l !== '')
    assert.equal(lines[0], SEARCH_CSV_HEADER.join(','))
    assert.equal(lines[1], '둘이 찾은 말,5,3,2,40')
    assert.ok(lines[2]!.startsWith(`"'=sum(a1)"`) || lines[2]!.startsWith(`'=sum(a1)`), lines[2])
    assert.equal(lines.length, 3)

    // 수집을 끄면 수가 하나도 없다(행은 남는다 — 다시 켜면 돌아온다)
    await query(`UPDATE workspace SET analytics_enabled = false WHERE id = $1`, [ws])
    const off = await readWorkspaceSearches(owner.ctx, WEEK)
    assert.ok(off.ok)
    assert.deepEqual([off.value.enabled, off.value.searches, off.value.queries.length], [false, 0, 0])
    await query(`UPDATE workspace SET analytics_enabled = true WHERE id = $1`, [ws])
    const on = await readWorkspaceSearches(owner.ctx, WEEK)
    assert.ok(on.ok && on.value.queries.length === 2)
  })
})

/** AI 원장 한 줄 — 상태 · 기능 · 몇 시간 전. */
const ledger = (ws: string, userId: string, status: 'reserved' | 'completed' | 'stopped' | 'failed', hoursAgo = 0, feature = 'ask') =>
  query(
    `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at)
     VALUES ($1, $2, $3, $4, $5, 'plan', 'fake-model', now() - make_interval(hours => $6),
             CASE WHEN $5 = 'reserved' THEN NULL ELSE now() - make_interval(hours => $6) END)`,
    [randomUUID(), ws, userId, feature, status, hoursAgo],
  )

describe('③ AI 탭', () => {
  test('★ 원장의 실패를 뺀 줄 — 사람마다 · 날마다 · 기간 밖은 빠진다 · 수집 스위치와 상관없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann, bob } = await team('AI')
    await ledger(ws, owner.userId, 'completed')
    await ledger(ws, owner.userId, 'completed', 0, 'translate')
    await ledger(ws, owner.userId, 'failed')
    await ledger(ws, ann.userId, 'completed', 0, 'chat')
    await ledger(ws, ann.userId, 'reserved') // 끝나지 않은 예약 — 몫에서 빠졌다(셈과 같다)
    await ledger(ws, ann.userId, 'stopped')
    await ledger(ws, bob.userId, 'failed') // 실패만 — AI 를 쓴 멤버가 아니다
    await ledger(ws, bob.userId, 'completed', 24 * 10) // 기간(7일) 밖

    const read = await readWorkspaceAi(owner.ctx, WEEK)
    assert.ok(read.ok, JSON.stringify(read))
    const v = read.value
    assert.deepEqual([v.activeMembers, v.actions], [2, 5])
    assert.deepEqual(v.members.map((m) => [m.userId, m.actions]), [
      [ann.userId, 3],
      [owner.userId, 2],
    ])
    assert.equal(v.days.length, 7)
    assert.deepEqual(v.days.at(-1), { day: v.range.to, active: 2, actions: 5 })
    assert.equal(v.days.slice(0, -1).reduce((s, d) => s + d.actions, 0), 0)

    // 조회 분석의 스위치를 꺼도 같은 수(원장은 요금의 셈 — AI 설정의 사용량과 같다)
    await query(`UPDATE workspace SET analytics_enabled = false WHERE id = $1`, [ws])
    const off = await readWorkspaceAi(owner.ctx, WEEK)
    assert.ok(off.ok && off.value.actions === 5 && off.value.activeMembers === 2)
  })
})

describe('④ 문', () => {
  test('★ 검색 · AI 탭은 소유자의 로그인 세션 · Enterprise 만 — 탭의 판정과 읽기의 문이 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann } = await team('문')
    const admin = await joinAs(ws, await createUser('문 멤버 관리자'), 'membership_admin')
    const guest = await joinAs(ws, await createUser('문 게스트'), 'guest')
    const token = { ...owner.ctx, apiToken: { tokenId: randomUUID() } } as SessionContext
    const delegated = { ...owner.ctx, delegation: { automationId: randomUUID() } } as SessionContext
    for (const ctx of [owner.ctx, ann.ctx, admin.ctx, guest.ctx, token, delegated]) {
      const searchRead = await readWorkspaceSearches(ctx, WEEK)
      const aiRead = await readWorkspaceAi(ctx, WEEK)
      assert.equal(canReadWorkspaceAnalytics(ctx, 'search'), searchRead.ok, `${ctx.role} — 검색 탭과 읽기가 다르다`)
      assert.equal(canReadWorkspaceAnalytics(ctx, 'ai'), aiRead.ok, `${ctx.role} — AI 탭과 읽기가 다르다`)
      if (ctx !== owner.ctx) {
        assert.deepEqual(searchRead, { ok: false, reason: 'forbidden' }, ctx.role)
        assert.deepEqual(aiRead, { ok: false, reason: 'forbidden' }, ctx.role)
      }
    }
    assert.equal((await readWorkspaceSearches(owner.ctx, WEEK)).ok, true)
    for (const plan of ['free', 'plus', 'business'] as const) {
      assert.ok((await setWorkspacePlan(ws, plan)).ok)
      assert.deepEqual(await readWorkspaceSearches(owner.ctx, WEEK), { ok: false, reason: 'plan_required' }, plan)
      assert.deepEqual(await readWorkspaceAi(owner.ctx, WEEK), { ok: false, reason: 'plan_required' }, plan)
    }
    assert.ok((await setWorkspacePlan(ws, 'enterprise')).ok)
    for (const bad of [{ days: 0, timeZone: 'UTC' }, { days: 366, timeZone: 'UTC' }, { days: 7, timeZone: 'Mars/Phobos' }]) {
      assert.deepEqual(await readWorkspaceSearches(owner.ctx, bad), { ok: false, reason: 'invalid_range' }, JSON.stringify(bad))
      assert.deepEqual(await readWorkspaceAi(owner.ctx, bad), { ok: false, reason: 'invalid_range' }, JSON.stringify(bad))
    }
  })
})

describe('⑤ 365일 보존', () => {
  test('★ 365일이 지난 조회 · 편집 수 · 검색만 지운다 — 하루 젊은 행은 남는다 · 한 판씩 · 다시 돌려도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, ann } = await team('보존')
    const page = (await createPage(owner.ctx, { title: titleFromPlainText('보존 문서') })).id
    const hash = searcherHash(ws, ann.userId)
    // 365일 + 1시간 전(지운다) 셋 · 364일 23시간 전(남는다 — 하루가 안 되게 젊다) 하나 · 지금 하나 — 표마다
    const ages = ['365 days 1 hour', '365 days 2 hours', '400 days', '364 days 23 hours', '0 seconds']
    for (const age of ages) {
      await query(`INSERT INTO page_view (workspace_id, page_id, user_id, viewed_at) VALUES ($1, $2, $3, now() - $4::interval)`, [ws, page, ann.userId, age])
      await query(`INSERT INTO page_edit (workspace_id, page_id, user_id, edited_at) VALUES ($1, $2, $3, now() - $4::interval)`, [ws, page, ann.userId, age])
      await query(`INSERT INTO search_query (id, workspace_id, searcher_hash, query, searched_at) VALUES ($1, $2, $3, '보존 시험', now() - $4::interval)`, [
        randomUUID(),
        ws,
        hash,
        age,
      ])
    }
    const left = async () =>
      queryOne<{ views: number; edits: number; searches: number; oldest: number }>(
        `SELECT (SELECT count(*)::int FROM page_view WHERE workspace_id = $1) AS views,
                (SELECT count(*)::int FROM page_edit WHERE workspace_id = $1) AS edits,
                (SELECT count(*)::int FROM search_query WHERE workspace_id = $1) AS searches,
                (SELECT floor(extract(epoch FROM now() - min(viewed_at)) / 86400)::int FROM page_view WHERE workspace_id = $1) AS oldest`,
        [ws],
      )
    assert.equal(ANALYTICS_RETENTION_DAYS, 365)

    // 한 판에 둘씩 — 첫 판은 꽉 찼다(more) · 둘째 판이 나머지 하나 · 셋째 판은 지울 것이 없다
    const first = await runDataRetention(new Date(), { workspaces: [ws], partitions: false, batch: 2 })
    assert.deepEqual([first.pageViews, first.pageEdits, first.searchQueries, first.more], [2, 2, 2, true])
    const second = await runDataRetention(new Date(), { workspaces: [ws], partitions: false, batch: 2 })
    assert.deepEqual([second.pageViews, second.pageEdits, second.searchQueries], [1, 1, 1])
    const third = await runDataRetention(new Date(), { workspaces: [ws], partitions: false, batch: 2 })
    assert.deepEqual([third.pageViews, third.pageEdits, third.searchQueries], [0, 0, 0])
    const after = await left()
    assert.deepEqual([after.views, after.edits, after.searches], [2, 2, 2], '364일 23시간 된 행과 지금의 행은 남는다')
    assert.equal(after.oldest, 364)
  })
})

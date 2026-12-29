/**
 * AI 로 데이터베이스 만들기 — 제안 · 적용 · 버리기 · 거부 · 되돌리기 (76번 트랙 BA-1 · F-10-15 · F-10-12 · DB · 진짜 공급자를 부르지 않는다)
 *
 *   ① 제안 — 아무것도 만들지 않는다 · run `proposed` · 응답 하나(기능 build) · 울타리 · 앞뒤 글 · 수식은 빠진다 · 깨진 글은 `unparseable`(셈에서 빠진다)
 *   ② 한도 · 사람 — 한도 0 이면 **공급자를 부르지 않고** 거부 · 게스트 · 토큰 · 위임은 거부 · 멈추면 공급자 연결도 닫는다(`stopped`)
 *   ③ 적용 — 데이터베이스 · 프로퍼티 · 뷰가 구조대로 · 기본 뷰는 없다 · 크레딧을 쓰지 않는다 · **멱등**(두 번 · 동시에 눌러도 하나)
 *   ④ 신뢰 — 화면이 보낸 구조를 다시 정규화한다(수식 · 관계를 끼워도 만들어지지 않는다) · 남의 run 은 없는 것
 *   ⑤ 부분 생성물 없음 — 둘 수 없는 teamspace · 중간(뷰 만들기)의 예외 — 블록 · 소스 · run 의 변화가 없다
 *   ⑥ 버리기 · HTTP — 버린 run 은 적용 거부 · 적용한 run 은 버릴 수 없다 · 상태 코드
 *
 * 환경(AI_BASE_URL · AI_API_KEY · AI_MODEL)은 가짜 공급자를 가리킨다 — `.env` 에 진짜 키가 있어도 닿지 않는다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { getSchema } from '../database/property-schema.ts'
import { query } from '../db/pool.ts'
import { asWorkspaceId } from '../ids.ts'
import { freshAiDay } from '../testing/ai-day.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_BUILD_SPEC, FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { applyBuild, discardBuild, proposeBuild, readBuildRun } from './build.ts'
import { buildApplyResponse, buildDiscardResponse, buildProposeResponse } from './build-http.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { setAiEnabled } from './usage.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let fake: FakeAiProvider
let config: AiConfig

before(async () => {
  fake = await startFakeAiProvider()
  process.env.AI_BASE_URL = fake.baseUrl
  process.env.AI_API_KEY = FAKE_AI_KEY
  process.env.AI_MODEL = FAKE_AI_MODEL
  process.env.AI_DAILY_CAP = '10000000'
  config = readAiConfig()!
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  await fake.close()
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

type Setup = { ws: string; owner: Actor; now: Date }

async function setup(): Promise<Setup> {
  const fx = await makeFixture()
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  return { ws: fx.workspaceId, owner: fx.owner, now: await freshAiDay() }
}

const opts = (s: Setup, extra: Record<string, unknown> = {}) => ({ config, now: () => s.now, ...extra })
const propose = (s: Setup, prompt: string, ctx: SessionContext = s.owner.ctx) => proposeBuild(ctx, { prompt }, opts(s))
const usageOf = (ws: string) => query<{ status: string; feature: string }>(`SELECT status, feature FROM ai_usage WHERE workspace_id = $1 ORDER BY created_at, id`, [ws])
const databasesOf = async (ws: string): Promise<number> =>
  Number((await query<{ n: string }>(`SELECT count(*) AS n FROM block WHERE workspace_id = $1 AND type = 'database'`, [ws]))[0]!.n)
const runStatus = async (id: string) => (await query<{ status: string; database_id: string | null }>(`SELECT status, database_id FROM ai_build_run WHERE id = $1`, [id]))[0]!

function proposed(r: Awaited<ReturnType<typeof proposeBuild>>) {
  assert.ok(r.ok, JSON.stringify(r))
  return r.run
}

async function viewsOf(databaseId: string) {
  return query<{ name: string; type: string; group_by: { property_id: string } | null; configuration: Record<string, { date_property_id?: string }> }>(
    `SELECT name, type, group_by, configuration FROM view WHERE database_id = $1 AND owner_kind = 'database_view' ORDER BY order_idx, id`,
    [databaseId],
  )
}

async function schemaOf(ctx: SessionContext, databaseId: string) {
  const ds = (await query<{ id: string }>(`SELECT id FROM data_source WHERE owner_database_id = $1`, [databaseId]))[0]!.id
  const got = await getSchema(ctx, ds)
  assert.ok(got.ok)
  return got.value.properties
}

describe('AI 로 데이터베이스 만들기 (BA-1)', () => {
  test('① 제안 — 만들지 않는다 · run proposed · 응답 하나(build) · 구조가 정규화돼 저장된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const before = fake.requests.length
    const run = proposed(await propose(s, '프로젝트 관리용 데이터베이스'))
    assert.equal(fake.requests.length, before + 1, '공급자는 한 번')
    assert.equal(run.status, 'proposed')
    assert.equal(run.databaseId, null)
    assert.equal(run.spec.name, FAKE_AI_BUILD_SPEC.name)
    assert.deepEqual(run.spec.properties.map((p) => [p.name, p.type]), [['작업', 'title'], ['상태', 'select'], ['마감일', 'date'], ['완료 여부', 'checkbox']])
    assert.deepEqual(run.spec.views.map((v) => [v.name, v.type, v.groupBy ?? v.dateProperty ?? null]), [['전체', 'table', null], ['상태별', 'board', '상태'], ['일정', 'calendar', '마감일']])
    assert.deepEqual(run.dropped, [])
    assert.equal(await databasesOf(s.ws), 0, '제안은 아무것도 만들지 않는다')
    assert.deepEqual(await usageOf(s.ws), [{ status: 'completed', feature: 'build' }])
    const sent = JSON.stringify(fake.requests.at(-1)!.body.messages)
    assert.match(sent, /You design a database/)
    assert.ok(sent.includes('프로젝트 관리용 데이터베이스'))
    assert.deepEqual(await readBuildRun(s.owner.ctx, run.id), run, '읽기')
    const other = await joinAs(asWorkspaceId(s.ws), await createUser('남'), 'member')
    assert.equal(await readBuildRun(other.ctx, run.id), null, '남의 제안은 없는 것')
  })

  test('① 울타리 · 앞뒤 글은 받는다 · 수식 · 관계는 빠지고 dropped 에 · 깨진 글은 unparseable(셈에서 빠진다 · run 없음)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const fenced = proposed(await propose(s, '[fence] 할 일 목록'))
    assert.equal(fenced.spec.properties.length, 4)

    const formula = proposed(await propose(s, '[formula] 점수가 있는 목록'))
    assert.deepEqual(formula.spec.properties.map((p) => p.name), ['작업', '상태', '마감일', '완료 여부'])
    assert.deepEqual(formula.dropped.map((d) => [d.name, d.reason]), [['점수', 'executable'], ['관련 작업', 'executable']])

    const bad = await propose(s, '[bad] 아무거나')
    assert.deepEqual(bad, { ok: false, error: 'unparseable' })
    // 예약의 created_at 이 시험이 고정한 시각이라 같다 — 순서는 가르지 않는다
    assert.deepEqual((await usageOf(s.ws)).map((u) => `${u.feature}:${u.status}`).sort(), ['build:completed', 'build:completed', 'build:failed'])
    assert.equal(Number((await query<{ n: string }>(`SELECT count(*) AS n FROM ai_build_run WHERE workspace_id = $1`, [s.ws]))[0]!.n), 2, '깨진 글은 run 을 남기지 않는다')
  })

  test('② 한도가 0 이면 공급자를 부르지 않고 거부한다(fail-closed) · 입력 모양 · 꺼짐', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const before = fake.requests.length
    const capped = await proposeBuild(s.owner.ctx, { prompt: '프로젝트' }, { config: { ...config, dailyCap: 0 }, now: () => s.now })
    assert.equal(capped.ok, false)
    assert.ok(!capped.ok && capped.error === 'ai_limit_reached' && capped.limit === 'daily')
    assert.equal(fake.requests.length, before, '공급자를 부르지 않았다')
    assert.deepEqual(await usageOf(s.ws), [], '예약도 없다')
    assert.equal(await databasesOf(s.ws), 0)

    assert.deepEqual(await propose(s, '   '), { ok: false, error: 'invalid_input' })
    assert.deepEqual(await proposeBuild(s.owner.ctx, { prompt: 7 }, opts(s)), { ok: false, error: 'invalid_input' })
    assert.deepEqual(await propose(s, '가'.repeat(2001)), { ok: false, error: 'input_too_long' })
    assert.deepEqual(await proposeBuild(s.owner.ctx, { prompt: 'x' }, { config: null, now: () => s.now }), { ok: false, error: 'ai_unavailable' })
    assert.equal(fake.requests.length, before)

    // 스위치를 끄면 거부 — 공급자 없음
    assert.ok((await setAiEnabled(s.owner.ctx, false)).ok)
    assert.deepEqual(await propose(s, '프로젝트'), { ok: false, error: 'ai_disabled' })
    assert.equal(fake.requests.length, before)
  })

  test('② 게스트 · API 토큰 · 위임은 거부한다 — 공급자를 부르지 않는다 · 적용 · 버리기도', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const run = proposed(await propose(s, '프로젝트'))
    const before = fake.requests.length
    const guest = await joinAs(asWorkspaceId(s.ws), await createUser('손님'), 'guest')
    const token = { ...s.owner.ctx, apiToken: { tokenId: randomUUID(), capabilities: [] } } as unknown as SessionContext
    const delegated = { ...s.owner.ctx, delegation: { automationId: randomUUID(), kind: 'ai_autofill' } } as unknown as SessionContext
    for (const ctx of [guest.ctx, token, delegated]) {
      assert.deepEqual(await propose(s, '프로젝트', ctx), { ok: false, error: 'forbidden' })
      assert.deepEqual(await applyBuild(ctx, { runId: run.id }), { ok: false, reason: 'forbidden' })
      assert.deepEqual(await discardBuild(ctx, { runId: run.id }), { ok: false, reason: 'forbidden' })
    }
    assert.equal(fake.requests.length, before)
    assert.equal(await databasesOf(s.ws), 0)
    assert.equal((await runStatus(run.id)).status, 'proposed')
  })

  test('② 사람이 멈추면 공급자 연결도 닫고 stopped(셈에 든다) · run 은 남지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const ac = new AbortController()
    const pending = proposeBuild(s.owner.ctx, { prompt: '[slow] 오래 걸리는 것' }, opts(s, { signal: ac.signal }))
    await new Promise((r) => setTimeout(r, 400))
    ac.abort()
    assert.deepEqual(await pending, { ok: false, error: 'stopped' })
    assert.deepEqual(await usageOf(s.ws), [{ status: 'stopped', feature: 'build' }])
    for (let i = 0; i < 50 && fake.requests.at(-1)!.closedEarly === false; i++) await new Promise((r) => setTimeout(r, 40))
    assert.equal(fake.requests.at(-1)!.closedEarly, true, '공급자 스트림이 닫혔다')
    assert.equal(Number((await query<{ n: string }>(`SELECT count(*) AS n FROM ai_build_run WHERE workspace_id = $1`, [s.ws]))[0]!.n), 0)
  })

  test('③ 적용 — 데이터베이스 · 프로퍼티 · 옵션 · 뷰가 구조대로 · 기본 뷰는 없다 · 크레딧을 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const run = proposed(await propose(s, '프로젝트 관리'))
    const before = fake.requests.length
    const applied = await applyBuild(s.owner.ctx, { runId: run.id })
    assert.ok(applied.ok, JSON.stringify(applied))
    assert.equal(applied.value.created, true)
    const dbId = applied.value.databaseId

    assert.equal(fake.requests.length, before, 'AI 를 다시 부르지 않는다')
    assert.deepEqual(await usageOf(s.ws), [{ status: 'completed', feature: 'build' }], '적용은 응답을 쓰지 않는다')
    assert.equal(await databasesOf(s.ws), 1)
    const db = (await query<{ title: unknown; icon: { emoji: string } | null }>(`SELECT b.properties -> 'title' AS title, d.icon FROM block b JOIN database d ON d.id = b.id WHERE b.id = $1`, [dbId]))[0]!
    assert.equal(JSON.stringify(db.title).includes('프로젝트 관리'), true)
    assert.equal(db.icon?.emoji, '📋')

    const props = await schemaOf(s.owner.ctx, dbId)
    assert.deepEqual(props.map((p) => [p.name, p.type]), [['작업', 'title'], ['상태', 'select'], ['마감일', 'date'], ['완료 여부', 'checkbox']])
    const status = props.find((p) => p.name === '상태')!
    const options = (status as unknown as { options: { name: string; color: string }[] }).options
    assert.deepEqual(options.map((o) => [o.name, o.color]), [['할 일', 'gray'], ['진행 중', 'blue'], ['완료', 'green']])

    const views = await viewsOf(dbId)
    assert.deepEqual(views.map((v) => [v.name, v.type]), [['전체', 'table'], ['상태별', 'board'], ['일정', 'calendar']], '기본 뷰 대신 제안의 뷰 — 첫 뷰가 첫 탭')
    assert.equal(views[1]!.group_by?.property_id, status.id, '보드는 상태로 묶인다')
    assert.equal(views[2]!.configuration.calendar?.date_property_id, props.find((p) => p.name === '마감일')!.id)

    const stored = await runStatus(run.id)
    assert.deepEqual(stored, { status: 'applied', database_id: dbId })
    assert.equal((await query<{ applied_at: Date | null }>(`SELECT applied_at FROM ai_build_run WHERE id = $1`, [run.id]))[0]!.applied_at !== null, true)
  })

  test('③ 멱등 — 두 번 눌러도 · 동시에 눌러도 데이터베이스는 하나', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const run = proposed(await propose(s, '프로젝트'))
    const first = await applyBuild(s.owner.ctx, { runId: run.id })
    assert.ok(first.ok && first.value.created)
    const again = await applyBuild(s.owner.ctx, { runId: run.id })
    assert.ok(again.ok)
    assert.equal(again.value.created, false)
    assert.equal(again.value.databaseId, first.value.databaseId)
    assert.equal(await databasesOf(s.ws), 1)

    const run2 = proposed(await propose(s, '또 하나'))
    const [a, b, c] = await Promise.all([applyBuild(s.owner.ctx, { runId: run2.id }), applyBuild(s.owner.ctx, { runId: run2.id }), applyBuild(s.owner.ctx, { runId: run2.id })])
    assert.ok(a.ok && b.ok && c.ok)
    assert.equal(new Set([a.value.databaseId, b.value.databaseId, c.value.databaseId]).size, 1)
    assert.equal([a, b, c].filter((r) => r.ok && r.value.created).length, 1, '만든 것은 하나')
    assert.equal(await databasesOf(s.ws), 2)
  })

  test('④ 신뢰 — 화면이 수식 · 관계를 끼워 보내도 만들어지지 않는다 · 고친 이름 · 상한은 다시 정규화된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const run = proposed(await propose(s, '프로젝트'))
    const sneaky = {
      ...run.spec,
      name: '고친 이름',
      properties: [
        ...run.spec.properties,
        { name: '점수', type: 'formula', expression: 'prop("완료 여부")' },
        { name: '관련', type: 'relation' },
        { name: '버튼', type: 'button' },
        ...Array.from({ length: 40 }, (_, i) => ({ name: `칸${i}`, type: 'number' })),
      ],
      views: [...run.spec.views, { name: '차트', type: 'chart' }],
    }
    const applied = await applyBuild(s.owner.ctx, { runId: run.id, spec: sneaky })
    assert.ok(applied.ok, JSON.stringify(applied))
    const props = await schemaOf(s.owner.ctx, applied.value.databaseId)
    assert.equal(props.length, 30, '상한 30')
    assert.ok(!props.some((p) => ['formula', 'relation', 'button'].includes(p.type)), '실행되는 속성은 없다')
    assert.ok(applied.value.dropped.some((d) => d.name === '점수' && d.reason === 'executable'))
    assert.equal((await viewsOf(applied.value.databaseId)).length, 3, '차트 뷰는 만들지 않는다')
    assert.equal(Number((await query<{ n: string }>(`SELECT count(*) AS n FROM property WHERE type IN ('formula', 'relation', 'button') AND data_source_id IN (SELECT id FROM data_source WHERE owner_database_id = $1)`, [applied.value.databaseId]))[0]!.n), 0)
    const stored = (await query<{ spec: { name: string } }>(`SELECT spec FROM ai_build_run WHERE id = $1`, [run.id]))[0]!.spec
    assert.equal(stored.name, '고친 이름', '적용한 구조가 기록에 남는다')

    // 구조가 객체가 아니면 거부 — 아무것도 만들지 않는다
    const run2 = proposed(await propose(s, '프로젝트 둘'))
    assert.deepEqual(await applyBuild(s.owner.ctx, { runId: run2.id, spec: 'x' }), { ok: false, reason: 'invalid_input' })
    assert.equal((await runStatus(run2.id)).status, 'proposed')
  })

  test('④ 날짜 속성 — 캘린더 · 타임라인은 제안이 고른 날짜 속성을 쓴다(첫 날짜 속성이 아니어도)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const run = proposed(await propose(s, '일정'))
    const spec = {
      name: '일정',
      properties: [
        { name: '이름', type: 'title' },
        { name: '시작일', type: 'date' },
        { name: '마감일', type: 'date' },
      ],
      views: [
        { name: '달력', type: 'calendar', dateProperty: '마감일' },
        { name: '흐름', type: 'timeline', dateProperty: '마감일' },
      ],
    }
    const applied = await applyBuild(s.owner.ctx, { runId: run.id, spec })
    assert.ok(applied.ok, JSON.stringify(applied))
    const props = await schemaOf(s.owner.ctx, applied.value.databaseId)
    const due = props.find((p) => p.name === '마감일')
    const start = props.find((p) => p.name === '시작일')
    assert.ok(due !== undefined && start !== undefined)
    const views = await viewsOf(applied.value.databaseId)
    assert.deepEqual(views.map((v) => [v.name, v.type]), [['달력', 'calendar'], ['흐름', 'timeline']])
    assert.equal(views[0]!.configuration.calendar?.date_property_id, due.id, '캘린더는 마감일(둘째 날짜 속성)')
    assert.equal(views[1]!.configuration.timeline?.date_property_id, due.id, '타임라인도 마감일')
  })

  test('④ 남의 run · 다른 워크스페이스의 run · 없는 run 은 not_found', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const other = await joinAs(asWorkspaceId(s.ws), await createUser('다른 멤버'), 'member')
    const run = proposed(await propose(s, '프로젝트'))
    assert.deepEqual(await applyBuild(other.ctx, { runId: run.id }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await discardBuild(other.ctx, { runId: run.id }), { ok: false, reason: 'not_found' })
    const elsewhere = await setup()
    assert.deepEqual(await applyBuild(elsewhere.owner.ctx, { runId: run.id }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await applyBuild(s.owner.ctx, { runId: randomUUID() }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await applyBuild(s.owner.ctx, { runId: 'nope' }), { ok: false, reason: 'not_found' })
    assert.equal(await databasesOf(s.ws), 0)
    assert.equal((await runStatus(run.id)).status, 'proposed')
  })

  test('③ 멤버도 제안 · 적용한다(자리 규칙은 createDatabase 와 같다) · 내 개인 최상위에 만들 수 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const member = await joinAs(asWorkspaceId(s.ws), await createUser('멤버'), 'member')
    const run = proposed(await propose(s, '프로젝트', member.ctx))
    const applied = await applyBuild(member.ctx, { runId: run.id, privateTop: true })
    assert.ok(applied.ok, JSON.stringify(applied))
    const row = (await query<{ owner_user_id: string | null }>(`SELECT owner_user_id FROM block WHERE id = $1`, [applied.value.databaseId]))[0]!
    assert.equal(row.owner_user_id, member.userId, '개인 최상위')
    assert.equal((await viewsOf(applied.value.databaseId)).length, 3)
  })

  test('⑤ 부분 생성물 없음 — 둘 수 없는 teamspace · 만드는 도중의 예외는 전부 되돌린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const run = proposed(await propose(s, '프로젝트'))

    // 없는 teamspace — 거부(블록이 없다 · run 은 그대로)
    assert.deepEqual(await applyBuild(s.owner.ctx, { runId: run.id, teamspaceId: randomUUID() }), { ok: false, reason: 'not_found' })
    // 자리 지정이 둘
    assert.deepEqual(await applyBuild(s.owner.ctx, { runId: run.id, teamspaceId: randomUUID(), privateTop: true }), { ok: false, reason: 'not_found' })
    assert.equal(await databasesOf(s.ws), 0)
    assert.equal((await runStatus(run.id)).status, 'proposed')

    // 도중 — 데이터베이스 · 속성 · 첫 뷰를 만든 뒤 셋째 뷰에서 터진다(DB 트리거 — 이 이름 하나에만)
    const boom = `폭탄${Date.now()}`
    await query(`CREATE OR REPLACE FUNCTION tg_ba1_boom() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.name = '${boom}' THEN RAISE EXCEPTION 'ba1 boom'; END IF; RETURN NEW; END $f$`)
    await query(`CREATE TRIGGER tg_ba1_boom BEFORE INSERT ON view FOR EACH ROW EXECUTE FUNCTION tg_ba1_boom()`)
    try {
      const name = `롤백 ${Date.now()}`
      const spec = { ...run.spec, name, views: [{ name: '하나', type: 'table' }, { name: '둘', type: 'list' }, { name: boom, type: 'gallery' }] }
      await assert.rejects(applyBuild(s.owner.ctx, { runId: run.id, spec }), /ba1 boom/)
      assert.equal(await databasesOf(s.ws), 0, '블록이 하나도 남지 않는다')
      assert.equal(Number((await query<{ n: string }>(`SELECT count(*) AS n FROM data_source WHERE name = $1`, [name]))[0]!.n), 0, '데이터 소스도')
      assert.equal(Number((await query<{ n: string }>(`SELECT count(*) AS n FROM view WHERE name IN ('하나', '둘') AND database_id IN (SELECT id FROM database WHERE title_rich::text LIKE $1)`, [`%${name}%`]))[0]!.n), 0, '뷰도')
      assert.deepEqual(await runStatus(run.id), { status: 'proposed', database_id: null })
    } finally {
      await query(`DROP TRIGGER IF EXISTS tg_ba1_boom ON view`)
      await query(`DROP FUNCTION IF EXISTS tg_ba1_boom()`)
    }
    // 되돌린 뒤에도 같은 제안을 다시 적용할 수 있다
    const retry = await applyBuild(s.owner.ctx, { runId: run.id })
    assert.ok(retry.ok && retry.value.created)
    assert.equal(await databasesOf(s.ws), 1)
  })

  test('⑥ 버리기 — 버린 run 은 적용 거부 · 적용한 run 은 버릴 수 없다 · 두 번 버려도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const run = proposed(await propose(s, '프로젝트'))
    assert.deepEqual(await discardBuild(s.owner.ctx, { runId: run.id }), { ok: true })
    assert.deepEqual(await discardBuild(s.owner.ctx, { runId: run.id }), { ok: true })
    assert.equal((await runStatus(run.id)).status, 'discarded')
    assert.deepEqual(await applyBuild(s.owner.ctx, { runId: run.id }), { ok: false, reason: 'discarded' })
    assert.equal(await databasesOf(s.ws), 0)

    const kept = proposed(await propose(s, '프로젝트 둘'))
    assert.ok((await applyBuild(s.owner.ctx, { runId: kept.id })).ok)
    assert.deepEqual(await discardBuild(s.owner.ctx, { runId: kept.id }), { ok: false, reason: 'already_applied' })
    assert.equal((await runStatus(kept.id)).status, 'applied')
  })

  test('⑥ HTTP — 상태 코드와 꼴(429 한도 · 422 unparseable · 201/200 적용 · 409 버린 것)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const signal = new AbortController().signal
    const json = async (r: Response) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> })

    const limited = await json(await buildProposeResponse(s.owner.ctx, { prompt: 'x' }, signal, { config: { ...config, dailyCap: 0 }, now: () => s.now }))
    assert.equal(limited.status, 429)
    assert.equal(limited.body.error, 'ai_limit_reached')
    assert.equal(limited.body.limit, 'daily')

    assert.equal((await json(await buildProposeResponse(s.owner.ctx, { prompt: '[bad]' }, signal, opts(s)))).status, 422)
    assert.equal((await json(await buildProposeResponse(s.owner.ctx, {}, signal, opts(s)))).status, 400)
    assert.equal((await json(await buildProposeResponse(s.owner.ctx, { prompt: 'x' }, signal, { config: null, now: () => s.now }))).status, 503)

    const ok = await json(await buildProposeResponse(s.owner.ctx, { prompt: '프로젝트' }, signal, opts(s)))
    assert.equal(ok.status, 200)
    const runId = (ok.body.run as { id: string }).id
    assert.equal(ok.body.ok, true)

    const made = await json(await buildApplyResponse(s.owner.ctx, runId, {}))
    assert.equal(made.status, 201)
    assert.equal(made.body.created, true)
    const again = await json(await buildApplyResponse(s.owner.ctx, runId, {}))
    assert.equal(again.status, 200)
    assert.equal(again.body.databaseId, made.body.databaseId)
    assert.equal((await json(await buildApplyResponse(s.owner.ctx, randomUUID(), {}))).status, 404)
    assert.equal((await json(await buildDiscardResponse(s.owner.ctx, runId))).status, 409)

    const second = (await json(await buildProposeResponse(s.owner.ctx, { prompt: '프로젝트 둘' }, signal, opts(s)))).body.run as { id: string }
    assert.equal((await json(await buildDiscardResponse(s.owner.ctx, second.id))).status, 200)
    const discarded = await json(await buildApplyResponse(s.owner.ctx, second.id, {}))
    assert.equal(discarded.status, 409)
    assert.equal(discarded.body.error, 'discarded')
  })
})

/**
 * AI 로 기존 데이터베이스에 속성 · 뷰 더하기 — 제안 · 적용 · 거부 · 추가만 (76번 트랙 BA-3 · F-10-15 · F-10-12 · DB · 진짜 공급자를 부르지 않는다)
 *
 *   ① 제안 — run `extend` · `target_id` · 응답 하나(build) · 아무것도 바꾸지 않는다 · 있는 이름은 dropped · LLM 에는 구조만(행 내용 없음)
 *   ② 게이트가 먼저 — 보기만 · 내용 편집만 · 못 보는 사람 · 휴지통 · 남의 워크스페이스는 예약 없이 거부(공급자 요청 0) · 한도 0 도 공급자 없이
 *   ③ 적용 — 새 프로퍼티 · 뷰만 늘고 있는 프로퍼티 · 옵션 · 뷰는 그대로 · 같은 이름을 다른 타입으로 보내도 있는 것은 바뀌지 않는다
 *   ④ 제안 뒤 누가 같은 이름을 더하면 적용 때 빠진다(지금 구조로 다시 정규화) · 적용 전에 권한을 잃으면 거부 · 아무것도 안 늘었다
 *   ⑤ 멱등(두 번 · 동시에) · 만들기와 더하기를 섞으면 invalid_input · 버리기 · 영구 삭제하면 run 도 사라진다
 *   ⑥ 더할 것이 없으면 nothing_to_add(예약 failed · run 없음) · 깨진 글은 unparseable · HTTP 상태
 *
 * 환경(AI_BASE_URL · AI_API_KEY · AI_MODEL)은 가짜 공급자를 가리킨다 — `.env` 에 진짜 키가 있어도 닿지 않는다.
 */

import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { asBlockId, asWorkspaceId } from '../ids.ts'
import { trashPage } from '../block/trash.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { addSelectOption } from '../database/property-options.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow } from '../database/row.ts'
import { createView } from '../database/view.ts'
import { query } from '../db/pool.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { freshAiDay } from '../testing/ai-day.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { FAKE_AI_EXTEND_NEW, FAKE_AI_KEY, FAKE_AI_MODEL, startFakeAiProvider, type FakeAiProvider } from '../testing/fake-ai-provider.ts'
import { applyBuild, applyExtend, discardBuild, proposeBuild, proposeExtend, readBuildRun, type ExtendRun } from './build.ts'
import { buildApplyResponse, buildDiscardResponse, buildExtendProposeResponse } from './build-http.ts'
import { readAiConfig, type AiConfig } from './config.ts'
import { setAiEnabled } from './usage.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let fake: FakeAiProvider
let config: AiConfig

const SECRET_ROW_TEXT = '비밀 행 내용 QWERTY-9931'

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

type World = {
  ws: string
  owner: Actor
  now: Date
  db: { id: string; dataSourceId: string }
  statusId: string
}

/** 소유자의 개인 표 하나 — 속성 '상태'(선택 · 옵션 둘) · 행 하나(비밀 글) · 기본 뷰 '표'. */
async function world(): Promise<World> {
  const fx = await makeFixture()
  assert.ok((await setAiEnabled(fx.owner.ctx, true)).ok)
  const created = await createDatabase(fx.owner.ctx, { name: '업무', privateTop: true })
  assert.ok(created.ok, JSON.stringify(created))
  const db = created.value
  const status = await addProperty(fx.owner.ctx, db.dataSourceId, { name: '상태', type: 'select' })
  assert.ok(status.ok, JSON.stringify(status))
  const statusId = status.value.properties.find((p) => p.name === '상태')!.id
  for (const name of ['할 일', '완료']) assert.ok((await addSelectOption(fx.owner.ctx, db.dataSourceId, statusId, { name })).ok)
  const titleId = (await query<{ id: string }>(`SELECT id FROM property WHERE data_source_id = $1 AND type = 'title'`, [db.dataSourceId]))[0]!.id
  const row = await createRow(fx.owner.ctx, db.dataSourceId, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(SECRET_ROW_TEXT)] } }] })
  assert.ok(row.ok, JSON.stringify(row))
  return { ws: fx.workspaceId, owner: fx.owner, now: await freshAiDay(), db, statusId }
}

const opts = (w: World, extra: Record<string, unknown> = {}) => ({ config, now: () => w.now, ...extra })
const extend = (w: World, prompt = '우선순위와 시작일을 더해 줘', ctx: SessionContext = w.owner.ctx, databaseId: unknown = w.db.id) =>
  proposeExtend(ctx, { databaseId, prompt }, opts(w))
const usageOf = (ws: string) => query<{ status: string; feature: string }>(`SELECT status, feature FROM ai_usage WHERE workspace_id = $1 ORDER BY created_at, id`, [ws])
const runsOf = async (ws: string): Promise<number> => Number((await query<{ n: string }>(`SELECT count(*) AS n FROM ai_build_run WHERE workspace_id = $1`, [ws]))[0]!.n)
const runRow = async (id: string) => (await query<{ status: string; kind: string; target_id: string | null; database_id: string | null }>(`SELECT status, kind, target_id, database_id FROM ai_build_run WHERE id = $1`, [id]))[0]!

function proposed(r: Awaited<ReturnType<typeof proposeExtend>>): ExtendRun {
  assert.ok(r.ok, JSON.stringify(r))
  return r.run
}

async function propsOf(ctx: SessionContext, w: World) {
  const got = await getSchema(ctx, w.db.dataSourceId)
  assert.ok(got.ok, JSON.stringify(got))
  return got.value.properties
}

async function viewsOf(w: World) {
  return query<{ id: string; name: string; type: string; group_by: unknown; configuration: Record<string, { date_property_id?: string }> }>(
    `SELECT id, name, type, group_by, configuration FROM view WHERE database_id = $1 AND owner_kind = 'database_view' ORDER BY order_idx, id`,
    [w.db.id],
  )
}

/** 이 표의 행 수 — 행은 이 표의 제목 속성에 값을 가진 페이지다. */
const rowsOf = async (w: World): Promise<number> =>
  Number((await query<{ n: string }>(`SELECT count(DISTINCT v.page_id) AS n FROM page_property_value v JOIN property p ON p.id = v.property_id WHERE p.data_source_id = $1`, [w.db.dataSourceId]))[0]!.n)

/** 구조의 지문 — 있는 것이 바뀌었는지 본다(id · 이름 · 타입 · 옵션 수 · 뷰). */
async function snapshot(ctx: SessionContext, w: World) {
  const props = await propsOf(ctx, w)
  return {
    props: props.map((p) => ({ id: p.id, name: p.name, type: p.type, options: (p.options ?? []).map((o) => o.name) })),
    views: (await viewsOf(w)).map((v) => ({ id: v.id, name: v.name, type: v.type })),
  }
}

type HttpBody = {
  error: string
  dropped: unknown[]
  run: { id: string; kind: string; targetId: string; spec: unknown }
  created: boolean
  databaseId: string
  added: { properties: unknown[]; views: unknown[] }
}

describe('AI 로 기존 데이터베이스에 더하기 (BA-3)', () => {
  test('① 제안 — run extend · target_id · 응답 하나(build) · 바꾸지 않는다 · 있는 이름은 dropped · 구조만 보낸다(행 내용 없음)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const before = await snapshot(w.owner.ctx, w)
    const sentBefore = fake.requests.length
    const run = proposed(await extend(w))
    assert.equal(fake.requests.length, sentBefore + 1, '공급자는 한 번')
    assert.equal(run.kind, 'extend')
    assert.equal(run.status, 'proposed')
    assert.equal(run.targetId, w.db.id)
    assert.equal(run.databaseId, null)
    assert.deepEqual(run.spec.properties.map((p) => [p.name, p.type]), [[FAKE_AI_EXTEND_NEW.select, 'select'], [FAKE_AI_EXTEND_NEW.date, 'date']])
    assert.deepEqual(run.spec.views.map((v) => [v.name, v.type, v.dateProperty]), [[FAKE_AI_EXTEND_NEW.view, 'calendar', FAKE_AI_EXTEND_NEW.date]])
    assert.deepEqual(run.dropped.map((d) => [d.name, d.reason]), [['상태', 'exists']], '있는 이름은 빼고 까닭을 싣는다')
    assert.deepEqual(await snapshot(w.owner.ctx, w), before, '제안은 아무것도 바꾸지 않는다')
    assert.deepEqual(await usageOf(w.ws), [{ status: 'completed', feature: 'build' }])
    assert.deepEqual(await readBuildRun(w.owner.ctx, run.id), run)
    assert.deepEqual(await runRow(run.id), { status: 'proposed', kind: 'extend', target_id: w.db.id, database_id: null })

    const sent = JSON.stringify(fake.requests.at(-1)!.body.messages)
    assert.match(sent, /You extend an existing database/)
    assert.ok(sent.includes('상태') && sent.includes('할 일') && sent.includes('완료'), '구조(이름 · 타입 · 옵션 이름)는 간다')
    assert.ok(sent.includes('우선순위와 시작일을 더해 줘'))
    assert.ok(!sent.includes(SECRET_ROW_TEXT) && !sent.includes('QWERTY'), '행 내용은 가지 않는다')
  })

  test('① 나만 보는 뷰의 이름은 모델에 가지 않고, 같은 이름의 새 뷰를 막지도 않는다(OV-1)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const mate = await joinAs(w.owner.ctx.workspaceId, await createUser('동료'), 'member')
    assert.ok((await grantAccess(w.owner.ctx, w.db.id, { type: 'user', id: mate.userId }, 'view')).ok)
    for (const name of ['동료만 아는 뷰', FAKE_AI_EXTEND_NEW.view]) assert.ok((await createView(mate.ctx, w.db.id, { name, personal: true })).ok)
    assert.ok((await createView(w.owner.ctx, w.db.id, { name: '소유자만 아는 뷰', personal: true })).ok)
    assert.ok((await createView(w.owner.ctx, w.db.id, { name: '모두의 뷰' })).ok)

    const run = proposed(await extend(w))
    const sent = JSON.stringify(fake.requests.at(-1)!.body.messages)
    assert.ok(sent.includes('모두의 뷰'), '공유 뷰의 이름은 간다')
    assert.ok(!sent.includes('만 아는 뷰'), '개인 뷰의 이름은 남의 것도 내 것도 가지 않는다')
    assert.deepEqual(run.spec.views.map((v) => v.name), [FAKE_AI_EXTEND_NEW.view], '"이미 있다"고 빼면 남의 개인 뷰가 있다는 것을 알린다')
    assert.deepEqual(run.dropped.map((d) => d.name), ['상태'])
  })

  test('② 게이트가 먼저 — 보기만 · 내용 편집만 · 못 보는 사람 · 남의 워크스페이스 · 없는 것 · 휴지통은 예약 없이 거부(공급자 요청 0)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const viewer = await joinAs(asWorkspaceId(w.ws), await createUser('보는 사람'), 'member')
    const editor = await joinAs(asWorkspaceId(w.ws), await createUser('내용 편집'), 'member')
    const stranger = await joinAs(asWorkspaceId(w.ws), await createUser('권한 없음'), 'member')
    assert.ok((await grantAccess(w.owner.ctx, w.db.id, { type: 'user', id: viewer.userId }, 'view')).ok)
    assert.ok((await grantAccess(w.owner.ctx, w.db.id, { type: 'user', id: editor.userId }, 'edit_content')).ok)

    const sent = fake.requests.length
    assert.deepEqual(await extend(w, '더해 줘', viewer.ctx), { ok: false, error: 'forbidden' }, '보기만')
    assert.deepEqual(await extend(w, '더해 줘', editor.ctx), { ok: false, error: 'forbidden' }, '내용 편집만(구조는 못 고친다)')
    assert.deepEqual(await extend(w, '더해 줘', stranger.ctx), { ok: false, error: 'not_found' }, '못 보는 사람 — 있는지 알리지 않는다')
    const elsewhere = await world()
    assert.deepEqual(await extend(w, '더해 줘', elsewhere.owner.ctx), { ok: false, error: 'not_found' }, '남의 워크스페이스의 사람')
    assert.deepEqual(await extend(w, '더해 줘', w.owner.ctx, elsewhere.db.id), { ok: false, error: 'not_found' }, '남의 워크스페이스의 데이터베이스')
    assert.deepEqual(await extend(w, '더해 줘', w.owner.ctx, randomUUID()), { ok: false, error: 'not_found' })
    assert.deepEqual(await extend(w, '더해 줘', w.owner.ctx, 'nope'), { ok: false, error: 'not_found' })
    assert.deepEqual(await extend(w, '더해 줘', w.owner.ctx, 7), { ok: false, error: 'invalid_input' })
    assert.equal(fake.requests.length, sent, '공급자를 부르지 않았다')
    assert.deepEqual(await usageOf(w.ws), [], '예약도 없다')
    assert.equal(await runsOf(w.ws), 0)

    // 휴지통에 든 데이터베이스는 없는 것과 같다
    await trashPage(w.owner.ctx, asBlockId(w.db.id))
    assert.deepEqual(await extend(w), { ok: false, error: 'not_found' })
    assert.equal(fake.requests.length, sent)
    assert.deepEqual(await usageOf(w.ws), [])
  })

  test('② 한도 0 · 꺼짐 · 게스트 · 토큰 · 위임은 공급자를 부르지 않고 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const sent = fake.requests.length
    const capped = await proposeExtend(w.owner.ctx, { databaseId: w.db.id, prompt: '더해 줘' }, { config: { ...config, dailyCap: 0 }, now: () => w.now })
    assert.ok(!capped.ok && capped.error === 'ai_limit_reached')
    assert.deepEqual(await extend(w, '   '), { ok: false, error: 'invalid_input' })
    assert.deepEqual(await extend(w, '가'.repeat(2001)), { ok: false, error: 'input_too_long' })
    assert.deepEqual(await proposeExtend(w.owner.ctx, { databaseId: w.db.id, prompt: 'x' }, { config: null, now: () => w.now }), { ok: false, error: 'ai_unavailable' })

    const guest = await joinAs(asWorkspaceId(w.ws), await createUser('손님'), 'guest')
    const token = { ...w.owner.ctx, apiToken: { tokenId: randomUUID(), capabilities: [] } } as unknown as SessionContext
    const delegated = { ...w.owner.ctx, delegation: { automationId: randomUUID(), kind: 'ai_autofill' } } as unknown as SessionContext
    for (const ctx of [guest.ctx, token, delegated]) assert.deepEqual(await extend(w, '더해 줘', ctx), { ok: false, error: 'forbidden' })

    assert.ok((await setAiEnabled(w.owner.ctx, false)).ok)
    assert.deepEqual(await extend(w), { ok: false, error: 'ai_disabled' })
    assert.equal(fake.requests.length, sent)
    assert.deepEqual(await usageOf(w.ws), [])
  })

  test('③ 적용 — 새 프로퍼티 · 뷰만 늘고 있는 프로퍼티 · 옵션 · 뷰는 그대로 · 같은 이름을 다른 타입으로 보내도 바뀌지 않는다 · AI 를 다시 부르지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const run = proposed(await extend(w))
    const before = await snapshot(w.owner.ctx, w)
    const rowsBefore = await rowsOf(w)
    const sent = fake.requests.length

    const applied = await applyExtend(w.owner.ctx, { runId: run.id })
    assert.ok(applied.ok, JSON.stringify(applied))
    assert.equal(applied.value.created, true)
    assert.equal(applied.value.databaseId, w.db.id)
    assert.deepEqual(applied.value.added.properties.map((p) => p.name), [FAKE_AI_EXTEND_NEW.select, FAKE_AI_EXTEND_NEW.date])
    assert.deepEqual(applied.value.added.views.map((v) => v.name), [FAKE_AI_EXTEND_NEW.view])
    assert.equal(fake.requests.length, sent, 'AI 를 다시 부르지 않는다')
    assert.deepEqual(await usageOf(w.ws), [{ status: 'completed', feature: 'build' }], '적용은 응답을 쓰지 않는다')

    const after = await snapshot(w.owner.ctx, w)
    assert.deepEqual(after.props.slice(0, before.props.length), before.props, '있는 프로퍼티(id · 이름 · 타입 · 옵션)는 그대로 — 새것은 뒤에 붙는다')
    assert.deepEqual(after.props.slice(before.props.length).map((p) => [p.name, p.type]), [[FAKE_AI_EXTEND_NEW.select, 'select'], [FAKE_AI_EXTEND_NEW.date, 'date']])
    assert.deepEqual(after.props.find((p) => p.name === FAKE_AI_EXTEND_NEW.select)!.options, ['높음', '보통', '낮음'])
    const status = after.props.find((p) => p.name === '상태')!
    assert.deepEqual([status.id, status.type, status.options], [w.statusId, 'select', ['할 일', '완료']], '같은 이름을 checkbox 로 보냈어도 있는 것은 그대로')
    assert.deepEqual(after.views.slice(0, before.views.length), before.views, '있는 뷰는 그대로')
    assert.equal(after.views.length, before.views.length + 1)

    const calendar = (await viewsOf(w)).find((v) => v.name === FAKE_AI_EXTEND_NEW.view)!
    assert.equal(calendar.type, 'calendar')
    const dateId = after.props.find((p) => p.name === FAKE_AI_EXTEND_NEW.date)!.id
    assert.equal(calendar.configuration.calendar?.date_property_id, dateId, '캘린더는 새 날짜 속성을 쓴다')

    assert.deepEqual(await runRow(run.id), { status: 'applied', kind: 'extend', target_id: w.db.id, database_id: w.db.id })
    assert.equal(await rowsOf(w), rowsBefore, '행은 그대로')
    assert.equal(rowsBefore, 1)
  })

  test('③ 화면이 고쳐 보낸 구조도 다시 정규화한다 — 있는 이름(다른 타입) · 수식 · 이름 · 아이콘이 든 만들기의 꼴은 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const run = proposed(await extend(w))
    const before = await snapshot(w.owner.ctx, w)

    assert.deepEqual(await applyExtend(w.owner.ctx, { runId: run.id, spec: { ...run.spec, name: '엉뚱' } }), { ok: false, reason: 'invalid_input' })
    assert.deepEqual(await applyExtend(w.owner.ctx, { runId: run.id, spec: 'x' }), { ok: false, reason: 'invalid_input' })
    assert.deepEqual(await snapshot(w.owner.ctx, w), before)

    const sneaky = {
      properties: [
        { name: '상태', type: 'checkbox' },
        { name: '이름', type: 'title' },
        { name: '점수', type: 'formula' },
        { name: '메모', type: 'rich_text' },
      ],
      views: [{ name: '보드', type: 'board', groupBy: '상태' }],
    }
    const applied = await applyExtend(w.owner.ctx, { runId: run.id, spec: sneaky })
    assert.ok(applied.ok, JSON.stringify(applied))
    assert.deepEqual(applied.value.added.properties, [{ name: '메모', type: 'rich_text' }])
    assert.deepEqual(applied.value.dropped.map((d) => [d.name, d.reason]), [['상태', 'exists'], ['이름', 'title_exists'], ['점수', 'executable']])
    const after = await snapshot(w.owner.ctx, w)
    assert.deepEqual(after.props.slice(0, before.props.length), before.props)
    assert.equal(after.props.length, before.props.length + 1)
    const board = (await viewsOf(w)).find((v) => v.type === 'board')!
    assert.deepEqual(board.group_by, { property_id: w.statusId }, '보드의 그룹은 있는 선택 속성이다')
  })

  test('④ 제안 뒤 누가 같은 이름을 더하면 적용 때 빠진다(지금 구조로 다시 정규화) — 그 사람의 속성은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const run = proposed(await extend(w))
    const mine = await addProperty(w.owner.ctx, w.db.dataSourceId, { name: FAKE_AI_EXTEND_NEW.select, type: 'rich_text' })
    assert.ok(mine.ok, JSON.stringify(mine))
    const mineId = mine.value.properties.find((p) => p.name === '우선순위')!.id

    const applied = await applyExtend(w.owner.ctx, { runId: run.id })
    assert.ok(applied.ok, JSON.stringify(applied))
    assert.deepEqual(applied.value.added.properties.map((p) => p.name), [FAKE_AI_EXTEND_NEW.date], '겹친 이름은 빠진다')
    assert.ok(applied.value.dropped.some((d) => d.name === '우선순위' && d.reason === 'exists'))
    const props = await propsOf(w.owner.ctx, w)
    const same = props.filter((p) => p.name === '우선순위')
    assert.equal(same.length, 1)
    assert.deepEqual([same[0]!.id, same[0]!.type], [mineId, 'rich_text'], '그 사람이 더한 것은 그대로')
  })

  test('④ 적용 전에 권한을 잃으면 거부 — 아무것도 늘지 않는다 · run 은 제안인 채', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const mate = await joinAs(asWorkspaceId(w.ws), await createUser('동료'), 'member')
    assert.ok((await grantAccess(w.owner.ctx, w.db.id, { type: 'user', id: mate.userId }, 'edit')).ok)
    const run = proposed(await extend(w, '더해 줘', mate.ctx))
    const before = await snapshot(w.owner.ctx, w)

    // 구조를 못 고치게 낮춘다 → 거부
    assert.ok((await grantAccess(w.owner.ctx, w.db.id, { type: 'user', id: mate.userId }, 'edit_content')).ok)
    assert.deepEqual(await applyExtend(mate.ctx, { runId: run.id }), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await snapshot(w.owner.ctx, w), before)
    assert.equal((await runRow(run.id)).status, 'proposed')

    // 아예 잃는다 → 없는 것과 같다
    assert.ok((await revokeAccess(w.owner.ctx, w.db.id, { type: 'user', id: mate.userId })).ok)
    assert.deepEqual(await applyExtend(mate.ctx, { runId: run.id }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await snapshot(w.owner.ctx, w), before)
    assert.equal((await runRow(run.id)).status, 'proposed')

    // 돌려받으면 적용된다
    assert.ok((await grantAccess(w.owner.ctx, w.db.id, { type: 'user', id: mate.userId }, 'edit')).ok)
    const applied = await applyExtend(mate.ctx, { runId: run.id })
    assert.ok(applied.ok, JSON.stringify(applied))
  })

  test('⑤ 멱등 — 두 번 · 동시에 눌러도 한 번(속성 · 뷰가 둘이 되지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const run = proposed(await extend(w))
    const first = await applyExtend(w.owner.ctx, { runId: run.id })
    assert.ok(first.ok && first.value.created)
    const again = await applyExtend(w.owner.ctx, { runId: run.id })
    assert.ok(again.ok && !again.value.created)
    assert.deepEqual(again.value.added, first.value.added)
    assert.equal((await propsOf(w.owner.ctx, w)).filter((p) => p.name === FAKE_AI_EXTEND_NEW.date).length, 1)

    const run2 = proposed(await extend(w, '또 더해 줘'))
    const [a, b] = await Promise.all([applyExtend(w.owner.ctx, { runId: run2.id }), applyExtend(w.owner.ctx, { runId: run2.id })])
    assert.ok(a.ok && b.ok, JSON.stringify([a, b]))
    assert.equal([a, b].filter((r) => r.ok && r.value.created).length, 1, '하나만 더했다')
    const names = (await propsOf(w.owner.ctx, w)).map((p) => p.name)
    assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length, '같은 이름이 둘이 되지 않았다')
  })

  test('⑤ 만들기와 더하기를 섞으면 invalid_input · 버리기는 둘 다 · 버린 것은 적용 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const ext = proposed(await extend(w))
    const made = await proposeBuild(w.owner.ctx, { prompt: '프로젝트 관리' }, opts(w))
    assert.ok(made.ok)
    const before = await snapshot(w.owner.ctx, w)

    assert.deepEqual(await applyBuild(w.owner.ctx, { runId: ext.id }), { ok: false, reason: 'invalid_input' }, '더하기 run 을 만들기로')
    assert.deepEqual(await applyExtend(w.owner.ctx, { runId: made.run.id }), { ok: false, reason: 'invalid_input' }, '만들기 run 을 더하기로')
    assert.deepEqual(await applyBuild(w.owner.ctx, { runId: made.run.id, spec: { properties: [], views: [] } }), { ok: false, reason: 'invalid_input' }, '만들기 run 에 더하기의 꼴(이름 없음)')
    assert.deepEqual(await snapshot(w.owner.ctx, w), before)
    assert.equal((await runRow(ext.id)).status, 'proposed')
    assert.equal((await runRow(made.run.id)).status, 'proposed')
    assert.equal(Number((await query<{ n: string }>(`SELECT count(*) AS n FROM block WHERE workspace_id = $1 AND type = 'database'`, [w.ws]))[0]!.n), 1, '새 데이터베이스는 없다')

    assert.deepEqual(await discardBuild(w.owner.ctx, { runId: ext.id }), { ok: true })
    assert.deepEqual(await discardBuild(w.owner.ctx, { runId: ext.id }), { ok: true }, '두 번 버려도 같다')
    assert.equal((await runRow(ext.id)).status, 'discarded')
    assert.deepEqual(await applyExtend(w.owner.ctx, { runId: ext.id }), { ok: false, reason: 'discarded' })
    assert.deepEqual(await snapshot(w.owner.ctx, w), before)

    const other = await joinAs(asWorkspaceId(w.ws), await createUser('남'), 'member')
    const mine = proposed(await extend(w, '또'))
    assert.deepEqual(await applyExtend(other.ctx, { runId: mine.id }), { ok: false, reason: 'not_found' }, '남의 run')
    assert.deepEqual(await discardBuild(other.ctx, { runId: mine.id }), { ok: false, reason: 'not_found' })
    assert.deepEqual(await applyExtend(w.owner.ctx, { runId: 'nope' }), { ok: false, reason: 'not_found' })
  })

  test('⑤ 데이터베이스를 영구 삭제하면 그 run 도 사라진다(CASCADE) — 만들기 run 은 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const proposedRun = proposed(await extend(w))
    const appliedRun = proposed(await extend(w, '둘째'))
    assert.ok((await applyExtend(w.owner.ctx, { runId: appliedRun.id })).ok)
    const made = await proposeBuild(w.owner.ctx, { prompt: '프로젝트 관리' }, opts(w))
    assert.ok(made.ok)
    assert.equal(await runsOf(w.ws), 3)

    await query(`DELETE FROM block WHERE id = $1`, [w.db.id])
    assert.equal(await readBuildRun(w.owner.ctx, proposedRun.id), null)
    assert.equal(await readBuildRun(w.owner.ctx, appliedRun.id), null)
    assert.equal(await runsOf(w.ws), 1, '대상이 없는 더하기는 남지 않는다')
    assert.ok(await readBuildRun(w.owner.ctx, made.run.id), '만들기 기록은 그대로')
  })

  test('⑥ 더할 것이 없으면 nothing_to_add(예약 failed · run 없음 · dropped) · 깨진 글은 unparseable', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const nothing = await extend(w, '[nothing] 있는 것뿐')
    assert.ok(!nothing.ok && nothing.error === 'nothing_to_add')
    assert.deepEqual(nothing.dropped.map((d) => [d.name, d.reason]), [['상태', 'exists']])
    const bad = await extend(w, '[bad] 아무거나')
    assert.deepEqual(bad, { ok: false, error: 'unparseable' })
    assert.deepEqual((await usageOf(w.ws)).map((u) => `${u.feature}:${u.status}`), ['build:failed', 'build:failed'], '셈에서 빠진다')
    assert.equal(await runsOf(w.ws), 0)
  })

  test('⑥ HTTP — 제안 200 · 거부 403 · 못 보면 404 · 더할 것 없음 422 · 적용 201/200 · 버리기', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const signal = new AbortController().signal
    const post = async (res: Promise<Response>) => {
      const r = await res
      return { status: r.status, body: (await r.json()) as HttpBody }
    }
    const ok = await post(buildExtendProposeResponse(w.owner.ctx, { databaseId: w.db.id, prompt: '더해 줘' }, signal, opts(w)))
    assert.equal(ok.status, 200)
    assert.equal(ok.body.run.kind, 'extend')
    assert.equal(ok.body.run.targetId, w.db.id)
    const runId = ok.body.run.id as string

    const viewer = await joinAs(asWorkspaceId(w.ws), await createUser('보는 사람'), 'member')
    assert.ok((await grantAccess(w.owner.ctx, w.db.id, { type: 'user', id: viewer.userId }, 'view')).ok)
    const sent = fake.requests.length
    const denied = await post(buildExtendProposeResponse(viewer.ctx, { databaseId: w.db.id, prompt: '더해 줘' }, signal, opts(w)))
    assert.deepEqual([denied.status, denied.body.error], [403, 'forbidden'])
    const missing = await post(buildExtendProposeResponse(w.owner.ctx, { databaseId: randomUUID(), prompt: '더해 줘' }, signal, opts(w)))
    assert.deepEqual([missing.status, missing.body.error], [404, 'not_found'])
    const invalid = await post(buildExtendProposeResponse(w.owner.ctx, { prompt: '더해 줘' }, signal, opts(w)))
    assert.deepEqual([invalid.status, invalid.body.error], [400, 'invalid_input'])
    assert.equal(fake.requests.length, sent)
    const empty = await post(buildExtendProposeResponse(w.owner.ctx, { databaseId: w.db.id, prompt: '[nothing]' }, signal, opts(w)))
    assert.deepEqual([empty.status, empty.body.error, empty.body.dropped.length], [422, 'nothing_to_add', 1])

    const applied = await post(buildApplyResponse(w.owner.ctx, runId, { spec: ok.body.run.spec }))
    assert.equal(applied.status, 201)
    assert.deepEqual([applied.body.created, applied.body.databaseId, applied.body.added.properties.length, applied.body.added.views.length], [true, w.db.id, 2, 1])
    const again = await post(buildApplyResponse(w.owner.ctx, runId, {}))
    assert.deepEqual([again.status, again.body.created], [200, false])
    const late = await post(buildDiscardResponse(w.owner.ctx, runId))
    assert.deepEqual([late.status, late.body.error], [409, 'already_applied'])

    const second = await post(buildExtendProposeResponse(w.owner.ctx, { databaseId: w.db.id, prompt: '또' }, signal, opts(w)))
    const gone = await post(buildDiscardResponse(w.owner.ctx, second.body.run.id))
    assert.equal(gone.status, 200)
    const dead = await post(buildApplyResponse(w.owner.ctx, second.body.run.id, {}))
    assert.deepEqual([dead.status, dead.body.error], [409, 'discarded'])
    const mixed = await post(buildApplyResponse(w.owner.ctx, runId, { spec: { name: '엉뚱', properties: [], views: [] } }))
    assert.equal(mixed.status, 200, '이미 적용한 것은 본문과 상관없이 그대로(멱등)')
  })
})

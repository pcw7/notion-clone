/**
 * 나만 보는 뷰 — 서버 (OV-1 · F-04-01 · F-04-17, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.6 `view.owner_user_id` [보강 OV-1]
 * 개인 필터 · 정렬(공유 뷰 위에 얹는 층)의 시험은 `personal-view.db.test.ts` 다 — 이 파일은 뷰 자체가 한 사람의 것인 경우다.
 *
 * 검사하는 것:
 *   ① ★ 새지 않기 표 — 뷰 id 를 받는 모든 함수가 남(소유자 포함)에게 "없음"이다. 함수마다 주인의 양성 대조가 있다
 *        · 완전성 — `views/[viewId]/**` 의 라우트와 `src/lib` 의 "뷰 id 를 받는 함수"가 모두 표에 있다(새것이 생기면 떨어진다)
 *   ② 탭 목록 · 화면 묶음 · 행의 첫 뷰 — 공유가 먼저, 남의 것은 없다
 *   ③ 보기만 하는 사람 — 자기 개인 뷰는 고치고, 속성 · 옵션 · 행 · 공유 뷰는 여전히 못 고친다 · 잠긴 데이터베이스 · 연결된 원본
 *   ④ 상한 20 — 동시 요청에도   ⑤ 복제   ⑥ 내놓기   ⑦ 마지막 공유 뷰 · 무리를 넘는 옮기기
 *   ⑧ 공개 화면 · 공개 파일 · 데이터베이스 복제 · 내보내기에 없다
 *   ⑨ 실시간 — 주인의 구독에만 · 변경 기록에 쓰지 않는다 · 델타 · 지운 속성의 정리와 알림
 *   ⑩ 내보낸 멤버 · 계정 삭제   ⑪ 개인 뷰를 만드는 트랜잭션이 공유 탭의 명령을 세우지 않는다
 *
 * ⚠ skip 은 테스트마다 `t.skip` 으로 건다(`describe` 의 skip 옵션은 등록 시점에 평가된다 — HANDOFF §5).
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { inspect } from 'node:util'

import { probeDatabase, makeFixture, createUser, joinAs, type Actor, type Fixture } from '../testing/db-fixtures.ts'
import { deleteAccount } from '../auth/account-deletion.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import { withCommandTransaction, withReadTransaction } from '../db/tx.ts'
import { prepareExport } from '../export/download.ts'
import { exportViewCsv } from '../export/view-csv.ts'
import { uploadFile } from '../file/file.ts'
import { setFileStorage } from '../file/storage.ts'
import { runQueryDataSource } from '../mcp/query-tool.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setDatabaseLock } from '../permissions/lock.ts'
import { resolvePublicPageIn } from '../publish/public-access.ts'
import { NO_UNLOCK } from '../publish/public-unlock.ts'
import { readPublicTableIn } from '../publish/public-database.ts'
import { readPublicBlockFile } from '../testing/public-page.ts'
import { publishPage } from '../publish/public-link.ts'
import { removeMember } from '../workspace/member.ts'
import { queryCalendar, queryTimeline, queryUndatedRows } from './calendar-query.ts'
import { currentChangeCursor, currentChangeHorizon } from './change-log.ts'
import { addDashboardWidget, readDashboard, removeDashboardWidget, updateDashboardLayout } from './dashboard.ts'
import { attachLinkedDataSource } from './data-source.ts'
import { createDatabase } from './database.ts'
import { duplicateDatabase } from './duplicate-database.ts'
import type { FilterNode } from './filter.ts'
import { createFormView, readForm, setFormQuestions, updateFormSettings } from './form.ts'
import { queryGroupPlaces, queryGroupRows, queryGroups } from './group.ts'
import { moveRow, moveRows } from './group-move.ts'
import { queryGroupCalculations, queryGroupColumnCalculations, queryGroupSummary } from './group-calculations.ts'
import { queryMapPins } from './map-query.ts'
import { addProperty, deleteProperty } from './property.ts'
import { addSelectOption } from './property-options.ts'
import { getSchema } from './property-schema.ts'
import { queryRows } from './query.ts'
import { readRowDelta } from './row-delta.ts'
import { readRowColors } from './row-colors.ts'
import { closeRowFeed, subscribeRows, type RowFeedListener } from './row-feed.ts'
import { rowStandsInView } from './row-in-view.ts'
import { moveViewRow, moveViewRows } from './row-order.ts'
import { readRowPage } from './row-page.ts'
import { createRow, updateCells } from './row.ts'
import { readScreenBundle } from './screen-bundle.ts'
import { createTemplate } from './template.ts'
import { MAX_PERSONAL_VIEWS } from './view-owner.ts'
import { createView, createViewIn, updateView, type CreateViewType } from './view.ts'
import { ackViewNotices, listViewNotices } from './view-notices.ts'
import { deleteView, duplicateView, moveView, shareView } from './view-tabs.ts'
import { getView, listViews } from './view-read.ts'
import { moveViewColumn, setViewColumn } from './view-column-settings.ts'
import { publishPersonalView, resetPersonalView, setPersonalView } from './view-personal.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'

let skipReason = ''
let fx: Fixture
/** 보기만 하는 사람 — 시험의 개인 뷰는 대부분 이 사람의 것이다. */
let mia: Actor
/** 구조를 고칠 수 있는 사람(`edit`). */
let ned: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
  mia = await joinAs(fx.workspaceId, await createUser('미아'), 'member')
  ned = await joinAs(fx.workspaceId, await createUser('네드'), 'member')
})

after(async () => {
  await closeRowFeed()
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

type Result<T> = { ok: true; value: T } | { ok: false; reason: string }
const unwrap = <T>(r: Result<T>): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? JSON.stringify(r) : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}
/** 거부의 까닭 — 성공했으면 `ok`. */
const reasonOf = (r: { readonly ok: boolean; readonly reason?: string }): string => (r.ok ? 'ok' : (r.reason ?? '?'))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const greater = (property_id: string, value: number): FilterNode => ({ property_id, operator: 'greater_than', value })
const less = (property_id: string, value: number): FilterNode => ({ property_id, operator: 'less_than', value })

let seq = 0

/**
 * 소유자의 개인 최상위에 만든 표 — 미아는 `view` · 네드는 `edit` 만 받는다. 속성: 점수 · 상태(할 일 · 끝) · 날짜 · 장소. 행: A(10 · 할 일) ·
 * B(20 · 할 일) · C(30 · 끝) · 감춘 행(40 · 할 일 — 소유자만 본다).
 */
async function world() {
  const owner = fx.owner
  const made = unwrap(await createDatabase(owner.ctx, { name: `개인 뷰 ${(seq += 1)}`, privateTop: true }))
  const ds = made.dataSourceId
  const add = async (name: string, type: 'number' | 'select' | 'date' | 'place') =>
    unwrap(await addProperty(owner.ctx, ds, { name, type })).properties.find((p) => p.name === name)!.id
  const score = await add('점수', 'number')
  const status = await add('상태', 'select')
  const day = await add('날짜', 'date')
  const spot = await add('장소', 'place')
  const todo = unwrap(await addSelectOption(owner.ctx, ds, status, { name: '할 일' })).option.id
  const done = unwrap(await addSelectOption(owner.ctx, ds, status, { name: '끝' })).option.id
  const title = unwrap(await getSchema(owner.ctx, ds)).properties.find((p) => p.type === 'title')!.id
  const row = async (name: string, n: number, option: string) =>
    unwrap(
      await createRow(owner.ctx, ds, {
        cells: [
          { propertyId: title, value: { type: 'title', title: [textRun(name)] } },
          { propertyId: score, value: { type: 'number', number: n } },
          { propertyId: status, value: { type: 'select', select: { id: option } } },
        ],
      }),
    ).id
  const a = await row('A행', 10, todo)
  const b = await row('B행', 20, todo)
  const c = await row('C행', 30, done)
  const hidden = await row('감춘 행', 40, todo)
  // 나누기 전에 끊는다 — 끊을 때 지금까지의 부여가 복사되므로 소유자의 것만 남는다
  assert.equal((await stopInheriting(owner.ctx, hidden)).ok, true)
  assert.equal((await grantAccess(owner.ctx, made.id, { type: 'user', id: mia.userId }, 'view')).ok, true)
  assert.equal((await grantAccess(owner.ctx, made.id, { type: 'user', id: ned.userId }, 'edit')).ok, true)
  const seenByMia = unwrap(await queryRows(mia.ctx, ds, {})).rows.map((r) => r.id)
  assert.deepEqual(new Set(seenByMia), new Set([a, b, c]), '준비 — 감춘 행은 미아에게 없다')
  return { dbId: made.id, ds, shared: made.defaultViewId, title, score, status, day, spot, todo, done, a, b, c, hidden }
}
type World = Awaited<ReturnType<typeof world>>

const makePersonal = async (actor: Actor, w: World, type: CreateViewType = 'table', name = '내 뷰') =>
  unwrap(await createView(actor.ctx, w.dbId, { type, name, personal: true })).id

const tabIds = async (actor: Actor, w: World) => unwrap(await listViews(actor.ctx, w.dbId)).map((v) => v.id)

/** 그 뷰의 모든 것 — 남의 시도 뒤에 그대로인지 견준다. */
async function rawView(viewId: string): Promise<unknown> {
  const rows = await query<{ v: unknown; cols: unknown; pos: unknown; seen: unknown }>(
    `SELECT to_jsonb(v) AS v,
            (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.property_id) FROM view_property p WHERE p.view_id = v.id) AS cols,
            (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.row_id) FROM row_position r WHERE r.view_id = v.id) AS pos,
            (SELECT count(*)::int FROM view_filter_notice_seen s JOIN view_filter_notice n ON n.id = s.notice_id WHERE n.view_id = v.id) AS seen
       FROM view v WHERE v.id = $1`,
    [viewId],
  )
  return rows[0] ?? null
}

/** 손 순서의 자리 — 차례대로 행 id. */
const placesOf = async (viewId: string): Promise<string[]> =>
  (await query<{ row_id: string }>(`SELECT row_id FROM row_position WHERE view_id = $1 ORDER BY group_key, order_idx, row_id`, [viewId])).map((r) => r.row_id)

// ── ① 새지 않기 표 ───────────────────────────────────────────────────

type Probe = {
  /** 함수 이름 — 완전성 검사가 이 이름으로 찾는다. */
  readonly name: string
  /** 그 함수가 뜻을 갖는 뷰 종류(기본 표). */
  readonly type?: CreateViewType
  readonly call: (actor: Actor, viewId: string, w: World) => Promise<unknown>
  /** 그 답이 "없음"인가. 기본은 `not_found`. */
  readonly gone?: (answer: unknown) => boolean
  /** 개인 뷰가 될 수 없는 것(폼 · 대시보드)만 받는 함수 — 주인에게도 없다(양성 대조가 없다). */
  readonly never?: true
}

const notFound = (answer: unknown): boolean => {
  const r = answer as { ok?: boolean; reason?: string }
  return r.ok === false && r.reason === 'not_found'
}
const MONTH = { from: '2026-12-01', to: '2026-12-31' }

const PROBES: readonly Probe[] = [
  { name: 'getView', call: (x, id) => getView(x.ctx, id) },
  { name: 'updateView', call: (x, id) => updateView(x.ctx, id, { name: '남이 바꾼 이름' }) },
  { name: 'setPersonalView', call: (x, id, w) => setPersonalView(x.ctx, id, { filter: greater(w.score, 5) }) },
  // 주인에게는 400 `personal_view` — 개인 층이 따로 없다. "없음"은 아니다
  { name: 'resetPersonalView', call: (x, id) => resetPersonalView(x.ctx, id) },
  { name: 'publishPersonalView', call: (x, id) => publishPersonalView(x.ctx, id) },
  {
    // 알림 줄은 공유 층의 것(`user_id` NULL — 뷰를 볼 수 있는 사람 모두에게)으로 심는다 — 그래야 뷰의 관문이 막는지 보인다
    name: 'listViewNotices',
    call: async (x, id, w) => {
      await query(`INSERT INTO view_filter_notice (view_id, user_id, property_id, property_name, reason, filters) VALUES ($1, NULL, $2, '점수', 'type_changed', 1)`, [id, w.score])
      const notices = await listViewNotices(x.ctx, id)
      await query(`DELETE FROM view_filter_notice WHERE view_id = $1`, [id])
      return notices
    },
    gone: (r) => (r as unknown[]).length === 0,
  },
  { name: 'ackViewNotices', call: (x, id) => ackViewNotices(x.ctx, id, []) },
  { name: 'setViewColumn', call: (x, id, w) => setViewColumn(x.ctx, id, w.score, { visible: false }) },
  { name: 'moveViewColumn', call: (x, id, w) => moveViewColumn(x.ctx, id, w.score, null) },
  { name: 'duplicateView', call: (x, id) => duplicateView(x.ctx, id, { personal: true }) },
  // 미아는 구조를 못 고쳐 `forbidden` — 있는 것을 아는 사람의 거부다
  { name: 'shareView', call: (x, id) => shareView(x.ctx, id) },
  { name: 'moveView', call: (x, id) => moveView(x.ctx, id, null) },
  { name: 'queryGroups', type: 'board', call: (x, id) => queryGroups(x.ctx, id) },
  { name: 'queryGroupRows', type: 'board', call: (x, id, w) => queryGroupRows(x.ctx, id, w.todo) },
  { name: 'queryGroupCalculations', type: 'board', call: (x, id) => queryGroupCalculations(x.ctx, id) },
  {
    name: 'queryGroupColumnCalculations',
    type: 'board',
    call: async (x, id, w) => queryGroupColumnCalculations(x.ctx, id, unwrap(await getView(fx.owner.ctx, w.shared)).columns),
  },
  { name: 'queryGroupPlaces', type: 'board', call: (x, id, w) => queryGroupPlaces(x.ctx, id, [w.a]) },
  { name: 'moveRow', type: 'board', call: (x, id, w) => moveRow(x.ctx, id, { rowId: w.a, groupKey: w.todo, beforeRowId: null }) },
  { name: 'moveRows', type: 'board', call: (x, id, w) => moveRows(x.ctx, id, { rowIds: [w.a, w.b], groupKey: w.todo, beforeRowId: null }) },
  { name: 'queryGroupSummary', type: 'chart', call: (x, id) => queryGroupSummary(x.ctx, id) },
  { name: 'queryCalendar', type: 'calendar', call: (x, id) => queryCalendar(x.ctx, id, MONTH) },
  { name: 'queryUndatedRows', type: 'calendar', call: (x, id) => queryUndatedRows(x.ctx, id) },
  { name: 'queryTimeline', type: 'timeline', call: (x, id) => queryTimeline(x.ctx, id, MONTH) },
  { name: 'queryMapPins', type: 'map', call: (x, id) => queryMapPins(x.ctx, id) },
  { name: 'readRowColors', call: (x, id, w) => readRowColors(x.ctx, id, [w.a]) },
  { name: 'readRowDelta', call: async (x, id, w) => readRowDelta(x.ctx, w.ds, id, await currentChangeCursor()) },
  { name: 'rowStandsInView', call: (x, id, w) => rowStandsInView(x.ctx, id, w.a), gone: (r) => r === null },
  { name: 'moveViewRow', call: (x, id, w) => moveViewRow(x.ctx, id, { rowId: w.a, beforeRowId: null }) },
  { name: 'moveViewRows', call: (x, id, w) => moveViewRows(x.ctx, id, { rowIds: [w.a, w.b], beforeRowId: null }) },
  { name: 'exportViewCsv', call: (x, id) => exportViewCsv(x.ctx, id) },
  { name: 'prepareExport', call: (x, id, w) => prepareExport(x.ctx, { kind: 'page', rootId: w.dbId }, { viewId: id }) },
  {
    name: 'runQueryDataSource',
    call: (x, id) => runQueryDataSource(x.ctx, { view_id: id }, new Request('http://localhost/mcp')),
    gone: (r) => (r as { isError?: boolean }).isError === true,
  },
  // 폼 · 대시보드만 받는 함수 — 개인 뷰는 그것이 될 수 없다(0208)
  { name: 'readDashboard', never: true, call: (x, id) => readDashboard(x.ctx, id) },
  { name: 'addDashboardWidget', never: true, call: (x, id, w) => addDashboardWidget(x.ctx, id, { dataSourceId: w.ds, type: 'table' }) },
  { name: 'updateDashboardLayout', never: true, call: (x, id) => updateDashboardLayout(x.ctx, id, { layout: { rows: [] }, updatedAt: '2026-01-01T00:00:00.000000Z' }) },
  { name: 'removeDashboardWidget', never: true, call: (x, id, w) => removeDashboardWidget(x.ctx, id, w.shared) },
  { name: 'readForm', never: true, call: (x, id) => readForm(x.ctx, id) },
  { name: 'updateFormSettings', never: true, call: (x, id) => updateFormSettings(x.ctx, id, { access: 'workspace' }) },
  { name: 'setFormQuestions', never: true, call: (x, id) => setFormQuestions(x.ctx, id, []) },
  // 마지막 — 주인의 양성 대조가 뷰를 지운다
  { name: 'deleteView', call: (x, id) => deleteView(x.ctx, id) },
]

/** 뷰 id 를 받지만 표에 두지 않는 함수와 까닭. */
const EXEMPT: Readonly<Record<string, string>> = {
  refreshDerivedForView: '답이 없다(void) — 부르는 쪽이 먼저 같은 뷰를 연다. 남의 뷰면 파생 값을 다시 쓰지 않을 뿐이다',
  readDashboardFilterState: '대시보드는 개인 뷰가 되지 않는다(DG-1) — 부르는 쪽(view-screen)이 먼저 readDashboard 로 같은 뷰를 연다',
}

const SRC = fileURLToPath(new URL('../../', import.meta.url))
const filesUnder = (dir: string, keep: (path: string) => boolean): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .filter(keep)

describe('① ★ 새지 않기', () => {
  test('뷰 id 를 받는 모든 함수 — 소유자 · 구조를 고치는 멤버에게 없고, 주인에게는 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    for (const probe of PROBES) {
      await t.test(probe.name, async () => {
        const gone = probe.gone ?? notFound
        const viewId = await makePersonal(mia, w, probe.type ?? 'table')
        const was = await rawView(viewId)
        assert.notEqual(was, null)
        for (const [who, actor] of [['소유자', fx.owner], ['네드', ned]] as const) {
          const answer = await probe.call(actor, viewId, w)
          assert.ok(gone(answer), `★ ${who}에게 새었다: ${inspect(answer, { depth: 3 }).slice(0, 400)}`)
        }
        assert.deepEqual(await rawView(viewId), was, '★ 남의 시도가 뷰 · 열 · 자리를 바꾸지 않았다')
        const mine = await probe.call(mia, viewId, w)
        assert.equal(gone(mine), probe.never === true, `주인의 답: ${inspect(mine, { depth: 3 }).slice(0, 400)}`)
        // 상한에 닿지 않게 치운다(표를 돌며 쌓인다)
        await query(`DELETE FROM view WHERE database_id = $1 AND owner_user_id IS NOT NULL`, [w.dbId])
      })
    }
  })

  test('완전성 — `views/[viewId]/**` 의 라우트가 뷰 id 를 넘기는 함수는 모두 표에 있다', () => {
    const names = new Set(PROBES.map((p) => p.name))
    const root = join(SRC, 'app/api/workspaces/[workspaceId]/views/[viewId]')
    const routes = filesUnder(root, (path) => path.endsWith('route.ts'))
    assert.ok(routes.length >= 16, `라우트를 찾지 못했다(${routes.length})`)
    for (const route of routes) {
      const called = [...readFileSync(route, 'utf8').matchAll(/(\w+)\(\s*session\.ctx,\s*viewId\b/g)].map((m) => m[1]!)
      assert.ok(called.length > 0, `${route} — 뷰 id 를 어떤 함수로 여는지 모른다. 표(PROBES)에 넣고 이 검사의 모양도 맞춘다`)
      assert.deepEqual(called.filter((name) => !names.has(name)), [], `${route} — 새지 않기 표(PROBES)에 없는 함수`)
    }
  })

  test('완전성 — `src/lib` 에서 세션과 뷰 id 를 받는 함수는 모두 표(또는 까닭을 적은 예외)에 있다', () => {
    const names = new Set(PROBES.map((p) => p.name))
    const found = new Set<string>()
    for (const file of filesUnder(join(SRC, 'lib'), (path) => path.endsWith('.ts') && !path.endsWith('.test.ts'))) {
      const pattern = /export (?:async )?function (\w+)\(\s*ctx: SessionContext,\s*(?:\w+: string,\s*)?(?:viewId|dashboardId): string/g
      for (const m of readFileSync(file, 'utf8').matchAll(pattern)) found.add(m[1]!)
    }
    assert.ok(found.has('getView') && found.has('readRowDelta') && found.has('readDashboard'), '찾는 모양이 맞는가')
    assert.deepEqual([...found].filter((name) => !names.has(name) && !(name in EXEMPT)), [], '새지 않기 표(PROBES)에 없는 함수')
    assert.deepEqual(Object.keys(EXEMPT).filter((name) => !found.has(name)), [], '없어진 예외')
  })
})

// ── ② 목록 · 첫 뷰 ───────────────────────────────────────────────────

describe('② 탭 목록과 첫 뷰', () => {
  test('★ 공유가 먼저 · 그 뒤에 내 것만 · 남의 개인 뷰를 주소에 적어도 첫 공유 뷰 · 행의 첫 뷰는 공유', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    // 개인 무리의 첫 키는 공유 무리의 첫 키와 같다 — 첫 공유 뷰를 지워 공유의 키가 **더 뒤**가 되게 한다(키만 보는 차례면 개인 뷰가 앞선다)
    const second = unwrap(await createView(ned.ctx, w.dbId, { name: '둘째' })).id
    const third = unwrap(await createView(ned.ctx, w.dbId, { name: '셋째' })).id
    unwrap(await deleteView(ned.ctx, w.shared))
    const mine1 = await makePersonal(mia, w, 'table', '미아 1')
    const mine2 = await makePersonal(mia, w, 'list', '미아 2')
    const neds = await makePersonal(ned, w, 'table', '네드 1')

    assert.deepEqual(await tabIds(mia, w), [second, third, mine1, mine2])
    assert.deepEqual(await tabIds(ned, w), [second, third, neds])
    assert.deepEqual(await tabIds(fx.owner, w), [second, third], '★ 소유자에게도 남의 개인 뷰는 없다')
    assert.deepEqual(unwrap(await listViews(mia.ctx, w.dbId)).map((v) => v.personal), [false, false, true, true])
    assert.equal(unwrap(await getView(mia.ctx, mine1)).personalView, true)
    assert.equal(unwrap(await getView(mia.ctx, second)).personalView, false)

    const open = async (actor: Actor, v: string | null) =>
      unwrap(await readScreenBundle(actor.ctx, w.dbId, { v, q: null, m: null, w: null }, { readTimeZone: async () => 'UTC' }))
    assert.equal((await open(mia, null)).viewId, second, '데이터베이스를 열면 첫 공유 뷰')
    assert.equal((await open(mia, mine1)).viewId, mine1, '내 개인 뷰는 주소로 연다')
    const other = await open(fx.owner, mine1)
    assert.equal(other.viewId, second, '★ 남의 개인 뷰를 적으면 없는 뷰와 같다')
    assert.deepEqual(other.views.map((v) => [v.id, v.personal]), [[second, false], [third, false]])
    assert.ok(!inspect(other, { depth: null }).includes(mine1), '★ 묶음 어디에도 그 id 가 없다')
    assert.deepEqual((await open(mia, null)).views.map((v) => v.personal), [false, false, true, true])

    assert.equal((await readRowPage(mia.ctx, w.a))?.viewId, second, '행 페이지의 첫 뷰는 공유 — 내 것이 있어도')
  })
})

// ── ③ 누가 무엇을 ────────────────────────────────────────────────────

describe('③ 보기만 하는 사람', () => {
  test('★ 개인 뷰의 이름 · 필터 · 정렬 · 열 · 탭 순서 · 손 순서를 고친다 — 행 · 속성 · 옵션 · 공유 뷰는 여전히 못 고친다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const x = mia.ctx
    const mine = await makePersonal(mia, w)
    const mine2 = await makePersonal(mia, w, 'table', '둘째')

    const saved = unwrap(await updateView(x, mine, { name: '내 표', filter: greater(w.score, 15), loadLimit: 25 }))
    assert.equal(saved.name, '내 표')
    assert.deepEqual(unwrap(await getView(x, mine)).filter, greater(w.score, 15))
    // 개인 층이 따로 없다 — 나만 보는 필터 · 정렬의 저장은 뷰 자신에 쓴다
    unwrap(await setPersonalView(x, mine, { filter: less(w.score, 25), sorts: [{ property_id: w.score, direction: 'desc' }] }))
    const own = unwrap(await getView(x, mine))
    assert.deepEqual(own.filter, less(w.score, 25))
    assert.deepEqual(own.sorts, [{ property_id: w.score, direction: 'desc' }])
    assert.equal(own.personal, null, '개인 층을 만들지 않는다')
    const layers = await query<{ n: number }>(`SELECT count(*)::int AS n FROM view_user_override WHERE view_id = $1`, [mine])
    assert.equal(layers[0]!.n, 0)
    assert.equal(reasonOf(await resetPersonalView(x, mine)), 'personal_view')
    assert.equal(reasonOf(await publishPersonalView(x, mine)), 'personal_view')

    unwrap(await setViewColumn(x, mine, w.status, { visible: false, width: 240 }))
    unwrap(await moveViewColumn(x, mine, w.day, w.score))
    const cols = unwrap(await getView(x, mine)).columns
    assert.equal(cols.find((c) => c.propertyId ===w.status)?.visible, false)
    assert.ok(cols.findIndex((c) => c.propertyId ===w.day) < cols.findIndex((c) => c.propertyId ===w.score))
    assert.deepEqual(unwrap(await moveView(x, mine2, mine)), [mine2, mine], '개인 탭끼리의 차례')

    unwrap(await updateView(x, mine, { filter: null, sorts: [] }))
    assert.equal((await moveViewRow(x, mine, { rowId: w.c, beforeRowId: w.a })).ok, true, '손 순서도 뷰의 설정이다')
    assert.equal(reasonOf(await moveViewRow(x, mine, { rowId: w.hidden, beforeRowId: null })), 'not_found', '★ 볼 수 없는 행은 없는 것이다')
    assert.equal(reasonOf(await moveViewRow(x, mine, { rowId: w.b, beforeRowId: w.hidden })), 'not_found')
    assert.equal(reasonOf(await moveViewRows(x, mine, { rowIds: [w.b, w.hidden], beforeRowId: null })), 'not_found', '★ 여럿 가운데 하나만 볼 수 없어도 통째로(MR-3)')

    // 보드 — 자리는 되고, 다른 열로 옮기는 것(값 쓰기)은 여전히 행의 권한이다
    const board = await makePersonal(mia, w, 'board')
    assert.equal(reasonOf(await moveRow(x, board, { rowId: w.b, groupKey: w.todo, beforeRowId: w.a, within: true })), 'ok')
    assert.deepEqual(unwrap(await queryGroupRows(x, board, w.todo)).rows.map((r) => r.id), [w.b, w.a])
    assert.equal(reasonOf(await moveRow(x, board, { rowId: w.b, groupKey: w.done, beforeRowId: null })), 'forbidden', '★ 값은 못 바꾼다')
    assert.equal(reasonOf(await moveRow(x, board, { rowId: w.hidden, groupKey: w.todo, beforeRowId: null })), 'not_found')
    assert.equal(reasonOf(await moveRows(x, board, { rowIds: [w.b, w.hidden], groupKey: w.todo, beforeRowId: null })), 'not_found')
    assert.equal(reasonOf(await moveRows(x, board, { rowIds: [w.a, w.b], groupKey: w.done, beforeRowId: null })), 'forbidden', '★ 여럿이어도 값은 못 바꾼다(MR-3)')

    // 완화는 뷰 자신의 설정에만
    assert.equal(reasonOf(await addProperty(x, w.ds, { name: '몰래', type: 'number' })), 'forbidden')
    assert.equal(reasonOf(await addSelectOption(x, w.ds, w.status, { name: '몰래' })), 'forbidden')
    assert.equal(reasonOf(await createRow(x, w.ds, {})), 'forbidden')
    assert.equal(reasonOf(await updateCells(x, w.a, { cells: [{ propertyId: w.score, value: { type: 'number', number: 99 } }] })), 'forbidden')
    assert.equal(reasonOf(await createView(x, w.dbId, { name: '공유' })), 'forbidden')
    assert.equal(reasonOf(await updateView(x, w.shared, { name: '몰래' })), 'forbidden')
    assert.equal(reasonOf(await setViewColumn(x, w.shared, w.score, { visible: false })), 'forbidden')
    assert.equal(reasonOf(await moveViewRow(x, w.shared, { rowId: w.a, beforeRowId: null })), 'forbidden')
    assert.equal(reasonOf(await moveView(x, w.shared, null)), 'forbidden')
    assert.equal(reasonOf(await deleteView(x, w.shared)), 'forbidden')

    unwrap(await deleteView(x, mine))
    assert.equal(reasonOf(await getView(x, mine)), 'not_found')

    // 새 속성은 개인 뷰에도 행이 생긴다
    const added = unwrap(await addProperty(fx.owner.ctx, w.ds, { name: '새 속성', type: 'number' })).properties.find((p) => p.name === '새 속성')!.id
    assert.ok(unwrap(await getView(x, mine2)).columns.some((c) => c.propertyId ===added))
  })

  test('★ 잠긴 데이터베이스에서도 개인 뷰는 만들고 고치고 지운다 — 공유 뷰는 막힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.equal((await setDatabaseLock(fx.owner.ctx, w.dbId, true)).ok, true)
    for (const actor of [mia, ned]) {
      const mine = await makePersonal(actor, w)
      const copy = unwrap(await duplicateView(actor.ctx, w.shared, { personal: true })).id
      unwrap(await updateView(actor.ctx, mine, { name: '잠겨도', sorts: [{ property_id: w.score, direction: 'asc' }] }))
      unwrap(await setViewColumn(actor.ctx, mine, w.score, { visible: false }))
      unwrap(await moveView(actor.ctx, copy, mine))
      assert.equal(reasonOf(await moveViewRow(actor.ctx, copy, { rowId: w.c, beforeRowId: w.a })), 'ok')
      unwrap(await deleteView(actor.ctx, mine))
    }
    assert.equal(reasonOf(await updateView(ned.ctx, w.shared, { name: 'x' })), 'locked')
    assert.equal(reasonOf(await createView(ned.ctx, w.dbId, {})), 'locked')
    assert.equal(reasonOf(await duplicateView(ned.ctx, w.shared, { personal: false })), 'locked')
    assert.equal(reasonOf(await deleteView(ned.ctx, w.shared)), 'locked')
  })

  test('개인 뷰가 될 수 없는 것 — 폼 · 대시보드 · 기본 템플릿', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.equal(reasonOf(await createView(mia.ctx, w.dbId, { type: 'dashboard', personal: true })), 'unsupported_type')
    assert.equal(reasonOf(await createView(mia.ctx, w.dbId, { type: 'form' as CreateViewType, personal: true })), 'unsupported_type')
    const template = unwrap(await createTemplate(ned.ctx, w.ds, { title: '틀' })).id
    const mine = await makePersonal(ned, w)
    assert.equal(reasonOf(await updateView(ned.ctx, mine, { defaultTemplateId: template })), 'personal_view')
    unwrap(await updateView(ned.ctx, w.shared, { defaultTemplateId: template })) // 공유 뷰에는 걸린다
    const copy = unwrap(await duplicateView(ned.ctx, w.shared, { personal: true }))
    assert.equal(copy.defaultTemplateId, null, '기본 템플릿은 개인 사본에 따라가지 않는다')
  })

  test('연결된 소스 — 원본을 볼 수 없으면 개인 뷰도 못 만들고, 만든 것도 열리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const origin = await world()
    unwrap(await attachLinkedDataSource(fx.owner.ctx, w.dbId, { dataSourceId: origin.ds }))
    const made = unwrap(await createView(mia.ctx, w.dbId, { personal: true, dataSourceId: origin.ds }))
    assert.equal(made.dataSourceId, origin.ds)
    assert.equal((await revokeAccess(fx.owner.ctx, origin.dbId, { type: 'user', id: mia.userId })).ok, true)
    assert.equal(reasonOf(await getView(mia.ctx, made.id)), 'not_found', '★ 내 것이어도 원본의 권한이 먼저다')
    assert.equal(reasonOf(await updateView(mia.ctx, made.id, { name: 'x' })), 'not_found')
    assert.notEqual(reasonOf(await createView(mia.ctx, w.dbId, { personal: true, dataSourceId: origin.ds })), 'ok')
  })
})

// ── ④ 상한 ───────────────────────────────────────────────────────────

describe('④ 한 사람 · 한 데이터베이스에 20개', () => {
  test('★ 동시 25개 요청 — 20개만 서고 차례 키가 겹치지 않는다 · 남과 공유 뷰의 몫은 따로다 · 하나 지우면 다시 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const answers = await Promise.all(Array.from({ length: 25 }, (_, i) => createView(mia.ctx, w.dbId, { name: `동시 ${i}`, personal: true })))
    assert.equal(answers.filter((r) => r.ok).length, MAX_PERSONAL_VIEWS)
    assert.deepEqual(new Set(answers.filter((r) => !r.ok).map(reasonOf)), new Set(['too_many_views']))
    const keys = await query<{ n: number; k: number }>(
      `SELECT count(*)::int AS n, count(DISTINCT order_idx)::int AS k FROM view WHERE database_id = $1 AND owner_user_id = $2`,
      [w.dbId, mia.userId],
    )
    assert.deepEqual(keys[0], { n: MAX_PERSONAL_VIEWS, k: MAX_PERSONAL_VIEWS })

    assert.equal(reasonOf(await duplicateView(mia.ctx, w.shared, { personal: true })), 'too_many_views', '복제도 같은 상한이다')
    assert.equal(reasonOf(await createView(ned.ctx, w.dbId, { personal: true })), 'ok', '남의 몫은 따로다')
    assert.equal(reasonOf(await createView(ned.ctx, w.dbId, { name: '공유' })), 'ok', '공유 뷰는 세지 않는다')
    const elsewhere = await world()
    assert.equal(reasonOf(await createView(mia.ctx, elsewhere.dbId, { personal: true })), 'ok', '다른 데이터베이스도 따로다')

    const one = answers.find((r) => r.ok)
    assert.ok(one?.ok)
    unwrap(await deleteView(mia.ctx, one.value.id))
    assert.equal(reasonOf(await duplicateView(mia.ctx, w.shared, { personal: true })), 'ok')
  })
})

// ── ⑤ 복제 ───────────────────────────────────────────────────────────

describe('⑤ 복제', () => {
  test('★ 내 개인 뷰로 — 내 개인 필터 · 정렬이 합쳐지고 열과 자리가 같다 · 공유로 — 공유 값만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const s = w.shared
    unwrap(await updateView(ned.ctx, s, { name: '원본', loadLimit: 25 }))
    unwrap(await setViewColumn(ned.ctx, s, w.status, { visible: false, width: 300 }))
    unwrap(await moveViewColumn(ned.ctx, s, w.day, w.score))
    assert.equal(reasonOf(await moveViewRow(ned.ctx, s, { rowId: w.c, beforeRowId: w.a })), 'ok')
    unwrap(await updateView(ned.ctx, s, { filter: greater(w.score, 5) }))
    unwrap(await setPersonalView(mia.ctx, s, { filter: less(w.score, 25), sorts: [{ property_id: w.score, direction: 'desc' }] }))
    const seen = unwrap(await getView(mia.ctx, s))
    const places = await placesOf(s)
    assert.ok(places.length > 0, '준비 — 손 순서가 있다')

    const copy = unwrap(await duplicateView(mia.ctx, s, { personal: true }))
    assert.equal(copy.personalView, true)
    assert.equal(copy.name, '원본 (1)')
    assert.equal(copy.loadLimit, 25)
    assert.deepEqual(copy.filter, seen.effectiveFilter, '★ 내가 보던 필터 그대로')
    assert.deepEqual(copy.sorts, seen.effectiveSorts)
    assert.equal(copy.personal, null, '사본에는 개인 층이 없다')
    assert.deepEqual(copy.columns, seen.columns, '열의 차례 · 폭 · 보임')
    assert.deepEqual(await placesOf(copy.id), places, '손 순서의 자리')
    const rowsOf = async (v: { effectiveFilter: FilterNode | null; effectiveSorts: typeof seen.effectiveSorts }) =>
      unwrap(await queryRows(mia.ctx, w.ds, { filter: v.effectiveFilter, sorts: v.effectiveSorts })).rows.map((r) => r.id)
    assert.deepEqual(await rowsOf(copy), await rowsOf(seen))
    assert.deepEqual(await tabIds(mia, w), [s, copy.id])
    assert.equal(reasonOf(await getView(fx.owner.ctx, copy.id)), 'not_found')

    // 공유로 — 구조를 고칠 수 있어야 하고, 만든 사람의 개인 층은 따라가지 않는다
    assert.equal(reasonOf(await duplicateView(mia.ctx, s, { personal: false })), 'forbidden')
    unwrap(await setPersonalView(ned.ctx, s, { filter: less(w.score, 11) }))
    const open = unwrap(await duplicateView(ned.ctx, s, { personal: false }))
    assert.equal(open.personalView, false)
    assert.deepEqual(open.filter, greater(w.score, 5), '★ 공유 값만 — 내 개인 필터를 모두에게 내놓지 않는다')
    assert.equal(open.personal, null)
    assert.deepEqual(await tabIds(fx.owner, w), [s, open.id], '공유 탭의 맨 뒤')
    assert.deepEqual(await placesOf(open.id), places)

    // 개인 뷰를 다시 복제해도 내 것이다
    const again = unwrap(await duplicateView(mia.ctx, copy.id, { personal: true }))
    assert.deepEqual(again.filter, copy.filter)
    assert.deepEqual(await tabIds(mia, w), [s, open.id, copy.id, again.id])
  })

  test('폼 · 대시보드 · 위젯은 복제하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const form = unwrap(await createFormView(ned.ctx, w.dbId, { name: '폼' }))
    const board = unwrap(await createView(ned.ctx, w.dbId, { type: 'dashboard' })).id
    const widget = unwrap(await addDashboardWidget(ned.ctx, board, { dataSourceId: w.ds, type: 'table' })).widgetId
    const formId = (await query<{ id: string }>(`SELECT id FROM view WHERE database_id = $1 AND type = 'form'`, [w.dbId]))[0]!.id
    assert.ok(form)
    for (const [what, id] of [['폼', formId], ['대시보드', board], ['위젯', widget]] as const) {
      for (const personal of [true, false]) assert.equal(reasonOf(await duplicateView(ned.ctx, id, { personal })), 'unsupported_type', `${what} · ${personal}`)
    }
  })
})

// ── ⑥ 내놓기 ─────────────────────────────────────────────────────────

describe('⑥ 모두에게 내놓기', () => {
  test('★ 구조를 고칠 수 있어야 하고 잠기면 안 된다 · 공유 탭의 맨 뒤에 선다 · 열과 자리는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const mias = await makePersonal(mia, w)
    assert.equal(reasonOf(await shareView(mia.ctx, mias)), 'forbidden')
    assert.equal(reasonOf(await getView(fx.owner.ctx, mias)), 'not_found', '거부된 뒤에도 그대로 나만의 것')

    const mine = await makePersonal(ned, w, 'table', '네드의 표')
    const kept = await makePersonal(ned, w, 'table', '남기는 것')
    unwrap(await setViewColumn(ned.ctx, mine, w.status, { visible: false }))
    assert.equal(reasonOf(await moveViewRow(ned.ctx, mine, { rowId: w.c, beforeRowId: w.a })), 'ok')
    const places = await placesOf(mine)
    assert.equal((await setDatabaseLock(fx.owner.ctx, w.dbId, true)).ok, true)
    assert.equal(reasonOf(await shareView(ned.ctx, mine)), 'locked')
    assert.equal((await setDatabaseLock(fx.owner.ctx, w.dbId, false)).ok, true)

    const second = unwrap(await createView(ned.ctx, w.dbId, { name: '둘째' })).id
    const shared = unwrap(await shareView(ned.ctx, mine))
    assert.equal(shared.personalView, false)
    assert.deepEqual(await tabIds(fx.owner, w), [w.shared, second, mine], '★ 이제 모두의 탭 — 맨 뒤')
    assert.deepEqual(await tabIds(ned, w), [w.shared, second, mine, kept])
    assert.equal(unwrap(await getView(mia.ctx, mine)).columns.find((c) => c.propertyId ===w.status)?.visible, false)
    assert.deepEqual(await placesOf(mine), places)
    assert.equal(reasonOf(await updateView(mia.ctx, mine, { name: 'x' })), 'forbidden', '공유 뷰의 규칙으로 돌아간다')

    // 이미 공유면 그대로
    unwrap(await shareView(ned.ctx, w.shared))
    assert.deepEqual(await tabIds(fx.owner, w), [w.shared, second, mine])
  })
})

// ── ⑦ 지우기 · 옮기기 ────────────────────────────────────────────────

describe('⑦ 마지막 공유 뷰 · 무리를 넘는 옮기기', () => {
  test('★ 개인 뷰가 있어도 마지막 공유 뷰는 못 지운다 · 개인 뷰는 하나뿐이어도 지운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const mine = await makePersonal(ned, w)
    await makePersonal(mia, w)
    assert.equal(reasonOf(await deleteView(ned.ctx, w.shared)), 'last_view')
    unwrap(await deleteView(ned.ctx, mine))
    assert.deepEqual(await tabIds(ned, w), [w.shared])
  })

  test('★ 공유 탭과 개인 탭 사이로는 옮기지 못한다 — 남의 개인 탭을 적어도 같은 답이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const second = unwrap(await createView(ned.ctx, w.dbId, { name: '둘째' })).id
    const neds = await makePersonal(ned, w)
    const neds2 = await makePersonal(ned, w)
    const mias = await makePersonal(mia, w)
    for (const before of [neds, mias]) assert.equal(reasonOf(await moveView(ned.ctx, w.shared, before)), 'invalid_position')
    for (const before of [w.shared, mias]) assert.equal(reasonOf(await moveView(ned.ctx, neds, before)), 'invalid_position')
    assert.deepEqual(await tabIds(ned, w), [w.shared, second, neds, neds2], '거부는 아무것도 바꾸지 않는다')
    assert.deepEqual(unwrap(await moveView(ned.ctx, second, w.shared)), [second, w.shared], '답은 그 무리의 차례다')
    assert.deepEqual(unwrap(await moveView(ned.ctx, neds, null)), [neds2, neds])
    assert.deepEqual(await tabIds(ned, w), [second, w.shared, neds2, neds])
    assert.deepEqual(await tabIds(mia, w), [second, w.shared, mias], '남의 개인 탭은 움직이지 않는다')
  })
})

// ── ⑧ 공개 · 복제 · 내보내기 ─────────────────────────────────────────

describe('⑧ 밖으로 나가는 길', () => {
  test('★ 공개 화면 — 탭에 없고 주소에 적어도 열리지 않는다(내놓으면 열린다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const mine = await makePersonal(ned, w, 'table', '비밀 탭 이름')
    const token = unwrap(await publishPage(fx.owner.ctx, w.dbId)).token!
    const read = async (v: readonly string[]) =>
      withReadTransaction(async (tx) => {
        const access = await resolvePublicPageIn(tx, token, NO_UNLOCK)
        assert.ok(access.ok, '준비 — 공개되어 있다')
        return readPublicTableIn(tx, access.value, null, v)
      })
    const asked = await read([mine])
    assert.equal(asked?.viewId, w.shared)
    assert.deepEqual(asked?.tabs.map((x) => x.id), [w.shared])
    assert.ok(!inspect(asked, { depth: null }).includes('비밀 탭 이름'))
    unwrap(await shareView(ned.ctx, mine))
    const opened = await read([mine])
    assert.equal(opened?.viewId, mine, '양성 대조 — 공유 뷰면 이 길로 열린다')
    assert.deepEqual(opened?.tabs.map((x) => x.id), [w.shared, mine])
  })

  test('★ 공개 파일 — 개인 갤러리의 표지 속성은 파일을 열어 줄 근거가 아니다(내놓으면 열린다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const store = new Map<string, Uint8Array>()
    setFileStorage({
      kind: 'memory',
      async put(key, bytes) { store.set(key, bytes) },
      async read(key) { return store.get(key) ?? null },
      async remove(key) { store.delete(key) },
    })
    try {
      const w = await world()
      const files = unwrap(await addProperty(fx.owner.ctx, w.ds, { name: '첨부', type: 'files' })).properties.find((p) => p.name === '첨부')!.id
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7, 7])
      const up = await uploadFile(fx.owner.ctx, { bytes, mime: 'image/png', originalName: null })
      assert.ok(up.ok)
      unwrap(await updateCells(fx.owner.ctx, w.a, { cells: [{ propertyId: files, value: { type: 'files', files: [{ id: up.file.id, name: 'f' }] } }] }))
      const token = unwrap(await publishPage(fx.owner.ctx, w.dbId)).token!
      const mine = await makePersonal(ned, w, 'gallery')
      unwrap(await updateView(ned.ctx, mine, { gallery: { cover: 'property', cover_property_id: files } }))
      assert.equal(await readPublicBlockFile(token, w.a, 'card', files), null, '★ 나만의 갤러리가 모두에게 파일을 열지 않는다')
      unwrap(await shareView(ned.ctx, mine))
      assert.equal((await readPublicBlockFile(token, w.a, 'card', files))?.bytes[8], 7, '양성 대조 — 공유 갤러리면 열린다')
    } finally {
      setFileStorage(null)
    }
  })

  test('★ 데이터베이스 복제 · 내보내기 — 내 것이어도 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    unwrap(await createView(ned.ctx, w.dbId, { name: '둘째 공유' }))
    await makePersonal(fx.owner, w, 'table', '소유자의 비밀 뷰')
    await makePersonal(mia, w, 'table', '미아의 비밀 뷰')
    const copied = await duplicateDatabase(fx.owner.ctx, w.dbId, { content: true })
    assert.ok(copied.ok, inspect(copied))
    const copies = await query<{ name: string; owner: string | null }>(
      `SELECT v.name, v.owner_user_id AS owner FROM view v JOIN block b ON b.id = v.database_id
        WHERE b.workspace_id = $1 AND v.database_id <> $2 AND v.database_id IN (
          SELECT database_id FROM view WHERE name = '둘째 공유' AND database_id <> $2)
        ORDER BY v.order_idx, v.id`,
      [fx.workspaceId, w.dbId],
    )
    assert.equal(copies.length, 2, '★ 공유 뷰 둘만')
    assert.ok(copies.every((v) => v.owner === null && !v.name.includes('비밀')), inspect(copies))

    for (const scope of [{ kind: 'page', rootId: w.dbId }, { kind: 'workspace' }] as const) {
      const out = await prepareExport(fx.owner.ctx, scope)
      assert.ok(out.ok, inspect(out))
      const text = inspect(out.value.plan, { depth: null, maxArrayLength: null, maxStringLength: null })
      assert.ok(text.includes('A행'), '준비 — 행이 실렸다')
      assert.ok(!text.includes('비밀 뷰'), `★ ${scope.kind}`)
    }
  })
})

// ── ⑨ 실시간 ─────────────────────────────────────────────────────────

describe('⑨ 실시간', () => {
  test('★ 개인 뷰의 쓰기는 주인의 구독에만 — 남은 아무것도 받지 않고 변경 기록에 쓰지 않는다 · 내놓으면 모두가 다시 읽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const seen: string[] = []
    const listener = (name: string, actor: Actor): RowFeedListener => ({
      dataSourceId: w.ds,
      workspaceId: fx.workspaceId,
      userId: actor.userId,
      onChanged: () => seen.push(`${name}:changed`),
      onAccess: () => undefined,
      onSession: () => undefined,
      onPersonal: (viewId) => seen.push(`${name}:personal:${viewId}`),
    })
    const offs = [
      await subscribeRows(listener('네드1', ned)),
      await subscribeRows(listener('네드2', ned)),
      await subscribeRows(listener('미아', mia)),
      await subscribeRows(listener('소유자', fx.owner)),
    ]
    const logged = async () => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM data_source_change WHERE data_source_id = $1`, [w.ds]))[0]!.n
    try {
      await sleep(300) // 준비(만들기)의 신호가 다 온 뒤부터 센다
      const step = async (name: string, act: () => Promise<string>) => {
        seen.length = 0
        const was = await logged()
        const viewId = await act()
        for (let i = 0; i < 60 && new Set(seen).size < 2; i++) await sleep(50)
        await sleep(250) // 남에게 늦게 가는 것이 없는지
        assert.deepEqual([...seen].sort(), [`네드1:personal:${viewId}`, `네드2:personal:${viewId}`], `★ ${name}`)
        assert.equal(await logged(), was, `★ ${name} — 변경 기록에 쓰지 않는다(쓰면 모두의 델타가 된다)`)
      }
      let mine = ''
      await step('만들기', async () => (mine = await makePersonal(ned, w)))
      await step('이름', async () => (unwrap(await updateView(ned.ctx, mine, { name: '바꿈' })), mine))
      await step('필터(나만 보는 저장)', async () => (unwrap(await setPersonalView(ned.ctx, mine, { filter: greater(w.score, 1) })), mine))
      await step('열', async () => (unwrap(await setViewColumn(ned.ctx, mine, w.day, { visible: false })), mine))
      await step('열의 차례', async () => (unwrap(await moveViewColumn(ned.ctx, mine, w.day, w.score)), mine))
      await step('행의 자리', async () => (assert.equal(reasonOf(await moveViewRow(ned.ctx, mine, { rowId: w.c, beforeRowId: w.a })), 'ok'), mine))
      let copy = ''
      await step('복제', async () => (copy = unwrap(await duplicateView(ned.ctx, w.shared, { personal: true })).id))
      await step('탭의 차례', async () => (unwrap(await moveView(ned.ctx, copy, mine)), copy))
      await step('지우기', async () => (unwrap(await deleteView(ned.ctx, copy)), copy))

      seen.length = 0
      const was = await logged()
      unwrap(await shareView(ned.ctx, mine))
      for (let i = 0; i < 60 && !seen.includes('소유자:changed'); i++) await sleep(50)
      assert.ok(seen.includes('소유자:changed') && seen.includes('미아:changed'), `내놓으면 모두가 다시 읽는다: ${seen.join(' ')}`)
      assert.ok((await logged()) >= was, '공유 뷰의 기록')
    } finally {
      for (const off of offs) off()
    }
  })

  test('★ 놓친 신호의 델타 — 주인만 안다 · 남의 델타는 조용하다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const mine = await makePersonal(ned, w)
    // 커서는 지평(가장 오래 열린 트랜잭션)이다 — 다른 검사의 트랜잭션이 열려 있으면 `world()` 의 행 · 스키마 쓰기보다 앞에 서고,
    // 그 트랜잭션이 끝나면 남의 델타에 `world()` 가 들어온다(전체 `npm test` 에서 한 번 [false, true, false, true, false, 3] —
    // 트랜잭션을 4초 붙들면 늘 난다). 붙들린 동안에는 델타의 위쪽 끝도 묶여 비어 보이므로 "델타가 빈가" 로는 못 기다린다 — 지평이 지금 받은 xid 를 지날 때까지 기다린다
    const mark = BigInt((await query<{ x: string }>(`SELECT pg_current_xact_id()::text AS x`))[0]!.x)
    for (let i = 0; i < 400 && (await currentChangeHorizon()) <= mark; i++) await sleep(100)
    const rendered = await currentChangeCursor()
    unwrap(await updateView(ned.ctx, mine, { filter: greater(w.score, 15) }))
    assert.equal(reasonOf(await setViewColumn(ned.ctx, mine, w.day, { visible: false })), 'ok')
    // 지평이 다른 검사의 열린 트랜잭션에 묶여 있으면 아직 못 줄 수 있다 — 같은 커서로 다시 묻는다(`view-prune.db.test.ts` ⑥ 과 같다)
    let delta = unwrap(await readRowDelta(ned.ctx, w.ds, mine, rendered))
    for (let i = 0; i < 400 && !delta.personalChanged; i++) {
      await sleep(100)
      delta = unwrap(await readRowDelta(ned.ctx, w.ds, mine, rendered))
    }
    assert.equal(delta.personalChanged, true, '★ 내 다른 탭 — 다시 붙을 때 따라온다')
    for (const actor of [mia, fx.owner]) {
      const other = unwrap(await readRowDelta(actor.ctx, w.ds, w.shared, rendered))
      assert.deepEqual(
        [other.personalChanged, other.viewChanged, other.orderChanged, other.schemaChanged, other.reset, other.rows.length],
        [false, false, false, false, false, 0],
        '★ 남의 델타에는 아무것도 없다',
      )
    }
  })

  test('★ 지운 속성 — 개인 뷰의 조건도 정리하고 알림은 주인에게만 · 주인이 지웠으면 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const mias = await makePersonal(mia, w)
    const neds = await makePersonal(ned, w)
    for (const [actor, id] of [[mia, mias], [ned, neds]] as const) {
      unwrap(await updateView(actor.ctx, id, { filter: greater(w.score, 5), sorts: [{ property_id: w.score, direction: 'asc' }] }))
    }
    unwrap(await deleteProperty(ned.ctx, w.ds, w.score))
    for (const [actor, id] of [[mia, mias], [ned, neds]] as const) {
      const view = unwrap(await getView(actor.ctx, id))
      assert.deepEqual([view.filter, view.sorts], [null, []], '조건에서 빠졌다')
    }
    const notice = (await listViewNotices(mia.ctx, mias)).map((n) => [n.propertyName, n.filters, n.sorts, n.personal])
    assert.deepEqual(notice, [['점수', 1, 1, true]])
    assert.deepEqual(await listViewNotices(ned.ctx, neds), [], '지운 사람에게는 알리지 않는다')
    const rows = await query<{ view_id: string; user_id: string | null }>(`SELECT view_id, user_id FROM view_filter_notice WHERE view_id = ANY($1::uuid[])`, [[mias, neds]])
    assert.deepEqual(rows, [{ view_id: mias, user_id: mia.userId }], '★ 줄은 주인의 것 하나')
  })
})

// ── ⑩ 떠난 사람 ──────────────────────────────────────────────────────

describe('⑩ 내보낸 멤버 · 계정 삭제', () => {
  test('★ 내보내면 아무에게도 보이지 않는 채로 남고, 다시 들어오면 돌아온다 · 계정 삭제가 막히지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const account = await createUser('떠날 사람')
    let leaver = await joinAs(fx.workspaceId, account, 'member')
    const grant = async () => assert.equal((await grantAccess(fx.owner.ctx, w.dbId, { type: 'user', id: leaver.userId }, 'view')).ok, true)
    await grant()
    const mine = await makePersonal(leaver, w)
    const exists = async () => (await query(`SELECT 1 FROM view WHERE id = $1 AND owner_user_id = $2`, [mine, leaver.userId])).length === 1

    unwrap(await removeMember(fx.owner.ctx, leaver.userId))
    assert.equal(await exists(), true)
    assert.deepEqual(await tabIds(fx.owner, w), [w.shared])
    assert.equal(reasonOf(await getView(fx.owner.ctx, mine)), 'not_found')

    leaver = await joinAs(fx.workspaceId, account, 'member')
    await grant()
    assert.deepEqual(await tabIds(leaver, w), [w.shared, mine], '다시 들어오면 돌아온다')

    const gone = await deleteAccount(leaver.userId, { confirmEmail: leaver.email })
    assert.equal(gone.ok, true, `★ 개인 뷰가 계정 삭제를 막지 않는다: ${inspect(gone)}`)
    assert.deepEqual(await tabIds(fx.owner, w), [w.shared])
    assert.equal(reasonOf(await deleteView(fx.owner.ctx, w.shared)), 'last_view', '남은 개인 뷰를 공유 뷰로 세지 않는다')
  })
})

// ── ⑪ 잠금 ───────────────────────────────────────────────────────────

describe('⑪ 잠금', () => {
  test('★ 개인 뷰를 만드는 트랜잭션이 열려 있어도 공유 탭을 옮긴다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const second = unwrap(await createView(ned.ctx, w.dbId, { name: '둘째' })).id
    let release = (): void => undefined
    const held = new Promise<void>((r) => { release = r })
    let inserted = (): void => undefined
    const ready = new Promise<void>((r) => { inserted = r })
    const slow = withCommandTransaction(async (tx) => {
      const made = await createViewIn(tx, mia.ctx, w.dbId, { personal: true })
      inserted()
      await held
      return made
    })
    try {
      await Promise.race([ready, slow])
      const moved = await Promise.race([moveView(ned.ctx, second, w.shared), sleep(4000).then(() => '기다렸다' as const)])
      assert.notEqual(moved, '기다렸다', '★ 보기만 하는 사람의 만들기가 모두의 탭 명령을 세우지 않는다')
      assert.deepEqual(typeof moved === 'string' ? null : unwrap(moved), [second, w.shared])
    } finally {
      release()
    }
    unwrap(await slow)
    assert.equal((await tabIds(mia, w)).length, 3)
  })
})

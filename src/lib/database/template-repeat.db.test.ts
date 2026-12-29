/**
 * 반복 템플릿 — 정하기 · 워커 · 위임 · 멈춤 (65번 트랙 RP-1 · F-08-04, DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 RP-0]
 *
 *   ① 정하면 다음 회차가 선다 — 지금 뒤의 첫 회차(지난 시작일의 회차는 만들지 않는다) · 다음 셋 · 정한 사람 · 다시 정하면 바뀐다
 *   ② 때가 되면 행 하나 — 셀 · 본문 · 하위 페이지가 `createRowFromTemplate` 처럼 따라오고 만든 사람 = 정한 사람 · 때 전에는 없다
 *   ③ 두 번 · 동시에 돌아도 하나 — 두 워커가 함께 · 다시 가져간 워커(잠금 뒤 다시 묻기)
 *   ④ 놓친 회차는 하나로 — 사흘 내려가 있었어도 페이지 하나 · 다음 회차는 지금 뒤
 *   ⑤ 정한 사람이 떠나면 만들지 않고 멈춘다(creator_left) · 다시 정하면 그 사람으로 풀린다
 *   ⑥ 정한 사람이 권한을 잃으면 만들지 않고 멈춘다(no_permission)
 *   ⑦ 템플릿이 휴지통이면 건너뛰고 다음 회차로(멈추지 않는다) · 되살리면 이어진다 · 반복을 끄면 닻과 함께 지워진다
 *   ⑧ 반복이 만든 페이지는 DB automation 을 깨우지 않는다 — 보통 행은 깨운다
 *   ⑨ 문 — 볼 수만 있는 사람 · 내용 편집 · 못 보는 사람 · 틀린 규칙 · 개인 토큰 · 위임 · 워크스페이스의 상한
 *   ⑩ 템플릿 목록에 반복이 실린다(RP-2) — 규칙 · 멈춘 까닭 · 없으면 null · 볼 수만 있어도
 *
 * 반사실(RP-1 보고): 위임 발급자의 멤버십 다시 보기를 빼면 ⑤, 놓친 회차를 모두 메우면 ④, 잠근 뒤 다시 묻기를 빼면 ③ 이 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createApiToken } from '../api/api-token.ts'
import { resolveDelegatedContext, resolveSessionContext } from '../auth/session-context.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { restorePage } from '../block/trash.ts'
import { textRun, toPlainText } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { asBlockId, asWorkspaceId } from '../ids.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { createUser, joinAs, makeFixture, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { createDbAutomation } from '../automation/db-automation.ts'
import { runAutomationDispatch } from '../automation/dispatch.ts'
import { createDatabase } from './database.ts'
import { templateFailureStatus } from './http.ts'
import { addProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { createRow, updateCells } from './row.ts'
import { createTemplate, deleteTemplate, listTemplates } from './template.ts'
import { MAX_REPEATS_PER_WORKSPACE, deleteTemplateRepeat, getTemplateRepeat, setTemplateRepeat } from './template-repeat.ts'
import { listInbox } from '../notification/inbox.ts'
import { pauseRepeatIn, runTemplateRepeat, runTemplateRepeats } from './template-repeat-run.ts'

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

function unwrap<T>(r: { ok: true; value: T } | { ok: false; reason?: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}
const okr = (r: { readonly ok: boolean }) => assert.ok(r.ok, JSON.stringify(r))

type Setup = { ws: string; owner: Actor; db: string; ds: string; title: string; qty: string; template: string }

/** 워크스페이스 하나(검사마다 따로 — 워커가 다른 검사의 반복을 돌리지 않게) · 표 · 수량(숫자) · 템플릿 "주간 회의"(수량 3). */
async function setup(): Promise<Setup> {
  const fx = await makeFixture()
  const db = unwrap(await createDatabase(fx.owner.ctx, { name: `반복 ${randomUUID().slice(0, 6)}` }))
  unwrap(await addProperty(fx.owner.ctx, db.dataSourceId, { name: '수량', type: 'number' }))
  const props = unwrap(await getSchema(fx.owner.ctx, db.dataSourceId)).properties
  const qty = props.find((p) => p.name === '수량')!.id
  const template = unwrap(await createTemplate(fx.owner.ctx, db.dataSourceId, { title: '주간 회의' })).id
  okr(await updateCells(fx.owner.ctx, template, { cells: [{ propertyId: qty, value: { type: 'number', number: 3 } }] }))
  return { ws: fx.workspaceId, owner: fx.owner, db: db.id, ds: db.dataSourceId, title: props.find((p) => p.type === 'title')!.id, qty, template }
}

/** 서울 매일 09:00 — 2027-01-04(월)부터. 첫 회차는 2027-01-04T00:00Z(오늘 2026-12 보다 뒤 — 진짜 워커가 건드리지 않는다). */
const DAILY = { frequency: 'daily', interval: 1, startDate: '2027-01-04', time: '09:00', timeZone: 'Asia/Seoul' } as const
const at = (iso: string) => new Date(iso)
const tick = (s: Setup, now: string) => runTemplateRepeats(at(now), { workspaces: [s.ws] })

/** 이 표의 템플릿이 아닌 살아 있는 행. */
const rowsOf = (s: Setup) =>
  query<{ id: string; created_by: string | null }>(
    `SELECT b.id, b.created_by FROM page p JOIN block b ON b.id = p.id
      WHERE p.data_source_id = $1 AND NOT p.is_template AND b.lifecycle = 'live' ORDER BY b.created_at, b.id`,
    [s.ds],
  )
const repeatOf = async (templateId: string) =>
  (
    await query<{ id: string; next_run_at: Date; last_run_at: Date | null; last_page_id: string | null; paused_reason: string | null; created_by: string }>(
      `SELECT r.id, r.next_run_at, r.last_run_at, r.last_page_id, r.paused_reason, a.created_by
         FROM automation a JOIN template_repeat r ON r.id = a.id WHERE a.kind = 'template_repeat' AND a.host_page_id = $1`,
      [templateId],
    )
  )[0] ?? null
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null

async function closeToEveryone(s: Setup): Promise<void> {
  okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: s.owner.userId }, 'full_access'))
  okr(await revokeAccess(s.owner.ctx, s.db, { type: 'workspace_everyone', id: null }))
}
/** 표를 전체 권한으로 받은 멤버 — 반복을 정할 사람. */
async function member(s: Setup, name: string): Promise<Actor> {
  const who = await joinAs(asWorkspaceId(s.ws), await createUser(name), 'member')
  okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: who.userId }, 'full_access'))
  return who
}

describe('반복 템플릿 (RP-1)', () => {
  test('★ ① 정하면 다음 회차가 선다 — 지금 뒤의 첫 회차 · 다음 셋 · 정한 사람 · 다시 정하면 바뀐다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const view = unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY))
    assert.equal(iso(view.nextRunAt), '2027-01-04T00:00:00.000Z')
    assert.deepEqual(
      view.upcoming.map((o) => [iso(o.at), o.date, o.time]),
      [
        ['2027-01-04T00:00:00.000Z', '2027-01-04', '09:00'],
        ['2027-01-05T00:00:00.000Z', '2027-01-05', '09:00'],
        ['2027-01-06T00:00:00.000Z', '2027-01-06', '09:00'],
      ],
    )
    assert.deepEqual([view.setBy.id, view.pausedReason, view.lastRunAt], [s.owner.userId, null, null])
    assert.deepEqual(unwrap(await getTemplateRepeat(s.owner.ctx, s.template))?.rule, DAILY)

    // 시작일이 지난 매주 — 지난 회차를 만들지 않고 지금 뒤의 첫 월요일(2026-11-02 은 월요일 · 지금 = 2026-12-03 목요일)
    const weekly = unwrap(
      await setTemplateRepeat(s.owner.ctx, s.template, { ...DAILY, frequency: 'weekly', startDate: '2026-11-02' }, at('2026-12-03T05:00:00Z')),
    )
    assert.equal(iso(weekly.nextRunAt), '2026-12-07T00:00:00.000Z')
    assert.equal((await query(`SELECT 1 FROM automation WHERE kind = 'template_repeat' AND host_page_id = $1`, [s.template])).length, 1, '템플릿마다 닻 하나')

    // 다른 사람이 다시 정하면 그 사람으로
    const alice = await member(s, '다시 정한 사람')
    const again = unwrap(await setTemplateRepeat(alice.ctx, s.template, DAILY))
    assert.equal(again.setBy.id, alice.userId)
    assert.equal((await repeatOf(s.template))?.created_by, alice.userId)
    // 끄면 닻과 규칙이 함께 지워진다 · 다시 꺼도 성공
    okr(await deleteTemplateRepeat(s.owner.ctx, s.template))
    assert.equal(await repeatOf(s.template), null)
    assert.equal((await query(`SELECT 1 FROM automation WHERE host_page_id = $1`, [s.template])).length, 0)
    okr(await deleteTemplateRepeat(s.owner.ctx, s.template))
    assert.equal(unwrap(await getTemplateRepeat(s.owner.ctx, s.template)), null)
  })

  test('★ ② 때가 되면 행 하나 — 셀 · 본문 · 하위 페이지가 따라오고 만든 사람 = 정한 사람 · 때 전에는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const child = await createPage(s.owner.ctx, { title: titleFromPlainText('지난 안건'), parentPageId: asBlockId(s.template) })
    okr(
      await savePageBody(s.owner.ctx, asBlockId(s.template), {
        blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('안건 정리')] }, { id: child.id, type: 'page', title: [] }],
      }),
    )
    const alice = await member(s, '반복을 정한 사람')
    unwrap(await setTemplateRepeat(alice.ctx, s.template, DAILY))

    assert.deepEqual(await tick(s, '2027-01-03T23:59:59Z'), { created: 0, skipped: 0, paused: 0, failed: 0, more: false }, '때 전에는 없다')
    assert.equal((await rowsOf(s)).length, 0)

    const outcome = await tick(s, '2027-01-04T00:00:30Z')
    assert.equal(outcome.created, 1)
    const rows = await rowsOf(s)
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.created_by, alice.userId, '★ 만든 사람 = 정한 사람(템플릿을 만든 소유자가 아니다)')
    const [cell] = await query<{ value: unknown; filled_by: string }>(
      `SELECT value, filled_by FROM page_property_value WHERE page_id = $1 AND property_id = $2`,
      [rows[0]!.id, s.qty],
    )
    assert.deepEqual([cell?.value, cell?.filled_by], [{ type: 'number', number: 3 }, 'automation'])
    const [titled] = await query<{ t: string }>(`SELECT properties->'title'->0->>'plain_text' AS t FROM block WHERE id = $1`, [rows[0]!.id])
    assert.equal(titled?.t, '주간 회의', '제목도 템플릿의 것(꼬리표 없음)')
    const body = await loadPageBody(alice.ctx, asBlockId(rows[0]!.id))
    assert.equal(toPlainText(body!.doc.blocks[0]!.title), '안건 정리')
    const ref = body!.doc.blocks.find((b) => b.type === 'page')
    assert.ok(ref !== undefined && ref.id !== child.id, '하위 페이지는 새 id 로 따라온다')

    const r = await repeatOf(s.template)
    assert.deepEqual([iso(r?.last_run_at), r?.last_page_id, iso(r?.next_run_at)], ['2027-01-04T00:00:00.000Z', rows[0]!.id, '2027-01-05T00:00:00.000Z'])
    // 템플릿 · 반복은 그대로다
    assert.equal((await query(`SELECT 1 FROM page WHERE id = $1 AND is_template`, [s.template])).length, 1)
  })

  test('★ ③ 두 번 · 동시에 돌아도 하나 — 두 워커가 함께 · 다시 가져간 워커', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY))
    const id = (await repeatOf(s.template))!.id
    const now = '2027-01-04T00:01:00Z'
    const [a, b] = await Promise.all([tick(s, now), tick(s, now)])
    assert.equal(a.created + b.created, 1, '두 워커 중 하나만 만든다')
    assert.equal((await rowsOf(s)).length, 1)
    // 앞 워커가 끝난 뒤 그 반복을 고른 채였던 워커(임대가 지나 다시 가져갔다) — 잠근 뒤 다시 묻고 아무것도 하지 않는다
    assert.equal(await runTemplateRepeat(id, at(now)), 'not_due')
    assert.equal(await runTemplateRepeat(id, at('2027-01-04T23:59:00Z')), 'not_due', '다음 회차 전까지는 다시 만들지 않는다')
    assert.equal((await rowsOf(s)).length, 1, '★ 같은 회차는 한 번')
    // 다음 회차에는 하나 더
    assert.equal((await tick(s, '2027-01-05T00:00:10Z')).created, 1)
    assert.equal((await rowsOf(s)).length, 2)
  })

  test('★ ④ 놓친 회차는 하나로 — 사흘 내려가 있었어도 페이지 하나 · 다음 회차는 지금 뒤', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY))
    // 1월 4 · 5 · 6일 세 회차가 모두 지났다
    const now = '2027-01-06T00:05:00Z'
    assert.equal((await tick(s, now)).created, 1)
    assert.equal((await rowsOf(s)).length, 1, '★ 놓친 세 회차가 페이지 하나')
    const r = await repeatOf(s.template)
    assert.equal(iso(r?.last_run_at), '2027-01-06T00:00:00.000Z', '만든 페이지는 가장 늦은 회차의 것')
    assert.equal(iso(r?.next_run_at), '2027-01-07T00:00:00.000Z')
    assert.ok(r!.next_run_at > at(now), '다음 회차는 지금 뒤')
    assert.equal((await tick(s, now)).created, 0)
    assert.equal((await rowsOf(s)).length, 1)
  })

  test('★ ⑤ 정한 사람이 떠나면 만들지 않고 멈춘다(creator_left) · 다시 정하면 그 사람으로 풀린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const alice = await member(s, '떠날 사람')
    unwrap(await setTemplateRepeat(alice.ctx, s.template, DAILY))
    await query(`UPDATE workspace_member SET status = 'removed' WHERE user_id = $1 AND workspace_id = $2`, [alice.userId, s.ws])

    const outcome = await tick(s, '2027-01-04T00:01:00Z')
    assert.deepEqual([outcome.created, outcome.paused], [0, 1])
    assert.equal((await rowsOf(s)).length, 0, '★ 떠난 사람으로 만들지 않는다')
    assert.equal((await repeatOf(s.template))?.paused_reason, 'creator_left')
    assert.equal(unwrap(await getTemplateRepeat(s.owner.ctx, s.template))?.pausedReason, 'creator_left')
    assert.equal((await tick(s, '2027-01-09T00:01:00Z')).paused, 0, '멈춘 반복은 고르지 않는다')
    assert.equal((await rowsOf(s)).length, 0)

    // 소유자가 다시 정한다 — 소유자로 풀린다 · 다음 회차는 지금 뒤
    const view = unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY, at('2027-01-09T00:01:00Z')))
    assert.deepEqual([view.pausedReason, view.setBy.id, iso(view.nextRunAt)], [null, s.owner.userId, '2027-01-10T00:00:00.000Z'])
    assert.equal((await tick(s, '2027-01-10T00:00:30Z')).created, 1)
    assert.equal((await rowsOf(s))[0]?.created_by, s.owner.userId)
  })

  test('★ ⑥ 정한 사람이 권한을 잃으면 만들지 않고 멈춘다(no_permission)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    await closeToEveryone(s)
    const alice = await member(s, '권한을 잃을 사람')
    unwrap(await setTemplateRepeat(alice.ctx, s.template, DAILY))
    okr(await revokeAccess(s.owner.ctx, s.db, { type: 'user', id: alice.userId }))

    const outcome = await tick(s, '2027-01-04T00:01:00Z')
    assert.deepEqual([outcome.created, outcome.paused], [0, 1])
    assert.equal((await rowsOf(s)).length, 0, '★ 권한을 잃은 사람으로 만들지 않는다(소유자로도 아니다)')
    assert.equal((await repeatOf(s.template))?.paused_reason, 'no_permission')
  })

  test('★ ⑦ 템플릿이 휴지통이면 건너뛰고 다음 회차로 · 되살리면 이어진다 · 영구히 지우면 반복도 함께 지워진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY))
    okr(await deleteTemplate(s.owner.ctx, s.template))

    const outcome = await tick(s, '2027-01-04T00:01:00Z')
    assert.deepEqual([outcome.created, outcome.skipped, outcome.paused], [0, 1, 0])
    assert.equal((await rowsOf(s)).length, 0)
    const r = await repeatOf(s.template)
    assert.deepEqual([r?.paused_reason, iso(r?.next_run_at), r?.last_run_at], [null, '2027-01-05T00:00:00.000Z', null], '멈추지 않고 다음 회차로')
    assert.deepEqual(await getTemplateRepeat(s.owner.ctx, s.template), { ok: false, reason: 'not_found' }, '휴지통의 템플릿은 없는 것과 같다')

    await restorePage(s.owner.ctx, asBlockId(s.template))
    assert.equal((await tick(s, '2027-01-05T00:01:00Z')).created, 1, '되살리면 다음 회차부터 이어진다(놓친 것은 메우지 않는다)')
    assert.equal((await rowsOf(s)).length, 1)

    // 영구히 지우면(물리 삭제 — 블록 행이 사라진다) 닻 · 반복이 함께 지워진다(0175 의 CASCADE). 만든 페이지의 가리킴은 남은 페이지 쪽이 아니라 반복 쪽이다
    await withTransaction(async (tx) => {
      await tx.query(`DELETE FROM block WHERE id = $1`, [s.template])
    })
    assert.equal(await repeatOf(s.template), null)
    assert.equal((await query(`SELECT 1 FROM automation WHERE kind = 'template_repeat' AND host_page_id = $1`, [s.template])).length, 0)
    assert.equal((await rowsOf(s)).length, 1, '이미 만든 페이지는 남는다')
  })

  test('★ ⑧ 반복이 만든 페이지는 DB automation 을 깨우지 않는다 — 보통 행은 깨운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const auto = unwrap(
      await createDbAutomation(s.owner.ctx, s.ds, {
        name: '새 행은 수량 1',
        triggers: [{ type: 'page_added' }],
        actions: [{ type: 'edit_property', config: { v: 1, cells: [{ propertyId: s.qty, value: { type: 'number', number: 1 } }] } }],
      }),
    )
    unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY))
    assert.equal((await tick(s, '2027-01-04T00:01:00Z')).created, 1)
    const repeated = (await rowsOf(s))[0]!.id
    const normal = unwrap(await createRow(s.owner.ctx, s.ds)).id
    const eventsOf = async (pageId: string) =>
      (await query<{ n: number }>(`SELECT count(*)::int AS n FROM automation_event WHERE automation_id = $1 AND page_id = $2`, [auto.id, pageId]))[0]!.n
    assert.equal(await eventsOf(repeated), 0, '★ 반복이 만든 페이지는 묶음이 쌓이지 않는다')
    assert.equal(await eventsOf(normal), 1, '보통 행은 쌓인다')

    await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [s.ws] })
    const qtyOf = async (pageId: string) =>
      (await query<{ value: unknown }>(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [pageId, s.qty]))[0]?.value
    assert.deepEqual(await qtyOf(normal), { type: 'number', number: 1 }, '보통 행에는 automation 이 돌았다')
    assert.deepEqual(await qtyOf(repeated), { type: 'number', number: 3 }, '반복 페이지는 템플릿의 값 그대로')
  })

  test('★ ⑨ 문 — 볼 수만 · 내용 편집 · 못 보는 사람 · 틀린 규칙 · 개인 토큰 · 위임 · 상한', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    await closeToEveryone(s)
    const viewer = await joinAs(asWorkspaceId(s.ws), await createUser('볼 수만'), 'member')
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: viewer.userId }, 'view'))
    const editor = await joinAs(asWorkspaceId(s.ws), await createUser('내용 편집'), 'member')
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: editor.userId }, 'edit_content'))
    const stranger = await joinAs(asWorkspaceId(s.ws), await createUser('못 보는 사람'), 'member')

    const refused = async (who: Actor, expect: string, status: number) => {
      const r = await setTemplateRepeat(who.ctx, s.template, DAILY)
      assert.deepEqual(r, { ok: false, reason: expect })
      if (!r.ok) assert.equal(templateFailureStatus(r.reason), status)
    }
    await refused(viewer, 'forbidden', 403)
    await refused(editor, 'forbidden', 403)
    await refused(stranger, 'not_found', 404)
    assert.deepEqual(await deleteTemplateRepeat(viewer.ctx, s.template), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await getTemplateRepeat(stranger.ctx, s.template), { ok: false, reason: 'not_found' })
    assert.deepEqual(await getTemplateRepeat(viewer.ctx, s.template), { ok: true, value: null }, '볼 수 있으면 읽는다')
    assert.deepEqual(await setTemplateRepeat(s.owner.ctx, randomUUID(), DAILY), { ok: false, reason: 'not_found' })
    assert.deepEqual(await setTemplateRepeat(s.owner.ctx, 'not-a-uuid', DAILY), { ok: false, reason: 'not_found' })
    // 보통 행은 템플릿이 아니다
    const plain = unwrap(await createRow(s.owner.ctx, s.ds)).id
    assert.deepEqual(await setTemplateRepeat(s.owner.ctx, plain, DAILY), { ok: false, reason: 'not_found' })

    // 틀린 규칙 — 400
    for (const bad of [
      { ...DAILY, timeZone: 'Mars/Olympus' },
      { ...DAILY, interval: 0 },
      { ...DAILY, frequency: 'weekly', interval: 53 },
      { ...DAILY, frequency: 'hourly' },
      { ...DAILY, startDate: '2027-02-30' },
      { ...DAILY, time: '25:00' },
      null,
    ]) {
      const r = await setTemplateRepeat(s.owner.ctx, s.template, bad)
      assert.deepEqual(r, { ok: false, reason: 'invalid_value' }, JSON.stringify(bad))
      if (!r.ok) assert.equal(templateFailureStatus(r.reason), 400)
    }

    // 개인 토큰 · 위임은 정하지도 끄지도 못한다(로그인 세션만)
    const token = unwrap(await createApiToken(s.owner.ctx, { name: 'RP-1 토큰' }))
    const viaToken = await resolveSessionContext({ apiToken: token.token })
    assert.ok(viaToken.ok)
    assert.deepEqual(await setTemplateRepeat(viaToken.context, s.template, DAILY), { ok: false, reason: 'forbidden' })
    okr(await setTemplateRepeat(s.owner.ctx, s.template, DAILY))
    const delegated = await resolveDelegatedContext(asWorkspaceId(s.ws), (await repeatOf(s.template))!.id)
    assert.ok(delegated.ok)
    assert.equal(delegated.context.delegation?.kind, 'template_repeat', '위임의 종류가 반복이다')
    assert.deepEqual(await setTemplateRepeat(delegated.context, s.template, DAILY), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await deleteTemplateRepeat(viaToken.context, s.template), { ok: false, reason: 'forbidden' })

    // 워크스페이스의 상한 — 다른 템플릿 200개에 닻을 직접 넣는다(세는 질의가 보는 모양)
    const other = unwrap(await createTemplate(s.owner.ctx, s.ds, { title: '다른 템플릿' })).id
    await withTransaction(async (tx) => {
      const container = await tx.queryOne<{ ancestor_path: string[]; perm_scope_id: string }>(`SELECT ancestor_path, perm_scope_id FROM block WHERE id = $1`, [s.db])
      const made = await tx.query<{ id: string }>(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         SELECT gen_random_uuid(), $1, 'page', 'data_source', $2, 'z' || lpad(g::text, 4, '0'), $3::uuid[], $4, '{}'::jsonb, '{}'::jsonb, now(), now()
           FROM generate_series(1, $5::int) g
         RETURNING id`,
        [s.ws, s.ds, [...container.ancestor_path, s.db], container.perm_scope_id, MAX_REPEATS_PER_WORKSPACE - 1],
      )
      const ids = made.map((m) => m.id)
      await tx.query(`INSERT INTO page (id, data_source_id, is_template) SELECT unnest($1::uuid[]), $2, true`, [ids, s.ds])
      await tx.query(
        `INSERT INTO automation (id, workspace_id, kind, host_page_id, created_by)
         SELECT gen_random_uuid(), $1, 'template_repeat', unnest($2::uuid[]), $3`,
        [s.ws, ids, s.owner.userId],
      )
    })
    // 이미 있는 반복(s.template) + 199 = 200 — 새 반복은 거부 · 있는 반복을 다시 정하는 것은 된다
    const full = await setTemplateRepeat(s.owner.ctx, other, DAILY)
    assert.deepEqual(full, { ok: false, reason: 'too_many' })
    if (!full.ok) assert.equal(templateFailureStatus(full.reason), 409)
    okr(await setTemplateRepeat(s.owner.ctx, s.template, { ...DAILY, interval: 2 }))
    okr(await deleteTemplateRepeat(s.owner.ctx, s.template))
    okr(await setTemplateRepeat(s.owner.ctx, other, DAILY))
  })

  test('★ ⑩ 템플릿 목록에 반복이 실린다(RP-2) — 규칙 · 멈춘 까닭 · 없으면 null · 볼 수만 있어도 · 끄면 사라진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const plain = unwrap(await createTemplate(s.owner.ctx, s.ds, { title: '반복 없음' })).id
    const viewer = await joinAs(asWorkspaceId(s.ws), await createUser('목록을 보는 사람'), 'member')
    await closeToEveryone(s)
    okr(await grantAccess(s.owner.ctx, s.db, { type: 'user', id: viewer.userId }, 'view'))
    const repeatsOf = async (who: Actor) =>
      Object.fromEntries(unwrap(await listTemplates(who.ctx, s.ds)).map((t2) => [t2.id, t2.repeat]))

    // 없으면 null — 템플릿마다 한 줄(조인이 줄을 늘리지 않는다)
    assert.deepEqual(await repeatsOf(s.owner), { [s.template]: null, [plain]: null })

    // 정한 사람이 떠나 멈춘다 — 목록이 규칙과 까닭을 싣는다 · 볼 수만 있는 사람에게도
    const alice = await member(s, '떠날 사람')
    const weekly = { ...DAILY, frequency: 'weekly', interval: 2 } as const
    unwrap(await setTemplateRepeat(alice.ctx, s.template, weekly))
    assert.deepEqual((await repeatsOf(viewer))[s.template], { rule: weekly, pausedReason: null })
    await query(`UPDATE workspace_member SET status = 'removed' WHERE user_id = $1 AND workspace_id = $2`, [alice.userId, s.ws])
    assert.equal((await tick(s, '2027-01-04T00:01:00Z')).paused, 1)
    assert.deepEqual(await repeatsOf(viewer), { [s.template]: { rule: weekly, pausedReason: 'creator_left' }, [plain]: null }, '★ 멈춤이 목록에 보인다')

    // 다시 정하면 풀린다 · 끄면 null
    unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY))
    assert.deepEqual((await repeatsOf(s.owner))[s.template], { rule: DAILY, pausedReason: null })
    okr(await deleteTemplateRepeat(s.owner.ctx, s.template))
    assert.deepEqual(await repeatsOf(s.owner), { [s.template]: null, [plain]: null })
  })
})

/** 이 워크스페이스의 반복 멈춤 알림 — 받는 사람 · 표 · 묶음 열쇠. */
const pauseNotices = (s: Setup) =>
  query<{ recipient_id: string; page_id: string; group_key: string }>(
    `SELECT recipient_id, page_id, group_key FROM notification WHERE workspace_id = $1 AND kind = 'template_repeat_paused' ORDER BY created_at, recipient_id`,
    [s.ws],
  )
const failuresOf = async (templateId: string) =>
  (
    await query<{ failure_count: number; next_run_at: Date; paused_reason: string | null }>(
      `SELECT r.failure_count, r.next_run_at, r.paused_reason
         FROM automation a JOIN template_repeat r ON r.id = a.id WHERE a.kind = 'template_repeat' AND a.host_page_id = $1`,
      [templateId],
    )
  )[0]!
const boom = async (): Promise<never> => {
  throw new Error('시험용 실패')
}
const tickFailing = (s: Setup, now: string) => runTemplateRepeats(at(now), { workspaces: [s.ws], run: boom })

describe('반복 템플릿의 끝 처리 (RP-3)', () => {
  test('★ ① 멈추면 한 번 알린다 — 정한 사람 · 떠났으면 표의 구조를 고칠 수 있는 사람 · 인박스에 템플릿 · 까닭 · 표', async (t) => {
    if (skipReason) return t.skip(skipReason)
    // template_broken — 정한 사람이 아직 표를 볼 수 있다: 그 사람에게만
    {
      const s = await setup()
      const alice = await member(s, '정한 사람')
      unwrap(await setTemplateRepeat(alice.ctx, s.template, DAILY))
      await query(`UPDATE page SET is_template = false WHERE id = $1`, [s.template])
      assert.equal((await tick(s, '2027-01-04T00:01:00Z')).paused, 1)
      assert.equal((await repeatOf(s.template))?.paused_reason, 'template_broken')
      assert.deepEqual(
        (await pauseNotices(s)).map((n) => [n.recipient_id, n.page_id]),
        [[alice.userId, s.db]],
        '★ 정한 사람에게만 · 표로',
      )
      // 인박스 — 템플릿의 지금 이름 · 까닭 코드 · 줄의 페이지는 표
      await query(`UPDATE page SET is_template = true WHERE id = $1`, [s.template])
      const item = (await listInbox(alice.ctx)).find((i) => i.kind === 'template_repeat_paused')
      assert.ok(item, '정한 사람의 인박스에 선다')
      assert.deepEqual([item.pageId, item.repeatPause], [s.db, { templateTitle: '주간 회의', reason: 'template_broken' }])
      assert.equal((await listInbox(s.owner.ctx)).some((i) => i.kind === 'template_repeat_paused'), false, '정한 사람이 아닌 소유자에게는 없다')
    }
    // creator_left — 정한 사람이 떠났다: 표의 구조를 고칠 수 있는 사람(소유자)에게
    {
      const s = await setup()
      const alice = await member(s, '떠날 사람')
      unwrap(await setTemplateRepeat(alice.ctx, s.template, DAILY))
      await query(`UPDATE workspace_member SET status = 'removed' WHERE user_id = $1 AND workspace_id = $2`, [alice.userId, s.ws])
      assert.equal((await tick(s, '2027-01-04T00:01:00Z')).paused, 1)
      assert.deepEqual((await pauseNotices(s)).map((n) => [n.recipient_id, n.page_id]), [[s.owner.userId, s.db]], '★ 떠난 사람이 아니라 소유자에게')
      const item = (await listInbox(s.owner.ctx)).find((i) => i.kind === 'template_repeat_paused')
      assert.deepEqual(item?.repeatPause, { templateTitle: '주간 회의', reason: 'creator_left' })
    }
    // no_permission — 정한 사람이 표를 못 보게 됐다: 볼 수 없는 사람에게 템플릿 이름을 보내지 않는다 · 고칠 수 있는 사람에게
    {
      const s = await setup()
      await closeToEveryone(s)
      const alice = await member(s, '권한을 잃을 사람')
      const bob = await member(s, '다른 관리자')
      unwrap(await setTemplateRepeat(alice.ctx, s.template, DAILY))
      okr(await revokeAccess(s.owner.ctx, s.db, { type: 'user', id: alice.userId }))
      assert.equal((await tick(s, '2027-01-04T00:01:00Z')).paused, 1)
      assert.equal((await repeatOf(s.template))?.paused_reason, 'no_permission')
      const got = (await pauseNotices(s)).map((n) => n.recipient_id).sort()
      assert.deepEqual(got, [s.owner.userId, bob.userId].sort(), '★ 표를 고칠 수 있는 사람 — 정한 사람은 못 본다')
    }
  })

  test('★ ② 한 번만 — 이미 멈춘 반복을 다시 멈춰도 알림은 그대로 · 다시 정해 풀린 뒤 또 멈추면 다시 알린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY))
    const id = (await repeatOf(s.template))!.id
    const pauseAt = (reason: 'no_permission' | 'failing', now: string) => withTransaction((tx) => pauseRepeatIn(tx, id, reason, at(now)))

    assert.equal(await pauseAt('no_permission', '2027-01-04T00:01:00Z'), true)
    assert.equal(await pauseAt('no_permission', '2027-01-04T00:02:00Z'), false, '이미 멈췄다')
    assert.equal(await pauseAt('failing', '2027-01-04T00:03:00Z'), false, '다른 까닭으로도 다시 멈추지 않는다')
    assert.equal((await pauseNotices(s)).length, 1, '★ 멈춤 하나에 알림 하나')
    assert.equal((await repeatOf(s.template))?.paused_reason, 'no_permission', '처음 까닭이 남는다')
    // 멈춘 반복은 워커가 고르지 않는다 — 알림이 늘지 않는다
    assert.equal((await tick(s, '2027-01-09T00:00:00Z')).paused, 0)
    assert.equal((await pauseNotices(s)).length, 1)

    // 다시 정하면(PUT) 풀리고, 또 멈추면 새 멈춤이라 다시 알린다
    unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY, at('2027-01-09T00:10:00Z')))
    assert.equal(await pauseAt('failing', '2027-01-09T00:20:00Z'), true)
    const notices = await pauseNotices(s)
    assert.equal(notices.length, 2)
    assert.notEqual(notices[0]!.group_key, notices[1]!.group_key, '멈춤마다 다른 줄')
  })

  test('★ ③ 던지는 회차는 물린다(1 · 5 · 30분 · 2시간) · 다섯 번째에 failing 으로 멈추고 알린다 · 그 전에는 알리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY))
    const steps: readonly [string, number, string][] = [
      // [그 판의 지금, 그 뒤 실패 수, 그 뒤 다음 시도]
      ['2027-01-04T00:01:00Z', 1, '2027-01-04T00:02:00.000Z'],
      ['2027-01-04T00:02:00Z', 2, '2027-01-04T00:07:00.000Z'],
      ['2027-01-04T00:07:00Z', 3, '2027-01-04T00:37:00.000Z'],
      ['2027-01-04T00:37:00Z', 4, '2027-01-04T02:37:00.000Z'],
    ]
    for (const [now, count, nextAt] of steps) {
      const outcome = await tickFailing(s, now)
      assert.equal(outcome.failed, 1, now)
      const row = await failuresOf(s.template)
      assert.deepEqual([row.failure_count, iso(row.next_run_at), row.paused_reason], [count, nextAt, null], `${now} — 실패는 롤백과 상관없이 남는다`)
      // 물린 동안 앞당겨 돌면 고르지 않는다
      assert.equal((await tickFailing(s, new Date(at(now).getTime() + 30_000).toISOString())).failed, 0, '★ 물린 동안은 고르지 않는다')
      assert.equal((await pauseNotices(s)).length, 0, '멈추기 전에는 알리지 않는다')
    }
    // 다섯째 — 멈춘다
    const last = await tickFailing(s, '2027-01-04T02:37:00Z')
    assert.deepEqual([last.failed, last.paused], [1, 1])
    const row = await failuresOf(s.template)
    assert.deepEqual([row.failure_count, row.paused_reason], [5, 'failing'])
    assert.deepEqual((await pauseNotices(s)).map((n) => n.recipient_id), [s.owner.userId], '★ 정한 사람에게 한 번')
    assert.equal((await tickFailing(s, '2027-01-05T00:00:00Z')).failed, 0, '멈춘 반복은 고르지 않는다')
    assert.equal((await pauseNotices(s)).length, 1)
    assert.equal(unwrap(await getTemplateRepeat(s.owner.ctx, s.template))?.pausedReason, 'failing')

    // 다시 정하면 풀리고 실패 수가 0 으로 돌아온다
    unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY, at('2027-01-05T00:00:00Z')))
    const resumed = await failuresOf(s.template)
    assert.deepEqual([resumed.failure_count, resumed.paused_reason], [0, null])
  })

  test('★ ④ 성공하면 실패 수가 0 으로 — 연달아가 아니면 멈추지 않는다 · 건너뛰어도 0', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    unwrap(await setTemplateRepeat(s.owner.ctx, s.template, DAILY))
    await tickFailing(s, '2027-01-04T00:01:00Z')
    await tickFailing(s, '2027-01-04T00:02:00Z')
    assert.equal((await failuresOf(s.template)).failure_count, 2)
    // 물림이 풀린 뒤 진짜 회차 — 만들고 0
    assert.equal((await tick(s, '2027-01-04T00:07:00Z')).created, 1)
    const row = await failuresOf(s.template)
    assert.deepEqual([row.failure_count, row.paused_reason, iso(row.next_run_at)], [0, null, '2027-01-05T00:00:00.000Z'])
    assert.equal((await rowsOf(s)).length, 1)
    // 휴지통이라 건너뛴 회차도 0
    await tickFailing(s, '2027-01-05T00:01:00Z')
    assert.equal((await failuresOf(s.template)).failure_count, 1)
    okr(await deleteTemplate(s.owner.ctx, s.template))
    assert.equal((await tick(s, '2027-01-05T00:02:00Z')).skipped, 1)
    assert.equal((await failuresOf(s.template)).failure_count, 0)
    assert.equal((await pauseNotices(s)).length, 0)
  })

  test('★ ⑤ 상한 경합 — 199개에서 둘이 동시에 정하면 하나만(409) · 잠금을 센 뒤에도 붙든다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const s = await setup()
    const [one, two] = [s.template, unwrap(await createTemplate(s.owner.ctx, s.ds, { title: '두 번째' })).id]
    await withTransaction(async (tx) => {
      const container = await tx.queryOne<{ ancestor_path: string[]; perm_scope_id: string }>(`SELECT ancestor_path, perm_scope_id FROM block WHERE id = $1`, [s.db])
      const made = await tx.query<{ id: string }>(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         SELECT gen_random_uuid(), $1, 'page', 'data_source', $2, 'z' || lpad(g::text, 4, '0'), $3::uuid[], $4, '{}'::jsonb, '{}'::jsonb, now(), now()
           FROM generate_series(1, $5::int) g
         RETURNING id`,
        [s.ws, s.ds, [...container.ancestor_path, s.db], container.perm_scope_id, MAX_REPEATS_PER_WORKSPACE - 1],
      )
      const ids = made.map((m) => m.id)
      await tx.query(`INSERT INTO page (id, data_source_id, is_template) SELECT unnest($1::uuid[]), $2, true`, [ids, s.ds])
      await tx.query(
        `INSERT INTO automation (id, workspace_id, kind, host_page_id, created_by)
         SELECT gen_random_uuid(), $1, 'template_repeat', unnest($2::uuid[]), $3`,
        [s.ws, ids, s.owner.userId],
      )
    })
    // 센 뒤 · 넣기 전에 둘이 함께 서게 붙든다 — 잠금이 있으면 둘째가 들어오지 못해 첫째가 시간 초과로 나간다(결정적 · 1.5초)
    let arrived = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const hold = async () => {
      arrived += 1
      if (arrived === 2) release()
      await Promise.race([gate, new Promise((resolve) => setTimeout(resolve, 1500))])
    }
    const results = await Promise.all([
      setTemplateRepeat(s.owner.ctx, one, DAILY, new Date(), { afterCount: hold }),
      setTemplateRepeat(s.owner.ctx, two, DAILY, new Date(), { afterCount: hold }),
    ])
    assert.deepEqual(results.map((r) => r.ok).sort(), [false, true], '★ 하나만 정해진다')
    const refused = results.find((r) => !r.ok)
    assert.deepEqual(refused, { ok: false, reason: 'too_many' })
    if (refused && !refused.ok) assert.equal(templateFailureStatus(refused.reason), 409)
    const total = await query<{ n: number }>(`SELECT count(*)::int AS n FROM automation WHERE workspace_id = $1 AND kind = 'template_repeat'`, [s.ws])
    assert.equal(total[0]!.n, MAX_REPEATS_PER_WORKSPACE, '★ 200 을 넘지 않는다')
  })
})

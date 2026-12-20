/**
 * 옮기기 창의 목적지 목록 — 창을 열 때 묻는다 (MT-1 · F-02-08 · DB 필요)
 *
 * 정본: 00-canonical-data-model.md [보강 MT-1] · [보강 TI-2] ⑥. 권한 · 못 보는 조상의 이름은 `page-permissions.db.test.ts`, 휴지통은
 * `trash.db.test.ts`, 아이콘은 `page-icon-surfaces.db.test.ts` 가 이 함수로 본다. 이 파일이 지키는 것.
 *
 *   ① ★ 규칙 — 자기 · 자손 · 자기 항목의 페이지 · 템플릿 행 · 휴지통은 없고 다른 페이지는 있다
 *   ② ★ 거르기는 질의 안이다 — 자손이 상한(50)보다 많아도 목록은 비지 않는다
 *   ③ 차례 — 빈 검색어면 지금 놓인 부모가 맨 위 · 검색어면 앞 글자 먼저 · `%` · `_` 는 글자
 *   ④ ★ 상한과 `more` — 50 · 51번째가 있으면 more · 찾으면 줄어든다
 *   ⑤ ★ 거부 — 못 보면 not_found(404) · 보기만이면 forbidden(403) · 옮기기와 같은 답
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createDatabase } from '../database/database.ts'
import { createRow } from '../database/row.ts'
import { createTemplate } from '../database/template.ts'
import type { BlockId } from '../ids.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import type { Level } from '../permissions/levels.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { recordVisit } from '../nav/recent.ts'
import { moveStatusFor } from './move-http.ts'
import { MOVE_TARGET_LIMIT, MoveError, movePage, searchMoveTargets } from './move-page.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { trashPage } from './trash.ts'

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

async function workspace(): Promise<{ owner: Actor; member: Actor }> {
  const workspaceId = await createBareWorkspace('옮길 곳')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const member = await joinAs(workspaceId, await createUser('멤버'), 'member')
  return { owner, member }
}

const mk = async (actor: Actor, title: string, parent: string | null = null): Promise<BlockId> =>
  (await createPage(actor.ctx, { parentPageId: parent as BlockId | null, title: titleFromPlainText(title) })).id

async function restrict(owner: Actor, member: Actor, pageId: string, level: Level | null): Promise<void> {
  assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  if (level !== null) assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: member.userId }, level)).ok, true)
  assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
}

const ask = async (actor: Actor, id: string, q = '') => searchMoveTargets(actor.ctx, id as BlockId, q)
const idsOf = (r: { targets: readonly { id: string }[] }) => r.targets.map((t) => t.id as string)

async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run
    return 'ok'
  } catch (e) {
    if (e instanceof MoveError) return e.code
    throw e
  }
}

describe('① 규칙', () => {
  test('★ 자기 · 자손 · 자기 항목의 페이지 · 템플릿 행 · 휴지통은 없고 다른 페이지는 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const moving = await mk(owner, '옮길 것')
    const child = await mk(owner, '자식', moving)
    const grand = await mk(owner, '손자', child)
    const other = await mk(owner, '다른 페이지')
    const dead = await mk(owner, '버린 페이지')
    await trashPage(owner.ctx, dead)

    const made = await createDatabase(owner.ctx, { name: '표' })
    assert.ok(made.ok)
    const row = await createRow(owner.ctx, made.value.dataSourceId, {})
    assert.ok(row.ok)
    const template = await createTemplate(owner.ctx, made.value.dataSourceId, { title: '템플릿 행 이름' })
    assert.ok(template.ok)

    const ids = idsOf(await ask(owner, moving))
    for (const absent of [moving, child, grand, dead, template.value.id]) assert.ok(!ids.includes(absent), `없어야 할 것이 있다: ${absent}`)
    assert.ok(ids.includes(other))
    assert.ok(ids.includes(row.value.id), '보통 행의 페이지는 목적지다')
    assert.ok(!idsOf(await ask(owner, moving, '템플릿')).includes(template.value.id), '템플릿 행이 검색에 나왔다')

    // 데이터베이스를 옮길 때는 자기 항목(행)이 자손이라 빠진다
    const dbIds = idsOf(await ask(owner, made.value.id))
    assert.ok(!dbIds.includes(row.value.id), '자기 항목이 목적지에 있다')
    assert.ok(dbIds.includes(other))
  })

  test('★ 옮긴 뒤에도 새 자손이 빠진다 — 색인의 조상 목록이 이동을 따라간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const a = await mk(owner, '가')
    const b = await mk(owner, '나')
    const b1 = await mk(owner, '나의 아래', b)
    const free = await mk(owner, '다')
    assert.deepEqual(idsOf(await ask(owner, a)).sort(), [b, b1, free].sort())
    await movePage(owner.ctx, b, a)
    assert.deepEqual(idsOf(await ask(owner, a)), [free], '옮겨 온 서브트리가 자손인데 목록에 있다')
    assert.ok(!idsOf(await ask(owner, b)).includes(b1))
  })

  test('★ 거르기는 질의 안이다 — 자손이 상한보다 많아도 다른 페이지가 나온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const moving = await mk(owner, '가장 먼저')
    for (let i = 0; i < MOVE_TARGET_LIMIT + 10; i += 1) await mk(owner, `자손 ${i}`, moving)
    const other = await mk(owner, '다른 페이지')
    const r = await ask(owner, moving)
    assert.deepEqual(idsOf(r), [other], '자손을 뽑은 뒤에 거르면 빈 목록이 된다')
    assert.equal(r.more, false)
  })
})

describe('③ 차례', () => {
  test('빈 검색어 — 지금 놓인 부모가 맨 위, 그다음 내가 최근 연 페이지', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const a = await mk(owner, 'A 가장 먼저 만든')
    const b = await mk(owner, 'B')
    const parent = await mk(owner, 'Z 지금 부모')
    const moving = await mk(owner, '옮길 것', parent)
    await recordVisit(owner.ctx, b)
    const ids = idsOf(await ask(owner, moving))
    assert.equal(ids[0], parent, '지금 놓인 부모가 맨 위가 아니다')
    assert.equal(ids[1], b, '최근 연 페이지가 그다음이 아니다')
    assert.ok(ids.includes(a))
  })

  test('검색어 — 앞 글자 먼저 · 제목에 든 것도 · `%` `_` 는 글자 · 경로로는 찾지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const moving = await mk(owner, '옮길 것')
    const inside = await mk(owner, '보고서 모음')
    const starts = await mk(owner, '월간 보고서')
    const prefix = await mk(owner, '보고 시작')
    const pct = await mk(owner, '100% 달성')
    const plain = await mk(owner, '100 달성')
    const under = await mk(owner, '아래 페이지', inside)

    const found = idsOf(await ask(owner, moving, '보고'))
    assert.deepEqual(found.slice(0, 2).sort(), [inside, prefix].sort(), '그 글자로 시작하는 제목이 먼저가 아니다')
    assert.equal(found[2], starts, '제목 가운데에 든 것은 시작하는 것 뒤다')
    assert.ok(!found.includes(under), '상위 페이지의 이름으로 경로 검색이 걸렸다')

    assert.deepEqual(idsOf(await ask(owner, moving, '100%')), [pct], '`%` 가 패턴으로 읽혔다')
    assert.ok(!idsOf(await ask(owner, moving, '%')).includes(plain), '`%` 가 모든 글자로 읽혔다')
    assert.deepEqual(idsOf(await ask(owner, moving, '_')), [], '`_` 가 한 글자로 읽혔다')
    assert.ok(idsOf(await ask(owner, moving, 'x'.repeat(300))).length === 0)
  })
})

describe('④ 상한과 more', () => {
  test('★ 50개까지 · 51번째가 있으면 more · 찾으면 줄어든다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const moving = await mk(owner, '옮길 것')
    for (let i = 0; i < MOVE_TARGET_LIMIT; i += 1) await mk(owner, `칸 ${String(i).padStart(2, '0')}`)
    let r = await ask(owner, moving)
    assert.equal(r.targets.length, MOVE_TARGET_LIMIT)
    assert.equal(r.more, false, '정확히 상한이면 more 가 아니다')
    await mk(owner, '하나 더')
    r = await ask(owner, moving)
    assert.equal(r.targets.length, MOVE_TARGET_LIMIT)
    assert.equal(r.more, true)
    r = await ask(owner, moving, '하나 더')
    assert.equal(r.targets.length, 1)
    assert.equal(r.more, false)
  })
})

describe('⑤ 거부', () => {
  test('★ 못 보면 not_found(404) · 보기만이면 forbidden(403) · 고칠 수 있으면 목록 — 옮기기와 같은 답', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace()
    const hidden = await mk(owner, '비공개')
    await restrict(owner, member, hidden, null)
    const viewable = await mk(owner, '보기만')
    await restrict(owner, member, viewable, 'view')
    const editable = await mk(owner, '고칠 수 있음')
    await restrict(owner, member, editable, 'edit')

    assert.equal(await codeOf(ask(member, hidden)), 'not_found')
    assert.equal(await codeOf(ask(member, viewable)), 'forbidden')
    assert.equal(await codeOf(ask(member, editable)), 'ok')
    assert.equal(await codeOf(ask(member, '00000000-0000-4000-8000-000000000000')), 'not_found')
    const dead = await mk(owner, '버린 것')
    await trashPage(owner.ctx, dead)
    assert.equal(await codeOf(ask(owner, dead)), 'not_found')
    assert.deepEqual([moveStatusFor('not_found'), moveStatusFor('forbidden')], [404, 403])
  })
})

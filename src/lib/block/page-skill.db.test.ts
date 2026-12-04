/**
 * 페이지의 스킬 표시 — 만들기 · 풀기 · 설명 고치기 (68번 트랙 SK-1 · F-10-19 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SK-1]
 *
 *   ① ★ 만들기 · 설명 · 풀기 — 같으면 쓰지 않는다(version 그대로 · 활동 없음) · 풀면 설명도 없다 · 공백을 접는다
 *   ② ★ 권한 — 편집(edit_content) 있는 멤버만 · 읽기만 · 게스트(편집 권한이 있어도) · 잠긴 페이지 · 휴지통 · 볼 수 없는 페이지 — 거부는 아무것도 바꾸지 않는다
 *   ③ ★ 데이터베이스 행 페이지도 스킬이 된다(정본 C-3 — 행도 type='page' 블록)
 *   ④ ★ 활동 — page.skill_changed 의 payload 는 change 코드 하나
 *   ⑤ CHECK — 비페이지 블록 · 설명만(스킬 아님) · 설명 길이 · 앞뒤 공백
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createUser, joinAs, probeDatabase, makeFixture, type Fixture } from '../testing/db-fixtures.ts'
import { createPage, PageError, titleFromPlainText } from './page.ts'
import { normalizeSkillDescription, setPageSkill } from './page-skill.ts'
import { trashPage } from './trash.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { createDatabase } from '../database/database.ts'
import { createRow } from '../database/row.ts'
import { query } from '../db/pool.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
let fx: Fixture

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  fx = await makeFixture()
})

after(async () => {
  const { closePool } = await import('../db/pool.ts')
  await closePool()
})

const title = (s: string) => titleFromPlainText(s)
const row = (id: string) => query<{ is_skill: boolean; skill_description: string | null; version: string }>(`SELECT is_skill, skill_description, version FROM block WHERE id = $1`, [id])
const events = (pageId: string) => query<{ type: string; payload: Record<string, string>; actor_id: string }>(`SELECT type, payload, actor_id FROM activity_event WHERE page_id = $1 AND type = 'page.skill_changed' ORDER BY created_at, id`, [pageId])

const must = <T>(r: { ok: boolean; value?: T; reason?: string }, what: string): T => {
  if (!r.ok) throw new Error(`${what} 준비 실패: ${r.reason}`)
  return r.value as T
}

async function rejects(code: PageError['code'], run: () => Promise<unknown>): Promise<void> {
  await assert.rejects(run, (e: unknown) => e instanceof PageError && e.code === code, `PageError(${code}) 이어야 한다`)
}

describe('normalizeSkillDescription — 순수', () => {
  test('공백을 접고 자른다 · 비면 null · 300자(코드포인트)를 넘으면 undefined', () => {
    assert.equal(normalizeSkillDescription('  주간   리포트\n만들기 '), '주간 리포트 만들기')
    assert.equal(normalizeSkillDescription(' \n '), null)
    assert.equal(normalizeSkillDescription('가'.repeat(300)), '가'.repeat(300))
    assert.equal(normalizeSkillDescription('가'.repeat(301)), undefined)
    assert.equal(normalizeSkillDescription('😀'.repeat(300))?.length, 600, '코드포인트로 센다')
    assert.equal(normalizeSkillDescription('😀'.repeat(301)), undefined)
  })
})

describe('스킬 표시 명령', () => {
  test('★ 만들기 · 설명 고치기 · 같으면 쓰지 않기 · 풀기 — 활동은 바뀐 때만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await createPage(fx.owner.ctx, { title: title('주간 리포트 절차') })
    assert.deepEqual((await row(page.id))[0], { is_skill: false, skill_description: null, version: (await row(page.id))[0].version })

    const made = await setPageSkill(fx.owner.ctx, page.id, { isSkill: true, description: '  매주   월요일에\n리포트를 만든다 ' })
    assert.deepEqual(made, { isSkill: true, description: '매주 월요일에 리포트를 만든다', changed: true })
    const v1 = (await row(page.id))[0]
    assert.equal(v1.is_skill, true)
    assert.equal(v1.skill_description, '매주 월요일에 리포트를 만든다')

    const same = await setPageSkill(fx.owner.ctx, page.id, { isSkill: true, description: '매주 월요일에 리포트를 만든다' })
    assert.equal(same.changed, false)
    assert.equal((await row(page.id))[0].version, v1.version, '같으면 version 이 그대로')

    const described = await setPageSkill(fx.owner.ctx, page.id, { description: '새 설명' })
    assert.deepEqual(described, { isSkill: true, description: '새 설명', changed: true })
    const kept = await setPageSkill(fx.owner.ctx, page.id, { isSkill: true })
    assert.equal(kept.description, '새 설명', '설명을 주지 않으면 그대로')
    const cleared = await setPageSkill(fx.owner.ctx, page.id, { description: null })
    assert.deepEqual(cleared, { isSkill: true, description: null, changed: true })

    await setPageSkill(fx.owner.ctx, page.id, { description: '다시' })
    const off = await setPageSkill(fx.owner.ctx, page.id, { isSkill: false })
    assert.deepEqual(off, { isSkill: false, description: null, changed: true })
    assert.equal((await row(page.id))[0].skill_description, null, '풀면 설명도 없다')
    assert.equal((await setPageSkill(fx.owner.ctx, page.id, { isSkill: false })).changed, false)

    assert.deepEqual(
      (await events(page.id)).map((e) => [e.type, e.payload, e.actor_id]),
      [
        ['page.skill_changed', { change: 'enabled' }, fx.owner.userId],
        ['page.skill_changed', { change: 'described' }, fx.owner.userId],
        ['page.skill_changed', { change: 'described' }, fx.owner.userId],
        ['page.skill_changed', { change: 'described' }, fx.owner.userId],
        ['page.skill_changed', { change: 'disabled' }, fx.owner.userId],
      ],
    )
  })

  test('잘못된 설명 — 300자 초과 · 풀면서 설명 · 스킬이 아닌 페이지에 설명만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await createPage(fx.owner.ctx, { title: title('설명 시험') })
    await rejects('invalid_skill', () => setPageSkill(fx.owner.ctx, page.id, { isSkill: true, description: 'x'.repeat(301) }))
    await rejects('invalid_skill', () => setPageSkill(fx.owner.ctx, page.id, { description: '먼저 스킬로' }))
    await rejects('invalid_skill', () => setPageSkill(fx.owner.ctx, page.id, { isSkill: false, description: '풀면서' }))
    assert.equal((await row(page.id))[0].is_skill, false)
    // 빈 설명(공백만)은 설명 없음으로 — 스킬은 선다
    const empty = await setPageSkill(fx.owner.ctx, page.id, { isSkill: true, description: '   ' })
    assert.deepEqual(empty, { isSkill: true, description: null, changed: true })
  })

  test('★ 권한 — 읽기만 · 게스트(편집 권한이 있어도) · 잠금 · 휴지통 · 볼 수 없는 페이지: 아무것도 바뀌지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await createPage(fx.owner.ctx, { title: title('권한 시험'), privateTop: true })

    const reader = await joinAs(fx.workspaceId, await createUser('SK1 읽기만'), 'member')
    await rejects('not_found', () => setPageSkill(reader.ctx, page.id, { isSkill: true }))
    must(await grantAccess(fx.owner.ctx, page.id, { type: 'user', id: reader.userId }, 'view'), '보기')
    await rejects('forbidden', () => setPageSkill(reader.ctx, page.id, { isSkill: true }))

    const guest = await joinAs(fx.workspaceId, await createUser('SK1 게스트'), 'guest')
    must(await grantAccess(fx.owner.ctx, page.id, { type: 'user', id: guest.userId }, 'edit'), '게스트 편집')
    await rejects('forbidden', () => setPageSkill(guest.ctx, page.id, { isSkill: true, description: '주입' }))

    must(await setPageLock(fx.owner.ctx, page.id, true), '잠금')
    await rejects('locked', () => setPageSkill(fx.owner.ctx, page.id, { isSkill: true }))
    must(await setPageLock(fx.owner.ctx, page.id, false), '풀기')
    assert.equal((await row(page.id))[0].is_skill, false)
    assert.equal((await events(page.id)).length, 0, '거부는 활동을 남기지 않는다')

    const editor = await joinAs(fx.workspaceId, await createUser('SK1 편집자'), 'member')
    must(await grantAccess(fx.owner.ctx, page.id, { type: 'user', id: editor.userId }, 'edit'), '편집')
    assert.equal((await setPageSkill(editor.ctx, page.id, { isSkill: true })).changed, true, '편집 권한이 있는 멤버는 된다')

    const gone = await createPage(fx.owner.ctx, { title: title('지울 스킬') })
    await setPageSkill(fx.owner.ctx, gone.id, { isSkill: true })
    await trashPage(fx.owner.ctx, asBlockId(gone.id))
    await rejects('not_found', () => setPageSkill(fx.owner.ctx, gone.id, { isSkill: false }))
  })

  test('★ 데이터베이스 행 페이지도 스킬이 된다(C-3 — 행도 type=page 블록)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const table = must(await createDatabase(fx.owner.ctx, { name: 'SK1 표' }), '표')
    const made = must(await createRow(fx.owner.ctx, table.dataSourceId, {}), '행')
    const id = made.id
    const set = await setPageSkill(fx.owner.ctx, id, { isSkill: true, description: '행에 세운 스킬' })
    assert.equal(set.isSkill, true)
    assert.equal((await row(id))[0].is_skill, true)
  })

  test('★ CHECK — 비페이지 블록 · 설명만 · 설명 길이 · 앞뒤 공백 · 빈 글', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await createPage(fx.owner.ctx, { title: title('CHECK 시험') })
    const bad = async (label: string, constraint: string, sql: string, params: unknown[]) => {
      await assert.rejects(
        () => query(sql, params),
        (e: unknown) => (e as { code?: string; constraint?: string }).code === '23514' && (e as { constraint?: string }).constraint === constraint,
        `${label} — ${constraint} 가 거부해야 한다`,
      )
    }
    const set = `UPDATE block SET is_skill = $2, skill_description = $3 WHERE id = $1`
    await bad('설명만(스킬 아님)', 'ck_block_skill_description_on', set, [page.id, false, '설명만'])
    await bad('빈 글', 'ck_block_skill_description_shape', set, [page.id, true, ''])
    await bad('301자', 'ck_block_skill_description_shape', set, [page.id, true, 'x'.repeat(301)])
    await bad('앞 공백', 'ck_block_skill_description_shape', set, [page.id, true, ' x'])
    await bad('끝 줄바꿈', 'ck_block_skill_description_shape', set, [page.id, true, 'x\n'])
    await query(set, [page.id, true, 'x'.repeat(300)]) // 300자는 통과
    await query(set, [page.id, true, 'a b']) // 가운데 공백은 통과
    await query(set, [page.id, true, 'x'])
    // 비페이지 블록
    const para = await query<{ id: string }>(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES (gen_random_uuid(), $1, 'paragraph', 'block', $2, 'sk1-para', ARRAY[$2]::uuid[], $2, '{}'::jsonb, '{}'::jsonb, now(), now()) RETURNING id`,
      [fx.workspaceId, page.id],
    )
    await bad('★ 문단이 스킬', 'ck_block_skill_page_only', `UPDATE block SET is_skill = true WHERE id = $1`, [para[0].id])
  })
})

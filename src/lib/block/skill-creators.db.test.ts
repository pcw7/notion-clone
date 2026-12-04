/**
 * 스킬 — "스킬을 만들 수 있는 사람" 설정 · 목록 · 복제 (68번 트랙 SK-2 · F-10-19 · DB · Valkey)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SK-1] 의 SK-2 절
 *
 *   ① ★ "관리자만" — 멤버의 켜기 · 설명 고치기 거부 · 끄기는 됨 · 관리자(멤버 관리자 · 소유자)는 됨 · 거부는 아무것도 바꾸지 않는다 · 바꿔도 이미 있는 스킬은 그대로
 *   ② ★ 설정을 바꾸는 사람은 소유자뿐 · 감사 로그에 앞뒤 값이 남는다 · 잘못된 값 거부
 *   ③ ★ 목록 — 볼 수 없는 스킬은 없다(MCP 의 search-skills 와 같은 읽기) · 화면의 `readSkillView` 가 이 사람의 할 수 있는 일을 정확히 말한다
 *   ④ ★ 복제 · 템플릿으로 만든 사본은 스킬이 아니다(스킬은 일부러 세우는 표시 — 저장된 프롬프트가 퍼지지 않게)
 *   ⑤ ★ MCP 의 create-pages · update-page 의 is_skill 도 같은 명령이라 같은 설정을 따른다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createApiToken } from '../api/api-token.ts'
import { query } from '../db/pool.ts'
import { createDatabase } from '../database/database.ts'
import { createTemplate, createRowFromTemplate } from '../database/template.ts'
import { reset } from '../rate-limit.ts'
import { MCP_RATE_NAMESPACE, MCP_SEARCH_RATE_NAMESPACE, handleMcpPost } from '../mcp/server.ts'
import { updateSetting, readSettings } from '../settings/settings.ts'
import { grantAccess } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { createPage, PageError, titleFromPlainText } from './page.ts'
import { setPageSkill, readSkillView } from './page-skill.ts'
import { duplicatePage } from './duplicate.ts'
import { canSeeSkillList, listVisibleSkills } from './skill-list.ts'
import { setPageLock } from '../permissions/lock.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

before(async () => {
  process.env.AUTH_SECRET ||= 'test-secret-for-mcp-digest-0123456789'
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  try {
    const { getValkey } = await import('../valkey.ts')
    await getValkey().ping()
  } catch (e) {
    skipReason = `Valkey 사용 불가: ${(e as Error).message.split('\n')[0]}`
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  const { closePool } = await import('../db/pool.ts')
  await closePool()
  const { closeValkey } = await import('../valkey.ts')
  await closeValkey()
})

const title = (s: string) => titleFromPlainText(s)
const skillRow = (id: string) => query<{ is_skill: boolean; skill_description: string | null; version: string }>(`SELECT is_skill, skill_description, version FROM block WHERE id = $1`, [id])

async function office(name: string) {
  const ws = await createBareWorkspace(name)
  const owner = await joinAs(ws, await createUser(`${name} 소유자`), 'owner')
  const admin = await joinAs(ws, await createUser(`${name} 멤버 관리자`), 'membership_admin')
  const member = await joinAs(ws, await createUser(`${name} 멤버`), 'member')
  return { ws, owner, admin, member }
}

async function rejects(code: PageError['code'], run: () => Promise<unknown>): Promise<void> {
  await assert.rejects(run, (e: unknown) => e instanceof PageError && e.code === code, `PageError(${code}) 이어야 한다`)
}

const setCreators = async (who: Actor, value: unknown) => updateSetting(who.ctx, 'workspace.skill_creators', value)

describe('스킬을 만들 수 있는 사람 — 설정', () => {
  test('★ 기본은 모든 멤버 · "관리자만"이면 멤버의 켜기 · 설명 고치기가 막히고 끄기는 된다 · 관리자는 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, admin, member } = await office('SK2 설정')
    const page = await createPage(owner.ctx, { title: title('설정 시험') })

    // 기본(행 없음) — 멤버도 만든다
    assert.equal((await setPageSkill(member.ctx, page.id, { isSkill: true, description: '멤버가 세움' })).changed, true)

    assert.ok((await setCreators(owner, 'admins')).ok)
    // 이미 있는 스킬은 그대로다
    assert.deepEqual((await skillRow(page.id))[0].is_skill, true)
    const before = (await skillRow(page.id))[0]
    // 설명 고치기는 막힌다 — 아무것도 바뀌지 않는다
    await rejects('forbidden', () => setPageSkill(member.ctx, page.id, { description: '고침' }))
    assert.deepEqual((await skillRow(page.id))[0], before, '거부는 아무것도 바꾸지 않는다')
    // 끄기는 된다(안전한 쪽)
    assert.deepEqual(await setPageSkill(member.ctx, page.id, { isSkill: false }), { isSkill: false, description: null, changed: true })
    // 다시 켜기는 막힌다
    await rejects('forbidden', () => setPageSkill(member.ctx, page.id, { isSkill: true }))
    assert.equal((await skillRow(page.id))[0].is_skill, false)
    // 멤버 관리자 · 소유자는 된다
    assert.equal((await setPageSkill(admin.ctx, page.id, { isSkill: true, description: '관리자가 세움' })).changed, true)
    assert.equal((await setPageSkill(owner.ctx, page.id, { description: '소유자가 고침' })).changed, true)
    // 관리자가 세운 스킬을 멤버가 끈다
    assert.equal((await setPageSkill(member.ctx, page.id, { isSkill: false })).changed, true)

    // 되돌리면 멤버도 다시 된다
    assert.ok((await setCreators(owner, 'members')).ok)
    assert.equal((await setPageSkill(member.ctx, page.id, { isSkill: true })).changed, true)
  })

  test('★ 설정을 바꿔도 이미 있는 스킬은 그대로 둔다 · 설명도 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await office('SK2 그대로')
    const page = await createPage(owner.ctx, { title: title('그대로') })
    await setPageSkill(member.ctx, page.id, { isSkill: true, description: '남는다' })
    const before = (await skillRow(page.id))[0]
    assert.ok((await setCreators(owner, 'admins')).ok)
    assert.deepEqual((await skillRow(page.id))[0], before)
    assert.equal((await listVisibleSkills(member.ctx, [], 10)).length, 1, '목록에도 그대로 있다')
  })

  test('★ 바꾸는 사람은 소유자뿐 · 잘못된 값 거부 · 감사 로그에 앞뒤 값', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, admin, member } = await office('SK2 감사')
    for (const who of [admin, member]) {
      const r = await setCreators(who, 'admins')
      assert.equal(r.ok, false)
      assert.equal(!r.ok && r.reason, 'forbidden')
    }
    const bad = await setCreators(owner, 'nobody')
    assert.equal(!bad.ok && bad.reason, 'invalid_value')
    assert.ok((await setCreators(owner, 'admins')).ok)
    assert.ok((await setCreators(owner, 'admins')).ok, '같은 값은 감사에 남지 않는다')
    assert.ok((await setCreators(owner, 'members')).ok)
    const events = await query<{ setting_key: string; value_before: unknown; value_after: unknown; actor_user_id: string }>(
      `SELECT setting_key, value_before, value_after, actor_user_id FROM audit_event
        WHERE workspace_id = $1 AND event_type = 'workspace.setting_changed' ORDER BY occurred_at, id`,
      [ws],
    )
    assert.deepEqual(
      events.map((e) => [e.setting_key, e.value_before, e.value_after, e.actor_user_id]),
      [
        ['workspace.skill_creators', 'members', 'admins', owner.userId],
        ['workspace.skill_creators', 'admins', 'members', owner.userId],
      ],
    )
    // 소유자만 읽는다(멤버의 설정 화면에는 항목이 없다)
    assert.equal((await readSettings(owner.ctx)).some((s) => s.key === 'workspace.skill_creators'), true)
    assert.equal((await readSettings(member.ctx)).some((s) => s.key === 'workspace.skill_creators'), false)
  })
})

describe('화면의 스킬 상태 — readSkillView', () => {
  test('★ 사람 · 설정 · 잠금에 따라 할 수 있는 일을 정확히 말한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, admin, member } = await office('SK2 화면')
    const page = await createPage(owner.ctx, { title: title('화면') })
    assert.deepEqual(await readSkillView(member.ctx, page.id), { isSkill: false, description: null, canSet: true, canUnset: true, adminsOnly: false })

    await setPageSkill(owner.ctx, page.id, { isSkill: true, description: '설명' })
    assert.ok((await setCreators(owner, 'admins')).ok)
    assert.deepEqual(await readSkillView(member.ctx, page.id), { isSkill: true, description: '설명', canSet: false, canUnset: true, adminsOnly: true })
    assert.deepEqual(await readSkillView(admin.ctx, page.id), { isSkill: true, description: '설명', canSet: true, canUnset: true, adminsOnly: false })

    const other = await createPage(owner.ctx, { title: title('다른 페이지') })
    assert.deepEqual(await readSkillView(member.ctx, other.id), { isSkill: false, description: null, canSet: false, canUnset: true, adminsOnly: true })

    // 잠긴 페이지는 아무도 못 바꾼다 · 게스트 · 볼 수 없는 페이지
    await setPageLock(owner.ctx, page.id, true)
    assert.deepEqual(await readSkillView(owner.ctx, page.id), { isSkill: true, description: '설명', canSet: false, canUnset: false, adminsOnly: false })
    await setPageLock(owner.ctx, page.id, false)
    const guest = await joinAs(owner.ctx.workspaceId, await createUser('SK2 게스트'), 'guest')
    const secret = await createPage(owner.ctx, { title: title('비밀'), privateTop: true })
    assert.equal(await readSkillView(guest.ctx, secret.id), null, '볼 수 없으면 null')
    await grantAccess(owner.ctx, secret.id, { type: 'user', id: guest.userId }, 'edit')
    assert.deepEqual(await readSkillView(guest.ctx, secret.id), { isSkill: false, description: null, canSet: false, canUnset: false, adminsOnly: false })
  })
})

describe('스킬 목록 — 볼 수 있는 것만', () => {
  test('★ 볼 수 없는 스킬은 목록에 없다 · 읽을 수 있게 되면 보인다 · 게스트에게는 목록 절이 서지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await office('SK2 목록')
    const open = await createPage(owner.ctx, { title: title('열린 스킬') })
    const secret = await createPage(owner.ctx, { title: title('비밀 스킬'), privateTop: true })
    await setPageSkill(owner.ctx, open.id, { isSkill: true, description: '누구나' })
    await setPageSkill(owner.ctx, secret.id, { isSkill: true, description: '소유자만' })

    assert.deepEqual((await listVisibleSkills(member.ctx, [], 10)).map((r) => r.id), [open.id])
    assert.deepEqual((await listVisibleSkills(owner.ctx, [], 10)).map((r) => r.id).sort(), [open.id, secret.id].sort())
    await grantAccess(owner.ctx, secret.id, { type: 'user', id: member.userId }, 'view')
    assert.equal((await listVisibleSkills(member.ctx, [], 10)).length, 2)
    assert.equal(canSeeSkillList('guest'), false)
    assert.equal(canSeeSkillList('member'), true)
  })
})

describe('복제 · 템플릿 — 사본은 스킬이 아니다', () => {
  test('★ 페이지 복제 · 템플릿으로 만든 행은 스킬 표시도 설명도 물려받지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await office('SK2 복제')
    const page = await createPage(owner.ctx, { title: title('원본 스킬') })
    await setPageSkill(owner.ctx, page.id, { isSkill: true, description: '퍼지지 않는다' })
    const copy = await duplicatePage(owner.ctx, page.id)
    assert.deepEqual(
      (await skillRow(copy.page.id))[0].is_skill === false && (await skillRow(copy.page.id))[0].skill_description === null,
      true,
      '복제본은 스킬이 아니다',
    )
    assert.equal((await skillRow(page.id))[0].is_skill, true, '원본은 그대로')

    const table = await createDatabase(owner.ctx, { name: 'SK2 표' })
    assert.ok(table.ok)
    const dsId = table.ok ? table.value.dataSourceId : ''
    const tpl = await createTemplate(owner.ctx, dsId, { title: '스킬 템플릿' })
    assert.ok(tpl.ok)
    const tplId = tpl.ok ? tpl.value.id : ''
    // 템플릿 행이 스킬이라 해도(표시를 직접 세운다 — 화면은 템플릿 행에 메뉴를 세우지 않는다) 사본은 아니다
    await query(`UPDATE block SET is_skill = true, skill_description = '템플릿의 스킬' WHERE id = $1`, [tplId])
    const made = await createRowFromTemplate(owner.ctx, dsId, tplId)
    assert.ok(made.ok)
    const rowId = made.ok ? made.value.row.id : ''
    assert.equal((await skillRow(rowId))[0].is_skill, false, '템플릿으로 만든 행은 스킬이 아니다')
    assert.equal((await skillRow(rowId))[0].skill_description, null)
  })
})

describe('MCP 의 is_skill 도 같은 설정을 따른다', () => {
  const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }

  async function call(token: string, tokenId: string, name: string, args: unknown): Promise<{ text: string; isError: boolean }> {
    await reset(MCP_RATE_NAMESPACE, tokenId)
    await reset(MCP_SEARCH_RATE_NAMESPACE, tokenId)
    const res = await handleMcpPost(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${token}`,
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/call',
          'mcp-name': name,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: META } }),
      }),
    )
    const body = JSON.parse(await res.text())
    assert.equal(res.status, 200, JSON.stringify(body))
    return { text: body.result.content[0].text as string, isError: body.result.isError === true }
  }

  test('★ create-pages · update-page — "관리자만"이면 멤버는 켜기 · 설명이 막히고 끄기는 된다 · 관리자는 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await office('SK2 MCP')
    const mk = async (actor: Actor) => {
      const made = await createApiToken(actor.ctx, { name: 'SK2' })
      if (!made.ok) throw new Error(made.reason)
      return { token: made.value.token, id: made.value.summary.id }
    }
    const m = await mk(member)
    const o = await mk(owner)
    const page = await createPage(owner.ctx, { title: title('MCP 대상') })
    assert.ok((await setCreators(owner, 'admins')).ok)

    const denied = await call(m.token, m.id, 'update-page', { page_id: page.id, is_skill: true })
    assert.equal(denied.isError, true, denied.text)
    assert.equal((await skillRow(page.id))[0].is_skill, false)
    const createDenied = await call(m.token, m.id, 'create-pages', { parent: { page_id: page.id }, pages: [{ title: '막힘', is_skill: true }] })
    assert.equal(createDenied.isError, true, createDenied.text)
    assert.equal((await query(`SELECT 1 FROM block WHERE workspace_id = $1 AND is_skill`, [ws])).length, 0, '만들어지지도 않는다')

    const allowed = await call(o.token, o.id, 'update-page', { page_id: page.id, is_skill: true, skill_description: '관리자' })
    assert.equal(allowed.isError, false, allowed.text)
    assert.equal((await skillRow(page.id))[0].is_skill, true)
    const describeDenied = await call(m.token, m.id, 'update-page', { page_id: page.id, skill_description: '멤버의 주입' })
    assert.equal(describeDenied.isError, true, describeDenied.text)
    assert.equal((await skillRow(page.id))[0].skill_description, '관리자')
    const off = await call(m.token, m.id, 'update-page', { page_id: page.id, is_skill: false })
    assert.equal(off.isError, false, off.text)
    assert.equal((await skillRow(page.id))[0].is_skill, false)
  })
})

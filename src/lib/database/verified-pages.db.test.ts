/**
 * "검증됨" 탭의 읽기 — VP-1조각 (F-13-13 ⑥ · DB · 정본 [보강 VF-1] ⑪)
 *
 *   ① ★ 차례 · 상태(정확히 지금 = 만료 · 정확히 7일 뒤 = 곧 만료) · 수
 *   ② ★ 내가 맡은 것 — 소유자 칸에 내가 있거나, 비었고 검증한 사람이 나
 *   ③ ★ 휴지통의 행 · 휴지통의 데이터베이스 · 지운 속성 · 템플릿 행 · 검증 안 한 행은 빠진다
 *   ④ ★ 볼 수 없는 페이지 · 게스트 · 다른 워크스페이스 · 권한을 끊은 뒤 — 검색 결과에 없는 것은 여기에도 없다
 *   ⑤ 이름으로 찾기 · 소유자 · 데이터베이스 이름 · 검증 뒤 고침
 */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import type { SessionContext } from '../auth/session-context.ts'
import { trashPage } from '../block/trash.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { textRun } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setAccessRule } from '../permissions/access-rule.ts'
import { searchPages } from '../search/search.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase } from '../testing/db-fixtures.ts'
import { createDatabase } from './database.ts'
import { addProperty, deleteProperty } from './property.ts'
import { getSchema } from './property-schema.ts'
import { createRow, updateCells } from './row.ts'
import { createTemplate } from './template.ts'
import { verifyRow } from './verification.ts'
import { listVerifiedPages, verifiedStateOf } from './verified-pages.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

/** 이 시험이 만든 것 — 끝에 그 id 로만 지운다. */
const workspaces: string[] = []
const users: string[] = []

after(async () => {
  if (skipReason) return
  const { closePool } = await import('../db/pool.ts')
  try {
    for (const id of workspaces) await dropWorkspace(id)
    await withTransaction(async (tx) => {
      for (const table of ['user_session', 'user_email']) await tx.query(`DELETE FROM ${table} WHERE user_id = ANY($1::uuid[])`, [users])
      await tx.query(`DELETE FROM "user" WHERE id = ANY($1::uuid[])`, [users])
    })
  } finally {
    await closePool()
  }
})

async function dropWorkspace(workspaceId: string): Promise<void> {
  const pages = (await query<{ id: string }>(`SELECT id FROM block WHERE workspace_id = $1 AND type IN ('page', 'database')`, [workspaceId])).map((r) => r.id)
  await withTransaction(async (tx) => {
    for (const table of ['page_version', 'doc_update', 'doc_snapshot']) await tx.query(`DELETE FROM ${table} WHERE page_id = ANY($1::uuid[])`, [pages])
    await tx.query(`DELETE FROM acl_entry WHERE node_id = ANY($1::uuid[])`, [pages])
    for (const table of ['activity_event', 'search_document', 'block', 'billing_subscription', 'workspace_member'])
      await tx.query(`DELETE FROM ${table} WHERE workspace_id = $1`, [workspaceId])
    // 감사 로그는 쌓기만 한다(지우지 못한다) — 남은 워크스페이스는 지운 것으로 표시한다
    await tx.query(`UPDATE workspace SET deleted_at = now() WHERE id = $1 AND EXISTS (SELECT 1 FROM audit_event a WHERE a.workspace_id = $1)`, [workspaceId])
    await tx.query(`DELETE FROM workspace WHERE id = $1 AND deleted_at IS NULL`, [workspaceId])
  })
}

async function newWorkspace(name: string) {
  const id = await createBareWorkspace(name)
  workspaces.push(id)
  return id
}

async function person(workspaceId: Awaited<ReturnType<typeof createBareWorkspace>>, name: string, role: 'owner' | 'member' | 'guest') {
  const user = await createUser(name)
  users.push(user.userId)
  return joinAs(workspaceId, user, role)
}

/** 결과의 값 — 값이 없는 결과(권한 명령)는 성공만 확인한다. */
function unwrap<T>(r: { ok: true; value?: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value as T
}

const DAY = 24 * 60 * 60 * 1000

/** Business 워크스페이스의 표 하나 + 검증 속성(소유자 속성 동반). */
async function setup() {
  const ws = await newWorkspace('검증됨 탭')
  const boss = await person(ws, '대표', 'owner')
  await setWorkspacePlan(ws, 'business')
  const db = unwrap(await createDatabase(boss.ctx, { name: '지식창고' }))
  const added = unwrap(await addProperty(boss.ctx, db.dataSourceId, { name: '검증', type: 'verification' }))
  const prop = added.properties.find((p) => p.type === 'verification')!.id
  const schema = unwrap(await getSchema(boss.ctx, db.dataSourceId))
  const titleProp = schema.properties.find((p) => p.type === 'title')!.id
  const ownerProp = schema.properties.find((p) => p.name === '소유자')!.id

  /** 행 하나 — 검증하고, 만료를 `expiresInMs`(지난 값 포함 · null = 무기한)로 직접 적는다. */
  const row = async (title: string, expiresInMs: number | null | 'unverified', now = new Date(), by: SessionContext = boss.ctx) => {
    const id = unwrap(await createRow(boss.ctx, db.dataSourceId)).id
    unwrap(await updateCells(boss.ctx, id, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } as never }] }))
    if (expiresInMs === 'unverified') return id
    unwrap(await verifyRow(by, id, prop, null))
    const expires = expiresInMs === null ? null : new Date(now.getTime() + expiresInMs).toISOString()
    await query(
      `UPDATE page_property_value SET value = value || jsonb_build_object('verified_at', $3::text, 'expires_at', $4::text) WHERE page_id = $1 AND property_id = $2`,
      [id, prop, new Date(now.getTime() - 400 * DAY).toISOString(), expires],
    )
    return id
  }
  const owners = async (id: string, ...users: string[]) =>
    unwrap(await updateCells(boss.ctx, id, { cells: [{ propertyId: ownerProp, value: { type: 'people', people: users.map((u) => ({ id: u })) } as never }] }))
  return { ws, boss, db, prop, row, owners }
}

const list = (ctx: SessionContext, over: Partial<Parameters<typeof listVerifiedPages>[1]> = {}) =>
  listVerifiedPages(ctx, { state: null, mine: false, now: new Date(), ...over })
const ids = async (ctx: SessionContext, over: Parameters<typeof list>[1] = {}) => (await list(ctx, over)).items.map((i) => i.id)

test('① ★ 상태의 경계', () => {
  const now = new Date('2026-12-31T00:00:00Z')
  const at = (ms: number) => new Date(now.getTime() + ms).toISOString()
  assert.equal(verifiedStateOf(at(0), now), 'expired', '정확히 지금은 만료')
  assert.equal(verifiedStateOf(at(1), now), 'soon')
  assert.equal(verifiedStateOf(at(7 * DAY), now), 'soon', '정확히 7일 뒤는 곧 만료')
  assert.equal(verifiedStateOf(at(7 * DAY + 1), now), 'valid')
  assert.equal(verifiedStateOf(null, now), 'valid')
})

test('① ★ 차례 — 만료(오래된 것부터) → 곧 만료 → 나머지(무기한은 끝) · 같으면 제목 · 수와 거르기', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { boss, row } = await setup()
  const now = new Date()
  const forever = await row('무기한', null, now)
  const later = await row('나중', 30 * DAY, now)
  const soonB = await row('곧 나', 3 * DAY, now)
  const soonA = await row('곧 가', 3 * DAY, now)
  const edge = await row('꼭 이레', 7 * DAY, now)
  const just = await row('방금 만료', 0, now)
  const old = await row('오래 전 만료', -10 * DAY, now)
  await row('검증 안 함', 'unverified', now)

  const all = await list(boss.ctx, { now })
  assert.deepEqual(all.items.map((i) => i.id), [old, just, soonA, soonB, edge, later, forever])
  assert.deepEqual(all.counts, { all: 7, expired: 2, soon: 3, valid: 2 })
  assert.equal(all.total, 7)
  assert.equal(all.truncated, false)
  assert.deepEqual(await ids(boss.ctx, { now, state: 'expired' }), [old, just])
  assert.deepEqual(await ids(boss.ctx, { now, state: 'soon' }), [soonA, soonB, edge])
  assert.deepEqual(await ids(boss.ctx, { now, state: 'valid' }), [later, forever])
  assert.deepEqual((await list(boss.ctx, { now, state: 'soon' })).counts, all.counts, '상태를 골라도 수는 그대로')
})

test('② ★ 내가 맡은 것 — 소유자에 내가 있거나 · 소유자가 비었고 검증한 사람이 나', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { ws, boss, row, owners } = await setup()
  const mate = await person(ws, '동료', 'member')
  const third = await person(ws, '셋째', 'member')
  const ownedByMe = await row('내 소유', 30 * DAY)
  await owners(ownedByMe, mate.userId, third.userId)
  const emptyMine = await row('빈 소유 내가 검증', 31 * DAY, new Date(), mate.ctx)
  const emptyOther = await row('빈 소유 남이 검증', 32 * DAY)
  const ownedByOther = await row('남의 소유 내가 검증', 33 * DAY, new Date(), mate.ctx)
  await owners(ownedByOther, third.userId)

  assert.deepEqual(await ids(mate.ctx, { mine: true }), [ownedByMe, emptyMine])
  assert.deepEqual(await ids(third.ctx, { mine: true }), [ownedByMe, ownedByOther])
  assert.deepEqual(await ids(boss.ctx, { mine: true }), [emptyOther])

  const byId = new Map((await list(boss.ctx)).items.map((i) => [i.id, i]))
  assert.equal(byId.get(ownedByMe)!.owner, '동료 외 1명')
  assert.equal(byId.get(ownedByOther)!.owner, '셋째')
  assert.equal(byId.get(emptyMine)!.owner, '동료', '비었으면 검증한 사람')
  assert.equal(byId.get(emptyOther)!.owner, '대표')
})

test('③ ★ 휴지통의 행 · 데이터베이스 · 지운 속성 · 템플릿 행은 빠진다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { boss, db, prop, row } = await setup()
  const keep = await row('남는다', 30 * DAY)
  const trashed = await row('버린다', 30 * DAY)
  const template = unwrap(await createTemplate(boss.ctx, db.dataSourceId, { title: '틀' }))
  unwrap(await verifyRow(boss.ctx, template.id, prop, null))
  await trashPage(boss.ctx, asBlockId(trashed))
  assert.deepEqual(await ids(boss.ctx), [keep])

  const other = unwrap(await createDatabase(boss.ctx, { name: '버릴 표' }))
  const otherProp = unwrap(await addProperty(boss.ctx, other.dataSourceId, { name: '검증', type: 'verification' })).properties.find((p) => p.type === 'verification')!.id
  const inOther = unwrap(await createRow(boss.ctx, other.dataSourceId)).id
  unwrap(await verifyRow(boss.ctx, inOther, otherProp, null))
  assert.deepEqual(await ids(boss.ctx), [keep, inOther])
  await trashPage(boss.ctx, asBlockId(other.id))
  assert.deepEqual(await ids(boss.ctx), [keep], '휴지통의 데이터베이스')

  unwrap(await deleteProperty(boss.ctx, db.dataSourceId, prop))
  assert.deepEqual(await ids(boss.ctx), [], '지운 검증 속성')
})

test('④ ★ 볼 수 없는 페이지 · 게스트 · 다른 워크스페이스 · 권한을 끊은 뒤 — 검색과 같은 답', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { ws, boss, db, row } = await setup()
  const mate = await person(ws, '동료', 'member')
  const guest = await person(ws, '손님', 'guest')
  const open = await row('열린 행', 30 * DAY)
  const secret = await row('끊은 행', 31 * DAY)
  unwrap(await stopInheriting(boss.ctx, secret))
  unwrap(await grantAccess(boss.ctx, secret, { type: 'user', id: boss.userId }, 'full_access'))
  unwrap(await revokeAccess(boss.ctx, secret, { type: 'workspace_everyone', id: null }))

  /** 검색(필터로 전부)에 있는 페이지 — 목록은 그 부분집합이어야 한다. */
  const searchable = async (ctx: SessionContext) => {
    const found = await searchPages(ctx, { query: '', matchAll: true, limit: 50 })
    assert.ok(found.ok)
    return new Set(found.ok ? found.results.results.map((hit) => hit.pageId) : [])
  }
  const sameAsSearch = async (ctx: SessionContext, expected: string[]) => {
    const listed = await ids(ctx)
    assert.deepEqual(listed, expected)
    const found = await searchable(ctx)
    for (const id of [open, secret]) assert.equal(listed.includes(id), found.has(id), `검색과 다르다: ${id}`)
  }
  await sameAsSearch(boss.ctx, [open, secret])
  await sameAsSearch(mate.ctx, [open])
  await sameAsSearch(guest.ctx, [])

  unwrap(await grantAccess(boss.ctx, secret, { type: 'user', id: guest.userId }, 'view'))
  await sameAsSearch(guest.ctx, [secret])
  assert.equal((await list(guest.ctx)).items[0]!.database, null, '데이터베이스를 못 보면 이름을 주지 않는다')
  assert.equal((await list(boss.ctx)).items[0]!.database, '지식창고')

  unwrap(await revokeAccess(boss.ctx, secret, { type: 'user', id: guest.userId }))
  await sameAsSearch(guest.ctx, [])
  unwrap(await grantAccess(boss.ctx, db.id, { type: 'user', id: boss.userId }, 'full_access'))
  unwrap(await revokeAccess(boss.ctx, db.id, { type: 'workspace_everyone', id: null }))
  await sameAsSearch(mate.ctx, [])

  // 규칙이 연 행도 검색과 같이 — 스코프에 없으면 서지 않는다
  unwrap(await grantAccess(boss.ctx, db.id, { type: 'user', id: mate.userId }, 'create'))
  unwrap(await setAccessRule(boss.ctx, db.id, { dataSourceId: db.dataSourceId, source: 'created_by', level: 'edit' }))
  const found = await searchable(mate.ctx)
  for (const id of await ids(mate.ctx)) assert.ok(found.has(id), `검색에 없는 것이 섰다: ${id}`)

  const elsewhere = await setup()
  const theirs = await elsewhere.row('남의 워크스페이스', 30 * DAY)
  assert.deepEqual(await ids(elsewhere.boss.ctx), [theirs])
  assert.equal((await ids(boss.ctx)).includes(theirs), false)
})

test('⑤ 이름으로 찾기 · 상태 글 · 검증 뒤 고침 · 낮은 플랜에도 보인다', async (t) => {
  if (skipReason) return t.skip(skipReason)
  const { ws, boss, row } = await setup()
  const now = new Date()
  const apple = await row('사과 안내', 3 * DAY, now)
  const pear = await row('배 안내', -DAY, now)
  const named = await list(boss.ctx, { now, query: '사과' })
  assert.deepEqual(named.items.map((i) => i.id), [apple])
  assert.deepEqual(named.counts, { all: 1, expired: 0, soon: 1, valid: 0 }, '수는 찾은 것 안에서')
  assert.equal(named.total, 2)

  // 직접 적은 검증 시각이 400일 전이라 방금 만든 행은 "검증 뒤 고침"
  assert.equal(named.items[0]!.label, '✓ 검증됨 · 3일 남음 · 검증 뒤 고침')
  await query(`UPDATE block SET last_edited_at = $2 WHERE id = $1`, [pear, new Date(now.getTime() - 500 * DAY).toISOString()])
  assert.equal((await list(boss.ctx, { now, state: 'expired' })).items[0]!.label, '만료')

  await setWorkspacePlan(ws, 'free')
  assert.deepEqual(await ids(boss.ctx, { now }), [pear, apple])
})

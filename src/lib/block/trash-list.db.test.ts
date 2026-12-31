/**
 * 휴지통 목록의 거르기 · 쪽 넘김 · 원래 자리 · 지운 사람 · 수 (TF-1 · F-11-05 · 정본 §3.4 [보강 TF-1] · DB)
 *
 *   ① 볼 수 없는 스코프의 것은 목록 · 수 · 자리 이름 어디에도 없다
 *   ② 수 = 끝까지 넘긴 목록의 길이 · 같은 시각의 여러 줄 · 페이지와 소스가 섞여도 겹치거나 빠지지 않는다
 *   ③ 거르기마다 · 함께 · `%` `_` 가 든 제목 · 게스트
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { asBlockId } from '../ids.ts'
import { query } from '../db/pool.ts'
import { createDatabase } from '../database/database.ts'
import { addDataSource, trashDataSource } from '../database/data-source.ts'
import { createTeamspace } from '../workspace/teamspace.ts'
import { inviteGuestToPage } from '../workspace/guest.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { countTrash, listTrashPage, trashPage } from './trash.ts'
import { listTrash } from '../testing/list-trash.ts'
import { NO_TRASH_FILTERS, decodeTrashCursor, type TrashFilters } from './trash-query.ts'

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

async function workspace() {
  const id = await createBareWorkspace('휴지통 거르기')
  const owner = await joinAs(id, await createUser('박소유'), 'owner')
  const member = await joinAs(id, await createUser('김멤버'), 'member')
  return { id, owner, member }
}

const mk = async (actor: Actor, title: string, where: { parentPageId?: string; privateTop?: true; teamspaceId?: string } = {}): Promise<string> =>
  (await createPage(actor.ctx, { parentPageId: null, ...where, title: titleFromPlainText(title) } as Parameters<typeof createPage>[1])).id

const bin = (actor: Actor, id: string) => trashPage(actor.ctx, asBlockId(id))

const only = async (actor: Actor, filters: Partial<TrashFilters> = {}): Promise<string[]> =>
  (await listTrashPage(actor.ctx, { ...NO_TRASH_FILTERS, ...filters })).entries.map((e) => e.title)

/** 끝까지 넘긴 id. */
async function walk(actor: Actor, size: number, filters: TrashFilters = NO_TRASH_FILTERS): Promise<string[]> {
  const ids: string[] = []
  let raw: string | null = null
  do {
    const page = await listTrashPage(actor.ctx, filters, raw === null ? null : decodeTrashCursor(raw), size)
    assert.ok(page.entries.length > 0 || raw === null, '빈 쪽이 오지 않는다')
    ids.push(...page.entries.map((e) => e.id))
    raw = page.nextCursor
  } while (raw !== null)
  return ids
}

/** 그 페이지를 소유자만 보게 한다. */
async function hide(owner: Actor, id: string): Promise<void> {
  assert.equal((await stopInheriting(owner.ctx, id)).ok, true)
  assert.equal((await grantAccess(owner.ctx, id, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(owner.ctx, id, { type: 'workspace_everyone' })).ok, true)
}

describe('휴지통의 한 쪽 (TF-1)', () => {
  test('볼 수 없는 것은 목록 · 수 · 자리 이름 어디에도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace()
    const secret = await mk(owner, '비밀 상위')
    const shown = await mk(owner, '보이는 아랫글', { parentPageId: secret })
    const hidden = await mk(owner, '비밀 삭제')
    await hide(owner, secret)
    await hide(owner, hidden)
    // 아랫글만 멤버에게 연다 — 부모는 못 보는 채
    assert.equal((await stopInheriting(owner.ctx, shown)).ok, true)
    assert.equal((await grantAccess(owner.ctx, shown, { type: 'user', id: member.userId }, 'full_access')).ok, true)
    await bin(owner, shown)
    await bin(owner, hidden)

    const forMember = await listTrashPage(member.ctx)
    assert.deepEqual(forMember.entries.map((e) => [e.title, e.place]), [['보이는 아랫글', null]])
    assert.equal(JSON.stringify(forMember).includes('비밀'), false)
    assert.equal(await countTrash(member.ctx), 1)
    // 볼 수 없는 페이지 안을 물으면 빈 답
    assert.deepEqual(await only(member, { in: secret }), [])
    assert.deepEqual(await only(member, { q: '비밀' }), [])

    const forOwner = await listTrashPage(owner.ctx)
    assert.deepEqual(forOwner.entries.map((e) => [e.title, e.place]), [['비밀 삭제', '워크스페이스 페이지'], ['보이는 아랫글', '비밀 상위']])
    assert.equal(await countTrash(owner.ctx), 2)
    assert.deepEqual(await only(owner, { in: secret }), ['보이는 아랫글'])
  })

  test('원래 자리 · 지운 사람 · 마지막 편집자 — 거르기 하나씩과 함께', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace()
    const team = await createTeamspace(owner.ctx, { name: '디자인 팀', visibility: 'closed' })
    assert.ok(team.ok)
    const top = await mk(owner, '상위')
    const mid = await mk(owner, '중간', { parentPageId: top })
    const low = await mk(owner, '아래', { parentPageId: mid })
    const deep = await mk(owner, '맨아래', { parentPageId: low })
    const mine = await mk(owner, '내 메모', { privateTop: true })
    const inTeam = await mk(owner, '팀 글', { teamspaceId: team.value.id })
    const byMember = await mk(owner, '멤버가 고친 글')
    await query(`UPDATE block SET last_edited_by = $2 WHERE id = $1`, [byMember, member.userId])

    await bin(owner, deep)
    await bin(owner, mine)
    await bin(owner, inTeam)
    await bin(owner, byMember)
    await bin(member, mid)

    const all = (await listTrashPage(owner.ctx)).entries
    const of = (title: string) => all.find((e) => e.title === title)!
    assert.equal(of('맨아래').place, '중간 (휴지통) › 아래 (휴지통)')
    assert.equal(of('중간').place, '상위')
    assert.equal(of('내 메모').place, '개인 페이지')
    assert.equal(of('팀 글').place, '디자인 팀')
    assert.equal(of('멤버가 고친 글').place, '워크스페이스 페이지')
    assert.equal(of('중간').deletedBy, '김멤버')
    assert.equal(of('맨아래').deletedBy, '박소유')

    assert.deepEqual(await only(owner, { by: member.userId }), ['중간'])
    assert.deepEqual(await only(member, { by: 'me' }), ['중간'])
    // 마지막 편집자는 지우기 전의 사람 — 지운 사람이 아니다
    assert.deepEqual(await only(owner, { editor: member.userId }), ['멤버가 고친 글'])
    assert.equal((await only(owner, { editor: 'me' })).includes('중간'), true)
    assert.deepEqual(await only(owner, { in: 'private' }), ['내 메모'])
    assert.deepEqual(await only(owner, { in: 'workspace' }), ['중간', '멤버가 고친 글', '맨아래'])
    assert.deepEqual(await only(owner, { in: top }), ['중간', '맨아래'])
    assert.deepEqual(await only(owner, { teamspace: team.value.id }), ['팀 글'])
    // 멤버가 아닌 teamspace 는 없는 것과 같다
    assert.deepEqual(await only(member, { teamspace: team.value.id }), [])
    // 셋 + 제목은 AND
    assert.deepEqual(await only(owner, { by: 'me', editor: 'me', in: top, q: '맨' }), ['맨아래'])
    assert.deepEqual(await only(owner, { by: member.userId, editor: member.userId }), [])
  })

  test('제목의 %, _ 는 글자다 · 빈 제목은 "제목 없음" 으로 찾힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    for (const title of ['100% 달성', '1000 달성', 'a_b', 'axb', '']) await bin(owner, await mk(owner, title))
    assert.deepEqual(await only(owner, { q: '0%' }), ['100% 달성'])
    assert.deepEqual(await only(owner, { q: 'a_b' }), ['a_b'])
    assert.deepEqual(await only(owner, { q: 'AXB' }), ['axb'])
    assert.deepEqual(await only(owner, { q: '제목 없' }), [''])
    assert.deepEqual(await only(owner, { q: '\\' }), [])
  })

  test('쪽 넘기기 — 같은 시각 · 페이지와 소스가 섞여도 겹치거나 빠지지 않는다 · 수가 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { id, owner } = await workspace()
    for (let i = 0; i < 7; i += 1) await bin(owner, await mk(owner, `줄 ${i}`))
    const db = await createDatabase(owner.ctx, { name: '표' })
    assert.ok(db.ok)
    const sources: string[] = []
    for (const name of ['둘째', '셋째']) {
      const added = await addDataSource(owner.ctx, db.value.id, { name })
      assert.ok(added.ok, JSON.stringify(added))
      assert.ok((await trashDataSource(owner.ctx, added.value.dataSource.id)).ok)
      sources.push(added.value.dataSource.id)
    }
    // 모두 같은 시각(마이크로초까지)으로
    const at = '2026-01-02 03:04:05.123456+00'
    await query(`UPDATE block SET trashed_at = $2 WHERE workspace_id = $1 AND lifecycle = 'trashed'`, [id, at])
    await query(`UPDATE data_source SET trashed_at = $2 WHERE id = ANY($1::uuid[])`, [sources, at])

    const everything = (await listTrash(owner.ctx)).map((e) => e.id)
    assert.equal(everything.length, 9)
    assert.equal(await countTrash(owner.ctx), 9)
    for (const size of [1, 2, 4, 9, 50]) assert.deepEqual(await walk(owner, size), everything, `size ${size}`)
    // 소스의 자리는 그 데이터베이스까지 · 마지막 편집자 거르기에는 서지 않는다
    const listed = (await listTrashPage(owner.ctx)).entries
    assert.equal(listed.find((e) => e.kind === 'data_source')?.place, '표')
    assert.equal((await only(owner, { editor: 'me' })).includes('둘째'), false)
    assert.equal((await only(owner, { by: 'me' })).includes('둘째'), true)
    assert.deepEqual(await only(owner, { q: '셋' }), ['셋째'])
    assert.equal((await only(owner, { in: db.value.id })).sort().join(), '둘째,셋째')
  })

  test('게스트는 열어 준 것만 보고 이름 대신 "멤버" 다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { id, owner } = await workspace()
    const shared = await mk(owner, '공유 문서')
    const child = await mk(owner, '공유 아랫글', { parentPageId: shared })
    await bin(owner, await mk(owner, '남의 글'))
    const outsider = await createUser('바깥 사람')
    assert.equal((await inviteGuestToPage(owner.ctx, asBlockId(shared), outsider.email, 'edit')).ok, true)
    const guest = await joinAs(id, outsider, 'guest')
    await bin(owner, child)

    const page = await listTrashPage(guest.ctx)
    assert.deepEqual(page.entries.map((e) => [e.title, e.place, e.deletedBy]), [['공유 아랫글', '공유 문서', '멤버']])
    assert.equal(await countTrash(guest.ctx), 1)
  })
})

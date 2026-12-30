/**
 * 사이드바 항목 메뉴가 묻는 것 — `readSidebarMenu` (SM-1 · F-02-03 · F-07-16 · DB)
 *
 * 메뉴 라우트(`GET …/pages/{id}/menu`)는 **표시 전용**이다 — 명령이 다시 판정한다. 그래서 이 시험의 중심은 하나다:
 *
 *   ① 돌려준 값이 실제 명령의 결과와 같은가 — "할 수 있다" 고 했으면 명령이 되고, 아니라고 했으면 거절된다(이름 · 옮기기 · 휴지통 · 복제)
 *      권한마다(보기 · 코멘트 · 내용 편집 · 만들기 · 편집 · 전체) · 멤버와 게스트 · 페이지와 데이터베이스
 *   ② 잠긴 페이지 — 이름은 못 바꾸고(`locked`) 옮기기 · 휴지통은 된다
 *   ③ 못 보면 404 에 해당하는 null — 권한이 없는 멤버 · 없는 id · 지운 항목 · 모양이 틀린 id
 *   ④ 담긴 값 — 즐겨찾기 · 하위 페이지 수 · 지운 뒤 갈 곳 · 옮기기 고르개의 지금 자리 · 마지막 편집
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import type { Level } from '../permissions/levels.ts'
import { grantAccess } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { asBlockId, type BlockId } from '../ids.ts'
import { createPage, renamePage, titleFromPlainText } from '../block/page.ts'
import { duplicatePage } from '../block/duplicate.ts'
import { MoveError, searchMoveTargets } from '../block/move-page.ts'
import { trashPage, TrashError } from '../block/trash.ts'
import { PageError } from '../block/page.ts'
import { createDatabase, renameDatabase } from '../database/database.ts'
import { duplicateDatabase } from '../database/duplicate-database.ts'
import { setPageLock } from '../permissions/lock.ts'
import { addFavorite } from './recent.ts'
import { readSidebarMenu as readMenu } from './sidebar-menu.ts'

type Ctx = Actor['ctx']
const readSidebarMenu = (ctx: Ctx, id: string) => readMenu(ctx, id, 'Asia/Seoul')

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

/** 페이지에 줄 수 있는 레벨은 넷이다(`isGrantableLevel`) — 게스트에게는 전체 권한을 주지 않는다(`guest_level`). 데이터베이스는 여섯. */
const PAGE_LEVELS: readonly Level[] = ['view', 'comment', 'edit', 'full_access']
const DATABASE_LEVELS: readonly Level[] = ['view', 'comment', 'edit_content', 'create', 'edit', 'full_access']

async function world(): Promise<{ owner: Actor; member: Actor; guest: Actor; stranger: Actor }> {
  const workspaceId = await createBareWorkspace('사이드바 메뉴')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const member = await joinAs(workspaceId, await createUser('김멤버'), 'member')
  const guest = await joinAs(workspaceId, await createUser('이게스트'), 'guest')
  const stranger = await joinAs(workspaceId, await createUser('박낯선'), 'member')
  return { owner, member, guest, stranger }
}

const page = async (actor: Actor, title: string, opts: { parentPageId?: BlockId | null; privateTop?: boolean } = {}): Promise<BlockId> =>
  (await createPage(actor.ctx, { title: titleFromPlainText(title), ...(opts.privateTop ? { privateTop: true } : { parentPageId: opts.parentPageId ?? null }) })).id

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T => {
  assert.equal(r.ok, true, `실패: ${r.ok === false ? r.reason : ''}`)
  if (!r.ok) throw new Error('unreachable')
  return r.value
}

/** 명령이 되는가 — 거절되면 그 까닭을 돌려준다(되면 'ok'). 어떤 거절이든 던지지 않고 값으로 본다. */
async function attempt(run: () => Promise<unknown>): Promise<string> {
  try {
    const result = await run()
    // 결과 객체를 돌려주는 명령(`{ ok: false, reason }`)도 거절로 읽는다
    if (typeof result === 'object' && result !== null && 'ok' in result && (result as { ok: unknown }).ok === false) return String((result as { reason?: unknown }).reason ?? 'rejected')
    return 'ok'
  } catch (e) {
    if (e instanceof MoveError || e instanceof TrashError || e instanceof PageError) return e.code
    if (e instanceof Error && 'code' in e && typeof (e as { code: unknown }).code === 'string') return (e as { code: string }).code
    throw e
  }
}

describe('readSidebarMenu — 돌려준 값이 실제 명령의 결과와 같다', () => {
  for (const [who, role] of [['member', '멤버'], ['guest', '게스트']] as const) {
    for (const level of PAGE_LEVELS.filter((l) => who === 'member' || l !== 'full_access')) {
      test(`페이지 · ${role} · ${level}`, async (t) => {
        if (skipReason) return t.skip(skipReason)
        const w = await world()
        const actor = w[who]
        // 한 부모 밑의 형제 다섯 — 같은 권한을 물려받는다. 메뉴는 첫째에 묻고, 명령은 나머지에 하나씩(옮기기 · 휴지통은 서로의 자리를 바꾼다)
        const parent = await page(w.owner, '부모', { privateTop: true })
        assert.equal((await grantAccess(w.owner.ctx, parent, { type: 'user', id: actor.userId }, level)).ok, true)
        const kids = await Promise.all([1, 2, 3, 4, 5].map((n) => page(w.owner, `형제 ${n}`, { parentPageId: parent })))

        const menu = await readSidebarMenu(actor.ctx, kids[0]!)
        assert.ok(menu, '볼 수 있는 항목은 메뉴가 온다')
        assert.equal(menu.kind, 'page')

        const rename = await attempt(() => renamePage(actor.ctx, asBlockId(kids[1]!), titleFromPlainText('새 이름')))
        const move = await attempt(() => searchMoveTargets(actor.ctx, asBlockId(kids[2]!), ''))
        const copy = await attempt(() => duplicatePage(actor.ctx, asBlockId(kids[3]!)))
        const trash = await attempt(() => trashPage(actor.ctx, asBlockId(kids[4]!)))

        assert.equal(menu.canRename, rename === 'ok', `이름: 메뉴 ${menu.canRename} · 명령 ${rename}`)
        assert.equal(menu.canMove, move === 'ok', `옮기기: 메뉴 ${menu.canMove} · 명령 ${move}`)
        assert.equal(menu.canDuplicate, copy === 'ok', `복제: 메뉴 ${menu.canDuplicate} · 명령 ${copy}`)
        assert.equal(menu.canTrash, trash === 'ok', `휴지통: 메뉴 ${menu.canTrash} · 명령 ${trash}`)
        // 같은 판정이 한쪽으로만 맞지 않게 — 읽기만 받은 사람은 고칠 수 없고 · 내용 편집부터는 된다
        if (level === 'view' || level === 'comment') assert.deepEqual([menu.canRename, menu.canMove, menu.canTrash], [false, false, false])
        else assert.deepEqual([menu.canRename, menu.canMove, menu.canTrash], [true, true, true])
        // 옮기기 고르개의 자리는 옮길 수 있을 때만 온다
        assert.equal(menu.move !== null, menu.canMove)
        // 즐겨찾기는 볼 수 있으면 늘 선다(페이지)
        assert.equal(menu.favorite, false)
      })
    }
  }

  for (const level of DATABASE_LEVELS) {
    test(`데이터베이스 · 멤버 · ${level}`, async (t) => {
      if (skipReason) return t.skip(skipReason)
      const w = await world()
      const make = async (name: string): Promise<string> => {
        const database = unwrap(await createDatabase(w.owner.ctx, { name, privateTop: true })).id
        assert.equal((await grantAccess(w.owner.ctx, database, { type: 'user', id: w.member.userId }, level)).ok, true)
        return database
      }
      const [seen, forRename, forMove, forCopy, forTrash] = await Promise.all([make('보는 표'), make('이름 표'), make('옮길 표'), make('복제 표'), make('지울 표')])

      const menu = await readSidebarMenu(w.member.ctx, seen)
      assert.ok(menu)
      assert.equal(menu.kind, 'database')
      assert.equal(menu.favorite, null, '즐겨찾기 목록은 페이지만 받는다 — 데이터베이스 줄에는 서지 않는다')

      const rename = await attempt(() => renameDatabase(w.member.ctx, forRename, '새 표 이름'))
      const move = await attempt(() => searchMoveTargets(w.member.ctx, asBlockId(forMove), ''))
      const copy = await attempt(() => duplicateDatabase(w.member.ctx, forCopy, { content: true }))
      const trash = await attempt(() => trashPage(w.member.ctx, asBlockId(forTrash)))

      assert.equal(menu.canRename, rename === 'ok', `이름: 메뉴 ${menu.canRename} · 명령 ${rename}`)
      assert.equal(menu.canMove, move === 'ok', `옮기기: 메뉴 ${menu.canMove} · 명령 ${move}`)
      assert.equal(menu.canDuplicate, copy === 'ok', `복제: 메뉴 ${menu.canDuplicate} · 명령 ${copy}`)
      assert.equal(menu.canTrash, trash === 'ok', `휴지통: 메뉴 ${menu.canTrash} · 명령 ${trash}`)
    })
  }

  test('teamspace 가 아닌 워크스페이스 최상위 페이지 — 복제는 자리를 묻지 않는다(멤버 · 보기만)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const root = await page(w.owner, '공용 글')
    const menu = await readSidebarMenu(w.member.ctx, root)
    assert.ok(menu)
    const copy = await attempt(() => duplicatePage(w.member.ctx, asBlockId(root)))
    assert.equal(menu.canDuplicate, copy === 'ok')
  })
})

describe('readSidebarMenu — 잠김 · 못 봄', () => {
  test('잠긴 페이지 — 이름은 못 바꾸고(locked) 옮기기 · 휴지통은 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const id = await page(w.owner, '잠글 글')
    unwrap(await setPageLock(w.owner.ctx, id, true))
    const menu = await readSidebarMenu(w.owner.ctx, id)
    assert.ok(menu)
    assert.equal(menu.canRename, false)
    assert.equal(menu.canMove, true)
    assert.equal(menu.canTrash, true)
    // 명령도 같은 말이다
    assert.equal(await attempt(() => renamePage(w.owner.ctx, asBlockId(id), titleFromPlainText('x'))), 'locked')
    assert.equal(await attempt(() => searchMoveTargets(w.owner.ctx, asBlockId(id), '')), 'ok')
    // 풀면 이름도 된다
    unwrap(await setPageLock(w.owner.ctx, id, false))
    assert.equal((await readSidebarMenu(w.owner.ctx, id))?.canRename, true)
  })

  test('못 보면 null(404) — 권한 없는 멤버 · 없는 id · 지운 항목 · 모양이 틀린 id', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const secret = await page(w.owner, '남의 비밀', { privateTop: true })
    assert.equal(await readSidebarMenu(w.stranger.ctx, secret), null, '권한 없는 멤버')
    assert.equal(await readSidebarMenu(w.guest.ctx, secret), null, '권한 없는 게스트')
    assert.ok(await readSidebarMenu(w.owner.ctx, secret), '주인은 본다')
    assert.equal(await readSidebarMenu(w.owner.ctx, '00000000-0000-4000-8000-000000000000'), null, '없는 id')
    assert.equal(await readSidebarMenu(w.owner.ctx, 'not-a-uuid'), null, '모양이 틀린 id')
    const gone = await page(w.owner, '지울 글')
    await trashPage(w.owner.ctx, asBlockId(gone))
    assert.equal(await readSidebarMenu(w.owner.ctx, gone), null, '휴지통에 있는 항목')
    // 다른 워크스페이스의 항목
    const other = await world()
    const foreign = await page(other.owner, '다른 곳의 글')
    assert.equal(await readSidebarMenu(w.owner.ctx, foreign), null, '다른 워크스페이스')
    // 못 보는 항목에 대한 명령도 같은 말(없음)이다
    assert.equal(await attempt(() => trashPage(w.stranger.ctx, asBlockId(secret))), 'not_found')
  })
})

describe('readSidebarMenu — 담긴 값', () => {
  test('즐겨찾기 · 하위 페이지 수 · 지운 뒤 갈 곳 · 옮기기 고르개의 지금 자리 · 마지막 편집', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const top = await page(w.owner, '윗글')
    const mid = await page(w.owner, '가운뎃글', { parentPageId: top })
    await page(w.owner, '아랫글 1', { parentPageId: mid })
    await page(w.owner, '아랫글 2', { parentPageId: mid })

    const before = await readSidebarMenu(w.owner.ctx, mid)
    assert.ok(before)
    assert.equal(before.title, '가운뎃글')
    assert.equal(before.favorite, false)
    assert.equal(before.childCount, 2, '함께 가는 직접 하위 페이지 수')
    assert.equal(before.returnTo, top, '지운 뒤 갈 곳 — 부모 페이지')
    assert.equal(before.move?.currentParentId, top)
    assert.equal(before.move?.currentPrivate, false)
    assert.match(before.lastEdit.text, /^마지막 편집 소유자 · /)

    await addFavorite(w.owner.ctx, mid)
    assert.equal((await readSidebarMenu(w.owner.ctx, mid))?.favorite, true)

    // 최상위는 갈 곳이 워크스페이스 홈(null) · 개인 최상위는 "내 개인" 으로 알린다
    assert.equal((await readSidebarMenu(w.owner.ctx, top))?.returnTo, null)
    const mine = await page(w.owner, '내 글', { privateTop: true })
    assert.equal((await readSidebarMenu(w.owner.ctx, mine))?.move?.currentPrivate, true)

    // 게스트에게는 이름을 보이지 않는다(편집 이력과 같은 규칙)
    assert.equal((await grantAccess(w.owner.ctx, mine, { type: 'user', id: w.guest.userId }, 'view')).ok, true)
    assert.match((await readSidebarMenu(w.guest.ctx, mine))?.lastEdit.text ?? '', /^마지막 편집 멤버 · /)

    // 화면으로 가는 값이라 JSON 으로 직렬화돼도 모양이 같다
    const menu = await readSidebarMenu(w.owner.ctx, mid)
    assert.deepEqual(JSON.parse(JSON.stringify(menu)), menu)
  })
})

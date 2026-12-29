/**
 * 휴지통의 페이지 열어 보기 — 읽는 길과 권한 (TV-1 · F-11-05 · 정본 §3.4 [보강 TV-1] · DB)
 *
 *   ① 볼 수 있던 사람만 — 볼 수 없는 사람 · 게스트 · 남의 워크스페이스 · `purged` · 살아 있는 것 · 데이터베이스는 null
 *   ② 본문의 이름표가 볼 수 없는 페이지 · 남의 사람의 이름을 새지 않는다
 *   ③ 함께 들어간 하위 페이지 · 행 페이지 · 개인 토큰(읽는 사람의 권한 그대로 · 살아 있는 페이지의 길은 넓어지지 않는다)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createApiToken } from '../api/api-token.ts'
import { resolveSessionContext } from '../auth/session-context.ts'
import { loadDocState } from '../collab/doc-store.ts'
import { textRun, userMentionRun, pageMentionRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { createRow } from '../database/row.ts'
import { getSchema } from '../database/property-schema.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { inviteGuestToPage } from '../workspace/guest.ts'
import { createPage, getPage, titleFromPlainText } from './page.ts'
import { savePageBody } from './save-page-body.ts'
import { isViewableTrashedPage, readTrashedPage } from './trash-view.ts'
import { purgePage, trashPage } from './trash.ts'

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
  const id = await createBareWorkspace('휴지통 열어 보기')
  const owner = await joinAs(id, await createUser('박소유'), 'owner')
  const member = await joinAs(id, await createUser('김멤버'), 'member')
  return { id, owner, member }
}

const mk = async (actor: Actor, title: string, parentPageId: string | null = null): Promise<string> =>
  (await createPage(actor.ctx, { parentPageId: parentPageId === null ? null : asBlockId(parentPageId), title: titleFromPlainText(title) })).id

const bin = (actor: Actor, id: string) => trashPage(actor.ctx, asBlockId(id))
const read = (actor: Actor, id: string) => readTrashedPage(actor.ctx, asBlockId(id))

/** 그 페이지를 소유자만 보게 한다. */
async function hide(owner: Actor, id: string): Promise<void> {
  assert.equal((await stopInheriting(owner.ctx, id)).ok, true)
  assert.equal((await grantAccess(owner.ctx, id, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(owner.ctx, id, { type: 'workspace_everyone' })).ok, true)
}

describe('휴지통의 페이지 읽기 (TV-1)', () => {
  test('볼 수 있던 사람은 제목 · 본문 · 휴지통 정보를 읽고, 그 밖은 null', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { id: ws, owner, member } = await workspace()
    const page = await mk(owner, '지울 글')
    assert.ok((await savePageBody(owner.ctx, asBlockId(page), { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('남아 있는 본문')] }] })).ok)
    const secret = await mk(owner, '비밀 글')
    await hide(owner, secret)
    const shared = await mk(owner, '게스트에게 연 글')
    const outsider = await createUser('외부')
    assert.equal((await inviteGuestToPage(owner.ctx, asBlockId(shared), outsider.email, 'edit')).ok, true)
    const guest = await joinAs(ws, outsider, 'guest')

    assert.equal(await read(owner, page), null, '살아 있는 페이지는 이 길로 읽지 않는다')
    await bin(owner, page)
    await bin(owner, secret)
    await bin(owner, shared)

    const view = (await read(member, page))!
    assert.equal(view.title, '지울 글')
    assert.equal(view.doc.blocks[0]?.title[0]?.plain_text, '남아 있는 본문')
    assert.equal(view.deletedBy, '박소유')
    assert.equal(view.root, null)
    assert.equal(view.isRow, false)
    assert.equal(view.daysLeft, 30)
    assert.equal(view.canRestore, true)
    assert.equal(view.canPurge, true)

    // 볼 수 없는 사람 · 게스트 · 남의 워크스페이스
    assert.equal(await read(member, secret), null)
    assert.equal(await isViewableTrashedPage(member.ctx, asBlockId(secret)), false)
    assert.equal(await read(guest, page), null)
    assert.equal((await read(guest, shared))?.deletedBy, '멤버', '게스트에게는 이름을 주지 않는다')
    const other = await workspace()
    assert.equal(await read(other.owner, page), null)

    await purgePage(owner.ctx, asBlockId(page))
    assert.equal(await read(owner, page), null, 'purged 는 열리지 않는다')
    assert.equal(await read(owner, randomUUID()), null)
  })

  test('읽기 권한만 있으면 읽되 복원 · 영구 삭제는 못 한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace()
    const page = await mk(owner, '보기만')
    await hide(owner, page)
    assert.equal((await grantAccess(owner.ctx, page, { type: 'user', id: member.userId }, 'view')).ok, true)
    await bin(owner, page)
    const view = (await read(member, page))!
    assert.equal(view.canRestore, false)
    assert.equal(view.canPurge, false)
  })

  test('함께 들어간 하위 페이지 — 참조의 이름 · 루트 · 볼 수 없는 것의 이름은 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace()
    const stranger = await createUser('남의 사람')
    const top = await mk(owner, '상위')
    const child = await mk(owner, '하위', top)
    const locked = await mk(owner, '비밀 하위', top)
    const elsewhere = await mk(owner, '비밀 바깥')
    await hide(owner, locked)
    await hide(owner, elsewhere)
    assert.ok(
      (await savePageBody(owner.ctx, asBlockId(top), {
        blocks: [
          { id: randomUUID(), type: 'paragraph', title: [userMentionRun(stranger.userId), textRun(' '), pageMentionRun(elsewhere)] },
          { id: child, type: 'page', title: [] },
          { id: locked, type: 'page', title: [] },
        ],
      })).ok,
    )
    await bin(owner, top)

    const view = (await read(member, top))!
    assert.equal(view.labels.pages[child], '하위')
    assert.equal(view.labels.pages[locked], null)
    assert.equal(view.labels.pages[elsewhere], null)
    assert.equal(view.labels.users[stranger.userId], null)
    assert.equal(JSON.stringify(view).includes('비밀'), false)
    assert.equal(JSON.stringify(view).includes('남의 사람'), false)

    const under = (await read(member, child))!
    assert.deepEqual(under.root, { id: top, title: '상위', linkable: true })
    assert.equal(under.canRestore, false, '복원은 루트에서만')
    assert.equal(under.canPurge, false)
    assert.equal(await read(member, locked), null)
  })

  test('행 페이지는 열리고, 데이터베이스는 열리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const db = await createDatabase(owner.ctx, { name: '표' })
    assert.ok(db.ok)
    const schema = await getSchema(owner.ctx, db.value.dataSourceId)
    assert.ok(schema.ok)
    const titleId = schema.value.properties.find((p) => p.type === 'title')!.id
    const row = await createRow(owner.ctx, db.value.dataSourceId, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('행 하나')] } }] })
    assert.ok(row.ok)
    await bin(owner, row.value.id)
    const view = (await read(owner, row.value.id))!
    assert.equal(view.isRow, true)
    assert.equal(view.title, '행 하나')
    assert.equal(view.canRestore, true)
    await bin(owner, db.value.id)
    assert.equal(await read(owner, db.value.id), null)
  })

  test('개인 토큰 — 사람의 권한 그대로 · 살아 있는 페이지의 길은 여전히 못 읽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { id: ws, owner, member } = await workspace()
    const page = await mk(owner, '토큰 글')
    const secret = await mk(owner, '토큰 비밀')
    await hide(owner, secret)
    await bin(owner, page)
    await bin(owner, secret)
    const made = await createApiToken(member.ctx, { name: '시험' })
    assert.ok(made.ok)
    const resolved = await resolveSessionContext({ apiToken: made.value.token })
    assert.ok(resolved.ok)
    assert.equal(resolved.context.workspaceId, ws)
    assert.equal(await readTrashedPage(resolved.context, asBlockId(secret)), null)
    assert.equal(await getPage(resolved.context, asBlockId(page)), null)
    assert.equal((await loadDocState(resolved.context, page)).ok, false)
  })
})

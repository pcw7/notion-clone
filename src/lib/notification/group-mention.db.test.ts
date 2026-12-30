/**
 * 그룹 멘션(GM-1 · F-05-09 · DB) — 본문 · 코멘트의 `@그룹` 이 그 그룹의 살아 있는 멤버에게 멘션 알림을 보낸다
 *
 * 정본 §3.8 [보강 GM-1]. 이 파일이 지키는 것.
 *
 *   ① 본문의 그룹 멘션 → `link_edge(target_kind='group')` + 멤버마다 알림 하나(나 제외)
 *   ② 직접 멘션도 받은 멤버 · 그룹 둘에 든 멤버는 한 번만
 *   ③ 같은 멘션을 다시 저장해도 다시 알리지 않는다(차분 · L3)
 *   ④ 나간 멤버(`removed_at`) · 지운 그룹 · 다른 워크스페이스의 그룹은 알리지 않는다(엣지도 없다)
 *   ⑤ 게스트가 넣은 그룹 멘션은 알리지 않는다
 *   ⑥ 그 페이지를 볼 수 없는 멤버는 인박스에 보이지 않는다(인박스가 읽을 때 권한을 다시 본다)
 *   ⑦ 코멘트 안의 그룹 멘션도 같다
 *   ⑧ 후보에 그룹(게스트에게는 없다) · 이름 맵
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { groupMentionRun, textRun, userMentionRun, validateRichText } from '../contracts/rich-text.ts'
import { query } from '../db/pool.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { loadMentionLabels, searchMentionCandidates } from '../block/mention-candidates.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import type { WorkspaceId } from '../ids.ts'
import { savePageBody } from '../block/save-page-body.ts'
import { createDiscussion } from '../comment/discussion.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { addGroupMember, createGroup, deleteGroup, removeGroupMember } from '../workspace/group.ts'
import { listInbox } from './inbox.ts'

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

// ── 도우미 ────────────────────────────────────────────────────────────

const para = (title: EditorBlock['title'], id: string = randomUUID()): EditorBlock => ({ id, type: 'paragraph', title })

type Fixture = { workspaceId: WorkspaceId; owner: Actor; a: Actor; b: Actor; c: Actor }

async function workspace(): Promise<Fixture> {
  const workspaceId = await createBareWorkspace('그룹멘션')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const a = await joinAs(workspaceId, await createUser('가멤버'), 'member')
  const b = await joinAs(workspaceId, await createUser('나멤버'), 'member')
  const c = await joinAs(workspaceId, await createUser('다멤버'), 'member')
  return { workspaceId, owner, a, b, c }
}

async function group(owner: Actor, name: string, members: readonly Actor[]): Promise<string> {
  const made = await createGroup(owner.ctx, name)
  assert.equal(made.ok, true, JSON.stringify(made))
  const id = made.ok ? made.value.id : ''
  for (const m of members) assert.equal((await addGroupMember(owner.ctx, id, m.userId)).ok, true)
  return id
}

const mk = async (actor: Actor, title: string): Promise<string> =>
  (await createPage(actor.ctx, { parentPageId: null, title: titleFromPlainText(title) })).id

async function save(actor: Actor, pageId: string, doc: EditorDoc): Promise<void> {
  const saved = await savePageBody(actor.ctx, pageId as never, doc)
  assert.equal(saved.ok, true, JSON.stringify(saved))
}

const mentions = async (userId: string, pageId: string): Promise<number> =>
  Number((await query<{ n: string }>(`SELECT count(*) AS n FROM notification WHERE recipient_id = $1 AND page_id = $2 AND kind = 'mention'`, [userId, pageId]))[0].n)

const edgesOf = (pageId: string) =>
  query<{ target_kind: string; target_id: string }>(`SELECT target_kind, target_id FROM link_edge WHERE source_page_id = $1 ORDER BY target_kind, target_id`, [pageId])

// ── ① ~ ⑥ 본문 ───────────────────────────────────────────────────────

describe('본문의 그룹 멘션', () => {
  test('★ 멤버마다 알림 하나 · 나 자신은 제외 · link_edge 는 group 한 행', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, a, b } = await workspace()
    const g = await group(owner, '디자인팀', [owner, a, b])
    const pageId = await mk(owner, '공지')
    await save(owner, pageId, { blocks: [para([textRun('팀 확인 '), groupMentionRun(g)])] })

    assert.equal(await mentions(a.userId, pageId), 1)
    assert.equal(await mentions(b.userId, pageId), 1)
    assert.equal(await mentions(owner.userId, pageId), 0, '나 자신은 알리지 않는다')
    assert.deepEqual(await edgesOf(pageId), [{ target_kind: 'group', target_id: g }])
    const inbox = await listInbox(a.ctx)
    assert.equal(inbox.length, 1)
    assert.equal(inbox[0].kind, 'mention')
  })

  test('★ 직접 멘션도 받은 멤버 · 그룹 둘에 든 멤버는 한 번만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, a, b, c } = await workspace()
    const g1 = await group(owner, '앞팀', [a, b])
    const g2 = await group(owner, '뒷팀', [b, c])
    const pageId = await mk(owner, '공지')
    await save(owner, pageId, { blocks: [para([userMentionRun(a.userId), groupMentionRun(g1), groupMentionRun(g2)])] })

    assert.equal(await mentions(a.userId, pageId), 1, '직접 + 그룹 → 한 번')
    assert.equal(await mentions(b.userId, pageId), 1, '그룹 둘 → 한 번')
    assert.equal(await mentions(c.userId, pageId), 1)
    const events = await query<{ n: string }>(`SELECT count(*) AS n FROM activity_event WHERE page_id = $1 AND type = 'user.mentioned'`, [pageId])
    assert.equal(Number(events[0].n), 1, '이벤트도 한 번')
  })

  test('★ 같은 멘션을 다시 저장해도 다시 알리지 않는다 · 새 그룹을 더하면 그 그룹만 알린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, a, b } = await workspace()
    const g1 = await group(owner, '앞팀', [a])
    const g2 = await group(owner, '뒷팀', [b])
    const pageId = await mk(owner, '공지')
    const blockId = randomUUID()
    await save(owner, pageId, { blocks: [para([groupMentionRun(g1)], blockId)] })
    await save(owner, pageId, { blocks: [para([textRun('고침 '), groupMentionRun(g1)], blockId)] })
    assert.equal(await mentions(a.userId, pageId), 1)

    await save(owner, pageId, { blocks: [para([textRun('고침 '), groupMentionRun(g1), groupMentionRun(g2)], blockId)] })
    assert.equal(await mentions(a.userId, pageId), 1, '앞팀은 다시 알리지 않는다')
    assert.equal(await mentions(b.userId, pageId), 1, '새로 든 뒷팀은 알린다')

    // 같은 그룹을 **다른 블록**에 또 멘션하면 엣지는 새로 생기지만, 페이지에 이미 있던 그룹이라 다시 알리지 않는다
    await save(owner, pageId, {
      blocks: [para([textRun('고침 '), groupMentionRun(g1), groupMentionRun(g2)], blockId), para([groupMentionRun(g1)], randomUUID())],
    })
    assert.equal(await mentions(a.userId, pageId), 1, '다른 블록의 같은 그룹은 다시 알리지 않는다')
  })

  test('★ 나간 멤버(removed_at) · 지운 그룹은 알리지 않고, 지운 그룹 · 남의 워크스페이스 그룹은 엣지도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, a, b, c } = await workspace()
    const g = await group(owner, '팀', [a, b])
    assert.equal((await removeGroupMember(owner.ctx, g, b.userId)).ok, true)
    const gone = await group(owner, '없어질팀', [c])
    assert.equal((await deleteGroup(owner.ctx, gone)).ok, true)

    const other = await workspace()
    const foreign = await group(other.owner, '남의팀', [other.a])

    const pageId = await mk(owner, '공지')
    await save(owner, pageId, { blocks: [para([groupMentionRun(g), groupMentionRun(gone), groupMentionRun(foreign), groupMentionRun(randomUUID())])] })

    assert.equal(await mentions(a.userId, pageId), 1)
    assert.equal(await mentions(b.userId, pageId), 0, '그룹에서 뺀 멤버')
    assert.equal(await mentions(c.userId, pageId), 0, '지운 그룹')
    assert.equal(await mentions(other.a.userId, pageId), 0, '남의 워크스페이스')
    assert.deepEqual(await edgesOf(pageId), [{ target_kind: 'group', target_id: g }], '살아 있는 이 워크스페이스의 그룹만 엣지')
  })

  test('★ 게스트가 넣은 그룹 멘션은 알리지 않는다(엣지는 남는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, a } = await workspace()
    const guest = await joinAs(workspaceId, await createUser('게스트'), 'guest')
    const g = await group(owner, '팀', [a])
    const pageId = await mk(owner, '공유 페이지')
    const granted = await grantAccess(owner.ctx, pageId, { type: 'user', id: guest.userId }, 'edit')
    assert.equal(granted.ok, true, JSON.stringify(granted))
    await save(guest, pageId, { blocks: [para([groupMentionRun(g)])] })

    assert.equal(await mentions(a.userId, pageId), 0)
    assert.deepEqual(await edgesOf(pageId), [{ target_kind: 'group', target_id: g }])
  })

  test('★ 그 페이지를 볼 수 없는 멤버는 인박스에 보이지 않는다(볼 수 있는 멤버는 보인다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, a, b } = await workspace()
    const g = await group(owner, '팀', [a, b])
    const pageId = await mk(owner, '비공개')
    assert.equal((await stopInheriting(owner.ctx, pageId)).ok, true)
    assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: a.userId }, 'view')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
    await save(owner, pageId, { blocks: [para([groupMentionRun(g)])] })

    // 위에서 공유받았으니 초대 줄(SN-1)도 있다 — 멘션 줄만 센다
    assert.equal((await listInbox(a.ctx)).filter((i) => i.kind === 'mention').length, 1, '볼 수 있는 멤버')
    assert.deepEqual(await listInbox(b.ctx), [], '볼 수 없는 멤버는 알림이 있어도 인박스에 보이지 않는다')
  })
})

// ── ⑦ 코멘트 ─────────────────────────────────────────────────────────

describe('코멘트의 그룹 멘션', () => {
  test('★ 코멘트 안의 그룹 멘션도 멤버마다 알림 하나 · 코멘트 알림은 따로 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, a, b } = await workspace()
    const g = await group(owner, '팀', [owner, a, b])
    const pageId = await mk(owner, '논의')
    const richText = [textRun('봐주세요 '), groupMentionRun(g)]
    assert.equal(validateRichText(richText).length, 0, '계약 검증이 그룹 멘션을 받는다')
    const made = await createDiscussion(owner.ctx, { pageId, richText })
    assert.equal(made.ok, true, JSON.stringify(made))

    assert.equal(await mentions(a.userId, pageId), 1)
    assert.equal(await mentions(b.userId, pageId), 1)
    assert.equal(await mentions(owner.userId, pageId), 0)
    const other = await query<{ n: string }>(
      `SELECT count(*) AS n FROM notification WHERE page_id = $1 AND kind <> 'mention' AND recipient_id = ANY($2::uuid[])`,
      [pageId, [a.userId, b.userId]],
    )
    assert.equal(Number(other[0].n), 0, '같은 코멘트로 알림 둘을 보내지 않는다')
  })

  test('uuid 가 아닌 그룹 id 는 계약 검증이 거부한다', (t) => {
    if (skipReason) return t.skip(skipReason)
    const bad = { ...groupMentionRun(randomUUID()), mention: { type: 'group', group: { id: 'nope' } } }
    assert.ok(validateRichText([bad]).length > 0)
  })
})

// ── ⑧ 후보 · 이름 ────────────────────────────────────────────────────

describe('후보와 이름', () => {
  test('★ 후보에 그룹(멤버 수) · 지운 그룹은 없다 · 빈 쿼리에는 없다 · 게스트에게는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, a, b } = await workspace()
    const stamp = randomUUID().slice(0, 6)
    const g = await group(owner, `기획팀${stamp}`, [a, b])
    const gone = await group(owner, `기획옛팀${stamp}`, [a])
    assert.equal((await deleteGroup(owner.ctx, gone)).ok, true)
    await group(owner, `다른${stamp}`, [])

    const found = (await searchMentionCandidates(a.ctx, `기획`)).filter((c) => c.kind === 'group')
    assert.deepEqual(found.map((c) => [c.id, c.label, c.memberCount]), [[g, `기획팀${stamp}`, 2]])
    assert.deepEqual((await searchMentionCandidates(a.ctx, '')).filter((c) => c.kind === 'group'), [])

    const guest = await joinAs(workspaceId, await createUser('게스트'), 'guest')
    assert.deepEqual((await searchMentionCandidates(guest.ctx, `기획`)).filter((c) => c.kind === 'group'), [])
  })

  test('후보는 5개까지', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, a } = await workspace()
    for (let i = 0; i < 7; i += 1) await group(owner, `반복${i}`, [])
    assert.equal((await searchMentionCandidates(a.ctx, '반복')).filter((c) => c.kind === 'group').length, 5)
  })

  test('이름 맵 — 살아 있는 그룹은 이름 · 지웠거나 남의 그룹은 null', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, a } = await workspace()
    const g = await group(owner, '이름팀', [a])
    const gone = await group(owner, '지울팀', [])
    assert.equal((await deleteGroup(owner.ctx, gone)).ok, true)
    const other = await workspace()
    const foreign = await group(other.owner, '남의팀', [])
    const labels = await loadMentionLabels(a.ctx, { userIds: [], pageIds: [], groupIds: [g, gone, foreign] })
    assert.deepEqual(labels.groups, { [g]: '이름팀', [gone]: null, [foreign]: null })
  })
})

/**
 * 본문 날짜 칩의 리마인더 — 투영 · 받는 사람 · 발화 (RM-2 · F-11-10 · 정본 §3.8 [보강 RM-2] · DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ⓐ 칩에 리마인더를 넣고 투영하면 `reminder` 행이 하나(`property_id` NULL · `block_id` = 그 블록 · 받는 사람 = 쓴 사람)
 *   ⓑ 같은 문서로 다시 투영하면 행이 **그대로**다 — 같은 `id` · `fired_at` 을 지키고 건 사람이 바뀌지 않는다(집합 비교)
 *   ⓒ 날짜를 미래로 바꾸면 새 행(다시 걸린다) · 지난 날짜면 "지남"(울리지 않는다)
 *   ⓓ 칩을 지우면 행이 없다
 *   ⓔ 발화 — 때가 되면 인박스에 한 줄 · 페이지가 휴지통이거나 그 블록이 이 페이지의 본문 블록이 아니면 울리지 않는다
 *   ⓕ 두 참여자: A 가 글자를 치고 B 가 리마인더를 걸면 받는 사람은 B 다(attr 변경 update 는 미루지 않는다)
 *   ⓖ y-prosemirror 의 attr 변경은 요소를 지우고 다시 넣지 않고 **제자리 `setAttribute`** 다 — `changesElementAttrs` 가 잡는다
 *
 * 반사실(HANDOFF §3.3): `doc-store.ts` 의 attr 변경 갈래를 지우면 ⓕ, 집합 비교의 "같은 값은 그대로"를 지우면(모두 지우고 다시 넣기) ⓑ 가 실패한다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { Node as PmNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import * as Y from 'yjs'

import { changesElementAttrs, loadDocState } from '../collab/doc-store.ts'
import { dateMentionRun, textRun, type RichTextRun } from '../contracts/rich-text.ts'
import { query, queryOne } from '../db/pool.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { listInbox } from '../notification/inbox.ts'
import { runReminderFire } from '../notification/reminder-fire.ts'
import { changesSince, edit, findBlock, peer } from '../testing/collab-peers.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { asBlockId } from '../ids.ts'
import { appendDocUpdate } from './body-write.ts'
import { chipRemindersOf, MAX_CHIP_REMINDERS } from './chip-reminders.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { savePageBody } from './save-page-body.ts'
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

// ── 도우미 ────────────────────────────────────────────────────────────

/** 날짜 칩 런 — 저장된 런에서 리마인더는 `mention.reminder` 에 실려 온다(`pm-adapter.ts`). */
function chip(start: string, lead: number | null = 1440, tz = 'Asia/Seoul'): RichTextRun {
  const run = dateMentionRun({ start })
  return lead === null ? run : { ...run, mention: { ...run.mention!, reminder: { lead_minutes: lead, time_zone: tz } } }
}
const para = (title: EditorBlock['title'], id: string = randomUUID()): EditorBlock => ({ id, type: 'paragraph', title })

async function workspace(): Promise<{ owner: Actor; member: Actor }> {
  const workspaceId = await createBareWorkspace('칩 리마인더')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const member = await joinAs(workspaceId, await createUser('멤버'), 'member')
  return { owner, member }
}

const mk = async (actor: Actor, title: string): Promise<string> =>
  (await createPage(actor.ctx, { parentPageId: null, title: titleFromPlainText(title) })).id

async function save(actor: Actor, pageId: string, doc: EditorDoc): Promise<void> {
  const saved = await savePageBody(actor.ctx, pageId as never, doc)
  assert.equal(saved.ok, true, JSON.stringify(saved))
}

async function ydocOf(actor: Actor, pageId: string): Promise<Y.Doc> {
  const state = await loadDocState(actor.ctx, pageId)
  if (!state.ok) throw new Error(`본문을 읽지 못했다: ${pageId}`)
  return state.value.ydoc
}

type Row = {
  id: string
  block_id: string
  property_id: string | null
  created_by: string
  recipient_ids: string[]
  lead_minutes: number
  timezone: string
  target_at: Date
  fire_at: Date
  fired_at: Date | null
}
const rowsOf = (pageId: string) =>
  query<Row>(
    `SELECT id, block_id, property_id, created_by, recipient_ids, lead_minutes, timezone, target_at, fire_at, fired_at
       FROM reminder WHERE page_id = $1 ORDER BY created_at, id`,
    [pageId],
  )

const FAR = new Date('2100-01-01T00:00:00Z')

// ── 단위: 문서에서 읽기 ───────────────────────────────────────────────

describe('문서가 말하는 칩 리마인더 (DB 없음)', () => {
  const blocks = (title: RichTextRun[], id = randomUUID()) => [{ id, properties: { title } as Record<string, unknown> }]

  test('목록 밖 리드 · 날짜가 아닌 멘션 · 망가진 값은 세지 않는다', () => {
    assert.equal(chipRemindersOf(blocks([chip('2099-06-15', 1440)])).length, 1)
    assert.equal(chipRemindersOf(blocks([chip('2099-06-15', 7)])).length, 0, '날짜만의 리드 목록에 없다')
    assert.equal(chipRemindersOf(blocks([chip('2099-06-15T10:00', 30)])).length, 1, '시각이 있으면 30분 전도 된다')
    assert.equal(chipRemindersOf(blocks([chip('2099-06-15', 1440, 'Asia/Seoul; DROP')])).length, 0, '타임존의 모양이 아니다')
    const broken = { ...chip('2099-06-15'), mention: { type: 'date', date: { start: 'nope' }, reminder: { lead_minutes: 0, time_zone: 'Asia/Seoul' } } }
    assert.equal(chipRemindersOf(blocks([broken as RichTextRun])).length, 0)
    const user = { ...chip('2099-06-15'), mention: { type: 'user', user: { id: randomUUID() }, reminder: { lead_minutes: 0, time_zone: 'Asia/Seoul' } } }
    assert.equal(chipRemindersOf(blocks([user as RichTextRun])).length, 0, '날짜 멘션이 아니면 리마인더가 없다')
  })

  test('같은 블록의 같은 값은 하나 · 한 페이지의 상한', () => {
    assert.equal(chipRemindersOf(blocks([chip('2099-06-15'), chip('2099-06-15')])).length, 1)
    assert.equal(chipRemindersOf(blocks([chip('2099-06-15', 1440), chip('2099-06-15', 2880)])).length, 2)
    const many = Array.from({ length: MAX_CHIP_REMINDERS + 20 }, (_, i) => ({ id: randomUUID(), properties: { title: [chip(`2099-01-${String((i % 28) + 1).padStart(2, '0')}`)] } as Record<string, unknown> }))
    assert.equal(chipRemindersOf(many).length, MAX_CHIP_REMINDERS)
  })
})

// ── ⓐ ~ ⓓ 투영 ───────────────────────────────────────────────────────

describe('투영이 칩의 리마인더 행을 문서에 맞춘다', () => {
  test('★ ⓐ 칩에 리마인더를 넣고 저장하면 행 하나 — 속성 없음 · 그 블록 · 받는 사람은 쓴 사람', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const pageId = await mk(owner, '마감')
    const blockId = randomUUID()
    await save(owner, pageId, { blocks: [para([textRun('제출 '), chip('2099-06-15', 1440)], blockId)] })

    const rows = await rowsOf(pageId)
    assert.equal(rows.length, 1)
    const r = rows[0]
    assert.equal(r.property_id, null)
    assert.equal(r.block_id, blockId)
    assert.equal(r.created_by, owner.userId)
    assert.deepEqual(r.recipient_ids, [owner.userId])
    assert.equal(r.lead_minutes, 1440)
    assert.equal(r.timezone, 'Asia/Seoul')
    assert.equal(r.target_at.toISOString(), '2099-06-15T00:00:00.000Z', '날짜만이면 그날 09:00(서울) = 00:00Z')
    assert.equal(r.fire_at.toISOString(), '2099-06-14T00:00:00.000Z', '하루 전')
    assert.equal(r.fired_at, null, '기다린다')
  })

  test('★ ⓑ 같은 문서로 다시 투영하면 행이 그대로다 — id · fired_at · 건 사람을 지킨다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace()
    const pageId = await mk(owner, '마감')
    const blockId = randomUUID()
    const doc = { blocks: [para([chip('2099-06-15', 1440)], blockId)] }
    await save(owner, pageId, doc)
    const [first] = await rowsOf(pageId)
    // 울린 것으로 표시해 둔다 — 지우고 다시 넣으면 `fired_at` 이 사라져 다시 울린다
    await query(`UPDATE reminder SET fired_at = now() WHERE id = $1`, [first.id])

    // 다른 사람이 같은 문서를 저장한다 — 건 사람이 바뀌면 안 된다
    await save(member, pageId, doc)
    await save(owner, pageId, { blocks: [para([textRun('앞글 '), chip('2099-06-15', 1440)], blockId)] })
    const after = await rowsOf(pageId)
    assert.equal(after.length, 1)
    assert.equal(after[0].id, first.id, '같은 행이다')
    assert.notEqual(after[0].fired_at, null, 'fired_at 이 그대로다')
    assert.equal(after[0].created_by, owner.userId, '건 사람이 그대로다')
  })

  test('★ ⓒ 날짜를 미래로 바꾸면 새 행 · 지난 날짜면 "지남"', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const pageId = await mk(owner, '마감')
    const blockId = randomUUID()
    await save(owner, pageId, { blocks: [para([chip('2099-06-15', 1440)], blockId)] })
    const [first] = await rowsOf(pageId)
    await query(`UPDATE reminder SET fired_at = now() WHERE id = $1`, [first.id])

    await save(owner, pageId, { blocks: [para([chip('2099-07-20', 1440)], blockId)] })
    const moved = await rowsOf(pageId)
    assert.equal(moved.length, 1)
    assert.notEqual(moved[0].id, first.id, '새 행이다')
    assert.equal(moved[0].fired_at, null, '다시 걸렸다')
    assert.equal(moved[0].target_at.toISOString(), '2099-07-20T00:00:00.000Z')

    await save(owner, pageId, { blocks: [para([chip('2020-01-10', 0)], blockId)] })
    const past = await rowsOf(pageId)
    assert.equal(past.length, 1)
    assert.notEqual(past[0].fired_at, null, '지난 시각은 "지남" — 울리지 않는다')
    const fired = await runReminderFire(FAR, { workspaces: [owner.ctx.workspaceId] })
    assert.equal(fired.fired, 0)
  })

  test('★ ⓓ 칩 · 리마인더를 지우면 행이 없다 · 모르는 타임존은 걸리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const pageId = await mk(owner, '마감')
    const blockId = randomUUID()
    await save(owner, pageId, { blocks: [para([chip('2099-06-15', 1440)], blockId)] })
    assert.equal((await rowsOf(pageId)).length, 1)

    await save(owner, pageId, { blocks: [para([chip('2099-06-15', null)], blockId)] })
    assert.equal((await rowsOf(pageId)).length, 0, '리마인더만 지웠다')

    await save(owner, pageId, { blocks: [para([chip('2099-06-15', 1440)], blockId)] })
    await save(owner, pageId, { blocks: [para([textRun('칩이 없다')], blockId)] })
    assert.equal((await rowsOf(pageId)).length, 0, '칩을 지웠다')

    await save(owner, pageId, { blocks: [para([chip('2099-06-15', 1440, 'Nowhere/Land')], blockId)] })
    assert.equal((await rowsOf(pageId)).length, 0, '서버가 모르는 이름이면 걸지 않는다')
  })

  test('블록을 본문에서 빼면 그 블록의 행이 사라진다 · 다른 블록의 행은 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const pageId = await mk(owner, '마감')
    const a = randomUUID()
    const b = randomUUID()
    await save(owner, pageId, { blocks: [para([chip('2099-06-15')], a), para([chip('2099-06-16')], b)] })
    assert.equal((await rowsOf(pageId)).length, 2)
    await save(owner, pageId, { blocks: [para([chip('2099-06-16')], b)] })
    const rows = await rowsOf(pageId)
    assert.deepEqual(rows.map((r) => r.block_id), [b])
  })
})

// ── ⓔ 발화 ───────────────────────────────────────────────────────────

describe('칩의 리마인더가 울린다', () => {
  test('★ ⓔ 때가 되면 인박스에 한 줄(속성 이름 없음) · 두 번 돌아도 한 번', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const pageId = await mk(owner, '마감')
    await save(owner, pageId, { blocks: [para([chip('2099-06-15', 0)])] })

    assert.equal((await runReminderFire(new Date('2099-06-14T00:00:00Z'), { workspaces: [owner.ctx.workspaceId] })).fired, 0, '때가 안 됐다')
    const fired = await runReminderFire(FAR, { workspaces: [owner.ctx.workspaceId] })
    assert.equal(fired.fired, 1)
    assert.equal((await runReminderFire(FAR, { workspaces: [owner.ctx.workspaceId] })).fired, 0, '한 번만')

    const inbox = await listInbox(owner.ctx)
    const item = inbox.find((i) => i.kind === 'reminder')
    assert.ok(item, '인박스에 리마인더 줄')
    assert.equal(item.pageId, pageId)
    assert.deepEqual(item.reminder, { propertyName: null }, '속성이 없으면 "리마인더" 만')
    const event = await queryOne<{ payload: Record<string, unknown> }>(`SELECT payload FROM activity_event WHERE page_id = $1 AND type = 'reminder.fired'`, [pageId])
    assert.deepEqual(Object.keys(event.payload), ['reminder_id'], 'payload 는 id 만')
  })

  test('★ ⓔ 페이지가 휴지통이면 울리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const pageId = await mk(owner, '마감')
    await save(owner, pageId, { blocks: [para([chip('2099-06-15', 0)])] })
    await trashPage(owner.ctx, asBlockId(pageId))
    const fired = await runReminderFire(FAR, { workspaces: [owner.ctx.workspaceId] })
    assert.equal(fired.fired, 0)
    assert.equal(fired.suppressed, 1)
    assert.equal((await listInbox(owner.ctx)).filter((i) => i.kind === 'reminder').length, 0)
  })

  test('★ ⓔ 그 블록이 이 페이지의 본문 블록이 아니면 울리지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const pageId = await mk(owner, '마감')
    const other = await mk(owner, '다른 페이지')
    const stray = randomUUID()
    await save(owner, pageId, { blocks: [para([chip('2099-06-15', 0)])] })
    await save(owner, other, { blocks: [para([textRun('남의 블록')], stray)] })
    // 행의 블록이 다른 페이지의 것이 됐다(있을 수 없는 모양을 만들어 검사가 보는지 확인한다)
    await query(`UPDATE reminder SET block_id = $2 WHERE page_id = $1`, [pageId, stray])
    const fired = await runReminderFire(FAR, { workspaces: [owner.ctx.workspaceId] })
    assert.equal(fired.fired, 0)
    assert.equal(fired.suppressed, 1)
  })
})

// ── ⓕ · ⓖ 두 참여자 ──────────────────────────────────────────────────

describe('참여자 update 가 리마인더 attr 을 바꾸면', () => {
  test('★ ⓕ A 가 글자를 치고 B 가 리마인더를 걸면 받는 사람은 B — 미루지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace()
    const pageId = await mk(owner, '마감')
    const blockId = randomUUID()
    await save(owner, pageId, { blocks: [para([chip('2099-06-15', null), textRun(' 본문')], blockId)] })
    assert.equal((await rowsOf(pageId)).length, 0)
    const base = await ydocOf(owner, pageId)

    // A(소유자) — 글자만. 미룬다.
    const a = peer(base, 81)
    edit(a, (tr: Transaction, doc: PmNode) => {
      tr.insertText('!', findBlock(doc, blockId).pos + 2 + 1 + 3)
    })
    const sentA = await appendDocUpdate(owner.ctx, pageId, changesSince(a, base), { origin: 'editor', projection: 'deferred' })
    assert.equal(sentA.ok, true, JSON.stringify(sentA))
    assert.equal((await rowsOf(pageId)).length, 0)

    // B(멤버) — 칩에 리마인더를 건다(노드 attr 만 바꾼다 · 요소를 넣지도 지우지도 않는다)
    const b = peer(base, 82)
    edit(b, (tr: Transaction, doc: PmNode) => {
      const at = findBlock(doc, blockId).pos + 2
      const node = doc.nodeAt(at)
      assert.equal(node?.type.name, 'mention')
      tr.setNodeMarkup(at, undefined, { ...node!.attrs, reminder: { lead_minutes: 1440, time_zone: 'Asia/Seoul' } })
    })
    const sentB = await appendDocUpdate(member.ctx, pageId, changesSince(b, base), { origin: 'editor', projection: 'deferred' })
    assert.equal(sentB.ok, true, JSON.stringify(sentB))

    // 밀린 투영을 돌리지 않았는데도 행이 있다 — 미루지 않았다. 받는 사람은 B 다(A 의 세션이 아니다).
    const rows = await rowsOf(pageId)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].created_by, member.userId)
    assert.deepEqual(rows[0].recipient_ids, [member.userId])
    assert.equal(rows[0].block_id, blockId)
  })

  test('★ ⓖ y-prosemirror 의 attr 변경(setNodeMarkup)은 제자리 setAttribute 다 — 요소를 지우지 않고 changesElementAttrs 가 잡는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace()
    const pageId = await mk(owner, '마감')
    const blockId = randomUUID()
    await save(owner, pageId, { blocks: [para([chip('2099-06-15', null)], blockId)] })
    const base = await ydocOf(owner, pageId)

    const writer = peer(base, 91)
    const setReminder = (reminder: unknown) =>
      edit(writer, (tr: Transaction, doc: PmNode) => {
        const at = findBlock(doc, blockId).pos + 2
        tr.setNodeMarkup(at, undefined, { ...doc.nodeAt(at)!.attrs, reminder })
      })
    setReminder({ lead_minutes: 0, time_zone: 'Asia/Seoul' })

    const probe = (update: Uint8Array, onto: Y.Doc) => {
      let attrChanged = false
      let mentionsDeleted = 0
      const watch = (tr: Y.Transaction): void => {
        if (changesElementAttrs(tr, 'mention')) attrChanged = true
        Y.iterateDeletedStructs(tr, tr.deleteSet, (s) => {
          if (s instanceof Y.Item && s.content instanceof Y.ContentType && s.content.type instanceof Y.XmlElement && s.content.type.nodeName === 'mention') mentionsDeleted += 1
        })
      }
      onto.on('afterTransaction', watch)
      Y.applyUpdate(onto, update)
      onto.off('afterTransaction', watch)
      return { attrChanged, mentionsDeleted }
    }
    const first = probe(changesSince(writer, base), peer(base, 92))
    assert.equal(first.mentionsDeleted, 0, '요소를 지우고 다시 넣지 않는다 — 제자리다')
    assert.equal(first.attrChanged, true, 'attr 변경을 센다')

    // 푸는 것(null)도 센다 — attr 이 Y 에서 지워진다
    const mid = peer(writer, 93)
    edit(writer, (tr: Transaction, doc: PmNode) => {
      const at = findBlock(doc, blockId).pos + 2
      tr.setNodeMarkup(at, undefined, { ...doc.nodeAt(at)!.attrs, reminder: null })
    })
    const second = probe(changesSince(writer, mid), peer(mid, 94))
    assert.equal(second.mentionsDeleted, 0)
    assert.equal(second.attrChanged, true, '리마인더를 푸는 update 도 센다')
  })
})

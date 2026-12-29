/**
 * 데이터베이스를 최상위 ↔ 페이지 밑으로 옮기기 — 58번 트랙 TI-2 (F-04-14 · DB 필요)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 TI-2]. 모양 셋은 [보강 TI-1] 의 이름을 그대로 쓴다 — A 최상위 풀페이지 · B 본문 안의
 * 펼친 표(`is_inline=true`) · C 본문 안의 링크 한 줄(`is_inline=false`). 최상위 사이(7c-8)는 `database/database-place.db.test.ts` 가 본다.
 *
 * 이 파일이 지키는 것.
 *
 *   ① ★ 네 방향의 모양 — A→C · C→A · B→A · B/C→다른 페이지 · 본문의 참조는 `database` 종류로 · 본문 행과 Y.Doc 이 같다 · 행의 경로와
 *      스코프가 그 자리의 것이다(따로 준 행은 자기 스코프 그대로)
 *   ② ★ 권한 × 방향 — 못 봄 not_found · 보기만 forbidden · 내용 편집은 같은 뿌리 안만 · 뿌리가 바뀌면 전체 권한. 옮기기와 미리보기가 같은 답
 *   ③ ★ 페이지와 같다 — 같은 자리 · 같은 부여의 페이지 쌍둥이를 함께 옮기면 사람마다 유효 권한이 늘 같다(네 방향 · teamspace · 개인)
 *   ④ ★ 미리보기가 말한 대로 된다 — 잃는 · 얻는 · 그대로인 사람 · 못 보는데 항목은 보는 사람(따로 준 행 · 접근 규칙의 행)
 *   ⑤ ★ 비공개 페이지 밑 → 최상위 — 전후의 유효 권한 · 따로 준 공유는 남는다
 *   ⑥ 휴지통에 든 행 — 함께 옮겨지고 되살리면 새 자리의 권한이다
 *   ⑦ ★ 동시 이동 둘 — 한 본문에만 참조가 남고 트리가 맞다(40P01 없음)
 *   ⑧ ★ 연결된 데이터베이스 — 페이지끼리는 모양 그대로 · 최상위 셋은 linked_only · 못 보는 사람에게는 not_found
 *   ⑨ 자리 — 형제 앞 · 뒤 · 토글 안 · 같은 부모 안의 순서는 행을 다시 쓰지 않는다 · 자기 항목 안으로는 cycle · 옮길 곳 목록
 *   ⑩ 활동 한 줄 · 사이드바 신호
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { openChangeFeed, TREE_CHANNEL, type CollabSignal } from '../collab/change-feed.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase, createInlineDatabase, getDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow, updateCells } from '../database/row.ts'
import { query, queryOne } from '../db/pool.ts'
import { withReadTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import type { BlockId } from '../ids.ts'
import { setAccessRule } from '../permissions/access-rule.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { canViewPage, effectiveCaps } from '../permissions/effective.ts'
import type { Level } from '../permissions/levels.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { addTeamspaceMember, createTeamspace } from '../workspace/teamspace.ts'
import { searchMoveTargets, MoveError, movePage, previewMove, type MoveDestination, type MovePosition } from './move-page.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { loadPageBody, savePageBody } from './save-page-body.ts'
import { purgePage, restorePage, trashPage } from './trash.ts'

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

let seq = 0
const unique = (name: string): string => `${name} ${(seq += 1)}`
const user = (actor: Actor) => ({ type: 'user' as const, id: actor.userId })
const EVERYONE = { type: 'workspace_everyone' as const, id: null }

function must<T>(r: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }, what: string): T {
  if (!r.ok) throw new Error(`${what}: ${JSON.stringify(r)}`)
  return r.value
}
const done = (r: { readonly ok: boolean }, what: string) => assert.ok(r.ok, `${what}: ${JSON.stringify(r)}`)

/** 새 워크스페이스 — 사람을 전부 여기서 만든다(`people` 이 활성 멤버 전원). 제한 멤버 · 게스트는 "모두"에 들지 않는다. */
async function office() {
  const ws = await createBareWorkspace('데이터베이스 옮기기')
  const people: Actor[] = []
  const person = async (name: string, role: Parameters<typeof joinAs>[2] = 'member') => {
    const actor = await joinAs(ws, await createUser(name), role)
    people.push(actor)
    return actor
  }
  const boss = await person('대표', 'owner')
  return { ws, boss, person, people }
}

const page = async (by: Actor, where: { teamspaceId?: string; parentPageId?: string; privateTop?: true } = {}): Promise<string> =>
  (await createPage(by.ctx, { ...where, parentPageId: where.parentPageId as BlockId | undefined, title: titleFromPlainText(unique('문서')) })).id

/** 만든 사람만 보는 공용 최상위 페이지 — 뿌리는 `workspace` 그대로고 "모두"의 행만 거뒀다. */
async function secretPage(by: Actor): Promise<string> {
  const id = await page(by)
  done(await grantAccess(by.ctx, id, user(by), 'full_access'), '내 권한')
  done(await revokeAccess(by.ctx, id, EVERYONE), '모두 거두기')
  return id
}

async function team(by: Actor, ...members: Actor[]): Promise<string> {
  const made = must(await createTeamspace(by.ctx, { name: unique('팀') }), 'teamspace')
  for (const m of members) done(await addTeamspaceMember(by.ctx, made.id, user(m)), '멤버')
  return made.id
}

type Place = { readonly parentPageId: string; readonly inline: boolean } | { readonly teamspaceId?: string; readonly privateTop?: boolean }

/** 데이터베이스 하나 + 항목 둘(평범한 것 · 하위 페이지를 가진 것). */
async function table(by: Actor, place: Place = {}) {
  const made =
    'parentPageId' in place
      ? must(await createInlineDatabase(by.ctx, { parentPageId: place.parentPageId, name: unique('표'), inline: place.inline }), '표')
      : must(await createDatabase(by.ctx, { name: unique('표'), ...place }), '표')
  const plain = must(await createRow(by.ctx, made.dataSourceId, {}), '항목').id
  const other = must(await createRow(by.ctx, made.dataSourceId, {}), '항목').id
  done(await savePageBody(by.ctx, plain as BlockId, { blocks: [para('항목 본문')] }), '항목 본문')
  const child = await page(by, { parentPageId: other })
  return { id: made.id, ds: made.dataSourceId, plain, other, child }
}

const para = (text: string, id: string = randomUUID()): EditorBlock => ({ id, type: 'paragraph', title: [textRun(text)] })

const move = (actor: Actor, id: string, destination: MoveDestination | string, position?: MovePosition) =>
  movePage(actor.ctx, id as BlockId, destination as MoveDestination, position)

/** 명령의 답 — 되면 'ok', 거부면 코드. */
const codeOf = (run: Promise<unknown>): Promise<string> =>
  run.then(
    () => 'ok',
    (e: unknown) => (e instanceof MoveError ? e.code : ((e as { code?: string }).code ?? String(e))),
  )

/** 그 자리 — 부모 · 개인 주인 · 모양. */
const placeOf = (id: string) =>
  queryOne<{ parent_type: string; parent_id: string; owner: string | null; inline: boolean }>(
    `SELECT b.parent_type, b.parent_id, b.owner_user_id AS owner, d.is_inline AS inline FROM block b JOIN database d ON d.id = b.id WHERE b.id = $1`,
    [id],
  )

/** 본문에서 그 블록의 종류 — 없으면 null(토글 안까지 찾는다). */
async function refIn(by: Actor, pageId: string, id: string): Promise<string | null> {
  const find = (blocks: readonly EditorBlock[]): string | null => {
    for (const b of blocks) {
      if (b.id === id) return b.type
      const inner = find((b as { children?: readonly EditorBlock[] }).children ?? [])
      if (inner !== null) return inner
    }
    return null
  }
  return find((await loadPageBody(by.ctx, pageId as BlockId))?.doc.blocks ?? [])
}

/**
 * 서브트리의 모든 블록(휴지통까지)의 경로와 스코프가 **자리에서 다시 센 것**과 같은가.
 *   경로 = 부모의 경로 + 부모(항목은 데이터베이스의 경로 + 데이터베이스 · 최상위는 빈 배열)
 *   스코프 = 자기부터 위로 첫 경계(ACL 행이 있거나 상속을 끊었다) · 없으면 teamspace(정본 §3.11 `perm_scope_id`)
 */
async function assertTree(rootId: string, label: string): Promise<void> {
  const wrong = await query<Record<string, unknown>>(
    `WITH t AS (
       SELECT b.*, CASE WHEN p.id IS NULL THEN '{}'::uuid[] ELSE p.ancestor_path || p.id END AS want_path
         FROM block b
         LEFT JOIN data_source s ON b.parent_type = 'data_source' AND s.id = b.parent_id
         LEFT JOIN block p ON p.id = CASE b.parent_type WHEN 'block' THEN b.parent_id WHEN 'data_source' THEN s.owner_database_id END
        WHERE b.id = $1 OR b.ancestor_path @> ARRAY[$1::uuid]
     ), scoped AS (
       SELECT t.*, COALESCE(
                (SELECT up.id FROM unnest(t.want_path || t.id) WITH ORDINALITY AS up(id, n)
                  WHERE EXISTS (SELECT 1 FROM acl_entry a WHERE a.node_kind = 'block' AND a.node_id = up.id)
                     OR EXISTS (SELECT 1 FROM block_acl_meta m WHERE m.node_id = up.id AND NOT m.inherits_from_parent)
                  ORDER BY up.n DESC LIMIT 1),
                (SELECT r.parent_id FROM block r WHERE r.id = (t.want_path || t.id)[1] AND r.parent_type = 'teamspace')
              ) AS want_scope
         FROM t
     )
     SELECT id, type, lifecycle, ancestor_path, want_path, perm_scope_id, want_scope
       FROM scoped WHERE ancestor_path <> want_path OR perm_scope_id IS DISTINCT FROM want_scope`,
    [rootId],
  )
  assert.deepEqual(wrong, [], `${label}: 경로 · 스코프가 자리와 다르다`)
}

const capsOf = (who: Actor, node: string) => withReadTransaction((tx) => effectiveCaps(tx, who.ctx, node))

/** 사람마다 그 노드들의 유효 권한 — `이름 → 노드별 CapSet`. */
async function capsTable(people: readonly Actor[], nodes: readonly string[]): Promise<string[]> {
  const out: string[] = []
  for (const [i, p] of people.entries()) out.push(`${i}:${(await Promise.all(nodes.map((n) => capsOf(p, n)))).map(String).join(',')}`)
  return out
}

/** 볼 수 있는 사람 — 세션으로 판정한 답. */
async function readers(people: readonly Actor[], id: string): Promise<Set<string>> {
  const out = new Set<string>()
  for (const p of people) if (await canViewPage(p.ctx, id)) out.add(p.userId)
  return out
}

// ── ① ────────────────────────────────────────────────────────────────

describe('① 네 방향의 모양', () => {
  test('★ A → C — 본문 끝에 링크 한 줄로(종류는 database) · 항목의 경로와 스코프가 새 자리의 것', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const host = await page(boss)
    done(await savePageBody(boss.ctx, host as BlockId, { blocks: [para('앞'), para('뒤')] }), '본문')
    const db = await table(boss)
    assert.deepEqual(await placeOf(db.id), { parent_type: 'workspace', parent_id: ws, owner: null, inline: false }, '전제')

    const moved = await move(boss, db.id, host)
    assert.equal(moved.parentBlockId, host)
    assert.deepEqual(await placeOf(db.id), { parent_type: 'block', parent_id: host, owner: null, inline: false }, '링크 한 줄(C)')
    const body = await assertBodyMatchesYDoc(boss.ctx, host)
    assert.deepEqual(body.blocks.map((b) => b.type), ['paragraph', 'paragraph', 'database'], '본문 끝에 데이터베이스 참조로')
    assert.equal(body.blocks[2].id, db.id)
    await assertTree(db.id, 'A → C')
    assert.deepEqual(
      (await queryOne<{ ancestor_path: string[]; perm_scope_id: string }>(`SELECT ancestor_path, perm_scope_id FROM block WHERE id = $1`, [db.plain])),
      { ancestor_path: [host, db.id], perm_scope_id: host },
      '항목의 경로 · 스코프',
    )
    assert.deepEqual(must(await getDatabase(boss.ctx, db.id), '읽기').parentBlockId, host)
  })

  test('★ B → A · C → A — 본문에서 빠지고 풀페이지 · 최상위의 상속을 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    for (const inline of [true, false]) {
      const label = inline ? 'B → A' : 'C → A'
      const host = await page(boss)
      const db = await table(boss, { parentPageId: host, inline })
      assert.equal(await refIn(boss, host, db.id), 'database', '전제')
      await move(boss, db.id, null)
      assert.deepEqual(await placeOf(db.id), { parent_type: 'workspace', parent_id: ws, owner: null, inline: false }, label)
      assert.equal(await refIn(boss, host, db.id), null, `${label}: 원래 본문에 참조가 남았다`)
      await assertBodyMatchesYDoc(boss.ctx, host, label)
      await assertTree(db.id, label)
      assert.equal(must(await getDatabase(boss.ctx, db.id), '읽기').parentBlockId, null)
    }
  })

  test('★ B · C → 다른 페이지 — 모양 그대로 · 한 본문에서 빠지고 다른 본문에 선다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    for (const inline of [true, false]) {
      const label = inline ? 'B → 다른 페이지' : 'C → 다른 페이지'
      const from = await page(boss)
      const to = await page(boss, { parentPageId: await page(boss) })
      const db = await table(boss, { parentPageId: from, inline })
      await move(boss, db.id, to)
      assert.deepEqual(await placeOf(db.id), { parent_type: 'block', parent_id: to, owner: null, inline }, label)
      assert.equal(await refIn(boss, from, db.id), null)
      assert.equal(await refIn(boss, to, db.id), 'database')
      for (const body of [from, to]) await assertBodyMatchesYDoc(boss.ctx, body, label)
      await assertTree(db.id, label)
    }
  })

  test('★ 따로 준 항목 · 상속을 끊은 데이터베이스 — 자기 스코프로 남고 경로만 따라간다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const guest = await person('손님', 'guest')
    const host = await secretPage(boss)
    const db = await table(boss)
    done(await grantAccess(boss.ctx, db.other, user(guest), 'view'), '항목 공유')
    for (const [destination, label] of [[host, '페이지 밑'], [null, '최상위'], [{ privateTop: true }, '개인'], [host, '다시 페이지 밑']] as const) {
      await move(boss, db.id, destination)
      await assertTree(db.id, label)
      const scopes = await query<{ id: string; perm_scope_id: string }>(`SELECT id, perm_scope_id FROM block WHERE id = ANY($1::uuid[])`, [[db.other, db.child]])
      assert.deepEqual(new Set(scopes.map((s) => s.perm_scope_id)), new Set([db.other]), `${label}: 따로 준 항목의 스코프`)
      assert.equal(await canViewPage(guest.ctx, db.other), true, `${label}: 따로 준 항목을 잃었다`)
      assert.equal(await canViewPage(guest.ctx, db.plain), false, `${label}: 다른 항목까지 열렸다`)
    }
  })
})

// ── ② ────────────────────────────────────────────────────────────────

describe('② 권한 × 방향', () => {
  test('★ 못 봄 · 보기 · 내용 편집 · 편집 · 전체 — 옮기기와 미리보기가 같은 답 · 거부는 아무것도 바꾸지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    // 제한 멤버 — "모두"에 들지 않아 준 만큼만 갖는다(멤버는 최상위의 것에 늘 전체 권한이라 잴 수 없다)
    const mover = await person('옮기는 이', 'restricted_member')
    const ts = await team(boss, mover)
    const open = await page(boss)
    done(await grantAccess(boss.ctx, open, user(mover), 'edit'), '대상')
    const readOnly = await page(boss)
    done(await grantAccess(boss.ctx, readOnly, user(mover), 'view'), '대상')
    const inTeam = await page(boss, { teamspaceId: ts })

    const same = { none: 'not_found', view: 'forbidden', edit_content: 'ok', edit: 'ok', full_access: 'ok' }
    const root = { none: 'not_found', view: 'forbidden', edit_content: 'needs_full_access', edit: 'needs_full_access', full_access: 'ok' }
    const closed = { none: 'not_found', view: 'forbidden', edit_content: 'target_not_found', edit: 'target_not_found', full_access: 'target_not_found' }
    type Want = Record<keyof typeof same, string>
    const directions: { label: string; from: () => Promise<Place>; to: MoveDestination | string; want: Want }[] = [
      { label: 'A → C(같은 뿌리)', from: async () => ({}), to: open, want: same },
      { label: 'A → C(teamspace 의 페이지)', from: async () => ({}), to: inTeam, want: root },
      { label: '개인 A → C(공용 페이지)', from: async () => ({ privateTop: true }), to: open, want: root },
      { label: 'A → C(볼 수만 있는 페이지)', from: async () => ({}), to: readOnly, want: closed },
      { label: 'B → A(같은 뿌리)', from: async () => ({ parentPageId: await secretPage(boss), inline: true }), to: null, want: same },
      { label: 'C → A(같은 뿌리)', from: async () => ({ parentPageId: await secretPage(boss), inline: false }), to: null, want: same },
      { label: 'C → teamspace 최상위', from: async () => ({ parentPageId: await secretPage(boss), inline: false }), to: { teamspaceId: ts }, want: root },
      { label: 'B → 내 개인 최상위', from: async () => ({ parentPageId: await secretPage(boss), inline: true }), to: { privateTop: true }, want: root },
      { label: 'B → 다른 페이지(같은 뿌리)', from: async () => ({ parentPageId: await secretPage(boss), inline: true }), to: open, want: same },
      { label: 'B → 다른 페이지(뿌리가 다르다)', from: async () => ({ parentPageId: await secretPage(boss), inline: true }), to: inTeam, want: root },
      { label: 'B → 볼 수만 있는 페이지', from: async () => ({ parentPageId: await secretPage(boss), inline: true }), to: readOnly, want: closed },
    ]
    const got: Record<string, Record<string, string>> = {}
    for (const d of directions) {
      got[d.label] = {}
      for (const level of Object.keys(same) as (keyof typeof same)[]) {
        const db = await table(boss, await d.from())
        if (level !== 'none') done(await grantAccess(boss.ctx, db.id, user(mover), level as Level), level)
        const was = { place: await placeOf(db.id), row: await queryOne(`SELECT version, order_key, perm_scope_id FROM block WHERE id = $1`, [db.id]) }
        const preview = await codeOf(previewMove(mover.ctx, db.id as BlockId, d.to as MoveDestination))
        assert.deepEqual({ place: await placeOf(db.id), row: await queryOne(`SELECT version, order_key, perm_scope_id FROM block WHERE id = $1`, [db.id]) }, was, '미리보기가 무언가 바꿨다')
        const answer = await codeOf(move(mover, db.id, d.to))
        assert.equal(preview, answer, `${d.label} · ${level}: 미리보기와 옮기기의 답이 다르다`)
        if (answer !== 'ok') assert.deepEqual(await placeOf(db.id), was.place, `${d.label} · ${level}: 거부했는데 옮겼다`)
        await assertTree(db.id, `${d.label} · ${level}`)
        got[d.label]![level] = answer
      }
    }
    assert.deepEqual(got, Object.fromEntries(directions.map((d) => [d.label, d.want])))
  })
})

// ── ③ ④ ─────────────────────────────────────────────────────────────

/** 갈 곳들 — 차례로 다 가 본다(앞의 도착이 다음의 출발이다). 네 방향 · teamspace · 개인이 모두 든다. */
async function route(boss: Actor, ...members: Actor[]) {
  const ts = await team(boss, ...members)
  const open = await page(boss)
  const secret = await secretPage(boss)
  const inTeam = await page(boss, { teamspaceId: ts })
  const mine = await page(boss, { privateTop: true })
  return [
    ['열린 페이지 밑', open],
    ['최상위', null],
    ['비공개 페이지 밑', secret],
    ['teamspace 최상위', { teamspaceId: ts }],
    ['개인 페이지 밑', mine],
    ['최상위(개인 페이지 밑에서)', null],
    ['teamspace 의 페이지 밑', inTeam],
    ['내 개인 최상위', { privateTop: true }],
    ['비공개 페이지 밑(개인 최상위에서)', secret],
    ['최상위(비공개 페이지 밑에서)', null],
  ] as [string, MoveDestination | string][]
}

describe('③ 페이지와 같은 판정', () => {
  test('★ 같은 부여의 페이지를 같은 곳으로 함께 옮기면 사람마다 유효 권한이 늘 같다 — 항목은 하위 페이지와 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person, people } = await office()
    const ann = await person('앤')
    const dan = await person('단', 'restricted_member')
    const eve = await person('이브', 'guest')
    const db = await table(boss)
    const twin = await page(boss)
    const twinPlain = await page(boss, { parentPageId: twin })
    const twinOther = await page(boss, { parentPageId: twin })
    const twinChild = await page(boss, { parentPageId: twinOther })
    for (const [top, below] of [[db.id, db.other], [twin, twinOther]] as const) {
      done(await grantAccess(boss.ctx, top, user(dan), 'view'), '공유')
      done(await grantAccess(boss.ctx, below, user(eve), 'comment'), '하위 공유')
    }
    const nodes = [db.id, db.plain, db.other, db.child]
    const twins = [twin, twinPlain, twinOther, twinChild]
    assert.deepEqual(await capsTable(people, nodes), await capsTable(people, twins), '전제')
    for (const [label, to] of await route(boss, ann)) {
      await move(boss, db.id, to)
      await move(boss, twin, to)
      assert.deepEqual(await capsTable(people, nodes), await capsTable(people, twins), `${label}: 페이지와 권한이 다르다`)
      await assertTree(db.id, label)
    }
  })
})

describe('④ 미리보기', () => {
  test('★ 잃는 · 얻는 · 그대로인 사람 · 못 보는데 항목은 보는 사람이 옮긴 뒤의 판정과 같다 — 따로 준 항목 · 접근 규칙의 항목', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person, people } = await office()
    const ann = await person('앤')
    await person('벤')
    const dan = await person('단', 'restricted_member')
    const eve = await person('이브', 'guest')
    const fay = await person('페이', 'restricted_member')
    const db = await table(boss)
    done(await grantAccess(boss.ctx, db.id, user(dan), 'view'), '공유')
    done(await grantAccess(boss.ctx, db.plain, user(eve), 'view'), '항목 공유')
    // 사람 속성 규칙 — 칸에 든 사람이 그 항목(과 그 아래 페이지)을 본다. 스코프는 생기지 않는다
    done(await addProperty(boss.ctx, db.ds, { name: '검토자', type: 'people' }), '속성')
    const reviewer = must(await getSchema(boss.ctx, db.ds), '스키마').properties.find((p) => p.name === '검토자')!
    done(await setAccessRule(boss.ctx, db.id, { dataSourceId: db.ds, source: 'person_property', propertyId: reviewer.id, level: 'view' }), '규칙')
    done(await updateCells(boss.ctx, db.other, { cells: [{ propertyId: reviewer.id, value: { type: 'people', people: [{ id: fay.userId }] } }] }), '칸')
    assert.equal(await canViewPage(fay.ctx, db.other), true, '전제 — 규칙으로 본다')
    assert.equal(await canViewPage(fay.ctx, db.id), false, '전제 — 데이터베이스는 못 본다')

    const below = [db.plain, db.other, db.child]
    const seen: string[] = []
    for (const [label, to] of await route(boss, ann)) {
      const before = await readers(people, db.id)
      const preview = await previewMove(boss.ctx, db.id as BlockId, to as MoveDestination)
      await move(boss, db.id, to)
      const now = await readers(people, db.id)
      const extras = await Promise.all(below.map(async (id) => [...(await readers(people, id))].filter((u) => !now.has(u))))
      assert.deepEqual(
        { lose: preview.lose.count, gain: preview.gain.count, keep: preview.keep, keptBelow: preview.keptBelow },
        {
          lose: [...before].filter((u) => !now.has(u)).length,
          gain: [...now].filter((u) => !before.has(u)).length,
          keep: [...now].filter((u) => before.has(u)).length,
          keptBelow: { pages: extras.filter((e) => e.length > 0).length, people: new Set(extras.flat()).size },
        },
        `${label}: 미리보기와 옮긴 뒤가 다르다`,
      )
      seen.push(`${label} ${before.size}→${now.size} 항목만 ${preview.keptBelow.people}`)
    }
    assert.ok(seen.some((s) => s.endsWith('항목만 2')), `전제 — 항목만 보는 사람이 한 번도 없었다: ${seen.join(' · ')}`)
  })
})

// ── ⑤ ⑥ ─────────────────────────────────────────────────────────────

describe('⑤ 비공개 페이지 밑에서 최상위로', () => {
  test('★ 전에는 나와 따로 준 사람만 · 뒤에는 멤버 모두(전체 권한) — 게스트 · 제한 멤버는 준 만큼 그대로 · 개인으로 꺼내면 나만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const ann = await person('앤')
    const dan = await person('단', 'restricted_member')
    const guest = await person('손님', 'guest')
    const everyone = [boss, ann, dan, guest]
    const full = await capsOf(boss, await page(boss))
    const zero = await capsOf(guest, await page(boss))
    for (const inline of [true, false]) {
      const db = await table(boss, { parentPageId: await secretPage(boss), inline })
      done(await grantAccess(boss.ctx, db.id, user(dan), 'view'), '공유')
      const view = await capsOf(dan, db.id)
      const caps = async (id: string) => Promise.all(everyone.map((p) => capsOf(p, id)))
      assert.deepEqual(await caps(db.id), [full, zero, view, zero], '전 — 비공개 페이지의 것')
      assert.deepEqual(await caps(db.child), [full, zero, view, zero], '전 — 항목 아래 페이지도')

      const preview = await previewMove(boss.ctx, db.id as BlockId, null)
      assert.deepEqual([preview.lose.count, preview.gain.names, preview.keep], [0, [(await nameOf(ann))], 2], '새로 보는 사람을 말한다')
      await move(boss, db.id, null)
      assert.deepEqual(await caps(db.id), [full, full, view, zero], '뒤 — 최상위는 멤버 모두')
      assert.deepEqual(await caps(db.child), [full, full, view, zero], '뒤 — 항목 아래 페이지도')

      // 내 개인 최상위 — 따로 준 공유까지 걷힌다(정본 §3.11 move_to_private)
      await move(boss, db.id, { privateTop: true })
      assert.deepEqual(await caps(db.id), [full, zero, zero, zero], '개인 최상위')
      assert.equal((await placeOf(db.id)).owner, boss.userId)
      await assertTree(db.id, '개인 최상위')
    }
  })
})

const nameOf = async (who: Actor): Promise<string> => (await queryOne<{ name: string }>(`SELECT name FROM "user" WHERE id = $1`, [who.userId])).name

describe('⑥ 휴지통에 든 항목', () => {
  test('★ 함께 옮겨지고 · 되살리면 새 자리의 권한이다(비공개로 옮긴 뒤 되살려도 열리지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const ann = await person('앤')
    const secret = await secretPage(boss)
    const db = await table(boss)
    await trashPage(boss.ctx, db.other as BlockId)
    await move(boss, db.id, secret)
    await assertTree(db.id, '휴지통에 든 항목까지')
    assert.deepEqual(
      (await queryOne<{ path: string[]; lifecycle: string }>(`SELECT ancestor_path AS path, lifecycle FROM block WHERE id = $1`, [db.child])),
      { path: [secret, db.id, db.other], lifecycle: 'trashed' },
    )
    const restored = await restorePage(boss.ctx, db.other as BlockId)
    assert.equal(restored.reparented, false)
    await assertTree(db.id, '되살린 뒤')
    assert.equal(await canViewPage(ann.ctx, db.other), false, '비공개로 옮긴 뒤 되살린 항목이 모두에게 열렸다')
    assert.equal(await canViewPage(boss.ctx, db.other), true)
  })
})

// ── ⑦ ────────────────────────────────────────────────────────────────

describe('⑦ 동시 이동', () => {
  test('★ 같은 데이터베이스를 두 사람이 다른 곳으로 — 한 본문에만 참조 · 트리가 맞다 · 교착 없음', { timeout: 60_000 }, async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const ann = await person('앤')
    const a = await page(boss)
    const b = await page(boss)
    for (let round = 0; round < 8; round += 1) {
      const db = await table(boss, round % 2 === 0 ? {} : { parentPageId: await page(boss), inline: true })
      const from = (await placeOf(db.id)).parent_type === 'block' ? (await placeOf(db.id)).parent_id : null
      const to: [MoveDestination | string, MoveDestination | string] = round % 4 < 2 ? [a, b] : [a, null]
      const outcomes = await Promise.all([codeOf(move(boss, db.id, to[0])), codeOf(move(ann, db.id, to[1]))])
      for (const o of outcomes) {
        assert.ok(o === 'ok' || /자리가 바뀌었다/.test(o), `${round}: ${JSON.stringify(outcomes)}`)
      }
      assert.ok(outcomes.includes('ok'), `${round}: 둘 다 실패했다 — ${JSON.stringify(outcomes)}`)
      const { parent_type, parent_id, inline } = await placeOf(db.id)
      const bodies = [a, b, ...(from === null ? [] : [from])]
      const holding: string[] = []
      for (const body of bodies) {
        if ((await refIn(boss, body, db.id)) !== null) holding.push(body)
        // 아직 아무 명령도 본문을 열지 않은 페이지는 옮겨진 Y.Doc 이 없다 — 있는 것만 견준다
        if ((await query(`SELECT 1 FROM doc_snapshot WHERE page_id = $1`, [body])).length > 0) await assertBodyMatchesYDoc(boss.ctx, body, `${round}`)
      }
      assert.deepEqual(holding, parent_type === 'block' ? [parent_id] : [], `${round}: 참조가 선 본문`)
      if (parent_type !== 'block') assert.equal(inline, false, `${round}: 최상위인데 펼친 표다`)
      await assertTree(db.id, `${round}`)
    }
  })
})

// ── ⑧ ────────────────────────────────────────────────────────────────

describe('⑧ 연결된 데이터베이스', () => {
  test('★ 페이지끼리는 모양 그대로 · 최상위 · teamspace · 개인은 linked_only · 못 보는 사람은 not_found · 보기만은 forbidden', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss, person } = await office()
    const dan = await person('단', 'restricted_member')
    const source = await table(boss)
    const ts = await team(boss)
    const host = await page(boss)
    const other = await page(boss)
    const linked = must(await createInlineDatabase(boss.ctx, { parentPageId: host, linkedDataSourceId: source.ds }), '연결').id

    const tops: MoveDestination[] = [null, { teamspaceId: ts }, { privateTop: true }]
    for (const to of tops) {
      assert.equal(await codeOf(move(boss, linked, to)), 'linked_only', JSON.stringify(to))
      assert.equal(await codeOf(previewMove(boss.ctx, linked as BlockId, to)), 'linked_only')
      assert.equal(await codeOf(move(dan, linked, to)), 'not_found', '못 보는 사람에게 종류를 말했다')
    }
    done(await grantAccess(boss.ctx, linked, user(dan), 'view'), '보기')
    assert.equal(await codeOf(move(dan, linked, null)), 'forbidden')
    assert.deepEqual(await placeOf(linked), { parent_type: 'block', parent_id: host, owner: null, inline: true }, '거부는 아무것도 바꾸지 않는다')

    await move(boss, linked, other)
    assert.deepEqual(await placeOf(linked), { parent_type: 'block', parent_id: other, owner: null, inline: true })
    assert.deepEqual([await refIn(boss, host, linked), await refIn(boss, other, linked)], [null, 'database'])
    assert.equal((await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM block WHERE id = $1 AND perm_scope_id = $1`, [source.id])).n, 1, '원본은 그대로')
  })

  test('부모가 사라져 최상위로 되살린 연결된 데이터베이스 — 페이지로 들어가면 펼친 표로 선다(링크 한 줄로 서지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const source = await table(boss)
    const host = await page(boss)
    const linked = must(await createInlineDatabase(boss.ctx, { parentPageId: host, linkedDataSourceId: source.ds }), '연결').id
    await trashPage(boss.ctx, linked as BlockId)
    await trashPage(boss.ctx, host as BlockId)
    await purgePage(boss.ctx, host as BlockId)
    assert.equal((await restorePage(boss.ctx, linked as BlockId)).reparented, true, '전제 — 부모가 사라져 최상위로')
    assert.deepEqual([(await placeOf(linked)).parent_id, (await placeOf(linked)).inline], [ws, false], '전제')
    const other = await page(boss)
    await move(boss, linked, other)
    assert.deepEqual(await placeOf(linked), { parent_type: 'block', parent_id: other, owner: null, inline: true })
    assert.equal(await refIn(boss, other, linked), 'database')
  })
})

// ── ⑨ ────────────────────────────────────────────────────────────────

describe('⑨ 자리 · 거부', () => {
  test('★ 형제 앞 · 뒤로(사이드바 끌기) · 본문의 글 사이 순서가 그대로 · 같은 부모 안의 순서만이면 항목 행을 다시 쓰지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const host = await page(boss)
    const first = await page(boss, { parentPageId: host })
    const last = await page(boss, { parentPageId: host })
    const db = await table(boss)
    const order = async () => (await assertBodyMatchesYDoc(boss.ctx, host)).blocks.map((b) => b.id).filter((id) => [first, last, db.id].includes(id))
    await move(boss, db.id, host, { before: last as BlockId })
    assert.deepEqual(await order(), [first, db.id, last], '형제 앞')
    const xmins = async () => (await query<{ x: string }>(`SELECT xmin::text AS x FROM block WHERE ancestor_path @> ARRAY[$1::uuid] ORDER BY id`, [db.id])).map((r) => r.x)
    const was = await xmins()
    await move(boss, db.id, host, { before: first as BlockId })
    assert.deepEqual(await order(), [db.id, first, last], '맨 앞으로')
    await move(boss, db.id, host, { after: last as BlockId })
    assert.deepEqual(await order(), [first, last, db.id], '맨 뒤로')
    assert.deepEqual(await xmins(), was, '순서만 바꿨는데 항목 행을 다시 썼다')
    // 데이터베이스를 형제로 — 페이지를 그 앞에
    const extra = await page(boss)
    await move(boss, extra, host, { before: db.id as BlockId })
    assert.deepEqual((await assertBodyMatchesYDoc(boss.ctx, host)).blocks.map((b) => b.id).filter((id) => [db.id, extra].includes(id)), [extra, db.id])
    await assertTree(db.id, '순서')
  })

  test('토글 안으로 — 그 토글의 자식 끝에 · 부모는 토글 블록', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const host = await page(boss)
    const toggle = randomUUID()
    done(
      await savePageBody(boss.ctx, host as BlockId, {
        blocks: [{ id: toggle, type: 'toggle', title: [textRun('접기')], children: [para('안')] } as EditorBlock, para('밖')],
      }),
      '본문',
    )
    const db = await table(boss)
    await move(boss, db.id, toggle)
    assert.deepEqual(await placeOf(db.id), { parent_type: 'block', parent_id: toggle, owner: null, inline: false })
    assert.equal(await refIn(boss, host, db.id), 'database')
    await assertBodyMatchesYDoc(boss.ctx, host)
    await assertTree(db.id, '토글 안')
  })

  test('★ 자기 항목 안으로는 cycle · 깊이 상한은 페이지와 같다(too_deep) · 자리 지정은 거부 뒤에도 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const db = await table(boss)
    assert.equal(await codeOf(move(boss, db.id, db.plain)), 'cycle')
    assert.equal(await codeOf(move(boss, db.id, db.child)), 'cycle', '항목 아래 페이지로도')
    assert.equal(await codeOf(move(boss, db.id, db.id)), 'cycle')
    // 깊은 사슬 — 페이지 쌍둥이(하위 둘 아래까지)와 같은 깊이에서 막힌다
    const twin = await page(boss)
    await page(boss, { parentPageId: await page(boss, { parentPageId: twin }) })
    let deep = await page(boss)
    const chain = [deep]
    for (let i = 0; i < 120; i += 1) {
      const next = await createPage(boss.ctx, { parentPageId: deep as BlockId, title: titleFromPlainText('깊이') }).then((r) => r.id as string, () => null)
      if (next === null) break
      deep = next
      chain.push(deep)
    }
    const codes = async (id: string) => {
      const out: string[] = []
      for (const at of chain.slice(-4)) out.push(await codeOf(previewMove(boss.ctx, id as BlockId, at as BlockId)))
      return out
    }
    const forDb = await codes(db.id)
    assert.deepEqual(forDb, await codes(twin), '깊이 상한이 페이지와 다르다')
    assert.ok(forDb.includes('too_deep'), `전제 — 상한에 닿지 않았다(${chain.length}): ${forDb}`)
    assert.deepEqual(await placeOf(db.id), { parent_type: 'workspace', parent_id: ws, owner: null, inline: false })
  })

  test('★ 옮길 곳 목록 — 자기 항목의 페이지(와 그 아래)는 없고 다른 페이지는 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { boss } = await office()
    const host = await page(boss)
    const db = await table(boss)
    const ids = (await searchMoveTargets(boss.ctx, db.id as BlockId, '')).targets.map((x) => x.id as string)
    assert.ok(ids.includes(host))
    for (const own of [db.plain, db.other, db.child, db.id]) assert.ok(!ids.includes(own), '자기 항목이 목적지에 있다')
  })
})

// ── ⑩ ────────────────────────────────────────────────────────────────

describe('⑩ 흔적 · 신호', () => {
  test('★ 옮기기마다 활동 한 줄(어디서 어디로) · 사이드바 신호가 온다 — 같은 자리면 아무것도 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, boss } = await office()
    const host = await page(boss)
    const db = await table(boss)
    const signals: string[] = []
    const feed = await openChangeFeed(
      { onSignal: (s: CollabSignal) => void (s.kind === 'tree' && signals.push(s.workspaceId)), onResync: () => undefined },
      { channels: [TREE_CHANNEL] },
    )
    try {
      const heard = async (): Promise<boolean> => {
        // 신호는 커밋 뒤에 온다 — 조건으로 기다린다(5초 안에 없으면 없는 것)
        for (let i = 0; i < 100; i += 1) {
          if (signals.includes(ws)) return true
          await new Promise((r) => setTimeout(r, 50))
        }
        return false
      }
      await move(boss, db.id, host)
      assert.ok(await heard(), 'A → C 에 신호가 없다')
      signals.length = 0
      await move(boss, db.id, null)
      assert.ok(await heard(), 'C → A 에 신호가 없다')
    } finally {
      await feed.close()
    }
    assert.equal((await move(boss, db.id, null)).noop, true)
    const moves = await query<{ payload: { from: string; to: string } }>(
      `SELECT payload FROM activity_event WHERE page_id = $1 AND type = 'page.moved' ORDER BY created_at, id`,
      [db.id],
    )
    assert.deepEqual(moves.map((m) => [m.payload.from, m.payload.to]), [[ws, host], [host, ws]])
  })
})

/**
 * 여러 페이지를 한 번에 쓰는 길 (PS-5 · DB 필요)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 한 번에 만든 나무의 행이 `createPageIn` 으로 하나씩 만든 나무와 같다 — 자리 · 권한 · 색인 · 구독 · 활동 · 본문. 다른 것은 로그의 줄 수뿐이다
 *   ② `release` 한 페이지는 다른 길이 이어 써도 된다 — 만들어 둔 하위의 참조가 먼저 서 있다
 *   ③ 복제가 페이지마다 쓰는 질의가 상한 안이다. **시간은 재지 않는다** — 부모 본문을 하위마다 다시 여는 길로 돌아가면 두 배가 넘어 여기서 걸린다
 *
 * 만든 워크스페이스 · 사람은 끝에 그 id 로 지운다.
 */

import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'

import { closePool, query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { textRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { asBlockId } from '../ids.ts'
import { assertBodyMatchesYDoc } from '../testing/body-invariant.ts'
import { makeFixture, probeDatabase, type Fixture } from '../testing/db-fixtures.ts'
import { duplicatePage } from './duplicate.ts'
import { withFreshPages } from './fresh-pages.ts'
import { createPage, createPageIn, titleFromPlainText } from './page.ts'
import { savePageBody } from './save-page-body.ts'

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
  if (skipReason) return
  const pages = (await query<{ id: string }>(`SELECT id FROM block WHERE workspace_id = $1 AND type = 'page'`, [fx.workspaceId])).map((r) => r.id)
  await withTransaction(async (tx) => {
    for (const table of ['page_version', 'doc_update', 'doc_snapshot']) await tx.query(`DELETE FROM ${table} WHERE page_id = ANY($1::uuid[])`, [pages])
    await tx.query(`DELETE FROM acl_entry WHERE node_id = ANY($1::uuid[])`, [pages])
    for (const table of ['activity_event', 'block', 'workspace_member']) await tx.query(`DELETE FROM ${table} WHERE workspace_id = $1`, [fx.workspaceId])
    await tx.query(`DELETE FROM workspace WHERE id = $1`, [fx.workspaceId])
    for (const table of ['user_session', 'user_email']) await tx.query(`DELETE FROM ${table} WHERE user_id = $1`, [fx.owner.ctx.userId])
    await tx.query(`DELETE FROM "user" WHERE id = $1`, [fx.owner.ctx.userId])
  })
  await closePool()
})

const paragraph = (text: string): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)] })
const ref = (id: string): EditorBlock => ({ id, type: 'page', title: [] })

/** 부모 · 제목 — 부모가 앞에 온다. */
const TREE = [
  ['뿌리', null],
  ['가', '뿌리'],
  ['나', '뿌리'],
  ['가의 하나', '가'],
  ['가의 둘', '가'],
  ['둘의 아래', '가의 둘'],
] as const

/** 나무의 모든 행을 id · 시각 없이 — 페이지는 제목으로 부른다. 뿌리의 순서 키는 뺀다(두 나무가 최상위의 이웃이다). */
async function rowsOf(ids: ReadonlyMap<string, string>) {
  const names = new Map([...ids].map(([name, id]) => [id, name]))
  const all = [...ids.values()]
  const named = (id: string | null) => (id === null ? null : (names.get(id) ?? '바깥'))
  const blocks = await query<{ id: string; parent_id: string; ancestor_path: string[]; perm_scope_id: string }>(
    `SELECT id, parent_type, parent_id, CASE WHEN parent_type = 'block' THEN order_key END AS order_key, ancestor_path, perm_scope_id, owner_user_id, properties, format, version, lifecycle,
            created_by, last_edited_by, created_at = last_edited_at AS untouched
       FROM block WHERE id = ANY($1::uuid[])`,
    [all],
  )
  const search = await query<{ doc_id: string; perm_scope_id: string; ancestor_ids: string[] }>(
    `SELECT doc_id, title_text, body_text, lang, perm_scope_id, ancestor_ids, in_trash FROM search_document WHERE doc_id = ANY($1::uuid[])`,
    [all],
  )
  const others = await query<{ kind: string; id: string }>(
    `SELECT 'subscription' AS kind, page_id AS id, jsonb_build_object('user', user_id, 'level', level, 'source', source, 'kind', page_kind) AS v
       FROM subscription WHERE page_id = ANY($1::uuid[])
     UNION ALL
     SELECT 'activity', page_id, jsonb_build_object('actor', actor_id, 'type', type, 'payload', payload, 'block', block_id)
       FROM activity_event WHERE page_id = ANY($1::uuid[])
     UNION ALL
     SELECT 'doc', s.page_id, jsonb_build_object('merged', s.merged_seq, 'caught_up', s.projected_seq = (SELECT max(u.seq) FROM doc_update u WHERE u.page_id = s.page_id))
       FROM doc_snapshot s WHERE s.page_id = ANY($1::uuid[])
     UNION ALL
     SELECT 'version', page_id, jsonb_build_object('reason', reason) FROM page_version WHERE page_id = ANY($1::uuid[])`,
    [all],
  )
  const lines = [
    ...blocks.map((r) => ['block', named(r.id), { ...r, id: null, parent_id: named(r.parent_id), ancestor_path: r.ancestor_path.map(named), perm_scope_id: named(r.perm_scope_id) }]),
    ...search.map((r) => ['search', named(r.doc_id), { ...r, doc_id: null, perm_scope_id: named(r.perm_scope_id), ancestor_ids: r.ancestor_ids.map(named) }]),
    ...others.map((r) => [r.kind, named(r.id), { ...r, id: null }]),
  ]
  return lines.map((line) => JSON.stringify(line)).sort()
}

describe('① 하나씩 만든 것과 같은 행', () => {
  test('★ 본문을 쓰지 않은 나무 — 하위가 있는 페이지에는 참조만 선 본문이 있고 잎에는 로그가 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ctx } = fx.owner
    const [oneByOne, together] = [new Map<string, string>(), new Map<string, string>()]
    for (const [title, parent] of TREE) {
      const page = await createPage(ctx, {
        title: titleFromPlainText(title),
        ...(parent === null ? { privateTop: true } : { parentPageId: asBlockId(oneByOne.get(parent)!) }),
      })
      oneByOne.set(title, page.id)
    }
    for (const [title] of TREE) together.set(title, randomUUID())
    await withTransaction((tx) =>
      withFreshPages(tx, ctx, (fresh) =>
        fresh.create(
          TREE.map(([title, parent]) => ({
            id: together.get(title)!,
            parentId: parent === null ? null : together.get(parent)!,
            title: titleFromPlainText(title),
          })),
        ),
      ),
    )
    assert.deepEqual(await rowsOf(together), await rowsOf(oneByOne))
    for (const title of ['뿌리', '가', '가의 둘']) {
      const doc = await assertBodyMatchesYDoc(ctx, together.get(title)!, title)
      assert.deepEqual(
        doc.blocks.map((b) => b.id),
        TREE.filter(([, parent]) => parent === title).map(([child]) => together.get(child)),
      )
    }
    const updates = await query<{ page_id: string; n: number }>(
      `SELECT page_id, count(*)::int AS n FROM doc_update WHERE page_id = ANY($1::uuid[]) GROUP BY page_id`,
      [[...together.values()]],
    )
    assert.deepEqual(updates.map((r) => r.n), [2, 2, 2], '옮기기 한 줄 · 참조를 한 번에 세운 한 줄')
  })
})

describe('② 기억에서 뺀 페이지', () => {
  test('★ 만들어 둔 하위의 참조가 먼저 선다 — 다른 길이 그 뒤에 잇고, 본문도 쓸 수 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ctx } = fx.owner
    const [root, first, second] = [randomUUID(), randomUUID(), randomUUID()]
    const after = await withTransaction((tx) =>
      withFreshPages(tx, ctx, async (fresh) => {
        await fresh.create([
          { id: root, parentId: null, title: titleFromPlainText('뿌리') },
          { id: first, parentId: root, title: titleFromPlainText('앞') },
          { id: second, parentId: root, title: titleFromPlainText('뒤') },
        ])
        await fresh.release(root)
        const third = await createPageIn(tx, ctx, { parentPageId: asBlockId(root), title: titleFromPlainText('다른 길') })
        // 잎을 빼면 제목만 색인한다 — 그 뒤로는 `createPageIn` 으로 만든 빈 페이지와 같다
        await fresh.release(second)
        const written = await fresh.write(second, { blocks: [paragraph('뺀 뒤에 쓴 글')] })
        assert.ok(written.ok)
        return third.id
      }),
    )
    const doc = await assertBodyMatchesYDoc(ctx, root)
    assert.deepEqual(doc.blocks.map((b) => b.id), [first, second, after])
    const body = await assertBodyMatchesYDoc(ctx, second)
    assert.equal(body.blocks.length, 1)
  })
})

describe('③ 질의 수', () => {
  test('★ 하위 5장(본문 셋씩)의 복제는 페이지마다 질의 25개 안이다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ctx } = fx.owner
    const ids = new Map<string, string>()
    for (const [title, parent] of TREE) {
      const page = await createPage(ctx, {
        title: titleFromPlainText(title),
        ...(parent === null ? { privateTop: true } : { parentPageId: asBlockId(ids.get(parent)!) }),
      })
      ids.set(title, page.id)
    }
    for (const [title] of TREE) {
      const children = TREE.filter(([, parent]) => parent === title).map(([child]) => ref(ids.get(child)!))
      const saved = await savePageBody(ctx, asBlockId(ids.get(title)!), {
        blocks: [paragraph(`${title} 하나`), ...children, paragraph(`${title} 둘`), paragraph(`${title} 셋`)],
      })
      assert.ok(saved.ok)
    }

    const proto = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown }
    const original = proto.query
    let queries = 0
    proto.query = function (this: unknown, ...args: unknown[]) {
      queries += 1
      return original.apply(this, args)
    }
    let copied
    try {
      copied = await duplicatePage(ctx, asBlockId(ids.get('뿌리')!))
    } finally {
      proto.query = original
    }
    assert.equal(copied.pages, TREE.length)
    assert.ok(queries <= 25 * TREE.length, `페이지마다 ${(queries / TREE.length).toFixed(1)}개(전체 ${queries}개)`)

    const copies = await query<{ id: string }>(`SELECT id FROM block WHERE type = 'page' AND ancestor_path @> ARRAY[$1]::uuid[]`, [copied.page.id])
    assert.equal(copies.length, TREE.length - 1)
    for (const { id } of [{ id: copied.page.id }, ...copies]) {
      const doc = await assertBodyMatchesYDoc(ctx, id)
      assert.equal(doc.blocks.filter((b) => b.type === 'paragraph').length, 3)
    }
  })
})

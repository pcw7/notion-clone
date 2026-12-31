/**
 * 모든 화면이 읽는 셋 — 스코프 후보 · 페이지 트리 · 휴지통 목록 — 의 비용은 본문 블록의 수와 무관하다 (SL-1 · F-12-07)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 SL-1]
 *
 * 본문이 20만 블록인 워크스페이스에서 이 셋이 화면마다 1초를 썼다 — 답은 몇천 행인데 블록을 모두 훑었다. 시간은 흔들리므로 **읽은 행의 수**를
 * 잰다: 본문 블록 3,000개를 넣은 워크스페이스에서 `EXPLAIN (ANALYZE)` 의 `block` 스캔이 만진 행이 그보다 훨씬 적어야 한다. 표가 작은
 * DB(CI)에서는 플래너가 통째로 읽기를 고를 수 있어 그것만 끈다 — 보는 것은 "그 모양의 색인이 있고 질의가 거기에 맞는가"다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import type { WorkspaceId } from '../ids.ts'
import { query } from '../db/pool.ts'
import { withReadTransaction } from '../db/tx.ts'
import { readableScopes, SCOPE_CANDIDATES_SQL } from '../permissions/effective.ts'
import { createPage, titleFromPlainText } from './page.ts'
import { listPageTree, PAGE_TREE_WHERE } from './page-tree.ts'
import { TRASH_LIST_WHERE, trashPage } from './trash.ts'
import { listTrash } from '../testing/list-trash.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
const BODY_BLOCKS = 3000
/** 이보다 많이 만지면 본문을 훑고 있는 것이다 — 답은 셋 다 열 행 안팎이다. */
const FEW = 300

let skipReason = ''
let ws: WorkspaceId
let actor: Actor

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  ws = await createBareWorkspace('트리 읽기')
  actor = await joinAs(ws, await createUser(), 'owner')
  const mk = async (title: string, parentPageId: NonNullable<Parameters<typeof createPage>[1]>['parentPageId'] = null) =>
    (await createPage(actor.ctx, { parentPageId, title: titleFromPlainText(title) })).id
  const long = await mk('본문이 긴 페이지')
  await mk('하위', long)
  await mk('개인', null)
  const gone = await mk('버린 것')
  await mk('함께 버린 하위', gone)
  await trashPage(actor.ctx, gone)
  await query(
    `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, ancestor_path, perm_scope_id, order_key, created_by, created_at, last_edited_by, last_edited_at)
     SELECT gen_random_uuid(), p.workspace_id, 'paragraph', 'block', p.id, ARRAY[p.id], p.perm_scope_id, 'zz' || lpad(g::text, 6, '0'), p.created_by, now(), p.created_by, now()
       FROM block p, generate_series(1, $2::int) g WHERE p.id = $1`,
    [long, BODY_BLOCKS],
  )
})

after(async () => {
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

type Plan = { readonly [key: string]: unknown; readonly Plans?: readonly Plan[] }

/** 계획의 `block` 스캔이 만진 행 — 내보낸 것 + 걸러 버린 것. */
function touched(plan: Plan): number {
  const n = (key: string) => (typeof plan[key] === 'number' ? (plan[key] as number) : 0)
  const scansBlock = plan['Relation Name'] === 'block' || String(plan['Index Name'] ?? '').startsWith('ix_block')
  const own = scansBlock ? (n('Actual Rows') + n('Rows Removed by Filter') + n('Rows Removed by Index Recheck')) * n('Actual Loops') : 0
  return own + (plan.Plans ?? []).reduce((sum, child) => sum + touched(child), 0)
}

async function rowsTouched(sql: string, params: (scopes: string[]) => unknown[]): Promise<number> {
  return withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, actor.ctx)
    await tx.query(`SET LOCAL enable_seqscan = off`)
    const [row] = await tx.query<{ 'QUERY PLAN': { Plan: Plan }[] }>(`EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) ${sql}`, params(scopes))
    return touched(row!['QUERY PLAN'][0]!.Plan)
  })
}

describe(`본문 블록 ${BODY_BLOCKS}개를 훑지 않는다`, () => {
  test('전제 — 재는 법이 훑는 것을 알아본다(옛 모양은 블록 수만큼 만진다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const old = await rowsTouched(`SELECT DISTINCT s.perm_scope_id FROM block s WHERE s.workspace_id = $1`, () => [ws])
    assert.ok(old >= BODY_BLOCKS, String(old))
  })

  test('★ 스코프 후보', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const n = await rowsTouched(SCOPE_CANDIDATES_SQL, () => [ws])
    assert.ok(n > 0 && n < FEW, String(n))
  })

  test('★ 페이지 트리', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const n = await rowsTouched(`SELECT b.id FROM live_block b WHERE ${PAGE_TREE_WHERE}`, (scopes) => [ws, scopes])
    assert.ok(n > 0 && n < FEW, String(n))
    // 답은 그대로다 — 살아 있는 페이지만 · 본문은 없다
    const titles = (await listPageTree(actor.ctx)).map((node) => [node.title, node.children.map((c) => c.title)])
    assert.deepEqual(titles, [['본문이 긴 페이지', ['하위']], ['개인', []]])
  })

  test('★ 휴지통 목록', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const n = await rowsTouched(`SELECT t.id FROM block t WHERE ${TRASH_LIST_WHERE}`, (scopes) => [ws, scopes])
    assert.ok(n > 0 && n < FEW, String(n))
    // 삭제 루트만 · 함께 들어간 하위는 수로
    assert.deepEqual((await listTrash(actor.ctx)).map((e) => [e.title, e.descendantCount]), [['버린 것', 1]])
  })
})

/**
 * 그룹 지우기와 부여의 경쟁 — 시험이 순서를 강제한다 (PG-1 · 80번 트랙)
 *
 * 공유 부여(`grantAccess` → `lockLiveGroup`)는 그룹 행을 `FOR SHARE`, 그룹 지우기(`deleteGroup` → `lockGroup`)는 `FOR UPDATE` 로
 * 잡는다. 둘이 겹쳐도 "지운 그룹에 부여가 남는" 일이 없어야 한다. 겹침은 **한쪽 트랜잭션이 잠금을 쥔 채 멈추게** 해 만든다 —
 * 잠금 순서는 sleep 이 아니라 `pg_locks` 의 `NOT granted` 로 확인한다(상한 있는 폴링).
 *
 *   ① 부여가 먼저 — 부여가 `FOR SHARE` 를 쥐고 있는 동안 **실제 `deleteGroup`** 이 기다리고, 부여가 커밋되면 그 부여까지 지운다
 *   ② 지우기가 먼저 — 지우기가 `FOR UPDATE` 를 쥐고 있는 동안 **실제 `grantAccess`** 가 기다리고, 커밋 뒤에는 지운 그룹이라 거부된다
 *   ③ 상속 끊기 — 끊기가 조상의 그룹 행을 복사하는 길도 같은 잠금을 쥔다(`stopInheriting`) — 지우기가 먼저면 복사하지 않는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createPage, titleFromPlainText } from '../block/page.ts'
import { queryOne } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import type { BlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { makeFixture, probeDatabase, type Fixture } from '../testing/db-fixtures.ts'
import { createGroup, deleteGroup } from './group.ts'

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
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

let seq = 0

async function newGroup(): Promise<string> {
  const created = await createGroup(fx.owner.ctx, `경합 그룹 ${(seq += 1)}`)
  assert.ok(created.ok, JSON.stringify(created))
  return created.value.id
}

/** 소유자만 보는 최상위 페이지. */
async function privatePage(title: string, parentPageId?: BlockId): Promise<BlockId> {
  const page = (await createPage(fx.owner.ctx, { title: titleFromPlainText(title), parentPageId })).id
  if (parentPageId === undefined) {
    assert.ok((await grantAccess(fx.owner.ctx, page, { type: 'user', id: fx.owner.userId }, 'full_access')).ok)
    assert.ok((await revokeAccess(fx.owner.ctx, page, { type: 'workspace_everyone' })).ok)
  }
  return page
}

const groupRows = async (groupId: string): Promise<number> =>
  (
    await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM acl_entry WHERE principal_type = 'group' AND principal_id = $1`,
      [groupId],
    )
  ).n

const isDeleted = async (groupId: string): Promise<boolean> =>
  (await queryOne<{ d: boolean }>(`SELECT deleted_at IS NOT NULL AS d FROM "group" WHERE id = $1`, [groupId])).d

/** 그룹 행의 잠금을 **기다리는 중인** 문장의 수 — `mode` 는 기다리는 쪽의 잠금(FOR SHARE · FOR UPDATE). */
async function waitingOnGroup(mode: 'FOR SHARE' | 'FOR UPDATE'): Promise<number> {
  const row = await queryOne<{ n: string }>(
    `SELECT count(DISTINCT act.pid) AS n
       FROM pg_stat_activity act JOIN pg_locks l ON l.pid = act.pid
      WHERE NOT l.granted AND act.query LIKE '%FROM "group"%' AND act.query LIKE $1`,
    [`%${mode}%`],
  )
  return Number(row.n)
}

async function untilWaiting(mode: 'FOR SHARE' | 'FOR UPDATE', baseline: number): Promise<void> {
  const end = Date.now() + 5000
  while (Date.now() < end && (await waitingOnGroup(mode)) <= baseline) await new Promise((r) => setTimeout(r, 25))
  assert.ok((await waitingOnGroup(mode)) > baseline, `상대가 그룹 행의 잠금(${mode})을 기다린다(pg_locks)`)
}

/** 트랜잭션 하나를 열어 `body` 를 돈 뒤 `release()` 가 불릴 때까지 멈춘다 — 끝나면 커밋한다. */
function holdTx(body: (tx: Parameters<Parameters<typeof withTransaction>[0]>[0]) => Promise<void>) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  let locked!: () => void
  const holding = new Promise<void>((resolve) => (locked = resolve))
  const done = withTransaction(async (tx) => {
    await body(tx)
    locked()
    await gate
    return tx
  })
  // 본문이 던지면 holding 이 영영 안 풀리므로 done 의 실패를 holding 에 흘린다
  const ready = Promise.race([holding, done.then(() => undefined)])
  return { ready, release, done }
}

describe('PG-1 그룹 지우기와 부여의 경쟁', () => {
  test('★ ① 부여가 먼저 — 지우기가 FOR UPDATE 에서 기다렸다가 그 부여까지 지운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const group = await newGroup()
    const page = await privatePage('① 부여 먼저')

    // 부여 쪽: 그룹 행을 FOR SHARE 로 쥐고 ACL 행을 쓴 채 멈춘다(`lockLiveGroup` → `writeGrant` 와 같은 순서)
    const grant = holdTx(async (tx) => {
      const live = await tx.queryMaybe(
        `SELECT 1 AS one FROM "group" WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL FOR SHARE`,
        [group, fx.workspaceId],
      )
      assert.notEqual(live, null)
      await tx.query(
        `INSERT INTO acl_entry (id, node_kind, node_id, principal_type, principal_id, level, granted_by)
         VALUES (gen_random_uuid(), 'block', $1, 'group', $2, 'edit', $3)`,
        [page, group, fx.owner.userId],
      )
    })
    await grant.ready

    let settled = false
    const baseline = await waitingOnGroup('FOR UPDATE')
    const deleting = deleteGroup(fx.owner.ctx, group).finally(() => (settled = true))
    try {
      await untilWaiting('FOR UPDATE', baseline)
      assert.equal(settled, false, '부여가 끝나기 전에는 지우기가 끝나지 않는다')
      assert.equal(await isDeleted(group), false)
    } finally {
      grant.release() // 단언이 떨어져도 부여 트랜잭션을 끝낸다 — 안 그러면 시험이 매달린다
    }
    await grant.done

    const result = await deleting
    assert.ok(result.ok, JSON.stringify(result))
    assert.equal(result.value.nodes, 1, '지우기가 부여 트랜잭션이 커밋한 행까지 모았다')
    assert.equal(await groupRows(group), 0, '지운 그룹의 ACL 행이 남지 않는다')
    assert.equal(await isDeleted(group), true)
  })

  test('★ ② 지우기가 먼저 — 부여가 FOR SHARE 에서 기다렸다가 지운 그룹이라 거부된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const group = await newGroup()
    const page = await privatePage('② 지우기 먼저')

    // 지우기 쪽: 그룹 행을 FOR UPDATE 로 쥐고 ACL 을 모은 채 멈췄다가, 지운 표시를 하고 커밋한다(`deleteGroup` 과 같은 순서)
    let collected = -1
    const del = holdTx(async (tx) => {
      const row = await tx.queryMaybe(
        `SELECT id FROM "group" WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [group, fx.workspaceId],
      )
      assert.notEqual(row, null)
      collected = (
        await tx.query(`SELECT 1 FROM acl_entry WHERE principal_type = 'group' AND principal_id = $1`, [group])
      ).length
      await tx.query(`UPDATE "group" SET deleted_at = now() WHERE id = $1`, [group])
    })
    await del.ready

    let settled = false
    const baseline = await waitingOnGroup('FOR SHARE')
    const granting = grantAccess(fx.owner.ctx, page, { type: 'group', id: group }, 'edit').finally(() => (settled = true))
    try {
      await untilWaiting('FOR SHARE', baseline)
      assert.equal(settled, false, '지우기가 끝나기 전에는 부여가 끝나지 않는다')
    } finally {
      del.release()
    }
    await del.done

    assert.equal(collected, 0)
    assert.deepEqual(await granting, { ok: false, reason: 'invalid_principal' }, '커밋 뒤에는 지운 그룹이다')
    assert.equal(await groupRows(group), 0, '지운 그룹에 부여가 남지 않는다')
  })

  test('★ ③ 상속 끊기 — 그룹 지우기가 먼저면 조상의 그룹 행을 복사하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const group = await newGroup()
    const parent = await privatePage('③ 부모')
    const child = await privatePage('③ 자식', parent)
    const granted = await grantAccess(fx.owner.ctx, parent, { type: 'group', id: group }, 'edit')
    assert.ok(granted.ok, JSON.stringify(granted))

    // 지우기 쪽: 그룹 행을 FOR UPDATE 로 쥐고 ACL 을 모은 채 멈춘다 → 모은 행만 지우고 지운 표시를 한 뒤 커밋한다
    const del = holdTx(async (tx) => {
      await tx.queryMaybe(
        `SELECT id FROM "group" WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [group, fx.workspaceId],
      )
      const nodes = await tx.query<{ node_id: string }>(
        `SELECT node_id FROM acl_entry WHERE principal_type = 'group' AND principal_id = $1`,
        [group],
      )
      assert.equal(nodes.length, 1)
      await tx.query(`DELETE FROM acl_entry WHERE principal_type = 'group' AND principal_id = $1 AND node_id = ANY($2::uuid[])`, [
        group,
        nodes.map((n) => n.node_id),
      ])
      await tx.query(`UPDATE "group" SET deleted_at = now() WHERE id = $1`, [group])
    })
    await del.ready

    // 지우기의 DELETE 는 아직 커밋 전이라 조상의 그룹 행이 보인다 — 끊기는 그 행을 복사하려다 그룹 행에서 기다려야 한다
    let settled = false
    const baseline = await waitingOnGroup('FOR SHARE')
    const cutting = stopInheriting(fx.owner.ctx, child).finally(() => (settled = true))
    try {
      await untilWaiting('FOR SHARE', baseline)
      assert.equal(settled, false)
    } finally {
      del.release()
    }
    await del.done

    const cut = await cutting
    assert.ok(cut.ok, JSON.stringify(cut))
    assert.equal(await groupRows(group), 0, '지운 그룹의 행이 자식으로 복사되어 남지 않는다')
  })
})

import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, mustReject, userId, wsId }) {
  console.log('\n[20] 잠금 (0034 / §3.3 node_lock · [보강] 잠금이 막는 것 ⑦ · X-9 · 7f-1조각)')
  {
    const addBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, 'workspace', $2, $4, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`
    const pageId = randomUUID()
    await client.query(addBlock, [pageId, wsId, 'page', `lock-${pageId}`])
    const lock = `INSERT INTO node_lock (node_id, kind, locked_by) VALUES ($1, $2, $3)`
    await mustReject('페이지에 데이터베이스 잠금', lock, [pageId, 'database', userId])
    await mustReject('모르는 잠금 종류', lock, [pageId, 'everything', userId])
    await client.query(lock, [pageId, 'page', userId])
    ok('페이지 잠금 (행이 곧 잠금이다)')
    await mustReject('같은 노드를 두 번 잠금', lock, [pageId, 'page', userId])
    await mustReject('잠금을 데이터베이스로 바꿈', `UPDATE node_lock SET kind = 'database' WHERE node_id = $1`, [pageId])
    await mustReject('모르는 잠금 범위', `UPDATE node_lock SET scope = 'everything' WHERE node_id = $1`, [pageId])

    await client.query(`DELETE FROM block WHERE id = $1`, [pageId])
    const { rows } = await client.query(`SELECT count(*)::int AS n FROM node_lock WHERE node_id = $1`, [pageId])
    if (rows[0].n === 0) ok('블록을 지우면 잠금도 간다 (ON DELETE CASCADE)')
    else fail('블록을 지웠는데 잠금이 남았다')
  }
}

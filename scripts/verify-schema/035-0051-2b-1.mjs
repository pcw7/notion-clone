import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, wsId }) {
  console.log('\n[35] 하위 항목 (0051 / §3.5 [보강] 하위 항목 · SI1 · SI2 · SI3 · 2b-1조각)')
  {
    const rejectBy = async (label, constraint, statements, deferred = null) => {
      await client.query('SAVEPOINT probe')
      try {
        for (const [sql, params] of statements) await client.query(sql, params)
        if (deferred !== null) await client.query(`SET CONSTRAINTS ${deferred} IMMEDIATE`)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
      }
    }
    const root = randomUUID()
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const putBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(putBlock, [root, wsId, 'page', 'workspace', wsId, 'zsub0', [], root])
    await client.query(putBlock, [dbBlock, wsId, 'database', 'block', root, 'zsub0', [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '하위 항목 표', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    const sid = (n) => `s${String(n).padStart(20, '0')}`
    const putProp = `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, $5::jsonb, $6, now(), now())`
    const parent = sid(2)
    const children = sid(3)
    await client.query(putProp, [sid(1), ds, '이름', 'title', '{}', 'a0'])
    await client.query(putProp, [parent, ds, '상위 항목', 'relation', JSON.stringify({ target_data_source_id: ds, synced_property_id: children, limit: 'one', sub_items: 'parent' }), 'a1'])
    await client.query(putProp, [children, ds, '하위 항목', 'relation', JSON.stringify({ target_data_source_id: ds, synced_property_id: parent, sub_items: 'children' }), 'a2'])
    ok('상위 항목 · 하위 항목 짝 — 정상 경로가 통과한다')

    await rejectBy('★ 표시가 relation 이 아닌 프로퍼티에', 'ck_property_sub_items',
      [[putProp, [sid(4), ds, '숫자', 'number', JSON.stringify({ sub_items: 'parent' }), 'a3']]])
    await rejectBy('★ 표시가 다른 표를 가리키는 relation 에', 'ck_property_sub_items',
      [[putProp, [sid(4), ds, '다른 표', 'relation', JSON.stringify({ target_data_source_id: randomUUID(), sub_items: 'parent' }), 'a3']]])
    await rejectBy('표시의 값이 둘 중 하나가 아니다', 'ck_property_sub_items',
      [[putProp, [sid(4), ds, '이상한', 'relation', JSON.stringify({ target_data_source_id: ds, sub_items: 'sibling' }), 'a3']]])
    await rejectBy('★ SI1: 살아 있는 상위 항목이 둘', 'ux_property_sub_items',
      [[putProp, [sid(4), ds, '상위 항목 둘째', 'relation', JSON.stringify({ target_data_source_id: ds, limit: 'one', sub_items: 'parent' }), 'a3']]])

    const row = async (key) => {
      const id = randomUUID()
      await client.query(putBlock, [id, wsId, 'page', 'data_source', ds, key, [root, dbBlock], root])
      await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [id, ds])
      return id
    }
    const [a, b, c] = [await row('r0'), await row('r1'), await row('r2')]
    const edge = `INSERT INTO relation_edge (property_id, from_page_id, to_page_id, order_idx, role) VALUES ($1, $2, $3, 'a0', $4)`
    const pair = (child, par) => [[edge, [parent, child, par, null]], [edge, [children, par, child, 'sub_item']]]
    for (const [sql, params] of pair(a, b)) await client.query(sql, params)
    const roles = (await client.query(`SELECT property_id, role FROM relation_edge WHERE (from_page_id = $1 AND to_page_id = $2) OR (from_page_id = $2 AND to_page_id = $1)`, [a, b])).rows
    const roleOf = (pid) => roles.find((r) => r.property_id === pid)?.role ?? null
    if (roleOf(parent) === 'sub_item' && roleOf(children) === null) ok('★ role 은 DB 가 매긴다 — 자식 → 부모 엣지만 sub_item · 거울상에 쓴 값은 덮인다')
    else fail(`role 을 DB 가 매기지 않았다: ${JSON.stringify(roles)}`)

    await rejectBy('★ SI2: 부모가 둘', 'ux_relation_edge_one_parent', [[edge, [parent, a, c, null]]])
    await rejectBy('★ SI3: 자기 자신이 부모', 'tg_relation_edge_no_cycle', [[edge, [parent, c, c, null]]], 'tg_relation_edge_no_cycle')
    await rejectBy('★ SI3: 자기 자손이 부모(a 의 부모는 b · b 의 부모로 a)', 'tg_relation_edge_no_cycle', pair(b, a), 'tg_relation_edge_no_cycle')
    for (const [sql, params] of pair(c, a)) await client.query(sql, params)
    try {
      await client.query('SET CONSTRAINTS tg_relation_edge_no_cycle IMMEDIATE')
      ok('SI3: c → a → b 사슬은 통과한다')
    } catch (e) {
      fail(`SI3: 순환이 아닌 사슬이 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('SET CONSTRAINTS tg_relation_edge_no_cycle DEFERRED')
  }
}

import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, mustRejectBy, wsId }) {
  console.log('\n[133] 타입 바꾸기의 되돌리기 정보 (0232 / §3.5 [보강 UC-1])')
  {
    const root = randomUUID()
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const putBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(putBlock, [root, wsId, 'page', 'workspace', wsId, 'zuc1', [], root])
    await client.query(putBlock, [dbBlock, wsId, 'database', 'block', root, 'zuc1', [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '되돌리기 표', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    const pid = `u${'0'.repeat(20)}`
    await client.query(
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at) VALUES ($1, $2, '값', 'number', 'a0', now(), now())`,
      [pid, ds],
    )
    const rowId = randomUUID()
    await client.query(putBlock, [rowId, wsId, 'page', 'data_source', ds, 'r0', [root, dbBlock], root])
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowId, ds])

    const put = `INSERT INTO property_conversion (id, property_id, seq, from_type, to_type, from_config, from_groups, view_formats, lost, converted_at, expires_at)
                 VALUES ($1, $2, $3, $4::property_type, $5::property_type, '{}'::jsonb, $6::jsonb, $7::jsonb, $8, now(), now() + make_interval(days => $9))`
    const row = (over = {}) => {
      const v = { id: randomUUID(), seq: 1, from: 'rich_text', to: 'number', groups: null, formats: null, lost: 0, days: 30, ...over }
      return [v.id, pid, v.seq, v.from, v.to, v.groups, v.formats, v.lost, v.days]
    }
    const first = randomUUID()
    await client.query(put, row({ id: first }))
    ok('바꾸기 하나가 담긴다')
    await mustRejectBy('속성 안에서 같은 차례', 'ux_property_conversion_seq', put, row())
    await mustRejectBy('★ 차례는 1 부터', 'ck_property_conversion_seq', put, row({ seq: 0 }))
    await mustRejectBy('★ 같은 타입으로의 바꾸기', 'ck_property_conversion_types', put, row({ seq: 2, to: 'rich_text' }))
    await mustRejectBy('★ 빈 칸 수는 음수가 아니다', 'ck_property_conversion_lost', put, row({ seq: 2, lost: -1 }))
    await mustRejectBy('★ 기한은 바꾼 때보다 뒤', 'ck_property_conversion_expiry', put, row({ seq: 2, days: 0 }))
    await mustRejectBy('★ 상태에서 나가는데 범주가 없다', 'ck_property_conversion_groups', put, row({ seq: 2, from: 'status' }))
    await mustRejectBy('상태가 아닌데 범주가 있다', 'ck_property_conversion_groups', put, row({ seq: 2, groups: '{}' }))
    await mustRejectBy('★ 날짜가 아닌데 뷰 형식이 있다', 'ck_property_conversion_formats', put, row({ seq: 2, formats: '[]' }))

    const cell = `INSERT INTO property_conversion_cell (conversion_id, page_id, before, after) VALUES ($1, $2, '{"type":"rich_text","rich_text":[]}'::jsonb, NULL)`
    const count = async (table) => Number((await client.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n)
    // CASCADE — 바꾸기 · 행 · 속성을 지우면 칸이 함께 사라진다(되돌리고 다음 것을 본다)
    const cascades = async (label, sql, params) => {
      await client.query('SAVEPOINT probe')
      await client.query(cell, [first, rowId])
      const before = await count('property_conversion_cell')
      await client.query(sql, params)
      const after = await count('property_conversion_cell')
      await client.query('ROLLBACK TO SAVEPOINT probe')
      if (after === before - 1) ok(label)
      else fail(`${label} — ${before} → ${after}`)
    }
    await cascades('★ 바꾸기를 지우면 칸도', `DELETE FROM property_conversion WHERE id = $1`, [first])
    await cascades('행(page)을 지우면 칸도', `DELETE FROM page WHERE id = $1`, [rowId])
    await cascades('★ 속성을 지우면 바꾸기와 칸도', `DELETE FROM property WHERE id = $1`, [pid])
  }
}

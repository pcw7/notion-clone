import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, mustReject, wsId }) {
  console.log('\n[DD-1] 데이터베이스 설명 (0218 / §3.5 [보강 DD-1])')
  {
    const dbId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, `dbdesc-${dbId}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
    const setDescription = `UPDATE database SET description = $2 WHERE id = $1`
    for (const [label, value] of [['한 줄', '설명'], ['여러 줄', '첫 줄\n\n둘째 줄'], ['2,000자', '가'.repeat(2000)], ['없음은 SQL NULL', null]]) {
      await client.query(setDescription, [dbId, value])
      ok(`데이터베이스 설명 — ${label}`)
    }
    for (const [label, value] of [['빈 글', ''], ['앞 공백', ' 설명'], ['앞 줄바꿈', '\n설명'], ['뒤 공백', '설명 '], ['뒤 줄바꿈', '설명\n'], ['2,001자', '가'.repeat(2001)]]) {
      await mustReject(`★ 데이터베이스 설명 — ${label}`, setDescription, [dbId, value])
    }
  }
}

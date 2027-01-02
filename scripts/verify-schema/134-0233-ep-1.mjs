import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, mustRejectBy, userId, wsId }) {
  console.log('\n[134] 조건에 맞는 행 고치기 — 액션 종류 (0233 / §3.10 [보강 EP-1])')
  {
    const automationId = randomUUID()
    const pageId = randomUUID()
    const blockId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'r134', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now()),
              ($3, $2, 'button', 'block', $1, 'a0', ARRAY[$1::uuid], $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId, blockId],
    )
    await client.query(
      `INSERT INTO automation (id, workspace_id, kind, host_page_id, created_by) VALUES ($1, $2, 'button_block', $3, $4)`,
      [automationId, wsId, blockId, userId],
    )
    const put = `INSERT INTO automation_action (id, automation_id, order_idx, type, config) VALUES (gen_random_uuid(), $1, $2, $3, '{"v":1}'::jsonb)`
    await client.query(put, [automationId, '0000', 'edit_pages_in'])
    ok('★ 액션 종류 edit_pages_in — 통과한다')
    await mustRejectBy('★ 모르는 액션 종류', 'ck_automation_action_type', put, [automationId, '0001', 'delete_pages_in'])
    const typeDef = (await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_automation_action_type'`)).rows[0]?.def ?? ''
    if (typeDef.includes("'open_page_or_url'")) ok('앞의 종류가 남아 있다')
    else fail(`앞의 종류가 사라졌다 — ${typeDef}`)
  }
}

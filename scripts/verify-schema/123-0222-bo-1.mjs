import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[123] 버튼의 페이지 · 주소 열기 — 새 액션 종류 · 자동화마다 하나 (0222 / §3.10 [보강 BO-1])')
  {
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'r123', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId],
    )
    const automationId = randomUUID()
    await client.query(
      `INSERT INTO automation (id, workspace_id, kind, host_page_id, created_by) VALUES ($1, $2, 'button_block', $3, $4)`,
      [automationId, wsId, pageId, userId],
    )
    const put = `INSERT INTO automation_action (id, automation_id, order_idx, type, config) VALUES (gen_random_uuid(), $1, $2, 'open_page_or_url', $3::jsonb)`
    const config = '{"v":1,"target":{"kind":"url","url":"https://example.com/"}}'
    await client.query(put, [automationId, '0000', config])
    ok('★ 액션 종류 open_page_or_url — 통과한다')
    await client.query('SAVEPOINT probe')
    try {
      await client.query(put, [automationId, '0001', config])
      fail('★ 한 자동화에 여는 액션 둘 — 거부되어야 하는데 통과했다')
    } catch (e) {
      if (e.constraint === 'ux_automation_action_open') ok(`★ 한 자동화에 여는 액션 둘 — ux_automation_action_open 이 거부함 (${e.code})`)
      else fail(`여는 액션 둘 — ux_automation_action_open 이 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
  }
}

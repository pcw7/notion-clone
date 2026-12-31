import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[126] 버튼의 실행 전에 묻기 — 맨 앞에 하나 (0225 / §3.10 [보강 CQ-1])')
  {
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'r126', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId],
    )
    const automationId = randomUUID()
    await client.query(
      `INSERT INTO automation (id, workspace_id, kind, host_page_id, created_by) VALUES ($1, $2, 'button_block', $3, $4)`,
      [automationId, wsId, pageId, userId],
    )
    const put = `INSERT INTO automation_action (id, automation_id, order_idx, type, config) VALUES (gen_random_uuid(), $1, $2, 'show_confirmation', $3::jsonb)`
    const config = '{"v":1,"text":"정말 보낼까요?","confirmLabel":"계속","cancelLabel":"취소"}'
    const refused = async (label, constraint, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        if (e.constraint === constraint) ok(`${label} — ${constraint} 이 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 이 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
      }
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
    await refused('★ 맨 앞이 아닌 자리에서 묻기', 'ck_automation_action_confirm_first', [automationId, '0001', config])
    await client.query(put, [automationId, '0000', config])
    ok('★ 맨 앞에서 묻기 — 통과한다')
    await refused('★ 한 버튼에서 두 번 묻기', 'ux_automation_action_order', [automationId, '0000', config])
  }
}

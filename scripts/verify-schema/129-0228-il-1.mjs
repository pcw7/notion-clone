import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, wsId }) {
  console.log('\n[129] 초대 링크의 감사 종류 둘 (0228 / §3.3 [보강 IL-1])')
  {
    const put = (type) =>
      client.query(`INSERT INTO audit_event (id, scope, workspace_id, event_type, setting_key, occurred_at) VALUES ($1, 'workspace', $2, $3, NULL, now())`, [randomUUID(), wsId, type])
    for (const type of ['workspace.invite_link_created', 'workspace.invite_link_revoked', 'workspace.membership_requested']) {
      await put(type)
      ok(`감사 이벤트 ${type} 가 들어간다`)
    }
    await client.query('SAVEPOINT probe')
    try {
      await put('workspace.invite_link_copied')
      await client.query('ROLLBACK TO SAVEPOINT probe')
      fail('★ 모르는 초대 링크 이벤트 — 거부되어야 하는데 통과했다')
    } catch (e) {
      await client.query('ROLLBACK TO SAVEPOINT probe')
      if (e.constraint === 'ck_audit_event_type') ok(`★ 모르는 초대 링크 이벤트 — ck_audit_event_type 가 거부함 (${e.code})`)
      else fail(`★ 모르는 초대 링크 이벤트 — ck_audit_event_type 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
    }
  }
}

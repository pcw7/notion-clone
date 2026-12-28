import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, wsId }) {
  console.log('\n[66] 감사 로그 — 쌓기만 · 365일 (0087 / §3.8 끝 [보강] 감사 로그 · 6d-1조각)')
  {
    const put = `INSERT INTO audit_event (id, scope, workspace_id, event_type, setting_key, occurred_at) VALUES ($1, $2, $3, $4, $5, $6)`
    const recent = randomUUID()
    const old = randomUUID()
    await client.query(put, [recent, 'workspace', wsId, 'workspace.exported', null, new Date()])
    await client.query(put, [old, 'workspace', wsId, 'workspace.exported', null, new Date(Date.now() - 400 * 86_400_000)])
    ok('감사 한 줄 — 정상 경로가 통과한다(지난 시각으로 넣는 것도)')

    const rejects = async (label, sql, params, expect) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        const got = e.constraint ?? e.code
        if (got === expect) ok(`${label} — ${expect} 가 거부함 (${e.code})`)
        else fail(`${label} — ${expect} 가 아니라 ${got} 에 걸렸다 (${e.message})`)
      }
    }
    await rejects('★ 감사 행을 고친다', `UPDATE audit_event SET metadata = '{"x":1}' WHERE id = $1`, [recent], '23001')
    await rejects('★ 최근 감사 행을 지운다', `DELETE FROM audit_event WHERE id = $1`, [recent], '23001')
    await rejects('계정 범위에 워크스페이스', put, [randomUUID(), 'account', wsId, 'account.login', null, new Date()], 'ck_audit_event_account_scope')
    await rejects('워크스페이스 범위에 워크스페이스 없음', put, [randomUUID(), 'workspace', null, 'workspace.exported', null, new Date()], 'ck_audit_event_account_scope')
    await rejects('설정 변경인데 키가 없다', put, [randomUUID(), 'workspace', wsId, 'workspace.setting_changed', null, new Date()], 'ck_audit_event_setting')
    await rejects('설정 변경이 아닌데 키가 있다', put, [randomUUID(), 'workspace', wsId, 'workspace.exported', 'workspace.name', new Date()], 'ck_audit_event_setting')
    await rejects('모르는 종류', put, [randomUUID(), 'workspace', wsId, 'page.viewed', null, new Date()], 'ck_audit_event_type')
    // CS-1(0184) — 관리자 콘텐츠 검색의 이벤트 둘은 들어가고 · 이름이 비슷한 모르는 종류는 여전히 거부된다
    await client.query(put, [randomUUID(), 'workspace', wsId, 'admin.content_searched', null, new Date()])
    await client.query(put, [randomUUID(), 'workspace', wsId, 'admin.content_exported', null, new Date()])
    ok('CS-1 ① 관리자 콘텐츠 검색의 감사 이벤트 둘(admin.content_searched · admin.content_exported)이 들어간다')
    await rejects('CS-1 ① 모르는 admin 이벤트', put, [randomUUID(), 'workspace', wsId, 'admin.content_deleted', null, new Date()], 'ck_audit_event_type')
    {
      const { rows: cs } = await client.query(
        `SELECT p.code, e.kind, e.value FROM plan_entitlement e JOIN plan p ON p.id = e.plan_id WHERE e.key = 'admin.content_search' ORDER BY p.code`,
      )
      if (JSON.stringify(cs.map((r) => [r.code, r.kind, r.value])) === JSON.stringify([['business', 'boolean', false], ['enterprise', 'boolean', true], ['free', 'boolean', false], ['plus', 'boolean', false]])) {
        ok('CS-1 ② 엔타이틀먼트 admin.content_search — Enterprise 만 true')
      } else fail(`CS-1 ② 엔타이틀먼트 admin.content_search 가 요금제와 맞지 않는다 — ${JSON.stringify(cs)}`)
    }

    const gone = await client.query(`DELETE FROM audit_event WHERE id = $1 RETURNING id`, [old])
    if (gone.rowCount === 1) ok('★ 365일이 지난 행은 지운다(보관 기간)')
    else fail('365일이 지난 행을 지우지 못했다')
  }
}

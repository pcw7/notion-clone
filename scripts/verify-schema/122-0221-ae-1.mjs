import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[122] 자동화의 시각 트리거 — 다음 회차 · 한 자동화에 하나 · 스케줄러의 종류 (0221 / §3.10 [보강 AE-1])')
  {
    const rejectBy = async (label, constraint, sql, params = []) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${String(e.message).split('\n')[0]})`)
      }
    }
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '일정', 1)`, [dsId, dbBlock])
    const automationId = randomUUID()
    await client.query(
      `INSERT INTO automation (id, workspace_id, kind, host_data_source_id, name, created_by) VALUES ($1, $2, 'db_automation', $3, '아침마다', $4)`,
      [automationId, wsId, dsId, userId],
    )
    const put = `INSERT INTO automation_trigger (id, automation_id, type, schedule, next_run_at, last_run_at) VALUES ($1, $2, $3, $4::jsonb, $5, $6)`
    const rule = '{"frequency":"daily","interval":1,"startDate":"2027-01-01","time":"09:00","timeZone":"Asia/Seoul"}'
    const next = new Date('2027-01-02T00:00:00Z')
    const last = new Date('2027-01-01T00:00:00Z')
    const scheduleId = randomUUID()
    await client.query(put, [scheduleId, automationId, 'schedule', rule, next, last])
    ok('일정 트리거 — 다음 회차와 지난 회차가 있는 정상 경로가 통과한다')

    // 일정 트리거가 없는 자리에서 본다(하나뿐이라 먼저 유일 색인에 걸린다) — rejectBy 의 'probe' 와 이름이 달라야 되감긴다
    await client.query('SAVEPOINT without_row')
    await client.query(`DELETE FROM automation_trigger WHERE id = $1`, [scheduleId])
    await rejectBy('★ 일정 트리거에 다음 회차가 없다', 'ck_automation_trigger_next_run', put, [randomUUID(), automationId, 'schedule', rule, null, null])
    await client.query('ROLLBACK TO SAVEPOINT without_row')
    await rejectBy('★ 일정이 아닌 트리거에 다음 회차가 있다', 'ck_automation_trigger_next_run', put, [randomUUID(), automationId, 'page_added', null, next, null])
    await rejectBy('일정이 아닌 트리거에 지난 회차가 있다', 'ck_automation_trigger_last_run', put, [randomUUID(), automationId, 'page_added', null, null, last])
    await rejectBy('★ 다음 회차가 지난 회차와 같다(같은 회차를 두 번)', 'ck_automation_trigger_last_run',
      `UPDATE automation_trigger SET next_run_at = last_run_at WHERE id = $1`, [scheduleId])
    await rejectBy('★ 한 자동화에 일정 트리거 둘', 'ux_automation_trigger_schedule', put, [randomUUID(), automationId, 'schedule', rule, next, null])

    await client.query('SAVEPOINT probe')
    try {
      // dedupe_key 없이 — 개발 DB 에 있는 주기 일과 겹치지 않는다
      await client.query(`INSERT INTO scheduled_job (id, kind, run_at) VALUES ($1, 'automation_schedule_dispatch', now())`, [randomUUID()])
      ok('★ 스케줄러가 시각 트리거의 종류를 받는다')
    } catch (e) {
      fail(`스케줄러가 시각 트리거의 종류를 거부했다 (${String(e.message).split('\n')[0]})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
  }
}

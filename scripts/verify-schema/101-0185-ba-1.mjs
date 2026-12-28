import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[BA-1] AI 로 데이터베이스 만들기 — 제안 · 적용 기록 (0185)')
  {
    // AI 로 데이터베이스 만들기 — 제안 · 적용 기록(0185 · BA-1 · §3.10 [보강 BA-1]) — 상태 셋 · applied ⇔ applied_at · 데이터베이스는 적용한 기록만 · 프롬프트 1 ~ 2000자 ·
    // spec 은 객체 · dropped 는 배열 · 워크스페이스 · 사용자를 따라간다. ai_usage.feature 에 `build`(위 기능 여섯 + build)
    const BUILD_CONSTRAINTS = ['ck_ai_build_run_prompt', 'ck_ai_build_run_spec', 'ck_ai_build_run_dropped', 'ck_ai_build_run_status', 'ck_ai_build_run_applied', 'ck_ai_build_run_database', 'ck_ai_build_run_kind', 'ck_ai_build_run_target', 'ck_ai_build_run_extend_result']
    for (const name of BUILD_CONSTRAINTS) {
      const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = 'ai_build_run'::regclass`, [name])).rowCount
      if (has === 1) ok(`${name} 이 있다`)
      else fail(`${name} 이 ai_build_run 에 없다`)
    }
    const rejectsBy = async (label, sql, params, ...names) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (names.includes(e.constraint)) ok(`${label} — ${e.constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${names.join(' | ')} 가 아니라 ${e.constraint ?? e.code} (${String(e.message).split('\n')[0]})`)
      }
    }
    const insertRun = `INSERT INTO ai_build_run (id, workspace_id, user_id, prompt, spec, dropped, status, database_id, applied_at)
                       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)`
    const runRow = (over = {}) => {
      const r = { prompt: '프로젝트 관리', spec: '{"name":"x"}', dropped: '[]', status: 'proposed', database: null, applied: null, ...over }
      return [randomUUID(), wsId, userId, r.prompt, r.spec, r.dropped, r.status, r.database, r.applied]
    }
    await client.query(insertRun, runRow())
    await client.query(insertRun, runRow({ status: 'applied', applied: '2031-01-01T00:00:00Z' }))
    await client.query(insertRun, runRow({ status: 'discarded' }))
    await client.query(insertRun, runRow({ prompt: '가'.repeat(2000) }))
    ok('ai_build_run 정상 삽입 (제안 · 적용(데이터베이스가 지워져 NULL) · 버림 · 프롬프트 2000자)')
    await rejectsBy('★ 모르는 상태', insertRun, runRow({ status: 'pending' }), 'ck_ai_build_run_status')
    await rejectsBy('★ 적용했는데 적용 시각이 없다', insertRun, runRow({ status: 'applied' }), 'ck_ai_build_run_applied')
    await rejectsBy('★ 제안인데 적용 시각이 있다', insertRun, runRow({ applied: '2031-01-01T00:00:00Z' }), 'ck_ai_build_run_applied')
    await rejectsBy('★ 버렸는데 적용 시각이 있다', insertRun, runRow({ status: 'discarded', applied: '2031-01-01T00:00:00Z' }), 'ck_ai_build_run_applied')
    await rejectsBy('★ 적용하지 않은 기록이 데이터베이스를 가리킨다', insertRun, runRow({ database: randomUUID() }), 'ck_ai_build_run_database')
    await rejectsBy('★ 프롬프트가 비었다', insertRun, runRow({ prompt: '' }), 'ck_ai_build_run_prompt')
    await rejectsBy('프롬프트 2001자', insertRun, runRow({ prompt: '가'.repeat(2001) }), 'ck_ai_build_run_prompt')
    await rejectsBy('★ 구조가 객체가 아니다', insertRun, runRow({ spec: '[]' }), 'ck_ai_build_run_spec')
    await rejectsBy('★ 뺀 것이 배열이 아니다', insertRun, runRow({ dropped: '{}' }), 'ck_ai_build_run_dropped')

    // 더하기(0186 · BA-3) — 종류 둘 · extend ⇔ 대상 · extend 를 적용하면 database_id = 대상 · 대상 블록이 지워지면 그 제안도
    const targetId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'zq1', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [targetId, wsId],
    )
    const insertExt = `INSERT INTO ai_build_run (id, workspace_id, user_id, prompt, spec, dropped, status, database_id, applied_at, kind, target_id)
                       VALUES ($1, $2, $3, '더하기', '{"properties":[],"views":[]}'::jsonb, '[]'::jsonb, $4, $5, $6, $7, $8)`
    const extRow = (over = {}) => {
      const r = { status: 'proposed', database: null, applied: null, kind: 'extend', target: targetId, ...over }
      return [randomUUID(), wsId, userId, r.status, r.database, r.applied, r.kind, r.target]
    }
    await client.query(insertExt, extRow())
    await client.query(insertExt, extRow({ status: 'applied', database: targetId, applied: '2031-01-01T00:00:00Z' }))
    await client.query(insertExt, extRow({ status: 'discarded' }))
    await client.query(insertExt, extRow({ kind: 'create', target: null }))
    ok('ai_build_run 더하기 정상 삽입 (제안 · 적용(database_id = 대상) · 버림 · 기존 종류 create)')
    await rejectsBy('★ 모르는 종류', insertExt, extRow({ kind: 'merge' }), 'ck_ai_build_run_kind')
    await rejectsBy('★ 더하기인데 대상이 없다', insertExt, extRow({ target: null }), 'ck_ai_build_run_target')
    await rejectsBy('★ 만들기인데 대상이 있다', insertExt, extRow({ kind: 'create' }), 'ck_ai_build_run_target')
    await rejectsBy('★ 더하기를 적용했는데 database_id 가 대상이 아니다', insertExt, extRow({ status: 'applied', database: randomUUID(), applied: '2031-01-01T00:00:00Z' }), 'ck_ai_build_run_extend_result')
    await rejectsBy('★ 없는 블록을 대상으로 한다', insertExt, extRow({ target: randomUUID() }), 'ai_build_run_target_id_fkey')
    await client.query('SAVEPOINT build_target_cascade')
    let extLeft = -1
    try {
      await client.query(`DELETE FROM block WHERE id = $1`, [targetId])
      extLeft = (await client.query(`SELECT count(*)::int AS n FROM ai_build_run WHERE target_id = $1`, [targetId])).rows[0].n
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT build_target_cascade')
    }
    if (extLeft === 0) ok('★ 대상 블록을 영구히 지우면 그 더하기 제안도 함께 없어진다(CASCADE · 0186)')
    else fail(`대상 블록을 지운 뒤 더하기 제안 ${extLeft}개가 남았다(0186)`)
  }
}

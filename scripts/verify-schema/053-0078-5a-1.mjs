import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[57] 자동화 엔진 · 버튼 속성 (0078 / §3.10 [보강] 자동화 엔진 · 버튼 속성 · 5a-1조각)')
  {
    // 표 하나와 속성 둘(숫자 · 버튼) — data source 는 앞의 프로브가 쓰지 않은 새 것
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '자동화', 1)`, [dsId, dbBlock])
    const buttonProp = `btn${randomUUID().replaceAll('-', '').slice(0, 18)}`
    const numberProp = `num${randomUUID().replaceAll('-', '').slice(0, 18)}`
    await client.query(
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
       VALUES ($1, $3, '버튼', 'button', 'a0', now(), now()), ($2, $3, '숫자', 'number', 'a1', now(), now())`,
      [buttonProp, numberProp, dsId],
    )
    const rowPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'data_source', $3, 'a0', ARRAY[$4::uuid], $4, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [rowPage, wsId, dsId, dbBlock],
    )
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowPage, dsId])

    const tryReject = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await tryReject('★ 버튼 프로퍼티에는 셀이 없다', 'tg_ppv_type_guard',
      `INSERT INTO page_property_value (page_id, property_id, value) VALUES ($1, $2, '{}'::jsonb)`, [rowPage, buttonProp])

    const putAutomation = `INSERT INTO automation (id, workspace_id, kind, host_property_id, host_data_source_id, host_page_id, created_by, name)
                           VALUES ($1, $2, $3, $4, $5, $6, $7, '프로브')` // 이름은 0079 의 DB automation 이름 CHECK 를 비켜 간다(이 프로브는 주인 칸을 본다)
    const automationId = randomUUID()
    await client.query(putAutomation, [automationId, wsId, 'button_property', buttonProp, null, null, userId])
    ok('버튼 속성의 automation — 정상 경로가 통과한다')
    await tryReject('★ 버튼 속성마다 automation 하나', 'ux_automation_button_property', putAutomation,
      [randomUUID(), wsId, 'button_property', buttonProp, null, null, userId])
    await tryReject('★ 주인 칸이 둘', 'ck_automation_host', putAutomation, [randomUUID(), wsId, 'button_property', buttonProp, dsId, null, userId])
    await tryReject('★ 종류와 주인 칸이 맞지 않는다(DB automation 인데 속성)', 'ck_automation_host', putAutomation,
      [randomUUID(), wsId, 'db_automation', buttonProp, null, null, userId])
    await tryReject('주인이 없다', 'ck_automation_host', putAutomation, [randomUUID(), wsId, 'button_block', null, null, null, userId])
    // 저장한 사람의 시간대(0118 · A-1) — 모양만 막는다
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`UPDATE automation SET time_zone = 'Asia/Seoul' WHERE id = $1`, [automationId])
      await client.query(`UPDATE automation SET time_zone = 'Etc/GMT+9' WHERE id = $1`, [automationId])
      ok('시간대 이름(Asia/Seoul · Etc/GMT+9) — 정상 경로가 통과한다(0118)')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await tryReject('★ 시간대에 따옴표 · 공백(0118)', 'ck_automation_time_zone', `UPDATE automation SET time_zone = $2 WHERE id = $1`, [automationId, "Asia/Seoul'; --"])
    await tryReject('시간대가 빈 글(0118)', 'ck_automation_time_zone', `UPDATE automation SET time_zone = $2 WHERE id = $1`, [automationId, ''])

    const putAction = `INSERT INTO automation_action (id, automation_id, order_idx, type, config) VALUES ($1, $2, $3, $4, $5::jsonb)`
    await client.query(putAction, [randomUUID(), automationId, '0000', 'edit_property', '{"v":1,"cells":[]}'])
    await tryReject('★ 모르는 액션', 'ck_automation_action_type', putAction, [randomUUID(), automationId, '0001', 'drop_table', '{}'])
    await tryReject('순서가 네 자리 숫자가 아니다', 'ck_automation_action_order', putAction, [randomUUID(), automationId, 'a0', 'edit_property', '{}'])
    await tryReject('같은 순서 둘', 'ux_automation_action_order', putAction, [randomUUID(), automationId, '0000', 'edit_property', '{}'])
    await tryReject('설정이 객체가 아니다', 'ck_automation_action_config', putAction, [randomUUID(), automationId, '0002', 'edit_property', '[]'])

    const putRun = `INSERT INTO automation_run (id, automation_id, workspace_id, origin, status, idempotency_key, finished_at)
                    VALUES ($1, $2, $3, 'user', $4, $5, $6)`
    await client.query(putRun, [randomUUID(), automationId, wsId, 'success', 'button:k1', new Date()])
    await tryReject('★ 같은 멱등 키 둘', 'ux_automation_run_idempotency', putRun, [randomUUID(), automationId, wsId, 'success', 'button:k1', new Date()])
    await tryReject('★ 끝났는데 끝난 시각이 없다', 'ck_automation_run_finished', putRun, [randomUUID(), automationId, wsId, 'partial', 'button:k2', null])
    await tryReject('도는 중인데 끝난 시각이 있다', 'ck_automation_run_finished', putRun, [randomUUID(), automationId, wsId, 'running', 'button:k3', new Date()])

    // AI 자동 채우기의 실행 기록(AF-1 · 0164) — 'ai_autofill' 이면 속성 · 셈이 있고 automation 은 없다 · 다른 실행엔 셈 칸이 없다 · 셈의 합 ≤ 전체
    const putAutofill = `INSERT INTO automation_run (id, automation_id, workspace_id, run_kind, origin, status, property_id, rows_total, rows_filled, rows_skipped, rows_failed, finished_at)
                         VALUES ($1, $2, $3, $4, 'user', $5, $6, $7, $8, $9, $10, $11)`
    const autofillRun = (over = {}) => {
      const r = { automation: null, kind: 'ai_autofill', status: 'partial', property: buttonProp, total: 5, filled: 2, skipped: 1, failed: 1, finished: new Date(), ...over }
      return [randomUUID(), r.automation, wsId, r.kind, r.status, r.property, r.total, r.filled, r.skipped, r.failed, r.finished]
    }
    await client.query('SAVEPOINT probe')
    try {
      await client.query(putAutofill, autofillRun())
      await client.query(putAutofill, autofillRun({ status: 'running', finished: null, filled: 0, skipped: 0, failed: 0 }))
      await client.query(putAutofill, autofillRun({ total: 0, filled: 0, skipped: 0, failed: 0, status: 'success' }))
      ok('자동 채우기 실행 기록 — 부분 · 도는 중 · 빈 표가 통과한다(0164)')
    } catch (e) {
      fail(`자동 채우기 실행 기록의 정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await tryReject('★ 자동 채우기 실행인데 속성이 없다(0164)', 'ck_automation_run_autofill', putAutofill, autofillRun({ property: null }))
    await tryReject('자동 채우기 실행인데 셈이 비었다(0164)', 'ck_automation_run_autofill', putAutofill, autofillRun({ total: null, filled: null, skipped: null, failed: null }))
    await tryReject('자동 채우기 실행이 automation 을 가리킨다(0164 — AF-2 도 넓히지 않는다: 닻을 지우면 기록이 함께 지워지므로)', 'ck_automation_run_autofill', putAutofill, autofillRun({ automation: automationId }))
    await tryReject('★ 자동화 실행에 속성 · 셈 칸이 새었다(0164)', 'ck_automation_run_autofill', putAutofill, autofillRun({ automation: automationId, kind: 'automation' }))
    await tryReject('★ 셈의 합이 전체를 넘는다(0164)', 'ck_automation_run_counts', putAutofill, autofillRun({ total: 3, filled: 2, skipped: 1, failed: 1 }))
    await tryReject('셈이 음수(0164)', 'ck_automation_run_counts', putAutofill, autofillRun({ filled: -1 }))

    // AI 자동 채우기의 자동 트리거(AF-2 · 0165) — 닻은 속성이 주인 · 속성마다 하나 · 꺼진 까닭 no_access · 공용 워커의 새 일
    const autofillAnchor = randomUUID()
    await client.query(putAutomation, [autofillAnchor, wsId, 'ai_autofill', buttonProp, null, null, userId])
    await client.query(`UPDATE automation SET enabled = false, disabled_reason = 'no_access' WHERE id = $1`, [autofillAnchor])
    ok('자동 채우기의 닻 — 속성이 주인 · 꺼진 까닭 no_access 가 통과한다(0165)')
    await tryReject('★ 자동 채우기의 닻은 속성마다 하나(0165)', 'ux_automation_ai_autofill', putAutomation, [randomUUID(), wsId, 'ai_autofill', buttonProp, null, null, userId])
    await tryReject('★ 자동 채우기의 닻이 데이터 소스에 붙었다(0165)', 'ck_automation_host', putAutomation, [randomUUID(), wsId, 'ai_autofill', null, dsId, null, userId])
    await tryReject('자동 채우기의 닻에 주인 칸이 둘(0165)', 'ck_automation_host', putAutomation, [randomUUID(), wsId, 'ai_autofill', buttonProp, null, rowPage, userId])
    await tryReject('모르는 꺼진 까닭(0165)', 'ck_automation_disabled_reason_value', `UPDATE automation SET disabled_reason = 'gone' WHERE id = $1`, [autofillAnchor])
    await tryReject('★ 켜져 있는데 꺼진 까닭이 있다(no_access · 0165)', 'ck_automation_disabled_reason', `UPDATE automation SET enabled = true WHERE id = $1`, [autofillAnchor])
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`INSERT INTO scheduled_job (id, kind, run_at, dedupe_key) VALUES ($1, 'ai_autofill_dispatch', now(), $2)`, [randomUUID(), `probe-${randomUUID()}`])
      ok('★ 일의 종류에 ai_autofill_dispatch 가 있다(0165)')
    } catch (e) {
      fail(`ai_autofill_dispatch 를 넣지 못했다 (${e.constraint ?? e.code} — ${e.message})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')

    // AI 자동 채우기 에이전트(AF-4 · 0166) — 일시정지는 자동 채우기의 닻만 · 예약의 일은 키와 속성 id 가 꼭 있다
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`UPDATE automation SET enabled = false, disabled_reason = 'paused' WHERE id = $1`, [autofillAnchor])
      await client.query(
        `INSERT INTO scheduled_job (id, kind, run_at, payload, dedupe_key) VALUES ($1, 'ai_autofill_schedule', now(), $2::jsonb, $3)`,
        [randomUUID(), JSON.stringify({ propertyId: buttonProp }), `ai_autofill_schedule:probe-${randomUUID()}`],
      )
      ok('★ 자동 채우기의 닻을 멈춘다(paused) · 예약의 일(키 · 속성 id)이 통과한다(0166)')
    } catch (e) {
      fail(`일시정지 · 예약의 일을 넣지 못했다 (${e.constraint ?? e.code} — ${e.message})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await tryReject('★ 켜져 있는데 멈춘 까닭이 있다(paused · 0166)', 'ck_automation_disabled_reason', `UPDATE automation SET enabled = true, disabled_reason = 'paused' WHERE id = $1`, [autofillAnchor])
    await tryReject('★ 버튼 속성의 automation 을 일시정지(paused)로 껐다 — 자동 채우기의 닻만(0166)', 'ck_automation_paused_kind',
      `UPDATE automation SET enabled = false, disabled_reason = 'paused' WHERE id = $1`, [automationId])
    await tryReject('★ 예약의 일에 키가 없다 — 같은 에이전트가 두 번 돌 수 있다(0166)', 'ck_scheduled_job_autofill_schedule',
      `INSERT INTO scheduled_job (id, kind, run_at, payload) VALUES ($1, 'ai_autofill_schedule', now(), $2::jsonb)`, [randomUUID(), JSON.stringify({ propertyId: buttonProp })])
    await tryReject('예약의 일에 속성 id 가 없다(0166)', 'ck_scheduled_job_autofill_schedule',
      `INSERT INTO scheduled_job (id, kind, run_at, payload, dedupe_key) VALUES ($1, 'ai_autofill_schedule', now(), '{}'::jsonb, $2)`, [randomUUID(), `ai_autofill_schedule:probe-${randomUUID()}`])

    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM property WHERE id = $1`, [buttonProp])
    const left = (await client.query(`SELECT count(*)::int AS n FROM automation_run r JOIN automation a ON a.id = r.automation_id WHERE a.id = $1`, [automationId])).rows[0].n
    const gone = (await client.query(`SELECT count(*)::int AS n FROM automation WHERE id = $1`, [automationId])).rows[0].n
    if (gone === 0 && left === 0) ok('★ 주인(속성) 행이 지워지면 automation · 액션 · 실행 기록이 함께 지워진다(CASCADE)')
    else fail(`속성을 지웠는데 automation ${gone} · 기록 ${left} 이 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }
}

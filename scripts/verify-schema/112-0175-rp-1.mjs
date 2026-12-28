import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[109] 반복 템플릿 — 닻 · 규칙 · 회차 · 멈춤 (0175 / §3.5 [보강 RP-0] ① ② ⑦ · RP-1조각)')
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
    // 표 · 템플릿 행 둘(하나는 반복을 둔다 · 하나는 닻의 유일성을 본다) · 보통 행 하나
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '반복', 1)`, [dsId, dbBlock])
    const putRow = async (key, isTemplate) => {
      const id = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                            created_at, last_edited_at)
         VALUES ($1, $2, 'page', 'data_source', $3, $4, ARRAY[$5::uuid], $5, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, wsId, dsId, key, dbBlock],
      )
      await client.query(`INSERT INTO page (id, data_source_id, is_template) VALUES ($1, $2, $3)`, [id, dsId, isTemplate])
      return id
    }
    const template = await putRow('a0', true)
    const plainRow = await putRow('a1', false)

    const putAnchor = `INSERT INTO automation (id, workspace_id, kind, host_property_id, host_data_source_id, host_page_id, created_by, name)
                       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`
    const anchor = randomUUID()
    await client.query(putAnchor, [anchor, wsId, 'template_repeat', null, null, template, userId, null])
    const putRepeat = `INSERT INTO template_repeat (id, anchor_kind, frequency, every_n, start_date, time_of_day, time_zone, next_run_at, last_run_at,
                                                    paused_reason, paused_at)
                       VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10, $11)`
    const next = new Date('2027-01-04T00:00:00Z')
    const repeat = (over = {}) => {
      const r = { id: anchor, kind: 'template_repeat', frequency: 'weekly', every: 2, start: '2027-01-04', time: 540, tz: 'Asia/Seoul', next, last: null, reason: null, pausedAt: null, ...over }
      return [r.id, r.kind, r.frequency, r.every, r.start, r.time, r.tz, r.next, r.last, r.reason, r.pausedAt]
    }
    await client.query('SAVEPOINT probe')
    try {
      for (const [frequency, every] of [['daily', 365], ['weekly', 52], ['monthly', 12], ['yearly', 10]]) {
        await client.query(putRepeat, repeat({ frequency, every }))
        await client.query(`DELETE FROM template_repeat WHERE id = $1`, [anchor])
      }
      await client.query(putRepeat, repeat({ last: new Date('2027-01-03T00:00:00Z'), reason: 'no_permission', pausedAt: new Date(), tz: 'Etc/GMT+9', time: 0, start: '2000-01-01' }))
      await client.query(`DELETE FROM template_repeat WHERE id = $1`, [anchor])
      // 0176 — 잇단 실패로 멈춘 줄(failing) · 실패 수의 기본값 0
      await client.query(putRepeat, repeat({ reason: 'failing', pausedAt: new Date() }))
      const failing = (await client.query(`SELECT failure_count FROM template_repeat WHERE id = $1`, [anchor])).rows[0]
      if (failing?.failure_count !== 0) throw new Error(`failure_count 의 기본값이 0 이 아니다: ${failing?.failure_count}`)
      await client.query(`UPDATE template_repeat SET failure_count = 5 WHERE id = $1`, [anchor])
      await client.query(`DELETE FROM template_repeat WHERE id = $1`, [anchor])
      await client.query(`INSERT INTO scheduled_job (id, kind, run_at, dedupe_key) VALUES ($1, 'template_repeat_dispatch', now(), $2)`, [randomUUID(), `probe-${randomUUID()}`])
      ok('★ 반복의 정상 경로 — 네 빈도의 상한 · 멈춤 · 마지막 회차 · 일의 종류 template_repeat_dispatch 가 통과한다(0175)')
    } catch (e) {
      fail(`반복의 정상 경로가 거부됐다 (${e.constraint ?? e.code} — ${String(e.message).split('\n')[0]})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await client.query(putRepeat, repeat())

    // ① 닻 — 템플릿마다 하나 · 주인은 페이지 칸 하나 · 늘 켜져 있다
    await rejectBy('★ 템플릿마다 반복의 닻 하나', 'ux_automation_template_repeat', putAnchor, [randomUUID(), wsId, 'template_repeat', null, null, template, userId, null])
    await rejectBy('★ 반복의 닻이 데이터 소스에 붙었다', 'ck_automation_host', putAnchor, [randomUUID(), wsId, 'template_repeat', null, dsId, null, userId, null])
    await rejectBy('반복의 닻에 주인이 없다', 'ck_automation_host', putAnchor, [randomUUID(), wsId, 'template_repeat', null, null, null, userId, null])
    await rejectBy('★ 반복의 닻을 껐다 — 멈춤은 template_repeat.paused_reason 한 곳', 'ck_automation_template_repeat_anchor',
      `UPDATE automation SET enabled = false WHERE id = $1`, [anchor])
    // ② 반복의 줄은 반복의 닻만 — 다른 automation 의 만든 사람으로 돌 수 없다
    const dbAutomation = randomUUID()
    await client.query(putAnchor, [dbAutomation, wsId, 'db_automation', null, dsId, null, userId, '프로브'])
    await rejectBy('★ 반복이 DB automation 을 닻으로 가리킨다', 'fk_template_repeat_anchor', putRepeat, repeat({ id: dbAutomation }))
    await rejectBy('반복이 없는 닻을 가리킨다', 'fk_template_repeat_anchor', putRepeat, repeat({ id: randomUUID() }))
    await rejectBy('반복의 닻 종류 칸을 바꿨다', 'ck_template_repeat_anchor_kind', putRepeat, repeat({ id: dbAutomation, kind: 'db_automation' }))
    await rejectBy('같은 닻에 반복 둘', 'template_repeat_pkey', putRepeat, repeat())
    // ③ 규칙 · 회차 · 멈춤의 불변식
    const update = (set, params) => [`UPDATE template_repeat SET ${set} WHERE id = $1`, [anchor, ...params]]
    // 모르는 빈도는 간격 CHECK 에도 걸린다(빈도마다의 갈래가 없다) — PostgreSQL 은 이름순으로 먼저 본 것을 답하므로 둘 중 하나면 된다. 빈도 CHECK 은 정의로 본다
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`UPDATE template_repeat SET frequency = 'hourly' WHERE id = $1`, [anchor])
      fail('모르는 빈도(hourly) — 거부되어야 하는데 통과했다')
    } catch (e) {
      if (['ck_template_repeat_frequency', 'ck_template_repeat_every'].includes(e.constraint)) ok(`모르는 빈도(hourly) — ${e.constraint} 가 거부함 (${e.code})`)
      else fail(`모르는 빈도(hourly) — ${e.constraint ?? e.code} 에 걸렸다`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    const freqDef = (await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_template_repeat_frequency'`)).rows[0]?.def ?? ''
    if (['daily', 'weekly', 'monthly', 'yearly'].every((f) => freqDef.includes(`'${f}'`)) && !freqDef.includes('hourly')) ok('ck_template_repeat_frequency — 네 빈도만(0175)')
    else fail(`ck_template_repeat_frequency 가 다르다: ${freqDef}`)
    const cases = [
      ['★ 매일인데 366일마다', 'ck_template_repeat_every', `frequency = 'daily', every_n = $2`, [366]],
      ['★ 매주인데 53주마다', 'ck_template_repeat_every', 'every_n = $2', [53]],
      ['매월인데 13달마다', 'ck_template_repeat_every', `frequency = 'monthly', every_n = $2`, [13]],
      ['매년인데 11년마다', 'ck_template_repeat_every', `frequency = 'yearly', every_n = $2`, [11]],
      ['★ 간격 0', 'ck_template_repeat_every', 'every_n = $2', [0]],
      ['시작일이 2000년 전', 'ck_template_repeat_start', 'start_date = $2::date', ['1999-12-31']],
      ['시작일이 2999년 뒤', 'ck_template_repeat_start', 'start_date = $2::date', ['3000-01-01']],
      ['★ 시각이 하루를 넘는다(1440분)', 'ck_template_repeat_time', 'time_of_day = $2', [1440]],
      ['시각이 음수', 'ck_template_repeat_time', 'time_of_day = $2', [-1]],
      ['★ 시간대에 따옴표 · 공백', 'ck_template_repeat_time_zone', 'time_zone = $2', ["Asia/Seoul'; --"]],
      ['시간대가 빈 글', 'ck_template_repeat_time_zone', 'time_zone = $2', ['']],
      ['★ 마지막 회차가 다음 회차와 같다 — 같은 회차를 두 번 만든다', 'ck_template_repeat_last', 'last_run_at = next_run_at', []],
      ['마지막 회차가 다음 회차보다 뒤', 'ck_template_repeat_last', 'last_run_at = next_run_at + interval \'1 day\'', []],
      ['모르는 멈춘 까닭', 'ck_template_repeat_paused_reason', `paused_reason = $2, paused_at = now()`, ['gone']],
      ['★ 멈춘 까닭만 있고 시각이 없다', 'ck_template_repeat_paused', 'paused_reason = $2', ['creator_left']],
      ['★ 잇단 실패 수가 음수(0176)', 'ck_template_repeat_failure_count', 'failure_count = $2', [-1]],
      ['모르는 멈춘 까닭 failed(0176 뒤에도 — failing 만)', 'ck_template_repeat_paused_reason', `paused_reason = $2, paused_at = now()`, ['failed']],
      ['멈춘 시각만 있고 까닭이 없다', 'ck_template_repeat_paused', 'paused_at = now()', []],
    ]
    for (const [label, constraint, set, params] of cases) {
      const [sql, args] = update(set, params)
      await rejectBy(label, constraint, sql, args)
    }

    // ④ 고르는 인덱스는 멈추지 않은 것만
    const idx = await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_template_repeat_due'`)
    const idxDef = idx.rows[0]?.indexdef ?? ''
    if (idxDef.includes('(next_run_at)') && idxDef.includes('paused_reason IS NULL')) ok('ix_template_repeat_due — 멈추지 않은 반복의 다음 회차(0175)')
    else fail(`ix_template_repeat_due 가 다르다: ${idxDef}`)

    // ② 지우기 — 만든 페이지가 지워지면 가리킴만 비고 · 닻을 지우면 반복이 · 템플릿 행이 영구히 지워지면 닻과 반복이 함께
    await client.query('SAVEPOINT cascade')
    await client.query(`UPDATE template_repeat SET last_page_id = $2, last_run_at = '2027-01-03T00:00:00Z' WHERE id = $1`, [anchor, plainRow])
    await client.query(`DELETE FROM block WHERE id = $1`, [plainRow])
    const pointed = (await client.query(`SELECT last_page_id FROM template_repeat WHERE id = $1`, [anchor])).rows[0]
    if (pointed !== undefined && pointed.last_page_id === null) ok('만든 페이지가 영구히 지워지면 last_page_id 만 빈다(SET NULL · 반복은 남는다)')
    else fail(`만든 페이지를 지웠는데 반복이 ${pointed === undefined ? '사라졌다' : '그 페이지를 가리킨다'}`)
    await client.query(`DELETE FROM block WHERE id = $1`, [template])
    const left = (await client.query(
      `SELECT (SELECT count(*)::int FROM automation WHERE id = $1) AS anchors, (SELECT count(*)::int FROM template_repeat WHERE id = $1) AS repeats`,
      [anchor],
    )).rows[0]
    if (left.anchors === 0 && left.repeats === 0) ok('★ 템플릿 행이 영구히 지워지면 닻 · 반복이 함께 지워진다(CASCADE)')
    else fail(`템플릿을 지웠는데 닻 ${left.anchors} · 반복 ${left.repeats} 이 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM automation WHERE id = $1`, [anchor])
    const orphan = (await client.query(`SELECT count(*)::int AS n FROM template_repeat WHERE id = $1`, [anchor])).rows[0].n
    if (orphan === 0) ok('반복을 끄면(닻을 지우면) 규칙 · 회차가 함께 지워진다(CASCADE)')
    else fail('닻을 지웠는데 반복이 남았다')
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }
}

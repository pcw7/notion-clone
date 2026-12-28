import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, wsId }) {
  console.log('\n[69] 폼 — 폼 뷰의 설정 · 질문 (0094 / §3.6 끝 [보강] 폼 · 7a-1조각)')
  {
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const viewId = randomUUID()
    const prop = 'f' + randomUUID().replace(/-/g, '').slice(0, 20)
    const prop2 = 'g' + randomUUID().replace(/-/g, '').slice(0, 20)
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, `z${randomUUID().replace(/-/g, '')}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '폼', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    for (const [p, order] of [[prop, 'a0'], [prop2, 'a1']]) {
      await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx) VALUES ($1, $2, $3, 'rich_text', $4)`, [p, ds, `질문 ${order}`, order])
    }
    await client.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, 'database_view', $2, $3, '폼', 'form', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbBlock, ds],
    )
    await client.query(`INSERT INTO form_view (view_id) VALUES ($1)`, [viewId])
    await client.query(`INSERT INTO form_question (view_id, property_id, order_key) VALUES ($1, $2, 'a0')`, [viewId, prop])
    ok('폼 · 질문 — 정상 경로가 통과한다')

    const rejects = async (label, sql, params, constraint) => {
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
    const update = (set) => `UPDATE form_view SET ${set} WHERE view_id = $1`
    // 0099 가 이름을 바꿨다(공개만이 아니라 닫지 않았으면 토큰이 있다) · 'workspace' 는 이제 아는 값이다(7b-1)
    await rejects('★ 토큰 없이 공개', update(`access = 'public', token = NULL`), [viewId], 'ck_form_view_open_token')
    await rejects('모르는 공개 범위', update(`access = 'everyone'`), [viewId], 'ck_form_view_access')
    await rejects('모양이 틀린 토큰', update(`token = 'short'`), [viewId], 'ck_form_view_token')
    await rejects('빈 제목', update(`title = ''`), [viewId], 'ck_form_view_title')
    await rejects('41자 제출 문구', update(`submit_label = repeat('x', 41)`), [viewId], 'ck_form_view_submit')
    await rejects('★ 같은 속성을 두 번 묻는다', `INSERT INTO form_question (view_id, property_id, order_key) VALUES ($1, $2, 'b0')`, [viewId, prop], 'form_question_pkey')
    await rejects('같은 순서 키', `INSERT INTO form_question (view_id, property_id, order_key) VALUES ($1, $2, 'a0')`, [viewId, prop2], 'ux_form_question_order')
    await rejects('빈 질문 제목', `INSERT INTO form_question (view_id, property_id, order_key, label) VALUES ($1, $2, 'b0', '')`, [viewId, prop2], 'ck_form_question_label')

    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM view WHERE id = $1`, [viewId])
    const left = (await client.query(`SELECT (SELECT count(*) FROM form_view WHERE view_id = $1) + (SELECT count(*) FROM form_question WHERE view_id = $1) AS n`, [viewId])).rows[0].n
    if (Number(left) === 0) ok('★ 뷰를 지우면 설정 · 질문도 지워진다(CASCADE)')
    else fail(`뷰를 지웠는데 폼 행 ${left}개가 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')

    // 공개 제출의 메타 사이드카(0095 · [보강] 폼 ⑥) — 응답 행마다 한 줄 · 지문은 HMAC 64자 · 폼을 지우면 폼만 비운다
    const responseRow = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'data_source', $3, 'a0', ARRAY[$4::uuid], $4, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [responseRow, wsId, ds, dbBlock],
    )
    await client.query(`INSERT INTO page (id, data_source_id, is_template) VALUES ($1, $2, false)`, [responseRow, ds])
    const meta = `INSERT INTO form_submission_meta (page_id, view_id, submitter_hash, dwell_ms) VALUES ($1, $2, $3, $4)`
    await rejects('지문의 모양(64자 16진수가 아니다)', meta, [responseRow, viewId, 'not-a-hash', 3000], 'ck_form_submission_hash')
    await rejects('음수 작성 시간', meta, [responseRow, viewId, 'a'.repeat(64), -1], 'ck_form_submission_dwell')
    await client.query(meta, [responseRow, viewId, 'a'.repeat(64), 3000])
    await client.query('SAVEPOINT meta')
    await client.query(`DELETE FROM view WHERE id = $1`, [viewId])
    const kept = (await client.query(`SELECT view_id FROM form_submission_meta WHERE page_id = $1`, [responseRow])).rows
    if (kept.length === 1 && kept[0].view_id === null) ok('★ 폼(뷰)을 지워도 응답의 메타는 남고 폼만 비운다(SET NULL)')
    else fail(`폼을 지운 뒤 메타가 ${JSON.stringify(kept)} 다`)
    await client.query('ROLLBACK TO SAVEPOINT meta')
  }
}

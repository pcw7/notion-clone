export default async function run({ client, ok, fail, seedFormView, wsId }) {
  console.log('\n[76] 폼의 응답자 권한 (0102 / §3.6 끝 [보강] 폼 ⑫ · 7b-4조각)')
  {
    // 페이지 레벨 가운데 전체 권한을 뺀 셋 · 비면 주지 않는다(none 레벨은 없다 · 데이터베이스 전용 레벨은 행이 받지 않는다).
    const viewId = await seedFormView(wsId)
    const made = await client.query(`INSERT INTO form_view (view_id) VALUES ($1) RETURNING respondent_access`, [viewId])
    if (made.rows[0].respondent_access === null) ok('★ 칸을 주지 않으면 비어 있다 — 주지 않는다')
    else fail(`기본값이 NULL 이 아니다 — ${JSON.stringify(made.rows[0])}`)
    for (const level of ['view', 'comment', 'edit']) {
      await client.query(`UPDATE form_view SET respondent_access = $2 WHERE view_id = $1`, [viewId, level])
    }
    ok('읽기 · 댓글 · 편집 — 통과한다')
    for (const level of ['full_access', 'edit_content', 'create', 'none']) {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(`UPDATE form_view SET respondent_access = $2 WHERE view_id = $1`, [viewId, level])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${level} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === 'ck_form_view_respondent_access') ok(`${level} — ck_form_view_respondent_access 가 거부함`)
        else fail(`${level} — ck_form_view_respondent_access 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
  }
}

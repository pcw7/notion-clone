export default async function run({ client, ok, mustRejectCheck, seedFormView, wsId }) {
  console.log('\n[73] 워크스페이스 멤버만의 폼 (0099 / §3.6 끝 [보강] 폼 ⑨ · 7b-1조각)')
  {
    // access 는 셋(closed · public · workspace) · 닫지 않았으면 토큰이 있다(주소는 공개와 같은 /f/{토큰} 하나).
    const viewId = await seedFormView(wsId)
    const token = 'W'.repeat(22)
    await client.query(`INSERT INTO form_view (view_id, access, token) VALUES ($1, 'workspace', $2)`, [viewId, token])
    ok('★ 워크스페이스 멤버만의 폼 — 토큰과 함께 통과한다')
    const rejects = (label, sql, params, constraint) => mustRejectCheck(label, constraint, sql, params)
    await rejects('★ 워크스페이스 멤버만인데 토큰이 없다', `UPDATE form_view SET token = NULL WHERE view_id = $1`, [viewId], 'ck_form_view_open_token')
    await rejects('모르는 접근', `UPDATE form_view SET access = 'everyone' WHERE view_id = $1`, [viewId], 'ck_form_view_access')
    await client.query(`UPDATE form_view SET access = 'closed', token = NULL WHERE view_id = $1`, [viewId])
    ok('닫힌 폼은 토큰이 없어도 된다')
  }
}

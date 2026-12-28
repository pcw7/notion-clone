export default async function run(e2e) {
  const { api, check, createUser, ctx, joinAs, json, sectionIf, sectionThrew, workspaceId } = e2e

  if (sectionIf('행 단위 접근 규칙 — 라우트 (6f-2a · F-06-10)')) { try {
    // 라우트의 연결 — 두기 · 목록 · 레벨 바꾸기 · 지우기 · 거부 코드. 판정은 DB 검사(`access-rule.db.test.ts`)가 본다 — 여기서는 규칙으로
    // 열린 행이 실제 요청(그 행의 공유 상태 읽기 — 볼 수 있어야 답한다)에서도 열리는지 하나만 본다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `규칙 표 ${stamp}` })).body.database
    const rules = `/databases/${db.id}/access-rules`
    const mate = await joinAs(workspaceId, await createUser(`규칙 동료 ${stamp}`), 'member')
    const asMate = { ...json, cookie: `nc_session=${mate.token}` }
    const access = (body) => api('POST', `/pages/${db.id}/access`, body)
    // 동료가 잠시 편집으로 행 하나를 만들고, 표의 부여를 거둔다 — 이제 그 행을 못 본다
    await access({ action: 'restrict' })
    await access({ action: 'grant', principal: { type: 'user', id: ctx.userId }, level: 'full_access' })
    await access({ action: 'revoke', principal: { type: 'workspace_everyone' } })
    await access({ action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'edit' })
    const row = (await api('POST', `/views/${db.defaultViewId}/rows`, {}, asMate)).body.row.id
    await access({ action: 'revoke', principal: { type: 'user', id: mate.userId } })
    const before = await api('GET', `/pages/${row}/access`, undefined, asMate)

    const put = await api('PUT', rules, { dataSourceId: db.dataSourceId, source: 'created_by', level: 'edit' })
    check('규칙을 둔다 — 200 · 돌려준 규칙', put.status === 200 && put.body?.rule?.level === 'edit', JSON.stringify(put.body))
    const after = await api('GET', `/pages/${row}/access`, undefined, asMate)
    check('★ 규칙 전에는 못 열던 자기 행이 규칙 뒤에 열린다', before.status === 404 && after.status === 200, `${before.status} → ${after.status}`)
    const listed = await api('GET', rules)
    check('목록 — 하나', listed.status === 200 && listed.body?.rules?.length === 1, JSON.stringify(listed.body))

    const bad = await Promise.all([
      api('PUT', rules, { dataSourceId: db.dataSourceId, source: 'created_by', level: 'edit_content' }),
      api('PUT', rules, { dataSourceId: db.dataSourceId, source: 'assignee', level: 'edit' }),
      api('PUT', rules, { dataSourceId: db.dataSourceId, source: 'person_property', level: 'edit' }),
      api('PUT', rules, { dataSourceId: db.dataSourceId, source: 'created_by' }),
      api('PUT', rules, { dataSourceId: db.dataSourceId, source: 'created_by', propertyId: 7, level: 'edit' }),
      api('PUT', rules, { dataSourceId: db.dataSourceId, source: 'created_by', level: 'edit' }, asMate),
      api('GET', `/databases/not-a-uuid/access-rules`),
    ])
    check('거부 — 400 invalid_level · 400 unsupported_source · 400 invalid_property(6g-3a) · 400 invalid_input 둘 · 못 보는 사람 404 · 모양이 틀린 id 404',
      JSON.stringify(bad.map((r) => `${r.status} ${r.body?.error}`)) ===
        JSON.stringify(['400 invalid_level', '400 unsupported_source', '400 invalid_property', '400 invalid_input', '400 invalid_input', '404 not_found', '404 not_found']),
      JSON.stringify(bad.map((r) => `${r.status} ${r.body?.error}`)))

    const removed = await api('DELETE', rules, { dataSourceId: db.dataSourceId, source: 'created_by' })
    const gone = await api('GET', `/pages/${row}/access`, undefined, asMate)
    check('지우면 곧바로 못 연다', removed.status === 200 && gone.status === 404, `${removed.status} ${gone.status}`)

    // 사람 규칙(6g-3a) — 라우트가 `propertyId` 를 받는다. 소유자의 행에 동료를 담당으로 넣으면 열리고, 빼면 닫힌다
    const owner = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '담당', type: 'people' })).body.property.id
    const theirs = (await api('POST', `/views/${db.defaultViewId}/rows`, {})).body.row.id
    const assign = (ids) => api('PATCH', `/rows/${theirs}`, { cells: [{ propertyId: owner, value: { type: 'people', people: ids.map((id) => ({ id })) } }] })
    await assign([mate.userId])
    const personPut = await api('PUT', rules, { dataSourceId: db.dataSourceId, source: 'person_property', propertyId: owner, level: 'view' })
    const assigned = await api('GET', `/pages/${theirs}/access`, undefined, asMate)
    check('★ 사람 규칙 — 200 · 돌려준 규칙의 속성 · 담당이면 연다',
      personPut.status === 200 && personPut.body?.rule?.propertyId === owner && assigned.status === 200,
      `${personPut.status} ${JSON.stringify(personPut.body?.rule)} ${assigned.status}`)
    await assign([])
    const unassigned = await api('GET', `/pages/${theirs}/access`, undefined, asMate)
    const personOff = await api('DELETE', rules, { dataSourceId: db.dataSourceId, source: 'person_property', propertyId: owner })
    check('★ 담당에서 빼면 곧바로 못 연다 · 규칙 지우기도 속성으로', unassigned.status === 404 && personOff.status === 200,
      `${unassigned.status} ${personOff.status}`)
  } catch (thrown) { await sectionThrew(thrown) } }
}

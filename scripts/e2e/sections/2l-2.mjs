export default async function run(e2e) {
  const { api, authed, BASE, check, createUser, ctx, joinAs, sectionIf, sectionThrew, textRun, workspaceId } = e2e

  if (sectionIf('붙인 뷰의 권한 — 서버 (2l-2 · F-04-13)')) { try {
    // 원본을 못 보게 된 동료에게 붙인 뷰는 없는 것과 같다 — 뷰 · 행 API 가 404 이고, 그 뷰를 가리키는 주소는 그릇의 제 뷰로 열린다(원본의
    // 행 · 속성 이름이 화면에 없다). 볼 수 있는 사람에게는 그대로 열린다. 보드 · 캘린더 · 개인 필터 · 뷰 고치기는 DB 검사가 본다.
    const stamp = Date.now()
    const original = (await api('POST', '/databases', { name: `숨을 원본 ${stamp}` })).body.database
    const secretProp = `기밀속성${stamp}`
    await api('POST', `/data-sources/${original.dataSourceId}/properties`, { name: secretProp, type: 'text' })
    const titleProp = (await api('GET', `/views/${original.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const secretRow = `기밀행${stamp}`
    await api('POST', `/views/${original.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(secretRow)] } }] })
    const container = (await api('POST', '/databases', { name: `함께 보는 그릇 ${stamp}` })).body.database
    const linkedView = (await api('POST', `/databases/${container.id}/linked-sources`, { dataSourceId: original.dataSourceId })).body?.viewId

    const mate = await joinAs(workspaceId, await createUser(`붙인 뷰 동료 ${stamp}`), 'member')
    const asMate = { ...authed, cookie: `nc_session=${mate.token}` }
    const before = await api('GET', `/views/${linkedView}`, undefined, asMate)
    check('볼 수 있을 때는 동료에게도 붙인 뷰가 열린다', before.status === 200, String(before.status))

    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const hidden = [
      await aclMod.stopInheriting(ctx, original.id),
      await aclMod.grantAccess(ctx, original.id, { type: 'user', id: ctx.userId }, 'full_access'),
      await aclMod.revokeAccess(ctx, original.id, { type: 'workspace_everyone', id: null }),
    ].every((r) => r.ok)
    const view = await api('GET', `/views/${linkedView}`, undefined, asMate)
    const rows = await api('GET', `/views/${linkedView}/rows`, undefined, asMate)
    check('★ 원본을 못 보게 되면 붙인 뷰 · 그 행이 없는 것과 같다(404 — 컬럼은 원본의 스키마다)',
      hidden && view.status === 404 && rows.status === 404 && !JSON.stringify([view.body, rows.body]).includes(secretProp),
      JSON.stringify({ hidden, view: view.status, rows: rows.status }))
    const mateHtml = await (await fetch(`${BASE}/w/${workspaceId}/db/${container.id}?v=${linkedView}`, { headers: { cookie: asMate.cookie } })).text()
    check('★ 그 뷰를 가리키는 주소는 그릇의 제 뷰로 열린다 — 원본의 행 · 속성 이름이 없다',
      mateHtml.includes('data-testid="db-view-tab"') && !mateHtml.includes(secretRow) && !mateHtml.includes(secretProp),
      JSON.stringify([mateHtml.includes('data-testid="db-view-tab"'), mateHtml.includes(secretRow), mateHtml.includes(secretProp)]))
    const ownerHtml = await (await fetch(`${BASE}/w/${workspaceId}/db/${container.id}?v=${linkedView}`, { headers: { cookie: authed.cookie } })).text()
    check('볼 수 있는 사람에게는 그 뷰가 그대로 열린다 — 원본의 행이 보인다', ownerHtml.includes(secretRow), String(ownerHtml.length))
  } catch (thrown) { await sectionThrew(thrown) } }
}

export default async function run(e2e) {
  const { api, check, sectionIf, sectionThrew, textRun } = e2e

  if (sectionIf('연결된 데이터베이스 — 서버 (2l-1 · F-04-13)')) { try {
    // 다른 데이터베이스의 소스를 붙이면 그 소스를 보는 뷰가 생기고 원본의 행이 보인다 · 두 번 붙이면 409 · 떼면 뷰와 함께 빠진다 · 제 소스는 떼지 않는다.
    // 권한(원본을 못 보면 붙일 수 없음 · 이름을 가림 · 링크로 권한이 오르지 않음)은 DB 검사가 본다.
    const stamp = Date.now()
    const original = (await api('POST', '/databases', { name: `원본 ${stamp}` })).body.database
    const titleProp = (await api('GET', `/views/${original.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    await api('POST', `/views/${original.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun('원본의 행')] } }] })
    const container = (await api('POST', '/databases', { name: `대시보드 ${stamp}` })).body.database

    const linked = await api('POST', `/databases/${container.id}/linked-sources`, { dataSourceId: original.dataSourceId })
    check('★ 다른 데이터베이스의 소스를 붙인다(201 · 소유 아님 · 그 소스를 보는 뷰)',
      linked.status === 201 && linked.body?.dataSource?.owned === false && typeof linked.body?.viewId === 'string', JSON.stringify(linked))
    const rows = await api('GET', `/views/${linked.body?.viewId}/rows`)
    check('★ 붙인 뷰로 원본의 행이 보인다', (rows.body?.rows ?? []).map((r) => r.title).join() === '원본의 행', JSON.stringify(rows.body?.rows))
    const twice = await api('POST', `/databases/${container.id}/linked-sources`, { dataSourceId: original.dataSourceId })
    check('두 번 붙이면 409', twice.status === 409 && twice.body?.error === 'already_attached', JSON.stringify(twice))
    const owned = await api('DELETE', `/databases/${container.id}/linked-sources/${container.dataSourceId}`)
    check('제 소스는 떼지 않는다(409)', owned.status === 409 && owned.body?.error === 'owned_source', JSON.stringify(owned))
    const detached = await api('DELETE', `/databases/${container.id}/linked-sources/${original.dataSourceId}`)
    const after = await api('GET', `/databases/${container.id}/data-sources`)
    const gone = await api('GET', `/views/${linked.body?.viewId}`)
    check('★ 떼면 그 소스와 뷰가 빠진다 — 원본은 그대로',
      detached.status === 200 && (after.body?.dataSources ?? []).map((d) => d.id).join() === container.dataSourceId && gone.status === 404
        && ((await api('GET', `/views/${original.defaultViewId}/rows`)).body?.rows ?? []).length === 1,
      JSON.stringify({ detached: detached.status, after: after.body?.dataSources, gone: gone.status }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
